"""DESIGN.md 24.3 (task V19, part 3): the 「研讨会」 page. The wiring (sidebar item after 数据与代码, the view, the served module, the
poll limit), and the real seminar.js under node with a small DOM and an in-memory API: the form refuses to start without a question or
a file, the first start asks once, the roles' words go in their slots as text, the end states (done with its report link, a report that
could not be saved, failed, cancelled), the poll's pace on failures and its end. Every test names its scenario."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from researchos.webapp import server
from test_v9_language import FILL_VARS_LINE, T_LINE

WEBAPP = Path(server.__file__).parent
APP_HTML = WEBAPP / "app.html"
SEMINAR_JS = WEBAPP / "seminar.js"
NODE = shutil.which("node")
needs_node = pytest.mark.skipif(NODE is None, reason="node is not installed")


def test_the_page_is_wired_into_the_sidebar_the_views_and_the_server():
    html = APP_HTML.read_text(encoding="utf-8")
    nav = html[html.index('<nav class="side-nav"'):html.index("</nav>")]
    items = re.findall(r'<button type="button" class="side-item" data-section="(\w+)" data-view="(\w+)">'
                       r'<svg class="side-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="[^"]+"/></svg>'
                       r'<span class="side-label" data-i18n>([^<]+)</span>', nav)
    names = [s for s, _v, _l in items]
    assert ("seminar", "seminar", "研讨会") in items
    assert names.index("seminar") == names.index("data") + 1 and names.index("seminar") + 1 == names.index("proposals")
    assert '<section id="view-seminar" class="view hidden"></section>' in html
    assert html.index('<script src="/latex.js"></script>') < html.index('<script src="/seminar.js"></script>')
    assert 'seminar: document.getElementById("view-seminar")' in html and 'seminar: "seminar"' in html and 'seminar: t("研讨会")' in html
    assert 'if (name === "seminar") ROSeminar.load(views.seminar);' in html
    assert "views.seminar.replaceChildren();" in html                                     # a project switch clears it
    assert 'else if (currentView === "seminar") ROSeminar.load(views.seminar);' in html    # ... and loads it again
    assert 'else if (currentView === "seminar") {\n    await ROSeminar.load(views.seminar);' in html   # the refresh
    assert "ROSeminar" not in re.findall(r"const SHELL_COMMANDS = \{.*?\n\};", html, re.S)[0]
    assert "/seminar.js" in server._NO_PROJECT_GET
    assert "webapp/seminar.js" in (Path(__file__).parents[1] / "pyproject.toml").read_text(encoding="utf-8")


def test_the_status_of_a_seminar_is_polled_with_the_poll_limit_and_its_other_reads_are_not():
    js = (APP_HTML.read_text(encoding="utf-8"))
    body = js[js.index("function apiLimitMs("):js.index("// What a request that passed its limit throws")]
    assert re.search(r"\|\| /\^\\/api\\/seminar\\/\[0-9a-f\]\{32\}\$/\.test\(p\)\) return API_TIMING\.poll;", body)
    assert 'starts("/api/seminar' not in body


def test_the_module_makes_no_request_of_its_own_and_keeps_the_one_helper():
    src = SEMINAR_JS.read_text(encoding="utf-8")
    assert not re.search(r"\bfetch\(|XMLHttpRequest|sendBeacon|innerHTML|insertAdjacentHTML|outerHTML", src)
    assert T_LINE in src and FILL_VARS_LINE in src
    assert "window.ROSeminar = Object.freeze({ load: load });" in src


_DRIVER = r"""
const vm = require('vm'), fs = require('fs');
class El {
  constructor(tag) { this.tag = tag; this.children = []; this.className = ''; this._text = ''; this.listeners = {}; this.dataset = {};
    this.value = ''; this.checked = false; this.disabled = false; this.type = ''; this.title = ''; }
  get textContent() { return this._text; }
  set textContent(s) { this._text = s == null ? '' : String(s); this.children = []; }
  get classList() { const e = this; return {
    contains: (c) => e.className.split(/\s+/).includes(c),
    add: (c) => { if (!e.className.split(/\s+/).includes(c)) e.className = (e.className + ' ' + c).trim(); },
    remove: (c) => { e.className = e.className.split(/\s+/).filter((x) => x && x !== c).join(' '); },
    toggle: (c, on) => { const has = e.className.split(/\s+/).includes(c); const v = on === undefined ? !has : on; if (v && !has) e.className = (e.className + ' ' + c).trim(); if (!v) e.className = e.className.split(/\s+/).filter((x) => x && x !== c).join(' '); return v; } }; }
  append(...kids) { this.children.push(...kids); }
  appendChild(kid) { this.children.push(kid); return kid; }
  replaceChildren(...kids) { this.children = kids; this._text = ''; }
  addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); }
  setAttribute() {} getAttribute() { return null; }
  fire(ev) { return Promise.all((this.listeners[ev] || []).map((fn) => fn({preventDefault() {}}))); }
}
const walk = (e, out = []) => { out.push(e); e.children.forEach((c) => walk(c, out)); return out; };
const texts = (e) => walk(e).map((x) => x._text).filter(Boolean);
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };

