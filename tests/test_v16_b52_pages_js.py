"""Research OS V16, task B5-2 (DESIGN.md 21.8, the last two bullets, and the two carried items of 21.4), the pages under node, in
both languages: every disclosure has 12.13's chevron; every panel that covers the page has the one scrim and a panel opened from
another panel has 返回 (a node page opened from a panel gives the panel back); the route map fits all its cards the first time a
project's map is opened and says how many are out of the view; Chinese text is never set smaller than 12 px; the folded plan
shows its first paragraph whole; a task's opened process files fold after the first few like the other groups. Every test
names its scenario."""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from test_v10_desk_panel import A16, _case
from test_v10_desk_panel import _run as run_desk
from test_v10_fix_map import _MAP_DOM, _desk
from test_v9_language import APP_HTML, WEBAPP, _app_block, _app_function, _i18n_source, _node, needs_node
from test_v16_provenance_js import _run as node_run
from test_workspace_js import DOM, _OUTPUTS, run

pytestmark = needs_node     # every scenario here runs the page scripts under node

LANGS = ["zh", "en"]
SCRIPTS = ("app.html", "node.js", "desk.js", "team.js", "workspace.js", "canvas.js", "routemap.js")


def _w(lang: str):
    return lambda zh, en: en if lang == "en" else zh


def _source(name: str) -> str:
    return (WEBAPP / name).read_text(encoding="utf-8")


# -- Chinese text is never smaller than 12 px -------------------------------------------------------------------------------

#: A size in `em` or per cent is a fraction of the text around it, so it is read only where it is listed: these two are inline code set
#: at 0.85 of the text it sits in (the markdown preview's, 0.9rem and more; the stopped note's, 1rem).
_RELATIVE_SIZES_OK = {".ws-preview code": "inline code in the preview, 0.85 of text of at least 0.9rem",
                      ".stopped-note code": "inline code in a note of 1rem text",
                      # 22.12 B and B1: the paper's own text in the editor's page, sized as LaTeX sizes it, relative to its
                      # 1rem body; none below 0.75 of it (12 px)
                      ".latex-tt": "\\texttt in the page, 0.9 of the 1rem body",
                      ".latex-s-small": "{\\small …} in the page, 0.9 of the body",
                      ".latex-s-large": "{\\large …} in the page", ".latex-s-larger": "{\\Large …} in the page",
                      ".latex-editor .cm-content.latex-word .cm-line.latex-abstract-line": "an abstract's lines, 0.94 of the body",
                      ".latex-note-mark": "a footnote's number, 0.75 of the body",
                      ".latex-editor .cm-content.latex-word .cm-line.latex-figure-line": "a figure's caption line, 0.9 of the body",
                      ".latex-sup": "\\textsuperscript, 0.75 of the body", ".latex-sub": "\\textsubscript, 0.75 of the body"}


def _styles() -> dict[str, str]:
    html = _source("app.html")
    return {"app.html": "\n".join(re.findall(r"<style[^>]*>(.*?)</style>", html, re.S)), "workspace.css": _source("workspace.css")}


#: What the `font` shorthand may hold before the size: style, weight (the keywords and the bare numbers 1 to 1000), variant and stretch.
_FONT_BEFORE_SIZE = re.compile(r"normal|italic|oblique(?:\s+[\d.]+deg)?|small-caps|bold|bolder|lighter|(?:ultra|extra|semi)-(?:condensed|expanded)|condensed|expanded"
                               r"|[1-9]\d{0,2}|1000", re.I)


def _split_tokens(text: str) -> list[str]:
    """`text` cut at the spaces that are outside parentheses (`clamp(9px, 1vw, 11px)` is one token)."""
    tokens, depth, current = [], 0, ""
    for ch in text.strip():
        depth += {"(": 1, ")": -1}.get(ch, 0)
        if ch.isspace() and depth == 0:
            if current:
                tokens.append(current)
            current = ""
        else:
            current += ch
    return tokens + ([current] if current else [])


def _sizes_of(body: str) -> list[tuple[str, str]]:
    """(the declaration, the size it sets) for every `font-size` and every `font` shorthand of a rule's body. In the shorthand the size is the first
    token that is not a style, weight, variant or stretch -- a numeric weight (`600 11px/1.4`) is not mistaken for it --, cut at the `/` of the line height."""
    found = [(m.group(0).strip(), m.group(1).strip()) for m in re.finditer(r"(?<![\w-])font-size\s*:\s*([^;}]+)", body, re.I)]
    for m in re.finditer(r"(?<![\w-])font\s*:\s*([^;}]+)", body, re.I):
        for token in _split_tokens(m.group(1)):
            if _FONT_BEFORE_SIZE.fullmatch(token):
                continue
            found.append((m.group(0).strip(), token if "(" in token else token.split("/")[0]))
            break
    return found


def _too_small(name: str, selector: str, declaration: str, size: str) -> list[tuple[str, ...]]:
    """What is wrong with one size, as a list of findings (empty when it is fine). Only a plain size in rem, px or pt is read by value -- in any case
    (`0.7REM`); em and per cent only on the rules listed in `_RELATIVE_SIZES_OK`; `inherit`, `initial`, `unset` and `revert` say nothing about a
    size; a keyword (`x-small`, `smaller`) and a function (`calc`, `var`, `clamp`, `min`, `max`) cannot be read, so they fail until a size is written."""
    plain = re.fullmatch(r"([\d.]+)(rem|px|pt|em|%)", size.lower())
    if not plain:
        return [] if size.lower() in ("inherit", "initial", "unset", "revert") else [(name, selector, declaration, "not a plain size")]
    value, unit = float(plain.group(1)), plain.group(2)
    if unit in ("em", "%"):
        return [] if selector in _RELATIVE_SIZES_OK else [(name, selector, declaration, "relative size not listed")]
    return [(name, selector, declaration)] if value * {"rem": 16, "pt": 4 / 3, "px": 1}[unit] < 12 else []


def _sizes_under_twelve_pixels(css_by_name: dict[str, str]) -> list[tuple[str, ...]]:
    found: list[tuple[str, ...]] = []
    for name, css in css_by_name.items():
        css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
        for rule in re.finditer(r"([^{}]+)\{([^{}]*)\}", css):
            selector = rule.group(1).strip()
            for declaration, size in _sizes_of(rule.group(2)):
                found += _too_small(name, selector, declaration, size)
    return found


def test_no_style_sets_text_smaller_than_twelve_pixels():
    """21.8: Chinese text in the interface is never smaller than 12 px, which is 0.75rem at the browser's 16 px root. Every
    `font-size` and `font` of the page's style block and of workspace.css is read (rem, px and pt by value, in any case; em and per
    cent only on the two inline-code rules listed above; a keyword or a calc, var, clamp, min or max fails, since it cannot be read), and
    the sizes the scripts set on the canvas for measuring text agree with them. The reader is shown a size it must catch."""
    caught = {
        "font: 600 11px/1.4 sans-serif": 1, "font: italic 600 11px sans-serif": 1, "font: bold 0.7rem sans": 1, "font-size: x-small": 1, "font-size: smaller": 1,
        "font-size: calc(0.7rem)": 1, "font-size: var(--tiny)": 1, "font-size: clamp(9px,1vw,11px)": 1, "font-size: 0.7REM": 1, "font: 600 clamp(9px, 1vw, 11px)/1.4 serif": 1,
        "font-size: 0.7rem": 1, "font-size: 11px": 1, "font-size: 8pt": 1, "font-size: 70%": 1,
        "font-size: 0.75rem": 0, "font-size: 12PX": 0, "font: 600 12px/1.4 sans-serif": 0, "font: .8rem/1.7 sans-serif": 0, "font-size: inherit": 0, "font: inherit": 0,
    }
    for text, count in caught.items():
        assert len(_sizes_under_twelve_pixels({"probe": ".x { " + text + "; }"})) == count, text
    assert _sizes_under_twelve_pixels(_styles()) == []
    # nothing sets a size from a script (a style attribute, style.fontSize, an SVG font-size)
    for name in SCRIPTS:
        text = _source(name)
        scripts = text if name != "app.html" else "\n".join(re.findall(r"<script>(.*?)</script>", text, re.S))
        assert not re.search(r"fontSize|font-size|style=\\?[\"'][^\"']*font", scripts), name
    markup = re.sub(r"<script>.*?</script>|<style[^>]*>.*?</style>", "", _source("app.html"), flags=re.S)
    assert not re.search(r'style\s*=\s*"[^"]*font', markup)             # nor an inline style in the markup
    # the canvas fits text into its cards by measuring it with the size the stylesheet gives it
    canvas = _source("canvas.js")
    assert re.findall(r'"(\d+)px " \+ fontStack\("--font-(?:sans|mono)"\)', canvas) == ["12", "13", "12"]


