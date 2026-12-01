"""Task V19, PR 1: the seminar engine (DESIGN.md 24.1). The `claude` program is a fake script (a `#!<python>` shebang,
registered with `profiles.set_commands`) that answers `auth status` and prints ONE JSON object per call, the way
`claude -p --output-format json` does; a scenario file next to it says what to fail. The real program is never run."""

from __future__ import annotations

import json
import os
import sys
import threading
import time
from pathlib import Path

import pytest

from researchos import project, seminar, workspace
from researchos.agents import profiles

FAKE = r'''#!@PYTHON@
import json, os, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
args = sys.argv[1:]
scenario = json.loads((HERE / "scenario.json").read_text())
if args[:2] == ["auth", "status"]:
    if scenario.get("auth_garbage"):
        print("not json at all")
        sys.exit(0)
    print(json.dumps({"loggedIn": scenario.get("logged_in", True)}))
    sys.exit(0 if scenario.get("logged_in", True) else 1)
stdin = sys.stdin.read()
system = args[args.index("--system-prompt") + 1]
who = next((k for k, name in {"d": "讨论人", "r": "审稿人", "m": "方法论专家", "s": "唱反调者", "mod": "主持人"}.items()
            if "你是" + name in system), "?")
with open(HERE / "calls.jsonl", "a") as handle:
    handle.write(json.dumps({"pid": os.getpid(), "argv": args, "who": who, "stdin": stdin, "cwd": os.getcwd(),
                             "listing": sorted(os.listdir(os.getcwd()))}) + "\n")
counter = HERE / ("count-" + who)
seen = int(counter.read_text()) if counter.exists() else 0
counter.write_text(str(seen + 1))
if seen < scenario.get("fail", {}).get(who, 0):
    sys.exit(1)
if who in scenario.get("slow", {}):
    time.sleep(scenario["slow"][who])
if scenario.get("is_error"):
    print(json.dumps({"type": "result", "is_error": True, "result": scenario["is_error"], "total_cost_usd": 0}))
    sys.exit(1)
print(json.dumps({"type": "result", "subtype": "success", "is_error": False,
                  "result": "SAYS-%s-%d see research/notes/a.md" % (who, seen), "total_cost_usd": 0.01}))
'''


