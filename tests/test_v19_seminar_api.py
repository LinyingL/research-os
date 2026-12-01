"""Task V19, PR 2: the seminar's background job and routes (DESIGN.md 24.2), end to end over HTTP. The program is
never run: `seminar._call` is a fake that answers per role, and `seminar.check_claude` says what the test needs."""

from __future__ import annotations

import threading
import time
from pathlib import Path
from typing import Any

import pytest

from researchos import seminar, workspace
from researchos.records.identity import read_identity
from researchos.webapp import server

from test_engine_session import SECRET, Engine, _running, _stop
from test_webapp_server import _init_project

HEADERS = {"X-ResearchOS-Session": SECRET}
QUESTION = "Is A true?"
NAMES = {"讨论人": "d", "审稿人": "r", "方法论专家": "m", "唱反调者": "s", "主持人": "mod"}


class Fake:
    """Stands for `seminar._call`: records every call, answers `SAYS-<who>`, and can wait on `gate` or fail a role."""

    def __init__(self) -> None:
        self.calls: list[str] = []
        self.gate: threading.Event | None = None
        self.entered = threading.Event()

    def __call__(self, program: str, model: str, system: str, prompt: str, cancel: threading.Event) -> tuple[str, float]:
        who = next(k for name, k in NAMES.items() if "你是" + name in system)
        self.calls.append(who)
        self.entered.set()
        if self.gate is not None:
            deadline = time.monotonic() + 15   # never forever: a test that forgets the gate ends in seconds
            while not self.gate.wait(0.02):
                if cancel.is_set() or time.monotonic() > deadline:
                    raise seminar.CallError("cancelled")
        return f"SAYS-{who}", 0.01