# -- one scale of font sizes, and a ratchet (task V18, DESIGN.md 21.8 amended) ---------------------------------------------------------

#: The one scale, in rem, as literal values (never `var()`: the test above reads a size by value). Every `font-size` and `font` of the
#: page's style block and of workspace.css that is in rem is on it, or is listed in the allowance below. em, px, `inherit` are outside it.
_TYPE_SCALE = (0.75, 0.8, 0.85, 0.9, 1.0, 1.1, 1.3, 1.5)

#: The rem sizes that were off the scale when the scale was written, file by file, with how many declarations set each. The numbers only
#: ever go DOWN: a task that moves sizes onto the scale lowers them here (and deletes an entry that reaches 0) in the same change; when the
#: allowance is empty it is deleted and the scale alone holds. The existing rule (21.8: nothing under 12 px, 0.75rem) has no list of its own
#: to keep -- these are all 0.75rem or more -- so no value is here for it.
_OFF_SCALE_ALLOWED = {
    "app.html": {0.76: 26, 0.78: 37, 0.82: 26, 0.83: 1, 0.84: 28, 0.86: 26, 0.88: 12, 0.92: 3, 0.95: 5, 0.98: 2, 1.02: 1, 1.08: 1,
                 1.15: 2, 1.35: 1, 1.4: 1, 1.45: 1},
    "workspace.css": {0.76: 25, 0.78: 7, 0.82: 5, 0.84: 10, 0.86: 6, 0.92: 1, 0.95: 5, 1.12: 1, 1.55: 2, 1.65: 2},
}


def _rem_sizes(css_by_name: dict[str, str]) -> dict[str, dict[float, int]]:
    """For each stylesheet, how many declarations (`font-size` and the `font` shorthand, read as `_sizes_of` reads them) set each size in rem."""
    found: dict[str, dict[float, int]] = {}
    for name, css in css_by_name.items():
        counts = found.setdefault(name, {})
        for rule in re.finditer(r"([^{}]+)\{([^{}]*)\}", re.sub(r"/\*.*?\*/", "", css, flags=re.S)):
            for _declaration, size in _sizes_of(rule.group(2)):
                rem = re.fullmatch(r"([\d.]+)rem", size.lower())
                if rem:
                    counts[float(rem.group(1))] = counts.get(float(rem.group(1)), 0) + 1
    return found


def _type_scale_problems(found: dict[str, dict[float, int]], allowed: dict[str, dict[float, int]]) -> list[str]:
    scale = " \u00b7 ".join(f"{v:g}" for v in _TYPE_SCALE)
    problems = [f"{name}: {v:g}rem is in the allowance but is on the scale -- delete the entry" for name, sizes in allowed.items() for v in sizes if v in _TYPE_SCALE]
    for name, counts in found.items():
        for value, n in sorted(counts.items()):
            if value in _TYPE_SCALE:
                continue
            if value not in allowed.get(name, {}):
                problems.append(f"{name}: {value:g}rem is not on the type scale ({scale} rem, DESIGN.md 21.8): use the nearest step, "
                                f"a new off-scale size is not allowed")
            elif n > allowed[name][value]:
                problems.append(f"{name}: {value:g}rem is set {n} times, the allowance says {allowed[name][value]}: sizes may leave the allowance, never grow")
        for value, was in sorted(allowed.get(name, {}).items()):
            now = counts.get(value, 0)
            if value not in _TYPE_SCALE and now < was:
                problems.append(f"{name}: {value:g}rem is now set {now} times, the allowance says {was}: LOWER the number in _OFF_SCALE_ALLOWED to {now}"
                                + (" (delete the entry)" if not now else ""))
    return problems


def test_font_sizes_in_rem_are_on_the_one_scale_or_in_a_shrinking_allowance():
    """DESIGN.md 21.8 (amended, task V18): the scale is 0.75 0.8 0.85 0.9 1 1.1 1.3 1.5 rem. The page's own sizes still off it are counted in
    `_OFF_SCALE_ALLOWED`; a new off-scale size fails, a count that grows fails, and a count that has dropped fails until the allowance is
    lowered to it, so the allowance only shrinks. The ratchet is shown a size it must catch."""
    assert _type_scale_problems(_rem_sizes(_styles()), _OFF_SCALE_ALLOWED) == []
    design = (Path(__file__).resolve().parent.parent / "DESIGN.md").read_text(encoding="utf-8")
    assert " \u00b7 ".join(f"{v:g}" for v in _TYPE_SCALE) in design         # the scale in DESIGN.md is the scale tested here
    base = ".a { font-size: 0.8rem; font: 600 1.5rem/1.4 serif; font-size: 0.9em; font-size: 13px; font-size: inherit; } .b { font-size: .82rem; } .c { font: .82rem/1.4 sans; }"
    for extra, expect in {                                                     # the allowance below is {0.82: 2}, as `base` sets it twice
        "": [],
        " .d { font-size: 0.81rem; }": ["x.css: 0.81rem is not on the type scale (0.75 \u00b7 0.8 \u00b7 0.85 \u00b7 0.9 \u00b7 1 \u00b7 1.1 \u00b7 1.3 \u00b7 1.5 rem"],
        " .d { font-size: 0.81REM; }": ["x.css: 0.81rem is not on the type scale"],
        " .d { font-size: .82rem; }": ["x.css: 0.82rem is set 3 times, the allowance says 2"],
        " .d { font-size: 0.85rem; font-size: 1.2em; font-size: 14px; }": [],
    }.items():
        found = _type_scale_problems(_rem_sizes({"x.css": base + extra}), {"x.css": {0.82: 2}})
        assert len(found) == len(expect) and all(p.startswith(e) for p, e in zip(found, expect)), (extra, found)
    one_gone = _type_scale_problems(_rem_sizes({"x.css": base.replace(" .c { font: .82rem/1.4 sans; }", "")}), {"x.css": {0.82: 2}})
    assert len(one_gone) == 1 and one_gone[0].endswith("LOWER the number in _OFF_SCALE_ALLOWED to 1")
    assert _type_scale_problems(_rem_sizes({"x.css": ".a { font-size: 0.8rem; }"}), {"x.css": {0.82: 2}})[0].endswith("to 0 (delete the entry)")
    assert "delete the entry" in _type_scale_problems({}, {"x.css": {0.8: 1}})[0]       # an on-scale value has no place in the allowance


# -- 研究问题与计划: the first paragraph, whole -----------------------------------------------------------------------------

_PLAN = r"""
const PLAN = %(plan)s;
listed.documents = [{ path: 'research/overview.md', kind: 'overview', title: 'Plan', excerpt: '' }];
docs['research/overview.md'] = { path: 'research/overview.md', kind: 'overview', title: 'Plan', content: PLAN, revision: 'doc-1' };
await window.ROWorkspace.load(root); await sleepTick(); await sleepTick();
const lead = byClass('ws-plan-lead');
console.log(JSON.stringify({ words: lead.children.map((c) => c.tagName + ':' + c.textContent), title: byClass('ws-plan-title').textContent, text: lead.textContent }));
"""

LONG = ("第一条：Sword 因子在全样本里是否仍有显著的 Alpha，这一条写得很长，需要把样本、频率、成本假设和检验方式都交代清楚，"
        "否则读的人会以为只做了一个简单的回归；第二句补充了样本外的做法。")