const store = {};
const live = new Map(), delays = []; let nextTimer = 0;
const gets = [], posts = [], asked = [], opened = [];
let ready = {ready: true, problem: null, message: ''}, current = null, getFails = false;
const materials = {materials: [
  {path: 'research/overview.md', kind: 'overview', title: 'The plan', size: 10},
  {path: 'research/notes/a.md', kind: 'note', title: 'Note A', size: 10},
  {path: 'research/results/r.md', kind: 'result', title: 'Result R', size: 10},
  {path: 'paper/main.tex', kind: 'tex', title: 'main.tex', size: 10}], latest: null, model: 'claude-sonnet-5-5', models: ['claude-sonnet-5-5', 'opus']};
materials.providers = {'claude-code': 'Claude Code', codex: 'Codex', deepseek: 'DeepSeek', openrouter: 'OpenRouter'};
materials.model_choices = {'claude-code': materials.models, codex: ['gpt-example'], deepseek: ['deepseek-flash'], openrouter: []};
materials.panel = Object.fromEntries(['discussant','referee','methodologist','skeptic','moderator'].map((id) =>
  [id,{label: id, definition: 'Study ' + id, runner:'claude-code', model:materials.model}]));
const ctx = vm.createContext({
  window: {localStorage: {getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }}},
  mk: (tag, cls, text) => { const e = new El(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; },
  mkButton: (label, cls, onClick) => { const b = new El('button'); b.className = cls || 'btn btn-small'; b.textContent = label; if (onClick) b.addEventListener('click', onClick); return b; },
  setStatus: (el, cls, text, err) => { el.className = 'notice-status' + (cls ? ' ' + cls : ''); el.textContent = (text || '') + (err ? ' [' + (err.engineMessage || err.message) + ']' : ''); },
  askConfirm: async (text, opts) => { asked.push({text, yes: opts && opts.yes}); return true; },
  openResultOnHome: (path) => opened.push(path),
  state: {dataEpoch: 1},
  setTimeout: (fn, ms) => { live.set(++nextTimer, fn); delays.push(ms); return nextTimer; }, clearTimeout: (id) => { live.delete(id); },
  apiGet: async (url) => {
    gets.push(url);
    if (url === '/api/seminar/materials') return JSON.parse(JSON.stringify(materials));
    if (url.startsWith('/api/seminar/ready')) return ready;
    if (getFails) throw new Error('offline');
    if (current && url === '/api/seminar/' + current.seminar) return JSON.parse(JSON.stringify(current));
    const err = new Error('gone'); err.status = 404; throw err;
  },
  apiPost: async (url, body) => { posts.push({url, body: JSON.parse(JSON.stringify(body))}); if (url === '/api/seminar') return {seminar: 'a'.repeat(32), state: 'running'}; return {state: 'cancelled'}; },
});
vm.runInContext(fs.readFileSync(__SEMINAR__, 'utf8'), ctx);
const S = ctx.window.ROSeminar, st = ctx.state;
const out = {};
const turn = (round, role, label, text, extra) => Object.assign({round, role, label, text, cost_usd: 0.1}, extra || {});
const ID = 'a'.repeat(32);
const view = () => host;
const host = ctx.mk('section');
const fire = async () => { const last = Array.from(live.keys()).pop(); if (last === undefined) return; const fn = live.get(last); live.delete(last); await fn(); await flush(); };
const buttons = () => walk(host).filter((e) => e.tag === 'button');
const named = (label) => buttons().find((b) => b.textContent === label);