@pytest.fixture
def api(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    root = tmp_path / "proj"
    _init_project(root)
    notes = root / "research" / "notes"
    notes.mkdir(parents=True, exist_ok=True)
    (notes / "a.md").write_text("# Alpha note\n\nbody\n", encoding="utf-8")
    fake = Fake()
    monkeypatch.setattr(seminar, "_call", fake)
    monkeypatch.setattr(seminar, "check_claude", lambda: ("/stub/claude", None))
    httpd, thread = _running(root)
    try:
        yield Engine(httpd), root, fake
    finally:
        if fake.gate is not None:
            fake.gate.set()   # whatever a test left running ends now, and its thread is waited for (bounded)
        for job in list(httpd.seminars._jobs.values()):
            job["cancel"].set()
        for thread_ in threading.enumerate():
            if thread_.name.startswith("seminar-"):
                thread_.join(10)
        _stop(httpd, thread)


def start(eng: Engine, **body: Any) -> tuple[int, Any]:
    return eng.post("/api/seminar", {"question": QUESTION, "paths": ["research/notes/a.md"], **body}, HEADERS)


def wait(eng: Engine, sid: str, *, until: str | None = None) -> dict:
    """Poll until the seminar has left `running` (or has the state `until`)."""
    for _ in range(300):
        status, got = eng.get("/api/seminar/" + sid)
        assert status == 200, got
        if got["state"] != "running" or got["state"] == until:
            return got
        time.sleep(0.02)
    raise AssertionError("the seminar did not end")


def test_materials_ready_and_latest(api) -> None:
    eng, _root, _fake = api
    status, got = eng.get("/api/seminar/materials")
    assert status == 200 and got["latest"] is None and got["model"] == seminar.DEFAULT_MODEL
    assert "research/notes/a.md" in [m["path"] for m in got["materials"]] and seminar.DEFAULT_MODEL in got["models"]
    assert eng.get("/api/seminar/ready") == (200, {"ready": True, "problem": None, "message": ""})
    status, sid = start(eng)
    assert status == 202 and sid["state"] == "running"
    wait(eng, sid["seminar"])
    assert eng.get("/api/seminar/materials")[1]["latest"] == sid["seminar"]


def test_a_seminar_runs_turns_appear_in_order_and_the_report_is_saved(api) -> None:
    eng, root, fake = api
    fake.gate = threading.Event()
    status, started = start(eng)
    assert status == 202 and len(started["seminar"]) == 32
    sid = started["seminar"]
    assert fake.entered.wait(5)
    running = eng.get("/api/seminar/" + sid)[1]
    assert running["state"] == "running" and running["question"] == QUESTION and running["turns"] == []
    fake.gate.set()
    done = wait(eng, sid)
    assert done["state"] == "done" and done["error"] is None and done["report_error"] is None
    assert [(t["round"], t["role"]) for t in done["turns"]][-1] == (3, "moderator")
    assert [t["round"] for t in done["turns"]] == sorted(t["round"] for t in done["turns"]) and len(done["turns"]) == 9
    assert abs(done["cost_usd"] - 0.09) < 1e-9
    report = done["report"]
    assert report["title"] == "研讨会：" + QUESTION and report["path"].startswith("research/results/")
    text = (root / report["path"]).read_text(encoding="utf-8")
    assert text.startswith("# 研讨会：" + QUESTION) and "不是真实的评审" in text and "SAYS-mod" in text
    assert eng.get("/api/workspace/document?path=" + report["path"])[0] == 200


def test_a_second_start_while_one_runs_is_busy(api) -> None:
    eng, _root, fake = api
    fake.gate = threading.Event()
    sid = start(eng)[1]["seminar"]
    assert fake.entered.wait(5)
    status, got = start(eng)
    assert status == 409 and got["state"] == "seminar_busy" and got["message"]
    fake.gate.set()
    wait(eng, sid)
    assert start(eng)[0] == 202   # one at a time, not one ever


def test_not_logged_in_and_the_other_problems_send_nothing(api, monkeypatch) -> None:
    eng, _root, fake = api
    for problem in ("not_installed", "not_logged_in", "status_unknown"):
        monkeypatch.setattr(seminar, "check_claude", lambda problem=problem: (None, problem))
        status, got = start(eng)
        assert status == 409 and got["state"] == "seminar_" + problem and got["message"]
        assert eng.get("/api/seminar/ready")[1] == {"ready": False, "problem": problem, "message": got["message"]}
    assert "claude auth login" in seminar.claude_problem("not_logged_in") and "claude auth login" in seminar.claude_problem("not_logged_in", "en")
    assert fake.calls == [] and eng.get("/api/seminar/materials")[1]["latest"] is None


@pytest.mark.parametrize("body, state", [
    ({"question": "   "}, "seminar_question"), ({"question": "x" * 2001}, "seminar_question"), ({"question": 5}, "seminar_question"),
    ({"paths": []}, "seminar_no_material"), ({"paths": "research/notes/a.md"}, "seminar_no_material"),
    ({"paths": ["map.md"]}, "seminar_path"), ({"paths": ["research/notes/a.md", "../x.md"]}, "seminar_path"),
    ({"paths": ["research/notes/none.md"]}, "seminar_material"), ({"model": "bad model!"}, "seminar_model"),
])
def test_bad_input_is_refused_before_anything_is_sent(api, body, state) -> None:
    eng, _root, fake = api
    status, got = start(eng, **body)
    assert status in (400, 404) and got["state"] == state and got["message"]
    assert fake.calls == [] and eng.get("/api/seminar/materials")[1]["latest"] is None


def test_cancel_keeps_what_was_said_and_saves_no_report(api) -> None:
    eng, root, fake = api
    fake.gate = threading.Event()
    sid = start(eng)[1]["seminar"]
    assert fake.entered.wait(5)
    status, got = eng.post(f"/api/seminar/{sid}/cancel", {}, HEADERS)
    assert (status, got) == (200, {"seminar": sid, "state": "cancelled"})
    got = eng.get("/api/seminar/" + sid)[1]
    assert got["state"] == "cancelled" and got["report"] is None and got["question"] == QUESTION
    time.sleep(0.3)   # the job's thread has ended by now and has not changed the answer
    assert eng.get("/api/seminar/" + sid)[1] == got
    assert not list((root / "research" / "results").glob("*.md")) if (root / "research" / "results").exists() else True
    assert eng.get("/api/seminar/materials")[1]["latest"] == sid
    assert eng.post(f"/api/seminar/{sid}/cancel", {}, HEADERS)[1]["state"] == "cancelled"
    fake.gate.set()
    assert start(eng)[0] == 202   # a cancelled seminar no longer holds the project


def test_cancel_after_some_turns_were_said_keeps_them(api) -> None:
    eng, _root, fake = api
    hold = threading.Event()

    def call(program, model, system, prompt, cancel):
        if "你是讨论人" in system:
            return fake(program, model, system, prompt, cancel)
        while not (hold.wait(0.02) or cancel.is_set()):
            pass
        raise seminar.CallError("cancelled")

    seminar._call = call   # the fixture's monkeypatch puts the module's own back afterwards
    sid = start(eng)[1]["seminar"]
    for _ in range(300):
        if eng.get("/api/seminar/" + sid)[1]["turns"]:
            break
        time.sleep(0.02)
    eng.post(f"/api/seminar/{sid}/cancel", {}, HEADERS)
    got = eng.get("/api/seminar/" + sid)[1]
    assert got["state"] == "cancelled" and [t["role"] for t in got["turns"]] == ["discussant"] and got["report"] is None


def test_a_failed_save_keeps_the_seminar_done_and_says_why(api, monkeypatch) -> None:
    eng, _root, _fake = api

    def refuse(*_a, **_k):
        raise workspace.WorkspaceError("invalid", "no room for the report")

    monkeypatch.setattr(workspace, "save_document", refuse)
    sid = start(eng)[1]["seminar"]
    done = wait(eng, sid)
    assert done["state"] == "done" and done["report"] is None and "no room for the report" in done["report_error"]
    assert len(done["turns"]) == 9


def test_a_failed_seminar_has_its_error_and_no_report(api, monkeypatch) -> None:
    eng, root, _fake = api

    def logged_out(*_a):
        raise seminar.CallError("auth", "not logged in")

    monkeypatch.setattr(seminar, "_call", logged_out)
    done = wait(eng, start(eng)[1]["seminar"])
    assert done["state"] == "failed" and done["error"] == "not_logged_in" and done["report"] is None
    assert not (root / "research" / "results").exists() or not list((root / "research" / "results").glob("*.md"))


def test_the_report_is_refused_when_another_project_is_served_now(api, tmp_path) -> None:
    eng, root, fake = api
    other = tmp_path / "other"
    _init_project(other)
    fake.gate = threading.Event()
    sid = start(eng)[1]["seminar"]
    assert fake.entered.wait(5)
    eng.httpd.set_served(server.ServedProject(other, read_identity(other).identity.id))
    fake.gate.set()
    for _ in range(300):
        got = eng.httpd.seminars.outcome(root, sid)
        if got["state"] != "running":
            break
        time.sleep(0.02)
    assert got["state"] == "done" and got["report"] is None and "已经换了" in got["report_error"]
    assert not (root / "research" / "results").exists() and not (other / "research" / "results").exists()


def test_another_projects_seminar_is_unknown_and_a_stranger_id_too(api, tmp_path) -> None:
    eng, root, _fake = api
    sid = start(eng)[1]["seminar"]
    wait(eng, sid)
    jobs = eng.httpd.seminars
    other = tmp_path / "other"
    other.mkdir()
    with pytest.raises(seminar.SeminarError) as caught:
        jobs.outcome(other, sid)
    assert caught.value.status == 404 and caught.value.state == "seminar_unknown"
    with pytest.raises(seminar.SeminarError):
        jobs.cancel(other, sid)
    assert jobs.latest(other) is None
    status, got = eng.get("/api/seminar/" + "0" * 32)
    assert status == 404 and got["state"] == "seminar_unknown"
    assert eng.post("/api/seminar/" + "0" * 32 + "/cancel", {}, HEADERS)[0] == 404


def test_a_seminar_is_dropped_ten_minutes_after_it_ends(api, monkeypatch) -> None:
    eng, root, _fake = api
    assert seminar.Jobs.KEEP_SECONDS == 600.0
    sid = start(eng)[1]["seminar"]
    wait(eng, sid)
    now = time.monotonic()
    monkeypatch.setattr(seminar.time, "monotonic", lambda: now + 599)
    assert eng.get("/api/seminar/" + sid)[0] == 200
    monkeypatch.setattr(seminar.time, "monotonic", lambda: now + 601)
    assert eng.get("/api/seminar/" + sid)[0] == 404
    assert eng.get("/api/seminar/materials")[1]["latest"] is None


def test_the_writes_need_the_session(api) -> None:
    eng, _root, fake = api
    assert eng.post("/api/seminar", {"question": QUESTION, "paths": ["research/notes/a.md"]})[0] == 403
    assert eng.post("/api/seminar/" + "0" * 32 + "/cancel", {})[0] == 403
    assert fake.calls == []


def test_mixed_panel_routes_every_round_and_saves_the_assigned_briefs(api, monkeypatch):
    eng, root, _ = api
    panel = seminar.default_panel("sonnet", "en")
    panel["referee"].update(runner="codex", model="gpt-example", label="Replication reviewer",
                            definition="Check the unit of observation.")
    panel["skeptic"].update(runner="deepseek", model="deepseek-flash")
    panel["moderator"].update(runner="openrouter", model="example/chair")
    calls = []

    def speak(program, model, system, prompt, cancel):
        calls.append((program, model, system, prompt))
        return f"Statement from {model}", 0.0

    monkeypatch.setattr(seminar, "check_runner", lambda name, lang: (name, None, ""))
    monkeypatch.setattr(seminar, "_call", speak)
    monkeypatch.setattr(seminar, "_call_codex", speak)
    monkeypatch.setattr(seminar, "_call_api", lambda name, *args: speak(*args))
    status, started = start(eng, panel=panel)
    assert status == 202
    done = wait(eng, started["seminar"])
    assert done["state"] == "done" and done["panel"] == panel
    assert len(calls) == 9
    for role, seat in panel.items():
        turns = [t for t in done["turns"] if t["role"] == role]
        assert len(turns) == (1 if role == "moderator" else 2)
        assert all((t["runner"], t["model"], t["label"]) == (seat["runner"], seat["model"], seat["label"]) for t in turns)
        assert any(p == seat["runner"] and m == seat["model"] and seat["definition"] in sys for p, m, sys, _ in calls)
    assert "Statement from gpt-example" in calls[-1][3]
    text = (root / done["report"]["path"]).read_text()
    assert "Replication reviewer" in text and "Codex · gpt-example" in text and "OpenRouter · example/chair" in text


def test_invalid_or_unavailable_seat_sends_no_material(api, monkeypatch):
    eng, _, fake = api
    panel = seminar.default_panel("sonnet", "en")
    panel["moderator"]["runner"] = "elsewhere"
    assert start(eng, panel=panel)[0] == 400
    panel["moderator"]["runner"] = "deepseek"
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    assert start(eng, panel=panel)[0] == 409
    assert not fake.calls


@pytest.mark.parametrize("runner", ["deepseek", "openrouter"])
def test_api_turn_passes_credentials_and_exact_messages_via_stdin(monkeypatch, runner):
    import json
    _, url, key = seminar.API_PROVIDERS[runner]
    monkeypatch.setenv(key, "fixture-secret")
    def reply(argv, config, provider, cancel):
        assert provider == runner and url in argv and not any("fixture-secret" in arg for arg in argv)
        header, data = config.splitlines()
        assert json.loads(header.partition(" = ")[2]) == "Authorization: Bearer fixture-secret"
        body = json.loads(json.loads(data.partition(" = ")[2]))
        assert body["model"] == "sample" and body["messages"] == [
            {"role": "system", "content": "Review"}, {"role": "user", "content": 'A "quoted" line\n二'}]
        return 0, b'{"choices":[{"message":{"content":"reviewed"}}]}\n200'
    monkeypatch.setattr(seminar, "_communicate", reply)
    assert seminar._call_api(runner, "curl", "sample", "Review", 'A "quoted" line\n二', threading.Event())[0] == "reviewed"