CASES = {
    "bullets": ("# 研究问题与计划\n\n- " + LONG + "\n  接着写完这一条的最后一句。\n- 第二条不该出现。\n- 第三条也不该出现。\n\n正文第二段不该出现。",
                ["UL:" + LONG, "P:接着写完这一条的最后一句。"]),
    "lead_in": ("# 计划\n\n研究约束：\n- 约束一：只用公开数据，所有结果都要能复算。\n- 约束二不该出现。\n", ["P:研究约束：", "UL:约束一：只用公开数据，所有结果都要能复算。"]),
    "lead_in_apart": ("# 计划\n\n研究约束：\n\n- 约束一：只用公开数据。\n  第二行仍是约束一。\n- 约束二不该出现。\n", ["P:研究约束：", "UL:约束一：只用公开数据。", "P:第二行仍是约束一。"]),
    "paragraph": ("# 计划\n\n第一行写问题。\n第二行写方法。\n第三行写数据。\n\n第二段不该出现。\n", ["P:第一行写问题。", "P:第二行写方法。", "P:第三行写数据。"]),
    "text_then_list": ("# 计划\n\n先回答一个问题。\n- 列表项不该出现。\n", ["P:先回答一个问题。"]),
    "nested": ("# 计划\n\n- 第一条\n  - 它的子条目\n  - 另一个子条目\n- 第二条不该出现\n", ["UL:第一条它的子条目另一个子条目"]),
}


@pytest.mark.parametrize("lang", LANGS)
@pytest.mark.parametrize("case", sorted(CASES))
def test_the_folded_plan_shows_its_first_paragraph_whole_and_never_cuts_a_sentence(case, lang):
    """21.4: the fold shows the first paragraph -- the first item of a list that opens the plan with the lines that go on with it
    (its deeper items too), a lead-in that ends with a colon with the first item under it (also when a blank line comes between),
    a paragraph with all its lines, text that leads into a list without a colon alone -- and not a word of the second; whatever it
    shows is whole."""
    plan, expected = CASES[case]
    out = run(_PLAN % {"plan": json.dumps(plan)}, lang=lang)
    assert [w.split(":", 1)[0] + ":" + w.split(":", 1)[1].strip() for w in out["words"]] == expected
    assert "不该出现" not in out["text"] and out["title"] == _w(lang)("研究问题与计划", "Research question and plan")


def test_the_plan_is_not_clipped_by_the_stylesheet_either():
    """The fold used to be a box of eleven rem with its overflow hidden, which cut a long paragraph in the middle of a sentence."""
    rule = re.search(r"\.ws-plan-lead \{([^}]*)\}", _source("workspace.css")).group(1)
    assert "max-height" not in rule and "overflow: hidden" not in rule and "-webkit-line-clamp" not in rule


# -- 任务输出: a task that registered hundreds of files ------------------------------------------------------------------------

_MANY_FILES = r"""
listed.task_outputs.t1.entries = [].concat(
  Array.from({ length: 200 }, (_, i) => entry('work', 'work/20261025-openstock/p' + String(i).padStart(3, '0') + '.log', 'p' + i + '.log')),
  Array.from({ length: 30 }, (_, i) => entry('code', 'src/m' + String(i).padStart(2, '0') + '.py', 'm' + i + '.py')));
const shownIn = () => blockOf().all().filter((e) => e.classList.contains('ws-output')).map((li) => li.children[0].textContent);
const processFold = () => blockOf().all().find((e) => e.tagName === 'DETAILS');
const moreButtons = () => blockOf().all().filter((e) => e.tagName === 'BUTTON' && e.dataset.key && e.dataset.key.startsWith('output-more:'))
  .map((b) => [b.textContent, b.dataset.key, b.getAttribute('aria-label'), b.parentNode === processFold() ? 'in the fold' : 'in the block']);
const removes = () => blockOf().all().filter((e) => e.tagName === 'BUTTON' && e.dataset.key && e.dataset.key.startsWith('output-remove:')).length;
const count = () => ({ work: shownIn().filter((t) => t.endsWith('.log')).length, code: shownIn().filter((t) => t.endsWith('.py')).length });
await window.ROWorkspace.load(root); await sleepTick();
const out = { closed: { shown: count(), more: moreButtons() } };
const fold = processFold(); fold.open = true; await fold.emit('toggle');
out.opened = { shown: count(), more: moreButtons(), removes: removes() };
await find(%(more)s, blockOf()).click(); await sleepTick();
out.all = { shown: count(), more: moreButtons(), open: processFold().open, focus: document.activeElement && document.activeElement.dataset.key };
console.log(JSON.stringify(out));
"""


@pytest.mark.parametrize("lang", LANGS)
def test_a_task_with_hundreds_of_registered_files_lists_the_first_few_of_a_group_and_the_rest_under_n_more(lang):
    """项目首页, a task row with 200 process files and 30 code files registered: the process group is its count until opened (as
    before) and opened lists eight files with 「另外 192 个」, like the code group's eight with 「另外 22 个」; pressing the button of
    the process group lists all of them, the group stays open and the focus goes to the first file that was not shown."""
    w = _w(lang)
    more, code_more = w("另外 192 个", "192 more"), [w("另外 22 个", "22 more"), "output-more:t1:code", w("另外 22 个：代码", "22 more: Code"), "in the block"]
    out = run(_OUTPUTS + _MANY_FILES % {"more": json.dumps(more)}, lang=lang)
    work_more = [more, "output-more:t1:work", w("另外 192 个：过程文件", "192 more: Process files"), "in the fold"]
    assert out["closed"] == {"shown": {"work": 8, "code": 8}, "more": [code_more, work_more]}      # the shut fold already holds its first eight and its button
    assert out["opened"] == {"shown": {"work": 8, "code": 8}, "removes": 16,
                             "more": [code_more, work_more]}
    assert out["all"]["shown"] == {"work": 200, "code": 8} and out["all"]["open"] is True
    assert [m[1] for m in out["all"]["more"]] == ["output-more:t1:code"]
    assert out["all"]["focus"] == "output-open:t1:work/20261025-openstock/p008.log"


# -- every disclosure has the chevron --------------------------------------------------------------------------------------


def test_every_summary_the_scripts_make_carries_the_chevron_and_every_toggle_that_shows_more_in_place_has_it_too():
    """12.13, 21.8: a <details> has a `res-draft-summary` (which hides the browser's triangle) with the chevron in it; 文献 and the
    team pages are no exception. A button that shows or hides more of the same thing in place -- the 「详情」 of a refusal, 查看当时的内容,
    运行日志, 打开关系图 -- wears `has-chevron`, which the stylesheet draws the same shape with and turns while aria-expanded is true."""
    plain = []
    for name in SCRIPTS:
        source = _source(name)
        for match in re.finditer(r'(?:mk|el)\("summary"\s*,\s*([^,)]*)', source):
            around = source[match.start():match.start() + 420]
            if "res-draft-summary" in match.group(1) and "chevron" in around.lower():
                continue
            if name == "team.js" and "typeof chevronSummary" in source[match.start() - 80:match.start()]:
                continue                                        # summaryOf: plain words only where the page has no chevronSummary
            if name == "app.html" and "chevronSummary" in source[match.start() - 700:match.start()] and 'chevronIcon(), mk("span"' in around:
                continue                                        # chevronSummary itself
            plain.append((name, source[match.start():match.start() + 90]))
        if name == "app.html":
            assert "<details" not in re.sub(r"<script>.*?</script>|<style[^>]*>.*?</style>|<!--.*?-->", "", source, flags=re.S)    # no <details> in the markup
    assert plain == []
    # the toggles
    toggles = {"app.html": 2, "routemap.js": 1}
    for name, count in toggles.items():
        found = re.findall(r'err-detail-toggle[^"\']*', re.sub(r"<style[^>]*>.*?</style>", "", _source(name), flags=re.S))
        assert [f for f in found if "has-chevron" in f] and len([f for f in found if "has-chevron" in f]) >= count, name
    assert 'btn.classList.add("has-chevron")' in _source("team.js") and "ws-text-link has-chevron" in _source("workspace.js")
    assert '"btn btn-small has-chevron"' in _source("node.js")
    css = _styles()["app.html"]
    assert re.search(r"\.has-chevron::before \{[^}]*content: \"\"[^}]*transform: rotate\(45deg\)", css)
    assert re.search(r"\.has-chevron\[aria-expanded=\"true\"\]::before \{ transform: rotate\(135deg\); \}", css)
    assert "details[open] > .res-draft-summary .res-chevron { transform: rotate(90deg); }" in css