class Scene:
    def __init__(self, tmp: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        self.root = tmp / "project"
        self.root.mkdir()
        project.init_project(self.root)
        notes = self.root / "research" / "notes"
        notes.mkdir(parents=True, exist_ok=True)
        (notes / "a.md").write_text("# Alpha note\n\nfirst body\n", encoding="utf-8")
        (self.root / "research" / "results").mkdir(parents=True, exist_ok=True)
        (self.root / "research" / "results" / "r.md").write_text("# Result R\n\nnumbers\n", encoding="utf-8")
        (self.root / "paper").mkdir()
        (self.root / "paper" / "main.tex").write_text("\\documentclass{article}\n\\begin{document}hi\\end{document}\n")
        self.bin = tmp / "bin"
        self.bin.mkdir()
        self.program = self.bin / "claude"
        self.program.write_text(FAKE.replace("@PYTHON@", sys.executable))
        self.program.chmod(0o755)
        profiles.set_commands({"claude-code": str(self.program)})
        self.set()

    def set(self, **scenario: object) -> None:
        (self.bin / "scenario.json").write_text(json.dumps(scenario))

    def calls(self) -> list[dict]:
        path = self.bin / "calls.jsonl"
        return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []

    def listing(self) -> list[tuple[str, int, int]]:
        return sorted((str(p.relative_to(self.root)), p.stat().st_size, p.stat().st_mtime_ns)
                      for p in self.root.rglob("*") if p.is_file())

    def materials(self) -> list[dict]:
        return seminar.read_materials(self.root, ["research/notes/a.md", "research/results/r.md"])[0]


@pytest.fixture
def scene(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Scene:
    return Scene(tmp_path, monkeypatch)


def play(scene: Scene, **kw) -> dict:
    return seminar.run(str(scene.program), "claude-sonnet-5-5", "Is A true?", scene.materials(), "zh", **kw)


# -- the call ------------------------------------------------------------------------------


def test_call_is_read_only_in_an_empty_folder_and_the_project_is_untouched(scene: Scene) -> None:
    before = scene.listing()
    turns: list[dict] = []
    outcome = play(scene, on_turn=turns.append)
    assert outcome["state"] == "done" and len(turns) == 9  # 4 + 4 + the moderator
    calls = scene.calls()
    assert len(calls) == 9
    for call in calls:
        argv = call["argv"]
        assert argv[argv.index("--tools") + 1] == ""
        assert argv[argv.index("--model") + 1] == "claude-sonnet-5-5"
        for flag in ("-p", "--no-session-persistence", "--strict-mcp-config"):
            assert flag in argv
        assert argv[argv.index("--output-format") + 1] == "json"
        assert argv[argv.index("--setting-sources") + 1] == "user"
        assert call["listing"] == []  # an empty folder of its own ...
        assert not os.path.exists(call["cwd"])  # ... removed afterwards
        assert not str(Path(call["cwd"]).resolve()).startswith(str(scene.root.resolve()))
        assert "Is A true?" in call["stdin"] and "first body" in call["stdin"]  # the prompt travels on stdin
        assert "Is A true?" not in " ".join(argv)
    assert scene.listing() == before
    assert outcome["cost_usd"] == pytest.approx(0.09)


def test_model_name_is_checked(scene: Scene) -> None:
    with pytest.raises(seminar.SeminarError) as err:
        seminar.run(str(scene.program), "--bad model", "q", scene.materials())
    assert err.value.state == "seminar_model" and err.value.status == 400
    assert scene.calls() == []


# -- material ------------------------------------------------------------------------------


def test_list_materials_has_notes_results_and_tex_only(scene: Scene) -> None:
    (scene.root / "research" / "plan.txt").write_text("not material")
    rows = {r["path"]: r for r in seminar.list_materials(scene.root)}
    assert rows["research/notes/a.md"]["kind"] == "note" and rows["research/notes/a.md"]["title"] == "Alpha note"
    assert rows["research/results/r.md"]["kind"] == "result"
    assert rows["paper/main.tex"]["kind"] == "tex" and rows["paper/main.tex"]["size"] > 0
    assert set(rows) == {"research/notes/a.md", "research/results/r.md", "paper/main.tex"}


def test_the_research_question_and_plan_is_material_and_listed_first(scene: Scene) -> None:
    assert "research/overview.md" not in [r["path"] for r in seminar.list_materials(scene.root)]
    (scene.root / "research" / "overview.md").write_text("# My plan\n\nthe question\n", encoding="utf-8")
    rows = seminar.list_materials(scene.root, "en")
    assert rows[0]["path"] == "research/overview.md" and rows[0]["kind"] == "overview"
    assert rows[0]["title"] == "Research question and plan" and rows[0]["size"] > 0
    assert seminar.list_materials(scene.root)[0]["title"] == "研究问题与计划"
    materials, _notices = seminar.read_materials(scene.root, ["research/overview.md", "research/notes/a.md"])
    assert materials[0]["kind"] == "overview" and "the question" in materials[0]["text"]


@pytest.mark.parametrize("bad", ["../outside.md", "research/notes/../../x.md", "/etc/passwd", "research/overview.md.bak",
                                 "research/tasks.json", "paper/data.csv", "README.md", "research/notes/sub/x.md",
                                 "research/notes/a.md\0", "", None, 7])
def test_material_allow_list_refuses(scene: Scene, bad: object) -> None:
    with pytest.raises(seminar.SeminarError) as err:
        seminar.read_materials(scene.root, ["research/notes/a.md", bad])
    assert err.value.state == "seminar_path" and err.value.status == 400


def test_material_refuses_symlinks_and_missing_files(scene: Scene, tmp_path: Path) -> None:
    secret = tmp_path / "secret.md"
    secret.write_text("secret")
    (scene.root / "research" / "notes" / "link.md").symlink_to(secret)
    (scene.root / "paper" / "link.tex").symlink_to(secret)
    (scene.root / "paper" / "inner.tex").write_text("x")
    (scene.root / "linked").symlink_to(scene.root / "paper")
    for rel in ("research/notes/link.md", "paper/link.tex", "linked/inner.tex", "research/notes/none.md"):
        with pytest.raises(seminar.SeminarError) as err:
            seminar.read_materials(scene.root, [rel])
        assert err.value.state == "seminar_material", rel
    with pytest.raises(seminar.SeminarError) as err:
        seminar.read_materials(scene.root, [])
    assert err.value.state == "seminar_no_material"


def test_twelve_file_cap_notice_and_duplicates(scene: Scene) -> None:
    rels = []
    for i in range(15):
        rel = f"research/notes/n{i:02d}.md"
        (scene.root / rel).write_text(f"# N{i}\n\nbody\n")
        rels.append(rel)
    materials, notices = seminar.read_materials(scene.root, rels + rels[:2])
    assert [m["path"] for m in materials] == rels[:12]
    assert len(notices) == 1 and all(r in notices[0] for r in rels[12:])


def test_total_text_cap_truncates_and_says_so(scene: Scene) -> None:
    for i in range(3):
        (scene.root / f"research/notes/big{i}.md").write_text("# Big\n\n" + "x" * 59_000)
    rels = [f"research/notes/big{i}.md" for i in range(3)]
    materials, notices = seminar.read_materials(scene.root, rels)
    assert sum(len(m["text"]) for m in materials) == seminar.MAX_CHARS
    assert len(materials) == 3 and len(materials[2]["text"]) < 59_000 and len(notices) == 1
    assert "big2.md" in notices[0]
    (scene.root / "research/notes/big3.md").write_text("tail")
    materials, notices = seminar.read_materials(scene.root, rels + ["research/notes/big3.md"])
    assert len(materials) == 3 and len(notices) == 2  # big2 is cut, and "tail" finds the budget used up
    assert "big3.md" in notices[1]


def test_file_over_the_notes_size_limit_is_refused(scene: Scene) -> None:
    (scene.root / "research/notes/huge.md").write_text("y" * (workspace.TEXT_LIMIT + 1))
    with pytest.raises(seminar.SeminarError) as err:
        seminar.read_materials(scene.root, ["research/notes/huge.md"])
    assert err.value.status == 413


# -- the program: installed and logged in -------------------------------------------------------


def test_check_claude_ok_and_not_logged_in(scene: Scene) -> None:
    assert seminar.check_claude() == (str(scene.program), None)
    scene.set(logged_in=False)
    assert seminar.check_claude() == (str(scene.program), "not_logged_in")
    scene.set(auth_garbage=True)
    assert seminar.check_claude() == (str(scene.program), "status_unknown")


def test_check_claude_not_installed(scene: Scene) -> None:
    profiles.set_commands({"claude-code": str(scene.bin / "missing")})
    assert seminar.check_claude() == (None, "not_installed")


def test_check_claude_status_unknown_when_it_times_out(scene: Scene, monkeypatch: pytest.MonkeyPatch) -> None:
    def slow(*_a, **_k):
        raise TimeoutError("slow")
    monkeypatch.setattr(profiles, "_run", slow)
    assert seminar.check_claude() == (str(scene.program), "status_unknown")


def test_auth_error_of_a_real_call_is_not_logged_in_and_is_not_retried(scene: Scene) -> None:
    scene.set(is_error="Invalid API key · Please run /login")
    outcome = play(scene)
    assert outcome["state"] == "failed" and outcome["error"] == "not_logged_in" and outcome["summary"] is None
    assert len(scene.calls()) == 4  # round 1 only, once each


# -- the rounds ----------------------------------------------------------------------------


def test_round_one_is_independent_and_round_two_sees_the_others(scene: Scene) -> None:
    outcome = play(scene)
    assert outcome["state"] == "done"
    calls = scene.calls()
    first = [c for c in calls if "SAYS-" not in c["stdin"] and c["who"] != "mod"]
    assert sorted(c["who"] for c in first) == ["d", "m", "r", "s"]  # round 1: nothing of anyone said yet
    second = [c for c in calls if "SAYS-" in c["stdin"] and c["who"] != "mod"]
    assert len(second) == 4
    for call in second:
        others = {"d", "r", "m", "s"} - {call["who"]}
        assert all(f"SAYS-{o}-0" in call["stdin"] for o in others)
        assert f"SAYS-{call['who']}-0" in call["stdin"]  # its own round-1 statement, marked as its own
        assert "你自己" in call["stdin"]
    moderator = calls[-1]
    assert moderator["who"] == "mod" and all(f"SAYS-{w}-0" in moderator["stdin"] for w in "drms")
    assert "SAYS-d-1" in moderator["stdin"]  # round-2 statements too
    assert outcome["summary"].startswith("SAYS-mod")
    prompts = " ".join(c["argv"][c["argv"].index("--system-prompt") + 1] for c in calls)
    assert "推测" in prompts and "不要编造" in prompts and "模拟" in prompts and "只有这条消息里的材料" in prompts


def test_english_interface_language(scene: Scene) -> None:
    fake_calls: list[tuple[str, str]] = []

    def call(program, model, system, prompt, cancel):
        fake_calls.append((system, prompt))
        return "ok", 0.0

    outcome = seminar.run("p", "claude-sonnet-5-5", "Q?", scene.materials(), "en", call=call)
    assert outcome["state"] == "done"
    assert all("Answer in English" in s and "speculation" in s for s, _ in fake_calls)
    assert {t["label"] for t in outcome["turns"]} == {"Discussant", "Referee", "Methodologist", "Devil's advocate", "Moderator"}


def test_on_turn_is_called_for_every_turn_one_at_a_time(scene: Scene) -> None:
    busy, overlaps, seen = threading.Lock(), [], []

    def on_turn(turn: dict) -> None:
        if not busy.acquire(blocking=False):
            overlaps.append(turn)
            return
        try:
            time.sleep(0.02)
            seen.append((turn["round"], turn["role"]))
        finally:
            busy.release()

    play(scene, on_turn=on_turn)
    assert not overlaps and len(seen) == 9 and seen[-1] == (3, "moderator")


def test_a_failed_turn_is_retried_once_then_the_role_is_absent(scene: Scene) -> None:
    scene.set(fail={"r": 1})  # the referee fails once: the retry succeeds
    outcome = play(scene)
    assert outcome["state"] == "done" and not any(t.get("absent") for t in outcome["turns"])
    assert sum(c["who"] == "r" for c in scene.calls()) == 3
    (scene.bin / "calls.jsonl").unlink()
    for f in scene.bin.glob("count-*"):
        f.unlink()
    scene.set(fail={"s": 2})  # fails both tries of round 1: absent, and it is not asked again
    turns: list[dict] = []
    outcome = play(scene, on_turn=turns.append)
    assert outcome["state"] == "done"
    absent = [t for t in outcome["turns"] if t.get("absent")]
    assert [(t["round"], t["role"], t["text"]) for t in absent] == [(1, "skeptic", "")]
    assert sum(c["who"] == "s" for c in scene.calls()) == 2
    assert any(t.get("absent") for t in turns)
    moderator = scene.calls()[-1]
    assert "没有发言的角色：唱反调者" in moderator["argv"][moderator["argv"].index("--system-prompt") + 1]
    assert "SAYS-s" not in moderator["stdin"]


def test_a_timeout_is_a_failed_turn(scene: Scene, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(seminar, "CALL_TIMEOUT_S", 1.0)
    scene.set(slow={"m": 5})
    began = time.monotonic()
    outcome = play(scene)
    assert time.monotonic() - began < 9
    assert outcome["state"] == "done"
    assert [(t["round"], t["role"]) for t in outcome["turns"] if t.get("absent")] == [(1, "methodologist")]


def test_every_role_absent_fails_without_a_moderator_call(scene: Scene) -> None:
    scene.set(fail={"d": 2, "r": 2, "m": 2, "s": 2})
    outcome = play(scene)
    assert outcome["state"] == "failed" and outcome["error"] == "no_participants"
    assert all(c["who"] != "mod" for c in scene.calls())


def test_moderator_failure_fails_the_seminar(scene: Scene) -> None:
    scene.set(fail={"mod": 2})
    outcome = play(scene)
    assert outcome["state"] == "failed" and outcome["error"] == "moderator_failed" and outcome["summary"] is None
    assert sum(c["who"] == "mod" for c in scene.calls()) == 2


def test_cancel_stops_a_slow_program_and_kills_it(scene: Scene) -> None:
    scene.set(slow={"d": 60, "r": 60, "m": 60, "s": 60})
    cancel = threading.Event()
    threading.Timer(0.8, cancel.set).start()
    began = time.monotonic()
    outcome = play(scene, cancel=cancel)
    assert time.monotonic() - began < 3.5
    assert outcome["state"] == "cancelled" and outcome["summary"] is None
    calls = scene.calls()
    assert len(calls) == 4 and not any(os.path.exists(c["cwd"]) for c in calls)
    # the sleeping fakes are gone: judged by the pids they recorded (pgrep -f also matched its own shell on Linux)
    def alive(pid: int) -> bool:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return False
        return True

    deadline = time.monotonic() + 2.0
    while any(alive(c["pid"]) for c in calls) and time.monotonic() < deadline:
        time.sleep(0.1)
    assert not [c["pid"] for c in calls if alive(c["pid"])]


def test_cancel_before_start_calls_nothing(scene: Scene) -> None:
    cancel = threading.Event()
    cancel.set()
    assert play(scene, cancel=cancel)["state"] == "cancelled"
    assert scene.calls() == []


# -- the report ----------------------------------------------------------------------------


def finished(scene: Scene, **scenario: object) -> tuple[list[dict], dict]:
    scene.set(**scenario)
    materials = scene.materials()
    outcome = seminar.run(str(scene.program), "claude-sonnet-5-5", "Is A true?\nSecond line", materials, "zh",
                          notices=["something was cut"])
    return materials, outcome


def test_report_structure(scene: Scene) -> None:
    materials, outcome = finished(scene, fail={"s": 2})
    title, body = seminar.report("Is A true?\nSecond line", "claude-sonnet-5-5", materials, outcome, "zh")
    assert title == "研讨会：Is A true? Second line"
    lines = body.splitlines()
    assert lines[0] == f"# {title}"
    assert "Claude Code · claude-sonnet-5-5" in lines[2] and "模拟" in lines[2] and "不是真实的评审" in lines[2]
    assert body.index("## 材料") < body.index("## 总结") < body.index("## 完整发言")
    assert "`research/notes/a.md`" in body and "- something was cut" in body and "⚠" not in body
    assert body.index("### 第一轮") < body.index("### 第二轮")
    assert "SAYS-mod" in body.split("## 总结")[1].split("## 完整发言")[0]
    for name, who in (("讨论人", "d"), ("审稿人", "r"), ("方法论专家", "m")):
        assert f"**{name}**" in body and f"SAYS-{who}-0" in body and f"SAYS-{who}-1" in body
    assert "SAYS-s" not in body and "缺席" in body.splitlines()[-1] and "唱反调者" in body.splitlines()[-1]
    assert "SAYS-mod" not in body.split("## 完整发言")[1]


def test_report_title_is_trimmed_and_saves_as_a_document(scene: Scene) -> None:
    materials, outcome = finished(scene)
    title, body = seminar.report("问" * 300, "claude-sonnet-5-5", materials, outcome, "zh")
    assert title == "研讨会：" + "问" * 80 and "\n" not in title
    saved = workspace.save_document(scene.root, {"kind": "result", "title": title, "content": body, "revision": None})
    assert saved["created"] and saved["title"] == title and saved["content"].startswith(f"# {title}\n")
    assert saved["content"].count(f"# {title}") == 1
    en_title, en_body = seminar.report("Why?", "claude-sonnet-5-5", materials, outcome, "en")
    assert en_title == "Seminar: Why?" and "not a real review" in en_body.splitlines()[2]
    assert "## Summary" in en_body and "## Full statements" in en_body and "### Round 2" in en_body


def test_report_lists_roles_in_fixed_order_whatever_order_the_calls_finished(scene: Scene) -> None:
    materials, outcome = finished(scene)
    for rnd in (1, 2):
        mixed = [t for t in outcome["turns"] if t["round"] == rnd]
        mixed.sort(key=lambda t: ["skeptic", "methodologist", "referee", "discussant"].index(t["role"]))
        outcome["turns"] = [t for t in outcome["turns"] if t["round"] != rnd] + mixed
    _title, body = seminar.report("Is A true?", "claude-sonnet-5-5", materials, outcome, "zh")
    for part in body.split("### 第二轮")[0].split("### 第一轮")[1:] + body.split("### 第二轮")[1:]:
        at = [part.index(f"**{n}**") for n in ("讨论人", "审稿人", "方法论专家", "唱反调者")]
        assert at == sorted(at)
