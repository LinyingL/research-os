"""Research OS V18 (DESIGN.md 23.6, amending 21.8): a question is asked in the page (`askConfirm` of app.html), under node with a DOM stub
that has a body, focus, a document-level key listener in both phases and a click that reaches the ancestors. Every test names its scenario."""

from __future__ import annotations

import re

import pytest

from test_v9_language import APP_HTML, _app_block, _app_function, _node, needs_node

pytestmark = needs_node

try:
    DIALOG = _app_block("let confirmOpen = false;", 'document.getElementById("shutdown-btn")')
except ValueError:     # not written yet: every scenario then fails on `askConfirm` itself
    DIALOG = ""
PANEL_ESC = _app_block('document.addEventListener("keydown", (e) => {\n  if (e.key === "Escape" && !panel', "const FILE_TYPE_RULES")
SITES = (_app_function("async function runMigration(") + _app_function("async function answerShrink(")
         + _app_function("async function answerSituation(") + _app_function("async function answerForAdd("))
SHUTDOWN = _app_block('document.getElementById("shutdown-btn").addEventListener', "// -- The language switch")

REAL = r"""
class HTMLElement {}
const docListeners = [];
class El extends HTMLElement {
  constructor(tag) { super(); this.tag = tag; this.children = []; this.parent = null; this.attrs = {}; this.cls = new Set(); this.handlers = {};
    this.isConnected = false; this.disabled = false; this.textContent = ""; this.id = ""; }
  set className(v) { this.cls = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get className() { return [...this.cls].join(" "); }
  get classList() { const c = this.cls; return { add: (n) => c.add(n), contains: (n) => c.has(n), toggle: (n, on) => { (on === undefined ? !c.has(n) : on) ? c.add(n) : c.delete(n); } }; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k]; }
  addEventListener(t, fn) { (this.handlers[t] = this.handlers[t] || []).push(fn); }
  link(on) { this.isConnected = on; this.children.forEach((c) => c.link(on)); }
  appendChild(c) { c.parent = this; this.children.push(c); c.link(this.isConnected); return c; }
  append(...cs) { cs.forEach((c) => this.appendChild(c)); }
  remove() { if (this.parent) { this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; this.link(false); } }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  click() { clickOn(this); }
  focus() { if (this.isConnected && !this.disabled) document.activeElement = this; }
}
const clickOn = (el) => { if (el.disabled) return; for (let n = el; n; n = n.parent) (n.handlers.click || []).forEach((f) => f({ target: el })); };
const body = new El("body"); body.isConnected = true;
global.HTMLElement = HTMLElement;
global.document = { body, activeElement: body, createElement: (t) => new El(t), getElementById: () => null,
  addEventListener: (t, fn, cap) => docListeners.push({ t, fn, cap: !!cap }),
  removeEventListener: (t, fn, cap) => { const i = docListeners.findIndex((l) => l.fn === fn && l.cap === !!cap); if (i >= 0) docListeners.splice(i, 1); } };
function press(key, extra) {   // capture listeners, then the others unless one stopped it; then what the browser itself does to a focused button
  const e = Object.assign({ key, shiftKey: false, stopped: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.stopped = true; } }, extra);
  for (const cap of [true, false]) docListeners.filter((l) => l.cap === cap && l.t === "keydown").forEach((l) => { if (!e.stopped) l.fn(e); });
  const at = document.activeElement;
  if (!e.defaultPrevented && (key === "Enter" || key === " ") && at.tag === "button") at.click();
  return e;
}
const scrim = () => body.children.find((c) => c.cls.has("confirm-scrim"));
const btns = () => scrim().all().filter((e) => e.tag === "button");
let panelHidden = false, panelClosed = 0;
const panel = { classList: { contains: () => panelHidden } };
function closePanel() { panelClosed += 1; }
function t(s) { return s; }
"""
FALLBACK = "global.document = { getElementById: () => null, addEventListener() {} }; global.window = {};\nconst panel = {}; function closePanel() {}\nfunction t(s) { return s; }\n"


def run(body: str, harness: str = REAL):
    script = (harness + _app_function("function mk(") + _app_function("function mkButton(") + DIALOG + PANEL_ESC
              + "\nconst out = {};\n(async () => {\n" + body + "\nprocess.stdout.write(JSON.stringify(out));\n})();\n")
    return _node(script)