def _script_text(name: str) -> str:
    """The code of a served script, or of the script blocks of the page; a trailing `// comment` taken out so a quote in it opens nothing."""
    text = _source(name)
    if name == "app.html":
        text = "\n".join(re.findall(r"<script>(.*?)</script>", text, re.S))
    return re.sub(r"[ \t]//[ \t].*$", "", text, flags=re.M)


def _calls(source: str, names=("mkButton", "button")):
    """(offset, text) of every call of one of `names`, from its name to the parenthesis that closes it, quoted strings read as strings."""
    for match in re.finditer(r"(?<![\w.$])(?:" + "|".join(names) + r")\(", source):
        i, depth, quote = match.end(), 1, None
        while i < len(source) and depth:
            c = source[i]
            if quote:
                if c == "\\":
                    i += 1
                elif c == quote:
                    quote = None
            elif c in "\"'`":
                quote = c
            elif c == "(":
                depth += 1
            elif c == ")":
                depth -= 1
            i += 1
        yield match.start(), source[match.start():i]


def _toggles_without_the_chevron(source: str) -> list[str]:
    """A button that hides what it shows -- its words or its handler say 收起 -- is a disclosure: it wears `has-chevron` and keeps
    `aria-expanded` (in its call or in the statements that follow it)."""
    bad = []
    for start, call in _calls(source):
        if "收起" not in call:
            continue
        around = call + source[start + len(call):start + len(call) + 400]
        if "has-chevron" not in around or "aria-expanded" not in around:
            bad.append(call[:110])
    return bad


def test_every_button_that_shows_more_in_place_and_hides_it_again_wears_the_chevron_and_says_whether_it_is_open():
    """21.8: 「另有 n 份文稿没有找到引用 / 收起」 on 文献's 引用核对, 「显示其余 n 行 / 收起」 under a diff and 「显示全部 n 条 / 收起」 under the
    links of a node page were underlined words and plain buttons beside the chevron rows. A button whose words flip to 收起 is found
    in the scripts by its call and must have `has-chevron` and `aria-expanded`; the scan itself is shown to see a plain one. A one-way
    step that only brings the next files (「另外 n 个」, 显示更多) is a step of a list, not a disclosure, and is not read."""
    assert _toggles_without_the_chevron('x.appendChild(mkButton(all ? t("收起") : t("显示全部 {n} 条"), "btn btn-small", () => render(!all)));') == [
        'mkButton(all ? t("收起") : t("显示全部 {n} 条"), "btn btn-small", () => render(!all))']
    assert _toggles_without_the_chevron('const b = mkButton(open ? "收起" : "x", "a has-chevron", f);\nb.setAttribute("aria-expanded", String(open));') == []
    assert len(_toggles_without_the_chevron('const b = mkButton(open ? "收起" : "x", "a has-chevron", f);')) == 1   # the chevron without aria-expanded is not enough
    plain = {name: _toggles_without_the_chevron(_script_text(name)) for name in SCRIPTS}
    assert {name: found for name, found in plain.items() if found} == {}
    seen = sum(1 for name in SCRIPTS for _start, call in _calls(_script_text(name)) if "收起" in call)
    assert seen >= 5          # the diff, the links, 打开关系图, 查看当时的内容, 文献's list: the scan reads them


@needs_node
def test_a_literature_draft_and_the_reader_sources_open_with_the_chevron_not_the_browsers_triangle():
    """文献: a draft's summary (its file, its counts) is a `res-draft-summary` whose first child is the chevron, and so is the
    summary of 项目中的文献文件."""
    out = _node("global.window = {};\n" + DOM + """
global.mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
global.litState = { open: new Set() }; global.litDraftCountText = () => "2 citations"; global.renderLitCitation = () => document.createElement("div");
global.renderBlockingError = () => {};
""" + _app_function("function chevronSummary(") + "\n" + _app_function("function renderLitDraft(") + """
const box = renderLitDraft({ file: "paper.tex", readable: true, counts: {}, citations: [] });
const head = box.children[0], sources = chevronSummary("项目中的文献文件");
const shape = (s) => ({ tag: s.tagName, cls: s.className, first: s.children[0].className, words: s.textContent });
process.stdout.write(JSON.stringify({ draft: shape(head), sources: shape(sources), details: box.tagName }));
""")
    assert out["draft"] == {"tag": "SUMMARY", "cls": "res-draft-summary lit-draft-head", "first": "res-chevron", "words": "paper.tex2 citations"}
    assert out["sources"] == {"tag": "SUMMARY", "cls": "res-draft-summary", "first": "res-chevron", "words": "项目中的文献文件"} and out["details"] == "DETAILS"


# -- the scrim, and 返回 --------------------------------------------------------------------------------------------------


@needs_node
def test_an_attempts_panel_opened_from_another_page_covers_the_page_with_the_scrim_and_on_the_desk_leaves_the_map_live():
    """14.3 keeps the desk's map live beside an attempt's panel (no scrim there); the same panel opened from 项目首页 covers the page
    like every other panel does, so it has the scrim."""
    desk = run_desk(_case("single"), "await window.RODesk.openAttempt(" + json.dumps(A16) + ");")
    assert desk["subject"] == A16 and desk["backdrop"] == "hidden"
    home = run_desk(_case("single"), "global.currentView = 'workspace'; await window.RODesk.openAttempt(" + json.dumps(A16) + ");")
    assert home["subject"] == A16 and "hidden" not in home["backdrop"].split()


_BACK = r"""
const classesOf = () => new Set();
const mkEl = (cls) => { const s = new Set(cls ? cls.split(" ") : []);
  return { classList: { add: (c) => s.add(c), remove: (c) => s.delete(c), contains: (c) => s.has(c),
    toggle: (c, on) => { const want = on === undefined ? !s.has(c) : !!on; if (want) s.add(c); else s.delete(c); return want; } },
    setAttribute() {}, on: {}, addEventListener(type, fn) { this.on[type] = fn; }, click() { this.on.click(); } }; };
const parts = { "panel-back": mkEl("hidden") };
global.panel = mkEl("hidden"); global.panelBackdrop = mkEl("hidden"); global.panelTitle = mkEl(); global.panelBody = { scrollTop: 0 };
global.document = { getElementById: (id) => parts[id] };
global.state = { panelSubject: null };
global.endPanelResize = () => {};
const reopened = [], asked = [];
const open = (subject) => { state.panelSubject = subject; openPanel(); return subject; };
global.window = {
  ROWorkspace: { mayLeavePanel: () => { asked.push(1); return true; }, openHandback: (report, o) => { reopened.push(["handback", report]); mayReplacePanel(); return open({ kind: "handback", report, back: o && o.back }); } },
  RODesk: { openAttemptAnywhere: (id) => { reopened.push(["attempt", id]); mayReplacePanel(); return open({ kind: "desk-attempt", id }); }, mayLeavePanel: () => true } };
global.ROWorkspace = window.ROWorkspace; global.RODesk = window.RODesk;
global.openFilePanel = (path) => { reopened.push(["file", path]); open({ kind: "file", path }); };
global.openSettingsPanel = () => { reopened.push(["settings"]); open({ kind: "settings" }); };
global.openRecordsPanel = () => { reopened.push(["records"]); open({ kind: "records" }); };
%(block)s
const shown = () => !parts["panel-back"].classList.contains("hidden");
const click = () => { parts["panel-back"].click(); return reopened.splice(0); };
const out = {};
// 1. a panel opened with none on screen has no 返回
open({ kind: "settings" }); out.alone = shown();
// 2. settings opened from an attempt's panel: 返回 opens the attempt's panel again, which has no 返回 of its own
closePanel(); open({ kind: "desk-attempt", id: "a:1" }); open({ kind: "settings" });
out.fromAttempt = { shown: shown(), back: click(), after: shown(), subject: state.panelSubject.kind };
// 3. settings opened from the new-attempt form: 返回 reopens the form (which says how), and the form is not "from" settings
closePanel(); const form = () => ({ kind: "attempt-form", reopen: () => { reopened.push(["form"]); open(form()); } });
open(form()); open({ kind: "settings" });
out.fromForm = { shown: shown(), back: click(), after: shown(), subject: state.panelSubject.kind };
open({ kind: "settings" }); out.fromFormAgain = shown();
// 4. a file opened from another file
closePanel(); open({ kind: "file", path: "a.csv" }); open({ kind: "file", path: "b.csv" });
out.fileFromFile = { shown: shown(), back: click(), after: shown(), subject: state.panelSubject.path };
// 5. a handback keeps its own 返回 in its body, so the head has none
closePanel(); open({ kind: "desk-attempt", id: "a:1" }); const handback = open({ kind: "handback", report: "r.md", back: () => {} });
out.handback = { shown: shown(), linked: typeof handback.backTo };
// 6. the same panel drawn again keeps its way back
closePanel(); open({ kind: "desk-attempt", id: "a:1" }); open({ kind: "settings" }); open({ kind: "settings" });
out.redrawn = shown();
// 7. closed, the way back is gone
closePanel(); out.closed = shown(); open({ kind: "settings" }); out.afterClose = shown();
// 8. a panel that cannot be opened again from what it holds offers no way back to it
closePanel(); open({ kind: "variable-copy" }); open({ kind: "settings" }); out.unknown = shown();
// 9. 返回 asks once about half-typed words, the opener it calls does not ask again
closePanel(); open({ kind: "desk-attempt", id: "a:1" }); open({ kind: "settings" }); asked.length = 0;
mayReplacePanel.answeredYesUntil = 0;   // the earlier steps pressed 返回 a moment ago
click(); out.asked = asked.length;
process.stdout.write(JSON.stringify(out));
"""