// 1. Claude Code is not logged in: the server's sentence is shown and the start button is off.
ready = {ready: false, problem: 'not_logged_in', message: 'Claude Code 还没有登录。请先在终端运行 claude auth login 登录 Claude Code。'};
await S.load(host); await flush();
out.notReady = {text: texts(host).filter((x) => x.includes('claude auth login')), disabled: named('开始研讨').disabled};
out.explanation = texts(host).filter((x) => x.includes('主持人') && x.includes('9'));
out.groups = texts(host).filter((x) => ['研究问题与计划', '笔记', '报告', '正文'].includes(x));
out.materialLabel = texts(host).filter((x) => x.startsWith('材料'));

// 2. Logged in now (the section is shown again): nothing is asked or sent for an empty form.
ready = {ready: true, problem: null, message: ''};
await S.load(host); await flush();
const area = walk(host).find((e) => e.tag === 'textarea'), boxes = () => walk(host).filter((e) => e.tag === 'input');
const status = () => walk(host).find((e) => /notice-status/.test(e.className) && e._text && /先写下|请至少|正在开始/.test(e._text));
out.readyEnabled = named('开始研讨').disabled === false;
await named('开始研讨').fire('click');
out.noQuestion = {status: status() && status()._text, posts: posts.length, asked: asked.length};
area.value = '这个识别策略可信吗？'; await area.fire('input');
await named('开始研讨').fire('click');
out.noMaterial = {status: status() && status()._text, posts: posts.length, asked: asked.length};

// 3. A file chosen: the first start asks, once, and sends the question and the paths in the list's order.
const referee = walk(host).filter((e) => e.tag === 'fieldset')[1];
const controls = walk(referee);
const provider = controls.find((e) => e.tag === 'select');
provider.value = 'codex'; await provider.fire('change'); await flush();
const name = controls.filter((e) => e.tag === 'input')[1], brief = controls.find((e) => e.tag === 'textarea');
name.value = 'Replication reviewer'; await name.fire('input');
brief.value = 'Check measurement stability'; await brief.fire('input');
const picks = boxes(); picks[2].checked = true; await picks[2].fire('change'); picks[1].checked = true; await picks[1].fire('change');
out.count = texts(host).filter((x) => x.startsWith('材料'));
await named('开始研讨').fire('click'); await flush();
out.firstAsk = {n: asked.length, yes: asked[0] && asked[0].yes, text: asked[0] && asked[0].text, stored: Object.values(store)[0], post: posts[0]};
out.polledAfterStart = live.size;

// 4. Round 1 half in: the four slots, the speakers' words as text, the others still speaking, 停止 offered.
current = {seminar: ID, state: 'running', question: '这个识别策略可信吗？', model: 'claude-sonnet-5-5', notices: [], turns: [
  turn(1, 'discussant', '讨论人', '<b>bold</b> & <script>x</script>'), turn(1, 'referee', '审稿人', '', {absent: true})]};
await fire();
out.running = {texts: texts(host), stop: named('停止') && !named('停止').classList.contains('hidden'), start: named('开始研讨').disabled,
  raw: walk(host).filter((e) => e._text === '<b>bold</b> & <script>x</script>').length, delay: delays[delays.length - 1]};

// 5. Done: the summary first, then the rounds, the report link opens the report; the asking ends.
current = {seminar: ID, state: 'done', question: 'q', model: 'm', notices: ['one file was cut'], error: null, cost_usd: 1, report: {path: 'research/results/s.md', title: '研讨会：q'}, report_error: null, turns: [
  turn(1, 'discussant', '讨论人', 'D1'), turn(1, 'referee', '审稿人', 'R1'), turn(1, 'methodologist', '方法论专家', 'M1'), turn(1, 'skeptic', '唱反调者', 'S1'),
  turn(2, 'discussant', '讨论人', 'D2'), turn(2, 'referee', '审稿人', '', {absent: true}), turn(2, 'methodologist', '方法论专家', 'M2'), turn(2, 'skeptic', '唱反调者', 'S2'),
  turn(3, 'moderator', '主持人', 'SUMMARY')]};
await fire();
const all = texts(host);
out.done = {order: all.filter((x) => ['主持人总结', '第一轮', '第二轮', 'SUMMARY', 'D1', 'D2'].includes(x)), absent: all.filter((x) => x.includes('没有发言')),
  notice: all.includes('one file was cut'), pending: live.size, startEnabled: named('开始研讨').disabled === false,
  stopHidden: named('停止').classList.contains('hidden')};