def test_a_destructive_question_has_the_plain_button_and_the_focus_on_cancel_and_a_safe_one_the_primary_with_the_focus():
    out = run(r"""
const shape = () => { const s = scrim(), box = s.children[0], [yes, no] = btns(), q = s.all().find((e) => e.id === box.attrs["aria-labelledby"]);
  return { role: box.attrs.role, modal: box.attrs["aria-modal"], label: q && q.textContent, box: box.className, yes: [yes.className, yes.textContent],
    no: [no.className, no.textContent, no.tag, no.type], focus: document.activeElement === yes ? "yes" : document.activeElement === no ? "no" : "?",
    clay: [s, ...s.all()].some((e) => /clay/i.test(e.className + JSON.stringify(e.attrs))), order: s.all().filter((e) => e.tag === "button").length }; };
const a = askConfirm("Remove it?", { yes: "Remove", danger: true }); out.danger = shape(); btns()[0].click(); out.dangerYes = await a;
const b = askConfirm("Go on?"); out.safe = shape(); btns()[1].click(); out.safeNo = await b; out.left = body.children.length;
""")
    assert out["danger"] == {"role": "alertdialog", "modal": "true", "label": "Remove it?", "box": "add-confirm", "yes": ["btn", "Remove"],
                             "no": ["ws-text-link", "取消", "button", "button"], "focus": "no", "clay": False, "order": 2}
    assert out["safe"]["yes"] == ["btn btn-primary", "确定"] and out["safe"]["focus"] == "yes" and out["safe"]["label"] == "Go on?"
    assert out["safe"]["no"] == ["ws-text-link", "取消", "button", "button"] and out["safe"]["clay"] is False
    assert (out["dangerYes"], out["safeNo"], out["left"]) == (True, False, 0)


def test_tab_and_shift_tab_cycle_between_the_two_buttons_and_enter_or_space_does_what_the_focused_button_does():
    out = run(r"""
const p = askConfirm("Q", { danger: true }); const [yes, no] = btns(); const at = () => (document.activeElement === yes ? "yes" : document.activeElement === no ? "no" : "?");
out.seq = [at()];
for (const shift of [false, false, true, true]) { const e = press("Tab", { shiftKey: shift }); out.seq.push(at() + (e.defaultPrevented ? "!" : "")); }
document.activeElement = body; press("Tab"); out.fromOutside = at(); document.activeElement = body; press("Tab", { shiftKey: true }); out.fromOutsideBack = at();
no.focus(); press("Enter"); out.enter = await p;
const q = askConfirm("Q"); press(" "); out.space = await q;
const r = askConfirm("Q"); const held = press("Enter", { repeat: true }); out.held = [held.defaultPrevented, !!scrim()]; press("Enter"); out.then = await r;
""")
    assert out["seq"] == ["no", "yes!", "no!", "yes!", "no!"] and out["fromOutside"] == "yes" and out["fromOutsideBack"] == "no"
    assert (out["enter"], out["space"], out["held"], out["then"]) == (False, True, [True, True], True)   # Enter is not always yes


def test_escape_answers_no_and_does_not_also_close_the_side_panel_behind_and_the_key_listener_goes_with_the_dialog():
    out = run(r"""
const p = askConfirm("Q", { danger: true }); const e = press("Escape");
out.esc = { answer: await p, panelClosed, prevented: e.defaultPrevented, captureLeft: docListeners.filter((l) => l.cap).length, scrim: !!scrim() };
press("Escape"); out.after = panelClosed;
""")
    assert out["esc"] == {"answer": False, "panelClosed": 0, "prevented": True, "captureLeft": 0, "scrim": False}
    assert out["after"] == 1   # with no question open Esc still closes the panel, as 23.5 says


def test_a_click_on_the_backdrop_answers_no_a_click_inside_the_box_does_not_and_the_focus_goes_back_to_where_it_was():
    out = run(r"""
const opener = new El("button"); body.appendChild(opener); opener.focus();
const p = askConfirm("Q"); clickOn(scrim().children[0]); clickOn(scrim().all().find((e) => e.tag === "p"));
out.inside = !!scrim(); clickOn(scrim()); out.backdrop = await p; out.back = document.activeElement === opener;
const q = askConfirm("Q"); btns()[0].click(); await q; out.backAfterYes = document.activeElement === opener;
const gone = new El("button"); body.appendChild(gone); gone.focus(); const r = askConfirm("Q"); gone.remove(); btns()[0].click(); out.gone = await r;
""")
    assert out == {"inside": True, "backdrop": False, "back": True, "backAfterYes": True, "gone": True}


def test_a_second_question_while_one_is_open_answers_no_at_once_and_leaves_the_open_one_alone():
    out = run(r"""
const first = askConfirm("First?"); let settled = false; first.then(() => { settled = true; });
out.second = await askConfirm("Second?"); await Promise.resolve();
out.open = { scrims: body.children.filter((c) => c.cls.has("confirm-scrim")).length, text: scrim().all().find((e) => e.tag === "p").textContent, settled, focus: document.activeElement === btns()[0] };
btns()[0].click(); out.first = await first; out.next = askConfirm("Third?") instanceof Promise && !!scrim();
""")
    assert out == {"second": False, "open": {"scrims": 1, "text": "First?", "settled": False, "focus": True}, "first": True, "next": True}