@needs_node
def test_a_panel_opened_from_another_panel_has_a_return_step_that_opens_that_panel_again():
    """21.8: settings from an attempt's panel or from the new-attempt form, a file from another file: 返回 at the head of the panel
    opens the one it came from; that panel is not itself offered a way back (no ping-pong); a handback keeps its own 返回; a panel
    drawn again keeps its way back, a closed panel has none; and 返回 asks about half-typed words once."""
    script = "global.window = {};\n" + _BACK % {"block": _app_block("// -- Panel and 返回 (DESIGN.md 21.8)", "// -- end of panel and 返回")}
    out = _node(script)
    assert out["alone"] is False
    assert out["fromAttempt"] == {"shown": True, "back": [["attempt", "a:1"]], "after": False, "subject": "desk-attempt"}
    assert out["fromForm"] == {"shown": True, "back": [["form"]], "after": False, "subject": "attempt-form"}
    assert out["fromFormAgain"] is True                          # opened from the form again, the way back is there again
    assert out["fileFromFile"] == {"shown": True, "back": [["file", "a.csv"]], "after": False, "subject": "a.csv"}
    assert out["handback"] == {"shown": False, "linked": "function"}
    assert out["redrawn"] is True and out["closed"] is False and out["afterClose"] is False and out["unknown"] is False
    assert out["asked"] == 1


def test_the_panel_has_a_return_link_in_its_head_in_both_languages():
    """The head of the panel holds a text link 「返回」 (hidden until a panel is opened from another), in the page's markup so that
    English mode translates it with the rest."""
    html = APP_HTML.read_text(encoding="utf-8")
    assert re.search(r'<button class="panel-back ws-text-link hidden" id="panel-back" type="button" data-i18n>返回</button>\s*<div class="panel-title"', html)
    assert '"返回": "Back"' in _source("i18n.js")


_NODE_BACK = r"""
global.currentView = "desk";
global.views.node = el("div", "node");
global.apiGet = async () => { throw new Error("offline"); };   // a page is not drawn here: only where 返回 leads
global.panel = { classList: { contains: () => false } };
const reopened = [], views_ = [];
global.state = Object.assign(global.state || {}, { panelSubject: { kind: "desk-attempt", id: "a:1" }, dataEpoch: 0 });
global.panelReopener = (s) => (s ? () => reopened.push(s.id) : null);
global.closePanel = () => { state.panelSubject = null; };
global.activateView = (name) => { views_.push(name); global.currentView = name; };
(async () => {
  const R = window.RONode, out = {};
  // from an attempt's panel on the desk: the page gives the panel back
  R.openNode("script:x.py"); out.opened = { fromView: R._nav.fromView, hasPanel: typeof R._nav.fromPanel };
  R._back(); out.afterBack = { views: views_.splice(0), reopened: reopened.splice(0), cleared: R._nav.fromPanel };
  // opened with no panel on screen: nothing to give back
  state.panelSubject = null; R.openNode("script:y.py"); R._back();
  out.noPanel = { views: views_.splice(0), reopened: reopened.splice(0) };
  // a page opened from another node page is stepped back through first; the panel comes back at the end
  state.panelSubject = { kind: "desk-attempt", id: "a:2" }; global.currentView = "desk"; views_.length = 0;
  R.openNode("script:z.py"); R.openNode("dataset:d.csv"); R._back();
  out.trail = { views: views_.splice(0), reopened: reopened.splice(0) };
  R._back(); out.end = { views: views_.splice(0), reopened: reopened.splice(0) };
  process.stdout.write(JSON.stringify(out));
})().catch((e) => { console.error(e); process.exit(1); });
"""


@needs_node
def test_a_node_page_opened_from_a_panel_gives_the_panel_back_with_its_return_step():
    """21.8: 打开详情页 from an attempt's panel: the page's 返回 goes back to where it was opened from and opens the panel again;
    opened with no panel on screen, it opens none; a page reached from another node page steps back through them first."""
    out = node_run(_NODE_BACK, language=None, view="desk")
    assert out["opened"] == {"fromView": "desk", "hasPanel": "function"}
    assert out["afterBack"] == {"views": ["node", "desk"], "reopened": ["a:1"], "cleared": None}
    assert out["noPanel"] == {"views": ["node", "desk"], "reopened": []}
    assert out["trail"] == {"views": ["node"], "reopened": []}
    assert out["end"] == {"views": ["desk"], "reopened": ["a:2"]}


# -- the route map -------------------------------------------------------------------------------------------------------


def _attempts(n: int) -> dict:
    """A desk answer of `n` attempts and no line, for project p-1, with a saved camera when asked."""
    base = _desk("single")
    template = base["attempts"][0]
    base["attempts"] = [{**template, "id": f"attempt:map.md#{i}", "number": str(i), "title": f"Route {i}"} for i in range(1, n + 1)]
    base["lines"] = []
    return base


_MAP_RUN = r"""
const calls = [];
(async () => {
  const desk = %(desk)s;
  global.first = %(first)s;
  map.update(desk, { changed: () => false });
  const view = () => { const t = root.querySelector(".rm-world").style.transform.match(/translate\((.*)px, (.*)px\) scale\((.*)\)/);
    return { x: Number(t[1]), y: Number(t[2]), zoom: Number(t[3]) }; };
  // the cards that show: any part of a card between the edges of the 1200 x 800 box, below the 52 px toolbar
  const outside = () => { const v = view(); return root.querySelectorAll(".rm-card").filter((c) => {
    const x = parseFloat(c.style.left) * v.zoom + v.x, y = parseFloat(c.style.top) * v.zoom + v.y, w = 232 * v.zoom, h = c.offsetHeight ? 88 * v.zoom : 88 * v.zoom;
    return !(x + w > 0 && x < 1200 && y + h > 52 && y < 800); }).length; };
  const note = () => { const n = root.querySelector(".rm-outside"); return n.cls.has("hidden") ? null : n.textContent; };
  const out = { start: view(), note: note(), outside: outside(), zoomWord: root.querySelector(".cv-zoom").textContent };
  out.noteIn = root.querySelector(".rm-outside").parentNode.className;
  %(steps)s
  process.stdout.write(JSON.stringify(Object.assign(out, { posted, firstAsked: global.asked_ || null })));
})().catch((e) => { console.error(e); process.exit(1); });
"""


def _map(desk: dict, steps: str = "", *, first: str = "false", lang: str | None = None) -> dict:
    script_dom = _MAP_DOM.replace("global.map = window.RORouteMap.create({ onOpen: (id) => opened.push(id), onChanged: async () => {} });",
                                  "global.asked_ = []; global.map = window.RORouteMap.create({ onOpen: (id) => opened.push(id), onChanged: async () => {},"
                                  " firstOpen: (project) => { asked_.push(project); return global.first; } });")
    assert script_dom != _MAP_DOM
    i18n = "" if lang is None else f"window.ROI18N_SAVED = {json.dumps(lang)};\n" + _i18n_source()
    script = ("global.window = {};\n" + i18n + (WEBAPP / "routemap.js").read_text(encoding="utf-8") + "\n" + script_dom
              + _MAP_RUN % {"desk": json.dumps(desk, ensure_ascii=False), "first": first, "steps": steps})
    return _node(script)