await named('打开报告').fire('click');
out.done.opened = opened.slice();

// 6. A second start asks nothing again; a report that could not be saved says so and why.
await named('开始研讨').fire('click'); await flush();
out.second = {asked: asked.length, posts: posts.filter((p) => p.url === '/api/seminar').length};
current = Object.assign({}, current, {report: null, report_error: 'the project is read-only'});
await fire();
out.unsaved = {text: texts(host).filter((x) => x.includes('报告没能保存')), link: !!named('打开报告')};

// 7. Failed (no report): its sentence; the turns so far stay.
await named('开始研讨').fire('click'); await flush();
current = {seminar: ID, state: 'failed', question: 'q', model: 'm', notices: [], error: 'moderator_failed', cost_usd: 0, report: null, report_error: null, turns: [turn(1, 'discussant', '讨论人', 'D1')]};
await fire();
out.failed = {text: texts(host).filter((x) => x.includes('主持人两次')), kept: texts(host).includes('D1'), link: !!named('打开报告')};

// 8. Stopped: 停止 asks nothing, posts the cancel and shows the stopped line with what was said.
await named('开始研讨').fire('click'); await flush();
current = {seminar: ID, state: 'running', question: 'q', model: 'm', notices: [], turns: [turn(1, 'discussant', '讨论人', 'D1')]};
await fire();
const askedBefore = asked.length;
current = {seminar: ID, state: 'cancelled', question: 'q', model: 'm', notices: [], error: null, cost_usd: 0.1, report: null, report_error: null, turns: [turn(1, 'discussant', '讨论人', 'D1')]};
await named('停止').fire('click'); await flush();
out.cancelled = {post: posts[posts.length - 1], askedMore: asked.length - askedBefore, text: texts(host).filter((x) => x.includes('已停止，没有存报告')), kept: texts(host).includes('D1'), pending: live.size};

// 9. The asking backs off while the engine does not answer, says so from the third failure, starts over on an answer.
await named('开始研讨').fire('click'); await flush();
current = {seminar: ID, state: 'running', question: 'q', model: 'm', notices: [], turns: []};
getFails = true; delays.length = 0;
await fire(); await fire(); await fire(); await fire(); await fire();
out.backoff = {delays: delays.slice(), message: texts(host).filter((x) => x.includes('暂时连不上'))};
getFails = false; await fire();
out.backoff.after = texts(host).filter((x) => x.includes('暂时连不上')).length;

// 10. A project switch: the page asks no more for the seminar it showed, and shows no seminar of the other project.
const before = gets.length;
st.dataEpoch += 1; host.replaceChildren();
await fire();
out.switched = {asked: gets.length - before};
materials.latest = null;
await S.load(host); await flush();
out.switched.fresh = {question: walk(host).find((e) => e.tag === 'textarea').value, run: texts(host).some((x) => x === '主持人总结' || x === '第一轮')};