@pytest.mark.parametrize("native", ["window", "global"])
def test_where_the_page_cannot_be_drawn_the_native_confirm_answers_so_the_stubs_of_the_tests_keep_deciding(native):
    """The stub documents of the tests have no HTMLElement body; a stub is `window.confirm` or the global `confirm`."""
    out = run(("" if native == "window" else "delete global.window;\n") + r"""
const asked = []; const stub = (q) => { asked.push(q); return answers.shift(); }; const answers = [false, true];
if (typeof window !== "undefined") window.confirm = stub; else global.confirm = stub;
out.answers = [await askConfirm("One?", { danger: true }), await askConfirm("Two?")]; out.asked = asked;
""", FALLBACK)
    assert out == {"answers": [False, True], "asked": ["One?", "Two?"]}


def test_no_native_confirm_is_left_in_app_html_outside_the_fallback_and_the_new_rules_are_few_and_without_clay():
    html = APP_HTML.read_text(encoding="utf-8")
    assert not re.search(r"(?<![A-Za-z.])(?:window\.)?confirm\(", html.replace(DIALOG, "")), "a native confirm is still raised by the page"
    rules = re.findall(r"^\.confirm-scrim[^\n]*\{[^}]*\}", html, re.M)
    assert 1 <= len(rules) <= 3 and not any("clay" in r for r in rules)


SITE_PRELUDE = r"""
const posted = []; const state = { noticeBusy: false, sessionNotes: [], dataEpoch: 0 }; let live = true;
global.apiPost = async (p) => { posted.push(p); return { project_id: "x", blocked: {} }; };
function setStatus() {} function migrationResultNote() { return {}; } async function reloadAllViews() {} async function refreshCurrentView() {}
function renderNotices() {} function resolveNote() { return null; } const addDialog = { busy: false }; function addDialogLive() { return live; }
function addBody() { return {}; } function addRefused() {} async function addDone() {}
const ANSWER_CONFIRM = { claim: "Claim?", other: "Other?" };
"""


def test_each_moved_question_leaves_its_action_undone_on_no_or_a_changed_page_and_does_it_on_yes_in_its_own_presentation():
    out = run(SITE_PRELUDE + SITES + r"""
const sites = { migration: [() => runMigration("not_mine", {}, []), "/api/migration/run"], shrink: [() => answerShrink("file", ["a"], 1, {}, []), "/api/records/answer"],
  situation: [() => answerSituation("claim", {}, []), "/api/project/resolve"], add: [() => answerForAdd({}, "claim", {}, []), "/api/projects/add"] };
for (const [name, [call]] of Object.entries(sites)) {
  const r = {};
  for (const mode of ["no", "yes", "changed"]) {
    posted.length = 0; state.dataEpoch = 0; live = true; const p = call(); const [yes, no] = btns();
    if (mode === "no") r.style = [yes.className, document.activeElement === no ? "no" : "yes"];
    if (mode === "changed") { state.dataEpoch += 1; live = false; }
    (mode === "no" ? no : yes).click(); await p; r[mode] = posted.slice(0, 1);
  }
  out[name] = r;
}
posted.length = 0; await runMigration("migrate", {}, []); await answerShrink("restore", ["a"], 1, {}, []); out.noQuestion = [posted.length, !!scrim()];
""")
    for name, path in (("migration", "/api/migration/run"), ("shrink", "/api/records/answer"), ("situation", "/api/project/resolve"), ("add", "/api/projects/add")):
        assert (out[name]["no"], out[name]["yes"], out[name]["changed"]) == ([], [path], []), name
    assert out["shrink"]["style"] == ["btn", "no"]   # the graph forgets confirmations: the plain button, the focus on 取消
    assert all(out[n]["style"] == ["btn btn-primary", "yes"] for n in ("migration", "situation", "add"))   # nothing is lost: the primary, focused
    assert out["noQuestion"] == [2, False]   # an answer that never asked still does not


def test_stopping_the_service_asks_in_the_page_with_the_plain_button_and_stops_only_on_yes():
    out = run(r"""
const posted = []; let handler; global.window = {}; const tick = () => new Promise((r) => setImmediate(r)); global.apiPost = async (p) => { posted.push(p); return {}; }; global.goingRuns = async () => []; global.stopServiceQuestion = () => "Stop?";
global.renderStoppedState = () => {}; global.showHeaderError = () => {}; const stopBtn = { disabled: false, addEventListener: (e, fn) => { handler = fn; } };
document.getElementById = (id) => (id === "shutdown-btn" ? stopBtn : null);
""" + SHUTDOWN.replace('document.getElementById("shutdown-btn").addEventListener("click"', 'stopBtn.addEventListener("click"') + r"""
let p = handler(); await tick(); const [yes, no] = btns();
out.style = [yes.className, yes.textContent, document.activeElement === no]; no.click(); await p; out.no = [...posted];
p = handler(); await tick(); btns()[0].click(); await p; out.yes = [...posted];
""")
    assert out == {"style": ["btn", "停止服务", True], "no": [], "yes": ["/api/shutdown"]}