@needs_node
@pytest.mark.parametrize("lang", LANGS)
def test_the_first_time_a_projects_map_is_opened_it_fits_all_its_cards_and_forgets_a_camera_saved_before(lang):
    """21.8: with a camera saved before (far from the cards), the first opening of the project's map fits all cards (the zoom is
    below 100%, no card is outside, no line is said) and the saved camera is forgotten as 适应全部 forgets it; the opening after
    uses the saved camera."""
    saved = _attempts(30)
    saved["layout"]["viewport"] = {"x": -5000, "y": -5000, "zoom": 1}
    first = _map(saved, "await new Promise((r) => setTimeout(r, 600));", first="true", lang=lang)
    assert first["firstAsked"] == ["p-1"] and first["start"]["zoom"] < 1 and first["start"] != {"x": -5000, "y": -5000, "zoom": 1}
    assert first["outside"] == 0 and first["note"] is None
    assert first["posted"] == [["/api/canvas/layout", {"project": "p-1", "scope": "routes", "viewport": None}]]
    again = _map(saved, "", first="false", lang=lang)
    assert again["start"] == {"x": -5000, "y": -5000, "zoom": 1} and again["posted"] == []
    # nothing saved: the same fit, and nothing to forget
    plain = _map(_attempts(30), "await new Promise((r) => setTimeout(r, 600));", first="true", lang=lang)
    assert plain["start"]["zoom"] < 1 and plain["posted"] == [] and plain["outside"] == 0


@needs_node
@pytest.mark.parametrize("lang", LANGS)
def test_the_map_says_how_many_cards_are_outside_the_view_in_one_quiet_line_and_nothing_when_all_show(lang):
    """21.8: 900 cards cannot all be held at the smallest zoom (25%): the fit leaves some out and the line says how many, in the
    counted words of the language; at 100% after 适应全部 of a small map the line is gone; zooming a fitted map to 100% leaves some
    out and says it, and 适应全部 takes the line away again. The number is the one counted from the cards' places on the screen."""
    w = _w(lang)
    many = _map(_attempts(900), first="true", lang=lang)
    assert many["outside"] > 0 and many["zoomWord"] == "25%"
    assert many["noteIn"] == "cv-toolbar rm-toolbar"          # the line follows the toolbar (it is placed from its lower edge)
    assert many["note"] == w(f"有 {many['outside']} 张卡片在视野之外", f"{many['outside']} cards are outside the view")
    few = _map(_attempts(80), r"""
const fitted = { zoom: view().zoom, outside: outside(), note: note() };
root.querySelectorAll(".cv-btn").find((b) => b.textContent === "100%").click();
out.at100 = { zoom: view().zoom, outside: outside(), note: note() };
root.querySelectorAll(".cv-btn").find((b) => b.textContent === window.ROI18N ? window.ROI18N.t("适应全部") : "适应全部").click();
out.refit = { zoom: view().zoom, outside: outside(), note: note() };
out.fitted = fitted;""", first="true", lang=lang)
    assert few["fitted"]["outside"] == 0 and few["fitted"]["note"] is None
    assert few["at100"]["zoom"] == 1 and few["at100"]["outside"] > 0
    assert few["at100"]["note"] == w(f"有 {few['at100']['outside']} 张卡片在视野之外", f"{few['at100']['outside']} cards are outside the view")
    assert few["refit"]["outside"] == 0 and few["refit"]["note"] is None
    one = _map(_attempts(3), "", first="true", lang=lang)
    assert one["note"] is None and one["outside"] == 0


def test_the_desk_remembers_per_project_that_a_map_was_opened_and_with_storage_off_every_opening_is_the_first():
    """`firstMapOpen` (desk.js): true the first time a project is asked about in this browser, false after, true for another
    project; an empty project key is never the first; with no storage every opening is the first."""
    script = "global.window = { localStorage: (() => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) }; })() };\nglobal.document = { getElementById() { return null; } };\n"
    script += (WEBAPP / "desk.js").read_text(encoding="utf-8") + """
const f = window.RODesk._firstMapOpen, out = {};
out.sequence = [f("p-1"), f("p-1"), f("p-2"), f("p-1"), f("")];
window.localStorage = { getItem() { throw new Error("off"); }, setItem() { throw new Error("off"); } };
out.off = [f("p-1"), f("p-1")];
process.stdout.write(JSON.stringify(out));
"""
    out = _node(script)
    assert out["sequence"] == [True, False, True, False, False] and out["off"] == [True, True]


# -- a path under a trace card (B5 fix) ---------------------------------------------------------------------------------


_TRACE_DIR = r"""
(async () => {
  const host = el("div", "host");
  const item = (path) => ({ id: "dataset:" + path, type: "dataset", label: path.split("/").pop(), path, exists: true });
  window.RONode.renderTrace(host, { type: "script", id: "script:x.py", path: "x.py", trace: { lines: [], breaks: [], columns: [
    { key: "in", title: "读取的数据", items: [item("00_Current/replication_v9/Data/a.csv"), item("data/b.csv"), item("c.csv")] }] } }, { panel: true });
  const dirs = host.all().filter((e) => e.cls.has("trace-item-dir"));
  process.stdout.write(JSON.stringify(dirs.map((d) => ({ text: d.textContent, kids: d.kids.map((k) => (typeof k === "string" ? k : k.tag)),
    inner: d.kids.map((k) => (typeof k === "string" ? null : k.textContent)) }))));
})().catch((e) => { console.error(e); process.exit(1); });
"""


@needs_node
def test_the_path_under_a_trace_card_keeps_a_leading_00_in_place_under_the_left_ellipsis():
    """A trace card's folder is cut on the left when it is long (`direction: rtl` on `.trace-item-dir`). Under that direction the
    bidirectional algorithm drew the researcher's own `00_Current/replication_v9/Data` as `…eplication_v9/Data_00`, the leading digits
    and underscore moved to the end, even when nothing was cut. The path is the text of a `<bdi>` inside the span -- left to right
    on its own -- so the span's ellipsis stays on the left and the folder reads as written; the words are the same."""
    out = node_run(_TRACE_DIR, language=None, view="lineage")
    assert [d["text"] for d in out] == ["00_Current/replication_v9/Data", "data"]          # a file at the top has no folder line
    assert all(d["kids"] == ["BDI"] and d["inner"] == [d["text"]] for d in out)
    css = _styles()["app.html"]
    assert re.search(r"\.trace-item-dir \{[^}]*direction: rtl;[^}]*\}", css)          # the ellipsis on the left is why the bdi is there


# -- 返回 asks once, whichever opener it calls; the scrim asks too (B5 fix) --------------------------------------------------

_REAL_BACK = r"""
parts["panel-back"] = el("button", "panel-back ws-text-link hidden");
global.panel = parts.panel; global.panelBackdrop = parts["panel-backdrop"]; global.panelTitle = parts["panel-title"]; global.panelBody = parts["panel-body"];
global.endPanelResize = () => {}; global.RODesk = window.RODesk;
%(block)s
%(scrim)s
global.openPanel = openPanel; global.closePanel = closePanel; global.mayReplacePanel = mayReplacePanel;
global.openSettingsPanel = () => {}; global.openFilePanel = () => {};
const back = parts["panel-back"], body = parts["panel-body"];
const shown = () => !back.classList.contains("hidden");
// the settings panel, over whatever is on screen, with words typed into a field
const settings = (typed) => {
  const field = el("textarea"); field.value = typed ? "half typed" : ""; if (typed) field.dataset.typed = "1";
  body.replaceChildren(field);
  state.panelSubject = { kind: "settings" }; openPanel();
};
const out = {};
global.currentView = %(view)s;
await window.RODesk.openAttemptAnywhere(%(attempt)s);
settings(true); asked.length = 0;
out.fromSettings = shown();
back.click();                                         // 返回: one question, then the attempt's panel
await settle(); await settle();
out.asked = asked.slice(); out.subject = state.panelSubject && state.panelSubject.id; out.window = mayReplacePanel.answeredYesUntil;
// declined: nothing opens and the panel stays
settings(true); asked.length = 0; answers.push(false); back.click(); await settle(); await settle();
out.declined = { asked: asked.length, subject: state.panelSubject && state.panelSubject.kind };
// the scrim: words half typed are asked about; declined, the panel stays; answered, it closes; with nothing typed it closes at once
panelBackdrop.classList.remove("hidden"); asked.length = 0; answers.push(false); panelBackdrop.click();
out.scrimDeclined = { asked: asked.length, open: !panel.classList.contains("hidden") };
answers.push(true); panelBackdrop.click();
out.scrimAnswered = { asked: asked.length, open: !panel.classList.contains("hidden") };
settings(false); asked.length = 0; panelBackdrop.click();
out.scrimQuiet = { asked: asked.length, open: !panel.classList.contains("hidden") };
global.extra = out;
"""