// 11. Coming back: the section shown again finds `latest` and shows that seminar.
current = {seminar: ID, state: 'done', question: 'old one', model: 'm', notices: [], error: null, cost_usd: 0, report: {path: 'research/results/o.md', title: 't'}, report_error: null, turns: [turn(3, 'moderator', '主持人', 'OLD SUMMARY')]};
materials.latest = ID;
st.dataEpoch += 1; host.replaceChildren();
await S.load(host); await flush();
out.reattach = {summary: texts(host).includes('OLD SUMMARY'), question: texts(host).filter((x) => x.includes('old one'))};
console.log(JSON.stringify(out));
"""


@pytest.fixture(scope="module")
def page() -> dict:
    script = "(async () => {\n" + _DRIVER.replace("__SEMINAR__", json.dumps(str(SEMINAR_JS))) + "\n})().catch((e) => { console.log(JSON.stringify({error: String(e && e.stack || e)})); });"
    out = json.loads(subprocess.run([NODE, "-"], input=script, capture_output=True, text=True, check=True, timeout=90).stdout)
    assert "error" not in out, out.get("error")
    return out


@needs_node
def test_a_claude_code_that_is_not_logged_in_shows_the_servers_sentence_and_turns_the_start_button_off(page):
    assert page["notReady"] == {"text": ["Claude Code 还没有登录。请先在终端运行 claude auth login 登录 Claude Code。"], "disabled": True}
    assert len(page["explanation"]) == 1                                  # the one line that stays at the top
    assert page["groups"] == ["研究问题与计划", "笔记", "报告", "正文"]
    assert page["materialLabel"] == ["材料（已选 0，最多 12）"]


@needs_node
def test_a_start_without_a_question_or_a_file_is_refused_in_place_and_sends_nothing(page):
    assert page["readyEnabled"] is True
    assert page["noQuestion"] == {"status": "先写下你的问题。", "posts": 0, "asked": 0}
    assert page["noMaterial"] == {"status": "请至少选一份材料。", "posts": 0, "asked": 0}


@needs_node
def test_the_first_start_asks_in_the_page_once_and_sends_the_files_in_the_lists_order(page):
    assert page["count"] == ["材料（已选 2，最多 12）"]
    ask = page["firstAsk"]
    assert ask["n"] == 1 and ask["yes"] == "开始研讨" and "2 个文件" in ask["text"] and "Anthropic" in ask["text"] and ask["stored"] == "1"
    assert "OpenAI" in ask["text"] and ask["post"]["url"] == "/api/seminar"
    body = ask["post"]["body"]
    assert body["question"] == "这个识别策略可信吗？" and body["paths"] == ["research/notes/a.md", "research/results/r.md"]
    assert body["panel"]["referee"] == {"runner": "codex", "model": "gpt-example", "label": "Replication reviewer",
                                        "definition": "Check measurement stability"}
    assert body["panel"]["moderator"]["runner"] == "claude-code"
    assert page["polledAfterStart"] == 1                                    # the asking for the seminar's turns has begun
    assert page["second"] == {"asked": 1, "posts": 2}                       # a second start in the same browser asks nothing


@needs_node
def test_the_roles_words_go_into_their_slots_as_text_and_the_others_still_speak(page):
    run = page["running"]
    assert run["raw"] == 1                                                  # the markup-looking words are one text node, as written
    assert run["texts"].count("正在发言…") == 2                            # round 1: two roles not in yet; round 2 and the summary are not drawn yet
    assert any("审稿人没有发言" in x for x in run["texts"]) and "第一轮" in run["texts"] and "第二轮" not in run["texts"]
    assert run["stop"] is True and run["start"] is True and run["delay"] == 2500


@needs_node
def test_a_finished_seminar_shows_its_summary_first_then_the_rounds_and_a_link_to_the_report(page):
    done = page["done"]
    assert done["order"] == ["主持人总结", "SUMMARY", "第一轮", "D1", "第二轮", "D2"]
    assert len(done["absent"]) == 1 and done["notice"] is True
    assert done["pending"] == 0 and done["startEnabled"] is True and done["stopHidden"] is True   # the asking ended
    assert done["opened"] == ["research/results/s.md"]


@needs_node
def test_a_report_that_could_not_be_saved_says_why_and_offers_no_link(page):
    assert page["unsaved"]["text"] == ["报告没能保存：the project is read-only"] and page["unsaved"]["link"] is False


@needs_node
def test_a_failed_seminar_says_what_happened_and_keeps_what_was_said(page):
    assert len(page["failed"]["text"]) == 1 and page["failed"]["kept"] is True and page["failed"]["link"] is False


@needs_node
def test_stopping_asks_nothing_posts_the_cancel_and_keeps_what_was_said(page):
    c = page["cancelled"]
    assert c["post"] == {"url": "/api/seminar/" + "a" * 32 + "/cancel", "body": {}} and c["askedMore"] == 0
    assert c["text"] == ["已停止，没有存报告。已有的发言留在下面。"] and c["kept"] is True and c["pending"] == 0


@needs_node
def test_the_asking_backs_off_on_failures_says_so_from_the_third_and_starts_over_on_an_answer(page):
    b = page["backoff"]
    assert b["delays"] == [2500, 5000, 10000, 20000, 30000]
    assert b["message"] == ["暂时连不上 Research OS，正在重试。"] and b["after"] == 0


@needs_node
def test_a_project_switch_ends_the_asking_and_the_page_starts_empty_for_the_next_project(page):
    assert page["switched"]["asked"] == 0
    assert page["switched"]["fresh"] == {"question": "", "run": False}


@needs_node
def test_the_section_shown_again_finds_the_latest_seminar_and_shows_it(page):
    assert page["reattach"]["summary"] is True and page["reattach"]["question"] == ["问题：old one"]