@needs_node
@pytest.mark.parametrize("view", ["desk", "workspace"])
def test_return_asks_once_about_half_typed_words_when_it_leads_back_to_an_attempts_panel_and_the_scrim_asks_too(view):
    """21.8: 返回 asks once. The opener it calls for an attempt's panel is desk.js's own, which asks about half-typed words as well --
    the second 「这里有还没写入的内容…」 came up whether the panel was reopened on the desk or (after reading the desk again) from 项目首页.
    The answer stands for the opener, so one question is asked and the attempt's panel opens; declined, nothing opens. The scrim a
    panel opened off the desk has is a dimmed page a stray click can reach: it asks about half-typed words before it closes the panel."""
    block = _app_block("// -- Panel and 返回 (DESIGN.md 21.8)", "// -- end of panel and 返回")
    steps = _REAL_BACK % {"block": block, "scrim": _app_block("// The scrim is a dimmed page", "document.addEventListener(\"keydown\""), "view": json.dumps(view), "attempt": json.dumps(A16)}
    out = run_desk(_case("single"), steps)["extra"]
    question = "这里有还没写入的内容，离开它就不保存了。继续吗？"
    assert out["fromSettings"] is True and out["asked"] == [question] and out["subject"] == A16
    assert out["declined"] == {"asked": 1, "subject": "settings"}
    assert out["scrimDeclined"] == {"asked": 1, "open": True}
    assert out["scrimAnswered"] == {"asked": 2, "open": False}
    assert out["scrimQuiet"] == {"asked": 0, "open": False}


_RETURN_DECLINED = r"""
parts["panel-back"] = el("button", "panel-back ws-text-link hidden");
global.panel = parts.panel; global.panelBackdrop = parts["panel-backdrop"]; global.panelTitle = parts["panel-title"]; global.panelBody = parts["panel-body"];
global.endPanelResize = () => {}; global.RODesk = window.RODesk;
%(block)s
global.openPanel = openPanel; global.closePanel = closePanel;
const back = parts["panel-back"];
const shown = () => !back.classList.contains("hidden");
const open = (subject) => { state.panelSubject = subject; openPanel(); return subject; };
global.openFilePanel = (path) => open({ kind: "file", path });
const out = {};
// a panel whose way back cannot open it now (it answers null, or refuses): 返回 did nothing, so a panel opened from the panel on
// screen is still opened from it and has its own 返回
open({ kind: "variable-copy", reopen: () => null }); const settings = open({ kind: "settings" });
out.first = shown(); back.click(); out.afterNull = { subject: state.panelSubject.kind, flag: shown() };
openFilePanel("a.csv"); out.fileFromSettings = shown();
closePanel(); open({ kind: "variable-copy", reopen: () => Promise.resolve(null) }); open({ kind: "settings" });
back.click(); await settle(); openFilePanel("b.csv"); out.fileAfterPromise = shown();
closePanel(); open({ kind: "variable-copy", reopen: () => Promise.reject(new Error("offline")) }); open({ kind: "settings" });
process.on("unhandledRejection", () => {}); back.click(); await settle(); openFilePanel("c.csv"); out.fileAfterRefusal = shown();
// and a way back that does open the panel still marks it as returned to: no 返回 on the panel it leads to
closePanel(); open({ kind: "settings" }); open({ kind: "variable-copy", reopen: () => open({ kind: "settings" }) });
out.opens = shown(); global.extra = out;
"""


@needs_node
def test_a_return_that_opened_nothing_leaves_the_next_panel_with_its_own_return():
    """21.8: pressing 返回 sets 「this open is a return」 so the panel it opens is not itself offered a way back. When the opener
    declined (it answered null, its promise answered null or was refused) no panel opened, the flag stayed set, and a panel opened
    next from the one on screen lost its 返回. The flag is put down when the panel on screen is the one 返回 was pressed in."""
    block = _app_block("// -- Panel and 返回 (DESIGN.md 21.8)", "// -- end of panel and 返回")
    out = run_desk(_case("single"), _RETURN_DECLINED % {"block": block})["extra"]
    assert out["first"] is True and out["afterNull"] == {"subject": "settings", "flag": True}
    assert out["fileFromSettings"] is True and out["fileAfterPromise"] is True and out["fileAfterRefusal"] is True


# -- the panel is a labelled dialog and hands the focus on and back (V18, DESIGN 23.5) -----------------------------------

_FOCUS = r"""
global.window = {};
const log = [];
const mkEl = (id, parent) => { const s = new Set(id === "panel" ? ["hidden"] : []);
  const e = { id, parent: parent || null, isConnected: true, disabled: false, attrs: {}, scrollTop: 0,
    classList: { add: (c) => s.add(c), remove: (c) => s.delete(c), contains: (c) => s.has(c), toggle: (c, on) => { if (on) s.add(c); else s.delete(c); } },
    setAttribute(k, v) { e.attrs[k] = String(v); }, addEventListener() {},
    focus(o) { log.push([id, o]); if (e.isConnected && !e.disabled) document.activeElement = e; },
    contains(x) { for (let n = x; n; n = n.parent) if (n === e) return true; return false; } };
  return e; };
const parts = { panel: mkEl("panel") };
for (const id of ["panel-back", "panel-backdrop", "panel-body"]) parts[id] = mkEl(id, id === "panel-back" || id === "panel-body" ? parts.panel : null);
parts["panel-title"] = mkEl("panel-title", parts.panel);
const field = mkEl("field", parts.panel), outA = mkEl("outA"), outB = mkEl("outB");
const body = { id: "body" };
const handlers = {};
global.document = { activeElement: body, body, getElementById: (id) => parts[id], addEventListener: (type, fn) => { handlers[type] = fn; } };
global.panel = parts.panel; global.panelBackdrop = parts["panel-backdrop"]; global.panelTitle = parts["panel-title"]; global.panelBody = parts["panel-body"];
global.state = { panelSubject: null }; global.endPanelResize = () => {};
let leave = true;
global.window = { ROWorkspace: { mayLeavePanel: () => leave } }; global.ROWorkspace = window.ROWorkspace;
%(block)s
%(esc)s
const title = parts["panel-title"];
const open = (subject) => { state.panelSubject = subject; openPanel(); return subject; };
const at = (e) => document.activeElement === e;
const reset = () => { closePanel(); document.activeElement = body; log.length = 0; outA.isConnected = true; outB.isConnected = true; outA.disabled = false; };
const out = {};
// opened from a control: the title takes the focus (the page does not scroll), and closing gives the control the focus again
document.activeElement = outA; const first = open({ kind: "settings" });
out.open = { title: at(title), options: log.length ? log[log.length - 1][1] : null };
field.focus(); out.sameSubject = (open(first), at(field));                      // drawn again: the focus stays where the researcher is
open(first); out.sameSubjectBody = at(field);
closePanel(); out.closed = { panelHidden: panel.classList.contains("hidden"), back: at(outA) };
// a new subject from a click inside the panel (a link in it, 返回): the title again, the original opener kept
reset(); document.activeElement = outA; open({ kind: "settings" }); field.focus(); open({ kind: "file", path: "a.csv" });
out.fromInside = { title: at(title) }; closePanel(); out.fromInside.back = at(outA);
// a new subject from a click in the page behind: the title, and the new control is the opener
reset(); document.activeElement = outA; open({ kind: "settings" }); document.activeElement = outB; open({ kind: "file", path: "b.csv" });
out.fromOutside = { title: at(title) }; closePanel(); out.fromOutside.back = at(outB);
// a click on a page that holds no focus (the body) forgets the old opener: nothing is invented
reset(); document.activeElement = outA; open({ kind: "settings" }); document.activeElement = body; open({ kind: "file", path: "c.csv" });
log.length = 0; closePanel(); out.fromBody = { focusCalls: log.length };
// the opener is gone, or cannot take the focus: the focus is left alone
reset(); document.activeElement = outA; open({ kind: "settings" }); outA.isConnected = false; log.length = 0; closePanel();
out.gone = { focusCalls: log.length };
reset(); document.activeElement = outA; open({ kind: "settings" }); outA.disabled = true; closePanel(); out.disabled = { focused: at(outA) };
// opened with nothing focused: nothing to give back
reset(); open({ kind: "settings" }); log.length = 0; closePanel(); out.noOpener = { focusCalls: log.length };
// the focus is on another control of the page when the panel closes: not taken from it
reset(); document.activeElement = outA; open({ kind: "settings" }); document.activeElement = outB; closePanel(); out.elsewhere = { kept: at(outB) };
// the unsaved-changes guard says no: the panel stays, the focus stays, and the opener is still kept for the close that follows
reset(); document.activeElement = outA; open({ kind: "settings" }); field.focus(); leave = false; closePanel();
out.guarded = { open: !panel.classList.contains("hidden"), inField: at(field) }; leave = true; closePanel(); out.guarded.back = at(outA);
// Esc closes through the same path: the guard and the focus
reset(); document.activeElement = outA; open({ kind: "settings" }); title.focus(); leave = false; handlers.keydown({ key: "Escape" });
out.escGuarded = { open: !panel.classList.contains("hidden") }; leave = true; handlers.keydown({ key: "Escape" });
out.esc = { closed: panel.classList.contains("hidden"), back: at(outA) };
process.stdout.write(JSON.stringify(out));
"""


@needs_node
def test_the_panel_moves_the_focus_to_its_title_on_a_new_subject_and_gives_it_back_on_close():
    """23.5: opened from a control, the panel takes the focus to its title (no scroll); the subject on screen drawn again leaves the
    focus alone; a new subject from inside keeps the opener, one from the page behind makes the control clicked there the opener;
    closing gives the focus back to the opener if it is still in the document and can take it, else leaves it alone; the guard of
    unsaved words and Esc run through the same close."""
    esc = _app_block('document.addEventListener("keydown", (e) => {\n  if (e.key === "Escape" && !panel', "const FILE_TYPE_RULES")
    block = _app_block("// -- Panel and 返回 (DESIGN.md 21.8)", "// -- end of panel and 返回")
    out = _node(_FOCUS % {"block": block, "esc": esc})
    assert out["open"] == {"title": True, "options": {"preventScroll": True}}
    assert out["sameSubject"] is True and out["sameSubjectBody"] is True
    assert out["closed"] == {"panelHidden": True, "back": True}
    assert out["fromInside"] == {"title": True, "back": True}
    assert out["fromOutside"] == {"title": True, "back": True}
    assert out["fromBody"] == {"focusCalls": 0} and out["gone"] == {"focusCalls": 0} and out["noOpener"] == {"focusCalls": 0}
    assert out["disabled"] == {"focused": False} and out["elsewhere"] == {"kept": True}
    assert out["guarded"] == {"open": True, "inField": True, "back": True}
    assert out["escGuarded"] == {"open": True} and out["esc"] == {"closed": True, "back": True}


def test_the_panel_is_a_labelled_dialog_that_is_not_modal_and_its_title_can_take_the_focus():
    """23.5: `role="dialog"`, `aria-modal="false"` (the page behind stays usable) and `aria-labelledby` naming the panel's one title,
    which is never rebuilt, so the relation holds on every draw; the title can take the focus from a script (`tabindex="-1"`) and
    is not in the tab order. No `inert`, no trap."""
    html = APP_HTML.read_text(encoding="utf-8")
    aside = re.search(r'<aside id="panel"([^>]*)>', html).group(1)
    assert 'role="dialog"' in aside and 'aria-modal="false"' in aside and "aria-modal=\"true\"" not in html
    label = re.search(r'aria-labelledby="([^"]+)"', aside).group(1)
    assert len(re.findall(r'id="%s"' % label, html)) == 1
    assert re.search(r'<div class="panel-title" id="%s" tabindex="-1"></div>' % label, html)
    assert "inert" not in aside
    assert not [name for name in SCRIPTS[1:] if "panel-title" in _script_text(name) and re.search(r"\.id\s*=\s*[\"']panel-title|id=.panel-title", _script_text(name))]


# -- 23.10: what changes is said aloud ------------------------------------------------------------------------------------------

_LOG_ELEMENT = """
const log = [];
const mk = (role) => { const attrs = role ? { role } : {}; const node = { className: '', title: '', attrs,
  setAttribute(k, v) { attrs[k] = String(v); log.push('role=' + v); }, getAttribute(k) { return k in attrs ? attrs[k] : null; } };
  let text = ''; Object.defineProperty(node, 'textContent', { get() { return text; }, set(v) { text = String(v); log.push('text=' + text); } });
  return node; };
global.renderBlockingError = (node, text, err) => { node.textContent = text; };
"""


@pytest.mark.parametrize("helper,args", [("setStatus", ""), ("setFormStatus", "")])
def test_a_status_line_is_an_alert_for_an_error_and_a_status_otherwise_with_the_role_set_before_the_text(helper, args):
    """23.10: `role="alert"` for an error, `role="status"` for anything else and for a cleared line, set before the words so the change is
    the one announced; no `aria-live` on top of the roles."""
    source = _app_function(f"function {helper}(")
    assert "aria-live" not in source
    out = _node(_LOG_ELEMENT + source + """
const el = mk(null), seen = [];
for (const [cls, text] of [['', 'saving'], ['err', 'not saved'], ['ok', 'saved'], ['err', 'again'], ['', '']]) {
  log.length = 0; %s(el, cls, text); seen.push([el.getAttribute('role'), log.slice()]);
}
const foreign = mk('heading'); %s(foreign, 'err', 'x');
const own = mk('status'); %s(own, 'err', 'x');
console.log(JSON.stringify({ seen, foreign: foreign.getAttribute('role'), own: own.getAttribute('role') }));
""" % (helper, helper, helper))
    assert [role for role, _ in out["seen"]] == ["status", "alert", "status", "alert", "status"]
    for role, log in out["seen"]:
        assert log.index("role=" + role) < min(i for i, step in enumerate(log) if step.startswith("text="))
    assert out["foreign"] == "heading" and out["own"] == "alert"


def test_the_one_announcer_is_in_the_markup_with_its_role_and_is_hidden_from_the_eye_only():
    html = APP_HTML.read_text(encoding="utf-8")
    tag = re.search(r'<div id="announcer"([^>]*)></div>', html).group(1)
    assert 'role="status"' in tag and 'aria-live="polite"' in tag and 'aria-atomic="true"' in tag and 'class="visually-hidden"' in tag
    assert len(re.findall(r'id="announcer"', html)) == 1
    rule = re.search(r"\.visually-hidden\s*\{([^}]*)\}", _styles()["app.html"]).group(1)
    assert "display" not in rule and "visibility" not in rule
    assert "clip" in rule and "width: 1px" in rule and "height: 1px" in rule


def test_announce_speaks_the_same_words_twice_by_changing_the_text_without_a_timer():
    out = _node("""
let sets = [], text = '';
global.document = { getElementById: (id) => id === 'announcer' ? { get textContent() { return text; }, set textContent(v) { text = v; sets.push(v); } } : null };
global.setTimeout = () => { throw new Error('no timer'); };
""" + _app_function("function announce(") + """
announce('Task A: Failed.'); announce('Task A: Failed.'); announce('Task A: Failed.'); announce('Other.');
console.log(JSON.stringify(sets));
""")
    assert [s.replace("​", "") for s in out] == ["Task A: Failed."] * 3 + ["Other."]
    assert all(out[i] != out[i + 1] for i in range(len(out) - 1))
