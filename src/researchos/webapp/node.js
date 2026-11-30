// The node page, 图表与论断 and 数据与代码 -- DESIGN.md 12.6, 12.7, 12.9, 12.11;
// task V8 phase U3. Served verbatim at /node.js by the same process and
// loaded by app.html with a plain same-origin <script src>, exactly as
// /desk.js is: zero build, zero external resources, same origin check.
//
// It defines one global, window.RONode, and calls app.html's helpers (mk,
// mkButton, apiGet, apiPost, setStatus, renderBlockingError,
// renderViewFailure, clearProjectState, ownMark, openFilePanel,
// openAttemptForm, openVariableCard, activateView, humanRecordsBlocked,
// refreshCurrentView, lastGeneration,
// ACT_WORDS, state, views, currentView, RODesk, RCECanvas, ROTeam -- whether
// this person edits or proposes, 「当时的依据」, U4) only at run time, never
// while loading.
//
// Every object opens the same page: what it is, its trace (来龙去脉: the
// columns 数据 | 脚本 | 中间数据 | 脚本 | 本节点 | 被引用 joined by drawn
// lines, every break a gap with its repair), its changes and notes as one
// timeline (改动与备注), the machine links that touch it (连线确认), and the
// canvas scoped to its neighbourhood behind 「打开关系图」 (关系图).
//
// What it reads (all GET, all origin-checked by the server):
//   /api/node?node=        -- the page (researchos.nodepage.node);
//   /api/history?node=     -- its versions, newest first;
//   /api/history/diff?node=&a=&b= -- what changed between two;
//   /api/notes?node=       -- its notes;
//   /api/me                -- who I am (my own notes can be withdrawn);
//   /api/results[?draft=]  -- 图表与论断; /api/data-code -- 数据与代码.
// What it writes, each through the existing write path:
//   POST /api/mappings/add    -- 「指定生成它的脚本」 (generates / writes; the
//                                write 补上来源 made), 「归入尝试」 (belongs_to)
//                                and 「是」 on 「是这个吗？」 (21.5: reads / writes
//                                / generates from the file that may be the one a
//                                script names); in a member's working copy these
//                                travel as packets (U1);
//   POST /api/mappings/delete -- 「删除标注」 on a hand-drawn link, and 撤销
//                                after 「是」;
//   POST /api/judgements      -- 确认 / 否决 / 撤回 on a machine link;
//   POST /api/notes           -- a note added, or my own note withdrawn;
//   POST /api/papers          -- 「设为论文正文」 / 「不再作为论文正文」 ({draft, marked}) and 「不属于论文」 /
//                                「放回论文」 ({file, not_in_paper}, 21.5); in a member's working copy they
//                                travel with the next sync.
// Every path or id sent comes from a server payload; nothing typed on the
// page ever becomes a path.
//
// 12.11: no emoji, no arrow characters; relations in words (读取, 写出,
// 生成, 引用, 属于) or drawn as lines; verdicts as text status labels; the
// researcher's own words (titles, verdict wording, file names) as written.
(function () {
  "use strict";

  // The words for the screen (DESIGN.md 13.6): /i18n.js's table, looked up
  // at call time; without it (this file evaluated alone) the Chinese. This covers
  // the node page, Figures and claims and Data & code, including the trace the desk's
  // side panel draws. Only interface words are translated; research text stays as written.
  function fillVars(s, v) { return String(s).replace(/\{(\w+)\}/g, function (m, k) { return v && Object.prototype.hasOwnProperty.call(v, k) ? String(v[k]) : m; }); }
  function t(s, v) { var I = typeof window !== "undefined" && window.ROI18N; return I ? I.t(s, v) : fillVars(s, v); }

  // 23.6: a question is asked in the page when app.html has askConfirm; this file run alone (the tests) asks the system box.
  async function ask(question, opts) {
    return typeof askConfirm === "function" ? askConfirm(question, opts) : window.confirm(question);
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  const DIFF_SHOWN = 20;
  const DIFFS_AUTO = 5;
  const LINKS_SHOWN = 40;
  const TRACE_TONES = { complete: "olive", no_source: "clay", no_attempt: "ochre" };
  // Words for the screen are looked up when drawn, never as this file loads (13.6).
  const statusWords = () => ({ pending: t("待确认"), confirmed: t("已确认"), rejected: t("已否决"), auto: t("机器提取") });
  // One sentence per verdict (13.6): the timeline's line for a link judgment.
  const judgmentSentence = (verdict, what) => {
    const words = { link: what };
    switch (verdict) {
      case "confirmed": return t("确认了这条关联：{link}", words);
      case "rejected": return t("否决了这条关联：{link}", words);
      case "withdrawn": return t("撤回了连线确认：{link}", words);
      case "undone": return t("撤销了上一次连线确认：{link}", words);
      default: return t("连线确认：{link}", words);
    }
  };
  const filters = () => [
    ["all", t("全部")], ["missing", t("缺生成脚本")], ["raw", t("没有生成脚本")], ["chains", t("中间数据")], ["broken", t("断链")], ["duplicates", t("同名文件")],
  ];
  // Monochrome line icons for file types (12.11: where they help recognition).
  const ICONS = {
    script: "M4.5 3.5 2 8l2.5 4.5M11.5 3.5 14 8l-2.5 4.5M9.5 2.5l-3 11",
    dataset: "M3 4c0-.9 2.2-1.5 5-1.5s5 .6 5 1.5-2.2 1.5-5 1.5S3 4.9 3 4zM3 4v8c0 .9 2.2 1.5 5 1.5s5-.6 5-1.5V4M3 8c0 .9 2.2 1.5 5 1.5S13 8.9 13 8",
    figure: "M2.5 3.5h11v9h-11zM4.5 10.5l2.5-3 2 2 1.5-1.5 1.5 2.5",
    file: "M4 2.5h5l3 3v8H4zM9 2.5v3h3",
    section: "M3 3.5h10M3 6.5h10M3 9.5h10M3 12.5h6",
    claim: "M3 3.5h10M3 6.5h10M3 9.5h6",
    attempt: "M4.5 2.5v11M4.5 7.5c0-2 1.5-3 3.5-3h4.5M4.5 10.5c1.5 0 3 .5 3 2.5",
    variable: "M5.5 2.5c-1.5 0-2 .8-2 2v1.5c0 1-.5 2-1.5 2 1 0 1.5 1 1.5 2v1.5c0 1.2.5 2 2 2M10.5 2.5c1.5 0 2 .8 2 2v1.5c0 1 .5 2 1.5 2-1 0-1.5 1-1.5 2v1.5c0 1.2-.5 2-2 2",
    reference: "M2.5 3h4a1.5 1.5 0 0 1 1.5 1.5V13a1.5 1.5 0 0 0-1.5-1.5h-4zM13.5 3h-4A1.5 1.5 0 0 0 8 4.5V13a1.5 1.5 0 0 1 1.5-1.5h4z",
  };

  // -- pure helpers (loaded into node by tests/test_v8_u3.py) ---------------------

  // The rows of a unified diff: the diff's own prefix kept, in two quiet
  // colours (added / removed); the file header lines are left out (the
  // page says which versions it compares).
  function diffRows(text) {
    const rows = [];
    String(text || "").split("\n").forEach((line, i, all) => {
      if (i === all.length - 1 && line === "") return;
      if (line.startsWith("--- ") || line.startsWith("+++ ")) return;
      let cls = "ctx";
      if (line.startsWith("@@")) cls = "hunk";
      else if (line.startsWith("+")) cls = "add";
      else if (line.startsWith("-")) cls = "del";
      else if (line.startsWith("\\")) cls = "meta";
      rows.push({ cls: cls, text: line });
    });
    return rows;
  }

  function traceTone(state) {
    return Object.prototype.hasOwnProperty.call(TRACE_TONES, state) ? TRACE_TONES[state] : "plain";
  }

  // A link said in words: 「17-定价检验.py 写出 fig_vol.png」.
  function linkSentence(link) {
    return (link.src_label || link.src) + " " + (t(link.relation || t("关联"))) + " " + (link.dst_label || link.dst);
  }

  // Where a link stands, in words: who drew it and what has been decided.
  function linkStateWords(link) {
    if (link.human) return t("人工标注");
    if (link.conflict) return t("记录冲突，待处理");
    if (link.review) return t("待复核");
    return statusWords()[link.status] || t("机器提取");
  }

  // The judgment actions a machine link offers -- the canvas's own rule
  // (canvas.js linkActions): confirm unless it stands confirmed, reject,
  // and withdraw while a verdict stands.
  function judgeActions(link) {
    if (link.human && link.type === "derives_from") {
      // 14.2: a 「源自」 line is removed by the PI or a single researcher; a
      // member proposes its removal; anyone else (not in the team yet, or
      // team.toml unreadable) is offered nothing here.
      const c = typeof RODesk !== "undefined" && RODesk.context ? RODesk.context() : null;
      const role = c && c.mode;
      return role === "pi" || role === "single" ? ["delete"] : role === "member" ? ["propose_remove"] : [];
    }
    if (link.human) return ["delete"];
    const j = link.judgement;
    const waiting = !!(link.review || link.conflict);
    const stands = waiting ? !!((j && (j.verdict === "confirmed" || j.verdict === "rejected")) || link.conflict)
      : link.status === "confirmed" || link.status === "rejected";
    const out = [];
    if (waiting || link.status !== "confirmed") out.push("confirmed");
    if (waiting || link.status !== "rejected") out.push("rejected");
    if (stands) out.push("withdrawn");
    return out;
  }

  // One panel at a time (14.3): app.html's question before a panel holding
  // half-typed text is replaced; this file evaluated alone never asks.
  function mayReplace() { return typeof mayReplacePanel !== "function" || mayReplacePanel(); }

  // A hand-drawn link as its mappings.toml entry names it: `reads` is
  // written data-first (8.5), every other type as it is stored.
  function mappingEnds(link) {
    const path = (id) => (String(id).indexOf("attempt:") === 0 ? String(id) : String(id).replace(/^[a-z_]+:/, ""));
    if (link.type === "reads") return { from: path(link.dst), to: path(link.src), type: "reads" };
    return { from: path(link.src), to: path(link.dst), type: link.type };
  }

  function noteIsMine(note, meId) {
    return meId ? note.by === meId : !note.by;
  }

  // An attempt's verdict as it moved between two recorded versions, in the
  // screen's words (13.6; the desk's panel says it too, 14.5): a default
  // verdict by its code (RODesk.verdictWord), the researcher's own as written.
  // The cell holds a status and a reason (21.3), so a move is told by what the
  // status reads as: another word is 「从…改为…」, the same word with another
  // reason is 「仍是…，理由改了」 (21.3), and a cell that reads the same says nothing moved.
  function verdictMove(prev, cur) {
    const word = (v) => {
      const s = v && v.verdict_status;
      if (!s || !s.label) return t("其它");
      const D = typeof window !== "undefined" && window.RODesk;
      return D && D.verdictWord ? D.verdictWord(s) : s.label;
    };
    // the reason as the engine split it off the cell (`verdict_status.words`); a payload without it compares the cell
    const reason = (v) => {
      const s = v && v.verdict_status;
      return String(s && typeof s.words === "string" ? s.words : (v && v.verdict) || "").trim();
    };
    if (!prev) return t("记下这条尝试，研究判断为「{verdict}」", { verdict: word(cur) });
    const moved = word(prev) !== word(cur);
    const reasoned = !moved && reason(prev) !== reason(cur);
    const result = (prev.result || "") !== (cur.result || "") ? cur.result || t("（空）") : null;
    const words = { was: word(prev), became: word(cur), verdict: word(cur), result: result };
    if (moved && result !== null) return t("研究判断从「{was}」改为「{became}」，结果改为：{result}", words);
    if (moved) return t("研究判断从「{was}」改为「{became}」", words);
    if (reasoned && result !== null) return t("研究判断仍是「{verdict}」，理由改了，结果改为：{result}", words);
    if (reasoned) return t("研究判断仍是「{verdict}」，理由改了", words);
    return result !== null ? t("结果改为：{result}", words) : t("研究判断不变（{verdict}）", words);
  }

  // Where a version came from, in words; one 同步 installed names the
  // publish it came from (12.13): 「随第 3 版发布同步」.
  function sourceWords(v) {
    if (v && v.source === "publish" && v.snapshot != null) return t("随第 {n} 版发布同步", { n: v.snapshot });
    switch (v && v.source) {
      case "scan": return t("扫描时记下");
      case "approval": return t("批准后写入");
      case "publish": return t("发布时记下");
      case "git": return t("git 提交");
      case "card": return t("定义卡记录");
      case "agent": return t("AI 执行");
      default: return "";
    }
  }

  // A table's first recorded version in words: 「3 行，列 month、topic」.
  function tableWords(summary) {
    if (!summary || typeof summary !== "object") return "";
    const parts = [];
    if (summary.rows != null) parts.push(summary.rows_complete === false ? t("{n} 行以上", { n: summary.rows }) : t("{n} 行", { n: summary.rows }));
    else if (summary.sheet_rows != null) parts.push(t("{n} 行", { n: summary.sheet_rows }));
    // 15.4: a Stata .dta's columns are its variables.
    if (Array.isArray(summary.columns) && summary.format === "dta") parts.push(t("变量 {columns}", { columns: summary.columns.join(t("、")) }));
    else if (Array.isArray(summary.columns)) parts.push(t("列 {columns}", { columns: summary.columns.join(t("、")) }));
    else if (summary.sheet_columns != null) parts.push(t("{n} 列", { n: summary.sheet_columns }));
    return parts.join(t("，"));
  }

  // The page's timeline: versions, verdict movements, card entries, notes
  // and judgments, newest first. `history` is /api/history's body (or
  // null), `notes` /api/notes's list, `links` the page's links.
  function timeline(history, notes, links) {
    const out = [];
    const versions = (history && history.versions) || [];
    versions.forEach((v, i) => {
      const prev = versions[i + 1] || null;
      if (history.kind === "attempt") out.push({ kind: "verdict", at: v.at, v: v, words: verdictMove(prev, v) });
      else if (history.kind === "variable") out.push({ kind: "card", at: v.at, v: v });
      else out.push({ kind: "version", at: v.at, v: v, prev: prev });
    });
    (notes || []).forEach((n) => out.push({ kind: "note", at: n.at, note: n }));
    (links || []).forEach((l) => {
      const j = l.judgement;
      if (j && j.verdict && j.at && !l.human) out.push({ kind: "judgment", at: j.at, link: l, j: j });
      // 12.13: a link drawn with 「关联文件」 / 「补上来源」, with the note written with it.
      const m = l.human ? l.mapping : null;
      if (m && (m.date || m.note)) out.push({ kind: "link", at: m.date || "", link: l, m: m });
    });
    out.sort((a, b) => timeKey(b.at) - timeKey(a.at));
    return out;
  }

  // A link's `date` in mappings.toml is a local calendar day with no time
  // (8.5): it is not midnight UTC. It sorts at the end of that day, the
  // latest it can be; any other time sorts by the instant it names.
  const DAY_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
  function timeKey(at) {
    const m = DAY_ONLY.exec(String(at || ""));
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], 23, 59, 59, 999).getTime();
    const t = Date.parse(String(at || ""));
    return isNaN(t) ? -Infinity : t;
  }

  // -- runtime ------------------------------------------------------------------------

  const nav = { id: null, fromView: null, fromPanel: null, trail: [], graphOpen: false, notesDraft: new Map(), shownDiffs: new Set() };
  const dc = { filter: "all", data: null };
  let lastLink = null; // the entry the last 「是」 wrote, for 撤销 (18.3)
  let lastOut = null; // the figure or table the last 「不属于论文」 put out, for 撤销 (18.3, 21.5)
  const res ={ open: new Set(), drafts: new Map() };
  let meCache = { epoch: -1, id: null, loaded: false };

  function now() { return new Date(); }
  // A day with no time is said as the day (「今天」, 「10月4日」), never a made-up hour.
  function when(at) {
    if (!at) return "";
    const m = DAY_ONLY.exec(String(at));
    if (!m) return RODesk._whenWords(at, now()) || String(at);
    const today = now();
    const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()) - new Date(+m[1], +m[2] - 1, +m[3])) / 86400000);
    if (days === 0) return t("今天");
    if (days === 1) return t("昨天");
    const month = [t("1月"), t("2月"), t("3月"), t("4月"), t("5月"), t("6月"),
      t("7月"), t("8月"), t("9月"), t("10月"), t("11月"), t("12月")][+m[2] - 1];
    const words = { year: +m[1], month, day: +m[3] };
    return +m[1] === today.getFullYear() ? t("{month}{day}日", words) : t("{year}年{month}{day}日", words);
  }

  function icon(type) {
    const d = ICONS[type === "ref" ? "reference" : type] || ICONS.file;
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("class", "node-icon");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
    return svg;
  }

  function link(text, cls, onClick, title) {
    const b = mkButton(text, "node-link" + (cls ? " " + cls : ""), onClick);
    if (title) b.title = title;
    return b;
  }

  function sec(title, cls) {
    const s = mk("section", "node-sec" + (cls ? " " + cls : ""));
    s.appendChild(mk("h3", "node-sec-title", title));
    return s;
  }

  async function meId() {
    if (meCache.epoch === state.dataEpoch && meCache.loaded) return meCache.id;
    const me = await apiGet("/api/me").catch(() => null);
    meCache = { epoch: state.dataEpoch, id: me && me.me ? me.me.id : null, loaded: true };
    return meCache.id;
  }

  // -- navigation ------------------------------------------------------------------

  // Open the node page for a node id (or a project-relative path the server
  // names a node by). From another section the page remembers where it was
  // opened from; from a node page it remembers the node before.
  function openNode(id) {
    if (!id) return;
    // 21.8: a node page opened from a panel gives the panel back with 返回 -- the panel on screen, as it can be opened again
    const from = currentView !== "node" && typeof panelReopener === "function" && typeof panel !== "undefined" && !panel.classList.contains("hidden")
      ? panelReopener(state.panelSubject) : null;
    if (typeof closePanel === "function") closePanel();
    if (currentView === "node") {
      if (nav.id && nav.id !== id) nav.trail.push(nav.id);
    } else {
      nav.fromView = currentView || "desk";
      nav.fromPanel = from;
      nav.trail = [];
    }
    if (nav.id !== id) {
      nav.graphOpen = false;
      nav.shownDiffs = new Set();
    }
    nav.id = id;
    delete views.node.dataset.loaded;
    if (currentView === "node") loadNode(views.node);
    else activateView("node");
    window.scrollTo(0, 0);
  }

  function back() {
    if (nav.trail.length) {
      nav.id = nav.trail.pop();
      nav.graphOpen = false;
      loadNode(views.node);
      window.scrollTo(0, 0);
      return;
    }
    const reopen = nav.fromPanel;
    nav.fromPanel = null;
    activateView(nav.fromView && nav.fromView !== "node" ? nav.fromView : "desk");
    if (typeof reopen === "function") reopen();   // the panel the page was opened from (21.8)
  }

  // The sidebar section the node page belongs to: where it was opened from.
  function section() {
    return nav.fromView || "desk";
  }

  // -- the node page -----------------------------------------------------------------

  async function loadNode(host, refresh) {
    const epoch = state.dataEpoch;
    const id = nav.id;
    if (!id) { activateView("desk"); return; }
    if (!refresh) { host.replaceChildren(mk("p", "empty-note", t("载入中…"))); lastLink = null; lastOut = null; }
    let page, history, notes, me;
    try {
      page = await apiGet("/api/node?node=" + encodeURIComponent(id));
      [history, notes, me] = await Promise.all([
        apiGet("/api/history?node=" + encodeURIComponent(page.id)).catch((err) => ({ failed: err })),
        apiGet("/api/notes?node=" + encodeURIComponent(page.id)).catch((err) => ({ failed: err })),
        meId(),
        RODesk.ensureContext(), // U4: whether this person edits or proposes
      ]);
    } catch (err) {
      if (epoch !== state.dataEpoch || nav.id !== id) return;
      host.innerHTML = "";
      host.appendChild(backBar());
      const box = mk("div", "node-failed");
      renderBlockingError(box, t("没能打开这一页"), err);
      host.appendChild(box);
      host.dataset.loaded = "1";
      return;
    }
    if (epoch !== state.dataEpoch || nav.id !== id || currentView !== "node") return;
    if (typeof clearProjectState === "function") clearProjectState();
    const top = window.scrollY;
    const typing = document.activeElement && host.contains(document.activeElement) && document.activeElement.classList.contains("node-note-input");
    host.innerHTML = "";
    const pageEl = mk("div", "node-page");
    pageEl.appendChild(backBar());
    renderHead(pageEl, page);
    // 22.2: 以它为依据的段落, the passages a file of the project supports (shown when there are some)
    if (window.ROLatex && page.path && ["script", "dataset", "figure", "file"].includes(page.type)) ROLatex.renderSupported(pageEl, page);
    if (window.ROWorkspace && window.ROWorkspace.renderResearchLinks) window.ROWorkspace.renderResearchLinks(pageEl, page.research_records);
    renderTraceSection(pageEl, page);
    renderTimelineSection(pageEl, page, history, notes, me);
    renderJudgments(pageEl, page);
    renderGraphSection(pageEl, page);
    host.appendChild(pageEl);
    host.dataset.loaded = "1";
    drawAllLines(pageEl);
    if (refresh) window.scrollTo(0, top);
    if (typing) {
      const input = pageEl.querySelector(".node-note-input");
      if (input) input.focus();
    }
  }

  function backBar() {
    const bar = mk("div", "node-back");
    const prev = nav.trail.length ? t("返回上一页") : t("返回{section}", { section: t(SECTION_TITLES[SECTION_OF_VIEW[nav.fromView]] || "") });
    bar.appendChild(link(prev, "", back));
    return bar;
  }

  function renderHead(host, page) {
    const head = mk("header", "node-head");
    const kind = mk("div", "node-kind");
    kind.append(icon(page.type), mk("span", null, t(page.type_label)));
    head.appendChild(kind);
    head.appendChild(mk("h2", "node-name", page.name || page.id));
    if (page.path) head.appendChild(mk("div", "node-path mono", page.path));
    else if (page.file) head.appendChild(mk("div", "node-path mono", page.file));
    const marks = mk("div", "node-marks");
    const d = page.details || {};
    if (page.type === "attempt") marks.appendChild(RODesk.verdictInline(d.verdict_status));
    if (page.path && page.exists === false) marks.appendChild(mk("span", "status-label tone-" + (page.tone === "quiet" ? "plain" : "clay"), t("文件不存在")));
    if (page.review) marks.appendChild(mk("span", "status-label tone-ochre", t("{n} 条关联待复核", { n: page.review })));
    if (page.paper_item && page.paper_item.out) marks.appendChild(mk("span", "status-label tone-plain", t("不属于论文")));
    const own = ownMark(page);
    if (own) marks.appendChild(own);
    if (marks.childElementCount) head.appendChild(marks);
    const actions = mk("div", "node-actions");
    const status = mk("div", "notice-status");
    let exporter = null;   // 22.4: 导出 PDF on a .tex draft's own page, its settings line and result under the head
    if (page.path && page.exists) {
      actions.appendChild(mkButton(t("查看内容"), "ws-text-link", () => openFilePanel(page.path, page.type === "script" ? "script" : undefined)));
      // 22.1: a .tex draft opens in the LaTeX editor, beside 查看内容 (the editor's server validator decides what it may open)
      if (/\.tex$/.test(page.path) && window.ROLatex) actions.appendChild(mkButton(t("编辑"), "ws-text-link", () => ROLatex.open(page.path)));
      if (/\.tex$/.test(page.path) && window.ROLatex) { exporter = ROLatex.exporter(page.path); actions.appendChild(exporter.button); }   // 22.4
      actions.appendChild(mkButton(t("打开"), "btn btn-small", () => openFile(page.path, false, status)));
      actions.appendChild(mkButton(t("在 Finder 中显示"), "btn btn-small", () => openFile(page.path, true, status)));
    }
    if (page.type === "attempt") {
      // U4: a member proposes a verdict instead of editing the official
      // table; someone not in the team yet cannot change it at all.
      const role = ROTeam.mode();
      const edit = role === "member" ? t("提议修改研究判断") : t("编辑这一行");
      if (role !== "none") actions.appendChild(mkButton(edit, "btn btn-small", () => { if (mayReplace()) openAttemptForm("update", page.id); }));
      if (d.basis) actions.appendChild(mkButton(t("当时的依据"), "ws-text-link", () => ROTeam.openEvidence(page.id, { number: d.number, title: d.description })));
    }
    if (page.paper_item && page.paper_item.file) {
      // 21.5: a figure or table's own page puts it out of the paper, or back
      actions.appendChild(outButton({ path: page.paper_item.file, label: page.name, paper: page.paper_item }, { quiet: true }, status));
    }
    if (page.type === "variable") actions.appendChild(mkButton(t("打开定义卡"), "ws-text-link", () => openVariableCard(page.card || page.id.slice("variable:".length))));
    if (page.paper) {
      // 12.13: a draft's own page marks it as the paper, or no longer.
      actions.appendChild(paperButton(page.paper.draft, page.paper.marked, status));
      marks.appendChild(mk("span", "status-label tone-" + (page.paper.marked ? "olive" : "plain"),
        page.paper.marked ? t("论文正文") : t("不是论文正文")));
      if (!head.contains(marks)) head.insertBefore(marks, actions.parentNode === head ? actions : null);
    }
    if (actions.childElementCount) head.append(actions, status);
    host.appendChild(head);
    if (exporter) host.appendChild(exporter.block);
    renderDetails(host, page);
  }

  async function openFile(path, reveal, status) {
    setStatus(status, "", t("处理中…"));
    try {
      const r = await apiPost("/api/open", { path: path, reveal: reveal });
      setStatus(status, "ok", reveal ? t("已在 Finder 中显示：{path}", { path: r.opened }) : t("已打开：{path}", { path: r.opened }));
    } catch (err) {
      setStatus(status, "err", reveal ? t("无法在 Finder 中显示") : t("无法打开"), err);
    }
  }

  function detailRow(dl, label, value) {
    if (value == null || value === "") return;
    dl.append(mk("dt", null, label), typeof value === "string" ? mk("dd", null, value) : wrapDd(value));
  }

  function wrapDd(el) {
    const dd = mk("dd");
    dd.appendChild(el);
    return dd;
  }

  function renderDetails(host, page) {
    const d = page.details || {};
    const dl = mk("dl", "node-details");
    if (page.type === "attempt") {
      detailRow(dl, t("日期"), d.date || "");
      detailRow(dl, t("途径"), d.description || "");
      detailRow(dl, t("变量"), d.variables || "");
      detailRow(dl, t("结果"), d.result || t("（无）"));
      detailRow(dl, t("研究判断"), RODesk.verdictInline(d.verdict_status));
      if (d.source_file) {
        // 12.11: the mono for the path only; 「第 N 行」 is words.
        const where = mk("span", "node-where");
        where.appendChild(link(d.source_file, "mono", () => openFilePanel(d.source_file)));
        if (d.source_line) where.append(t(" 第 {n} 行", { n: d.source_line }));
        detailRow(dl, t("出处"), where);
      }
      if (d.step_files_broken && d.step_files_broken.length) detailRow(dl, t("找不到的步骤脚本"), d.step_files_broken.join(t("、")));
    } else if (page.type === "claim") {
      detailRow(dl, t("原文"), d.sentence || "");
      if (d.line) detailRow(dl, t("位置"), t("第 {n} 行", { n: d.line }));
    } else if (page.type === "reference" || page.type === "ref") {
      detailRow(dl, "DOI", d.doi || "");
      detailRow(dl, t("作者"), Array.isArray(d.authors) ? d.authors.join(t("、")) : (d.authors || ""));
      detailRow(dl, t("年份"), d.year ? String(d.year) : "");
      detailRow(dl, t("刊物"), d.venue || "");
    } else if (page.type === "variable") {
      if (d.in_use != null) detailRow(dl, t("使用中"), t("第 {n} 版", { n: d.in_use }));
      if (d.card_state && d.card_state !== "ok") detailRow(dl, t("状态"), t("定义卡的记录现在无法读取"));
    }
    if (dl.childElementCount) host.appendChild(dl);
  }

  // -- 来龙去脉 (12.7) -------------------------------------------------------------------

  // The node page draws it with its repairs; the desk's side panel (DESIGN.md
  // 14.3, `opts.panel`) draws the same columns and lines without them, a file
  // opening through `opts.open`. Its words go through t() (14.6); the
  // columns' titles come from the engine in the request's language.
  function renderTraceSection(host, page, opts) {
    const o = opts || {};
    const s = sec(t("来龙去脉"), "node-trace-sec");
    const tr = page.trace || { columns: [], lines: [], breaks: [] };
    const refresh = () => loadNode(views.node, true);
    const undone = o.panel ? null : undoNotice(refresh);
    if (undone) s.appendChild(undone);
    if (tr.deeper) s.appendChild(mk("p", "node-sub", t("更上游还有 {n} 个文件，这里只画出最近的几层。", { n: tr.deeper })));
    const scroller = mk("div", "trace-scroll");
    const grid = mk("div", "trace");
    tr.columns.forEach((col, ci) => {
      const c = mk("div", "trace-col" + (col.key === "self" ? " is-self" : ""));
      c.dataset.col = String(ci);
      c.appendChild(mk("div", "trace-col-title", t(col.title)));
      col.items.forEach((item) => c.appendChild(traceItem(item, ci, o.open)));
      if (col.gap) c.appendChild(gapBox(page, col.gap, o.panel));
      if (!col.items.length && !col.gap) c.appendChild(mk("div", "trace-empty", t("没有")));
      grid.appendChild(c);
    });
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "trace-lines");
    svg.setAttribute("aria-hidden", "true");
    grid.appendChild(svg);
    grid._lines = tr.lines || [];
    // Columns share the width down to 120px each; below that the trace scrolls sideways.
    grid.style.minWidth = (tr.columns.length * 120 + Math.max(0, tr.columns.length - 1) * 32) + "px";
    scroller.appendChild(grid);
    s.appendChild(scroller);
    if (!o.panel) renderBelongs(s, page);
    // 22.3: a claim's 人工声明的依据文件, under the trace and never in its 依据 column; the gap there stays.
    const declared = (page.details || {}).declared || [];
    if (declared.length) s.appendChild(declaredLines(declared, "p", "trace-declared"));
    const other = (tr.breaks || []).filter((b) => ["no_generating_script", "no_attempt", "no_files", "no_backing"].indexOf(b.kind) < 0);
    other.forEach((b) => s.appendChild(mk("p", "trace-break" + (b.tone === "quiet" ? " quiet" : ""), b.path ? t("{label}：{path}", { label: t(b.label), path: b.path }) : t(b.label))));
    // 21.5: a script that names a file that is not there -- always a warning, with the file it may mean beside it.
    (tr.broken || []).forEach((b) => s.appendChild(brokenLine(b, { bare: !!o.panel, refresh: refresh, here: page.path })));
    host.appendChild(s);
    return s;
  }

  // How a file belongs to an attempt (14.3's membership rule), in words.
  function viaWord(via) {
    switch (via) {
      case "step_files": return t("步骤脚本");
      case "belongs_to": return t("人工关联");
      case "task": return t("任务登记");
      default: return via ? String(via) : "";
    }
  }

  function traceItem(item, col, open) {
    const self = !!item.self;
    const el = mk(self ? "div" : "button", "trace-item t-" + item.type + (self ? " self" : "") +
      (item.exists === false ? " missing" : ""));
    if (!self) {
      el.type = "button";
      el.addEventListener("click", () => (open || openNode)(item.id));
    }
    // The full name on hover for every card, this node's own included: a
    // long name is cut short with an ellipsis in a narrow window (12.11 sweep).
    el.title = item.path || item.file || item.label;
    el.dataset.node = item.id;
    el.dataset.col = String(col);
    const top = mk("span", "trace-item-head");
    top.append(icon(item.type), mk("span", "trace-item-name", item.label));
    el.appendChild(top);
    const where = item.path ? posixDir(item.path) : (item.file || "");
    if (where) {
      // the ellipsis falls on the left of a long path (direction: rtl); the <bdi> keeps the path itself left to right, so a folder
      // named 00_Current is not drawn as Current_00 (rtl alone moves the leading digits and underscore to the end)
      const dir = mk("span", "trace-item-dir mono");
      dir.appendChild(mk("bdi", null, where));
      el.appendChild(dir);
    }
    const flags = [];
    // 21.5: on a file's page (the engine gives `tone`) a missing file or an unreadable script is the warning's
    // when a broken link names it or the paper relies on it, a plain fact otherwise.
    const missing = item.tone === "quiet" ? "plain" : "clay";
    if (item.exists === false) flags.push([t("文件不存在"), missing]);
    if (item.unreadable) flags.push([t("暂时无法读取"), missing]);
    if (item.raw && item.type === "dataset") flags.push([t("原始数据"), "plain"]);
    if (item.member) flags.push([viaWord(item.member), "plain"]);
    if (item.note) flags.push([item.note, "plain"]);
    if (flags.length) {
      const f = mk("span", "trace-item-flags");
      flags.forEach(([text, tone]) => f.appendChild(mk("span", "status-label tone-" + tone, text)));
      el.appendChild(f);
    }
    const own = ownMark(item);
    if (own) el.appendChild(own);
    return el;
  }

  // A file's name: the last step of its project-relative path.
  function fileName(path) {
    const i = String(path).lastIndexOf("/");
    return i >= 0 ? String(path).slice(i + 1) : String(path);
  }

  function posixDir(path) {
    const i = String(path).lastIndexOf("/");
    return i > 0 ? String(path).slice(0, i) : "";
  }

  // A break, drawn where the missing piece would be, with its repair (not
  // in the desk's panel: `bare`). A quiet one (21.5: what the paper does not rely on) is the same box in no colour.
  function gapBox(page, gap, bare) {
    const box = mk("div", "trace-gap" + (gap.tone === "quiet" ? " quiet" : ""));
    box.appendChild(mk("div", "trace-gap-label", t(gap.label)));
    if (gap.cause) box.appendChild(mk("div", "trace-gap-cause", t(gap.cause)));
    if (gap.repair && !bare) box.appendChild(repairControl(page, gap.repair.type));
    return box;
  }

  // 「指定生成它的脚本」 (generates / writes from a chosen script; the write 补上来源 has always made), 「归入尝试」
  // (belongs_to: this file to a chosen attempt) or, on an attempt, 「添加文件」 (a chosen file to this attempt). Choose,
  // see the sentence it will record, then confirm. `page` is the node page, or what a row of a list stands for
  // (`type`, `id`, `path`, `name`, `choices`, and `refresh`, which reads the list again once it is written, 21.5).
  // The form is drawn when its button is first pressed: a list of rows would otherwise carry a long list of scripts
  // each.
  function repairControl(page, type) {
    const wrap = mk("div", "repair");
    const blocked = humanRecordsBlocked();
    const generating = type === "generates" || type === "writes";
    const label = generating ? t("指定生成它的脚本") : (page.type === "attempt" ? t("添加文件") : t("归入尝试"));
    let form = null;
    // An open chooser widens its column (the lines follow).
    const widen = (on) => {
      const col = wrap.closest ? wrap.closest(".trace-col") : null;
      if (!col) return;
      col.classList.toggle("repairing", on);
      drawAllLines(col.closest(".node-page") || col);
    };
    const trigger = mkButton(label, "btn btn-small", () => {
      if (!form) { form = buildForm(); wrap.appendChild(form); }
      trigger.classList.add("hidden");
      form.classList.remove("hidden");
      widen(true);
      form.select.focus();
    });
    if (blocked) { trigger.disabled = true; trigger.title = blocked; }
    function buildForm() {
      const choices = page.choices || {};
      let options;
      if (generating) options = (choices.scripts || []).map((s) => ({ value: s.path, text: s.path }));
      else if (page.type === "attempt") options = (choices.files || []).map((f) => ({ value: f.path, text: t(f.type_label) + "  " + f.path }));
      else {
        options = (choices.attempts || []).map((a) => ({
          value: a.id,
          text: (a.verdict_status && a.verdict_status.label ? a.verdict_status.label + " · " : "") + "#" +
            String(a.number || "").replace(/^#/, "") + " " + (a.title || ""),
        }));
      }
      const box = mk("div", "repair-form");
      const select = mk("select", "form-input repair-select");
      box.select = select;
      select.setAttribute("aria-label", generating ? t("生成它的脚本") : (page.type === "attempt" ? t("要关联的文件") : t("它属于的尝试")));
      const first = mk("option", null, generating ? t("选择生成它的脚本") : (page.type === "attempt" ? t("选择要关联的文件") : t("选择它属于的尝试")));
      first.value = "";
      select.appendChild(first);
      options.forEach((o) => {
        const opt = mk("option", null, o.text);
        opt.value = o.value;
        select.appendChild(opt);
      });
      const sentence = mk("p", "repair-sentence");
      const note = mk("input", "form-input repair-note");
      note.type = "text";
      note.placeholder = t("备注（可不填）");
      const status = mk("div", "notice-status");
      const go = mkButton(t("确认"), "btn btn-small btn-primary", () => writeRepair(page, type, select.value, note.value, status, [go, cancel]));
      const cancel = mkButton(t("取消"), "btn btn-small", () => {
        box.classList.add("hidden");
        trigger.classList.remove("hidden");
        widen(false);
        select.value = "";
        sentence.textContent = "";
        go.disabled = true;
      });
      go.disabled = true;
      select.addEventListener("change", () => {
        const chosen = options.find((o) => o.value === select.value);
        go.disabled = !chosen;
        sentence.textContent = chosen ? repairSentence(page, type, chosen) : "";
      });
      const row = mk("div", "repair-actions");
      row.append(go, cancel);
      box.append(select, sentence, note, row, status);
      const travels = travelsWords("link");
      if (travels) box.appendChild(mk("p", "node-sub writes", travels));
      if (!options.length) {
        box.innerHTML = "";
        box.appendChild(mk("p", "node-sub", generating ? t("项目里还没有脚本可选。") : t("没有可以选择的项目。")));
      }
      return box;
    }
    wrap.appendChild(trigger);
    return wrap;
  }

  function repairSentence(page, type, chosen) {
    const me = page.path || page.name;
    if (type === "generates") return t("将记下：{script} 生成 {file}", { script: chosen.value, file: me });
    if (type === "writes") return t("将记下：{script} 写出 {file}", { script: chosen.value, file: me });
    if (page.type === "attempt") return t("将记下：{file} 属于 {attempt}", { file: chosen.value, attempt: page.name });
    return t("将记下：{file} 属于 {attempt}", { file: me, attempt: chosen.text.replace(/^[^·]*·\s*/, "") });
  }

  async function writeRepair(page, type, value, note, status, buttons) {
    if (!value) return;
    let body;
    if (type === "generates" || type === "writes") body = { from: value, to: page.path, type: type };
    else if (page.type === "attempt") body = { from: value, to: page.id, type: "belongs_to" };
    else body = { from: page.path, to: value, type: "belongs_to" };
    if (note && note.trim()) body.note = note.trim();
    buttons.forEach((b) => { b.disabled = true; });
    setStatus(status, "", t("正在记下…"));
    let r;
    try {
      r = await apiPost("/api/mappings/add", body);
    } catch (err) {
      buttons.forEach((b) => { b.disabled = false; });
      setStatus(status, "err", type !== "belongs_to" ? t("没能指定生成它的脚本") : (page.type === "attempt" ? t("没能添加文件") : t("没能归入尝试")), err);
      return;
    }
    if (r.ingest_error) {
      setStatus(status, "err", t("已经写进 mappings.toml，但图谱还没有更新；稍后会自动重试"), r.ingest_error);
      return;
    }
    setStatus(status, "ok", t("已记下。"));
    if (page.refresh) await written(r, page.refresh);
    else loadNode(views.node, true);
  }

  // A write of a list's own (a row's action, 「是」) keeps the generation the POST returns, as 设为论文正文 does, and has
  // the page read again once -- the poll that follows finds nothing new (18.4 item 1). `again` is the list's own
  // reading, for this file evaluated alone.
  async function written(res, again) {
    if (res && typeof res.generation === "number" && typeof lastGeneration !== "undefined") lastGeneration = res.generation;
    if (typeof refreshCurrentView === "function") await refreshCurrentView();
    else await again();
  }

  // 12.13: a list kept out of the way -- the quiet chevron and 「展开」 (「收起」 once it is open).
  // `lazy`: the body is built when the fold is first opened -- a list of rows each with a fold of up to a dozen
  // old copies would otherwise build them all, and again at every filter click.
  function fold(summaryText, fill, cls, lazy) {
    const details = mk("details", "dc-fold" + (cls ? " " + cls : ""));
    const summary = mk("summary", "res-draft-summary");
    const word = mk("span", "dc-fold-word", t("展开"));
    summary.append(chevron(), mk("span", null, summaryText), word);
    const body = mk("div", "dc-fold-body");
    let filled = !lazy;
    if (filled) fill(body);
    details.append(summary, body);
    details.addEventListener("toggle", () => {
      if (!filled && details.open) { filled = true; fill(body); }
      word.textContent = details.open ? t("收起") : t("展开");
    });
    return details;
  }

  // 21.5: a script names a file that is not there. The line says so (a warning, whatever the file is for); when a
  // file of that name exists elsewhere in the project, 「是这个吗？」 offers the nearest and 「其他同名文件 n 个」 the rest,
  // each with the one action that writes the entry 补上来源 writes (`link`, from the engine): the script reads, or
  // writes, that file. Nothing is written without the click. `ctx.refresh` reads the page again, `ctx.bare` leaves
  // the actions out (the desk's side panel).
  function brokenLine(entry, ctx) {
    const box = mk("div", "dc-broken");
    // 21.7: on the script's own row (`ctx.here`, the path of the row or page the line sits on) the line does not name the
    // script again and says 读取 / 写出 once; where the line is about another script it names it by its file name, and the
    // path stands under it as quiet text. One sentence per direction and per case (13.6).
    const writes = entry.type === "writes", own = !!ctx && !!ctx.here && entry.script === ctx.here;
    const words = { script: fileName(entry.script || ""), target: entry.target || "" };
    box.appendChild(mk("div", "dc-rel bad", own
      ? (writes ? t("断链：写出 {target}，文件不存在", words) : t("断链：读取 {target}，文件不存在", words))
      : (writes ? t("断链：{script} 写出 {target}，文件不存在", words) : t("断链：{script} 读取 {target}，文件不存在", words))));
    if (!own && entry.script) box.appendChild(mk("div", "res-path dc-broken-path mono", entry.script));
    const candidates = entry.candidates || [];
    if (!candidates.length || (ctx && ctx.bare)) return box;
    const status = mk("div", "notice-status");
    const buttons = [];
    const yes = (candidate) => {
      const b = mkButton(t("是"), "btn btn-small", () => confirmCandidate(entry, candidate, ctx, status, buttons));
      const blocked = humanRecordsBlocked();
      const travels = travelsWords("link");
      b.title = candidateSentence(entry, candidate);
      if (travels) b.title += "\n" + travels;
      if (blocked) { b.disabled = true; b.title = blocked; }
      buttons.push(b);
      return b;
    };
    const maybe = mk("div", "dc-maybe");
    maybe.append(mk("span", null, t("是这个吗？")), mk("span", "mono dc-maybe-path", candidates[0].path), yes(candidates[0]));
    box.appendChild(maybe);
    if (candidates.length > 1) {
      box.appendChild(fold(t("其他同名文件 {n} 个", { n: candidates.length - 1 }), (body) => candidates.slice(1).forEach((c) => {
        const row = mk("div", "dc-candidate");
        row.append(mk("span", "mono dc-maybe-path", c.path), yes(c));
        body.appendChild(row);
      })));
    }
    box.appendChild(status);
    return box;
  }

  function candidateSentence(entry, candidate) {
    const words = { script: entry.script || "", file: candidate.path };
    if (candidate.link.type === "reads") return t("将记下：{script} 读取 {file}", words);
    return candidate.link.type === "generates" ? t("将记下：{script} 生成 {file}", words) : t("将记下：{script} 写出 {file}", words);
  }

  // 「是」: the entry is written at once, the page reads again, and 撤销 (18.3) takes it back -- the same entry's removal,
  // which 「删除标注」 on the link does too.
  async function confirmCandidate(entry, candidate, ctx, status, buttons) {
    buttons.forEach((b) => { b.disabled = true; });
    setStatus(status, "", t("正在记下…"));
    let r;
    try {
      r = await apiPost("/api/mappings/add", candidate.link);
    } catch (err) {
      buttons.forEach((b) => { b.disabled = false; });
      setStatus(status, "err", t("没能记下这条连线"), err);
      return;
    }
    if (r.ingest_error) {
      setStatus(status, "err", t("已经写进 mappings.toml，但图谱还没有更新；稍后会自动重试"), r.ingest_error);
      return;
    }
    setStatus(status, "ok", t("已记下。"));
    lastLink = { link: candidate.link, entry: entry, file: candidate.path };
    await written(r, ctx.refresh);
  }

  // 撤销 after 「是」, drawn on the page the write reloaded (until used, or the next write, or the next fresh visit).
  function undoNotice(refresh) {
    if (!lastLink) return null;
    const box = mk("div", "dc-undo");
    const status = mk("span", "notice-status");
    const done = lastLink;
    const undo = mkButton(t("撤销"), "btn btn-small", async () => {
      undo.disabled = true;
      setStatus(status, "", t("正在撤销…"));
      let r;
      try {
        r = await apiPost("/api/mappings/delete", done.link);
      } catch (err) {
        undo.disabled = false;
        setStatus(status, "err", t("没能撤销"), err);
        return;
      }
      lastLink = null;
      await written(r, refresh);
    });
    const sentence = t("已记下：{script} {relation} {file}。", { script: done.entry.script || "", relation: t(done.entry.relation), file: done.file });
    box.append(mk("span", "dc-undo-text", sentence), undo, status);
    return box;
  }

  // The attempt(s) it belongs to and the variable versions it uses, as a
  // line under the trace; no attempt is a gap with 「归入尝试」.
  function renderBelongs(host, page) {
    const trace = page.trace || {};
    if (page.type === "attempt") {
      // 12.7: 「添加文件」 attaches more scripts, data and figures to it (21.6).
      if (!(trace.breaks || []).some((b) => b.kind === "no_files")) {
        const more = mk("div", "trace-belongs");
        more.appendChild(mk("span", "trace-belongs-word", t("还有文件属于这条尝试？")));
        more.appendChild(repairControl(page, "belongs_to"));
        host.appendChild(more);
      }
      return;
    }
    if (page.type === "variable") return;
    const attempts = trace.attempts || [];
    const brk = (trace.breaks || []).find((b) => b.kind === "no_attempt");
    const line = mk("div", "trace-belongs");
    if (attempts.length) {
      line.appendChild(mk("span", "trace-belongs-word", t("属于")));
      attempts.forEach((a) => {
        const one = mk("span", "trace-attempt");
        one.appendChild(RODesk.statusLabel(a.verdict_status));
        one.appendChild(link("#" + String(a.number || "").replace(/^#/, "") + " " + (a.title || ""), "", () => openNode(a.id)));
        const via = (a.via || []).map((v) => viaWord(v.via)).filter((x, i, all) => all.indexOf(x) === i);
        if (via.length) one.appendChild(mk("span", "node-sub-inline", t("（{text}）", { text: via.join(t("、")) })));
        line.appendChild(one);
      });
      host.appendChild(line);
    } else if (brk && (page.type === "script" || page.type === "dataset" || page.type === "figure")) {
      const gap = mk("div", "trace-gap wide" + (brk.tone === "quiet" ? " quiet" : ""));
      gap.appendChild(mk("div", "trace-gap-label", t(brk.label)));
      gap.appendChild(repairControl(page, "belongs_to"));
      host.appendChild(gap);
    }
    const vars = trace.variables || [];
    if (vars.length) {
      const v = mk("div", "trace-belongs");
      v.appendChild(mk("span", "trace-belongs-word", t("使用变量")));
      vars.forEach((x) => {
        const one = mk("span", "trace-attempt");
        const name = link(t("{variable} 第 {n} 版", { variable: x.variable, n: x.version }), "", () => openNode("variable:" + x.variable));
        if (x.reference && x.reference.label) name.title = x.reference.label;
        one.appendChild(name);
        one.appendChild(mk("span", "node-sub-inline", x.matched_by === "output" ? t("（定义卡写明输出到这里）") : t("（按列名 {field} 对上）", { field: x.field || "" })));
        v.appendChild(one);
      });
      host.appendChild(v);
    }
  }

  // The lines between columns, drawn after layout (and again when the
  // window changes size). A line joins the nearest pair of its ends that
  // sit in an earlier and a later column.
  function drawLines(grid) {
    const svg = grid.querySelector(".trace-lines");
    if (!svg) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const box = grid.getBoundingClientRect();
    svg.setAttribute("width", String(grid.scrollWidth));
    svg.setAttribute("height", String(grid.scrollHeight));
    const els = new Map();
    grid.querySelectorAll(".trace-item").forEach((el) => {
      const list = els.get(el.dataset.node) || [];
      list.push(el);
      els.set(el.dataset.node, list);
    });
    (grid._lines || []).forEach((l) => {
      let best = null;
      (els.get(l.from) || []).forEach((a) => (els.get(l.to) || []).forEach((b) => {
        const d = Number(b.dataset.col) - Number(a.dataset.col);
        if (d > 0 && (!best || d < best.d)) best = { a: a, b: b, d: d };
      }));
      if (!best) return;
      const ra = best.a.getBoundingClientRect();
      const rb = best.b.getBoundingClientRect();
      const x1 = ra.right - box.left, y1 = ra.top + ra.height / 2 - box.top;
      const x2 = rb.left - box.left, y2 = rb.top + rb.height / 2 - box.top;
      const mid = (x1 + x2) / 2;
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", "M" + x1 + " " + y1 + " C" + mid + " " + y1 + " " + mid + " " + y2 + " " + x2 + " " + y2);
      path.setAttribute("class", "trace-line" + (l.human ? " human" : "") + (l.status === "pending" ? " pending" : "") +
        (l.review ? " review" : ""));
      const title = document.createElementNS(SVG_NS, "title");
      // The relation in the screen's language, by its type (13.6).
      const relation = typeof RODesk !== "undefined" && RODesk.relationWord ? RODesk.relationWord(l.type) : l.relation;
      title.textContent = l.human ? t("{relation}（人工标注）", { relation: relation }) : relation;
      path.appendChild(title);
      svg.appendChild(path);
      if (l.human) {
        const dot = document.createElementNS(SVG_NS, "circle");
        dot.setAttribute("cx", String(mid));
        dot.setAttribute("cy", String((y1 + y2) / 2));
        dot.setAttribute("r", "3");
        dot.setAttribute("class", "trace-dot");
        svg.appendChild(dot);
      }
    });
  }

  function drawAllLines(root) {
    const run = () => root.querySelectorAll(".trace").forEach(drawLines);
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else run();
  }

  let resizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (currentView === "node" && views.node) drawAllLines(views.node);
    }, 120);
  });

  // -- 改动与备注 (12.6) ---------------------------------------------------------------

  function renderTimelineSection(host, page, history, notes, me) {
    const s = sec(t("改动与备注"));
    const hist = history && !history.failed ? history : null;
    const noteList = notes && !notes.failed ? (notes.notes || []) : [];
    if (history && history.failed) {
      const box = mk("p", "trace-break");
      renderBlockingError(box, t("这里的历史现在读不到"), history.failed);
      s.appendChild(box);
    } else if (hist && hist.reason && !(hist.versions || []).length) {
      s.appendChild(mk("p", "node-sub", t(hist.reason)));
    }
    if (hist && (page.type === "section" || page.type === "claim") && hist.path) {
      s.appendChild(mk("p", "node-sub", t("下面的版本是它所在的文稿 {path} 的版本。", { path: hist.path })));
    }
    if (notes && notes.failed) {
      const box = mk("p", "trace-break");
      renderBlockingError(box, t("这里的备注现在读不到"), notes.failed);
      s.appendChild(box);
    } else if (notes && notes.stale) {
      s.appendChild(mk("p", "trace-break", t("{reason}；下面是图谱上次读到的备注。", { reason: notes.message || t("备注记录文件现在无法读取") })));
    }
    const entries = timeline(hist, noteList, page.links);
    if (!entries.length) s.appendChild(mk("p", "node-empty", t("还没有记录到改动或备注。")));
    else {
      const ul = mk("ul", "node-timeline");
      let diffs = 0;
      entries.forEach((e) => {
        const li = mk("li", "tl-row kind-" + e.kind);
        li.appendChild(mk("span", "tl-when", when(e.at)));
        const main = mk("div", "tl-main");
        if (e.kind === "version") {
          renderVersion(main, page, hist, e, diffs < DIFFS_AUTO);
          if (e.prev) diffs += 1;
        } else if (e.kind === "verdict") {
          main.appendChild(mk("div", "tl-what", e.words));
          main.appendChild(mk("div", "tl-meta", [e.v.who_label, sourceWords(e.v)].filter(Boolean).join(" · ")));
          if (e.v.approved_by) main.appendChild(mk("div", "tl-meta", t("经 {who} 批准", { who: e.v.approved_by_label || e.v.approved_by })));
          if (e.v.note) main.appendChild(mk("p", "tl-note", e.v.note));
        } else if (e.kind === "card") {
          const act = t((typeof ACT_WORDS !== "undefined" && ACT_WORDS[e.v.act]) || e.v.act || t("记录"));
          main.appendChild(mk("div", "tl-what", act + (e.v.number ? t("第 {n} 版", { n: e.v.number }) : "")));
          main.appendChild(mk("div", "tl-meta", e.v.who_label || ""));
          if (e.v.note) main.appendChild(mk("p", "tl-note", e.v.note));
        } else if (e.kind === "note") {
          renderNote(main, page, e.note, me);
        } else if (e.kind === "link") {
          main.appendChild(mk("div", "tl-what", t("连线：{link}", { link: linkSentence(e.link) })));
          main.appendChild(mk("div", "tl-meta", [e.m.by_label || "", t("人工标注")].filter(Boolean).join(" · ")));
          if (e.m.note) main.appendChild(mk("p", "tl-note", e.m.note));
        } else if (e.kind === "judgment") {
          main.appendChild(mk("div", "tl-what", judgmentSentence(e.j.verdict, linkSentence(e.link))));
          if (e.j.at_label) main.appendChild(mk("div", "tl-meta", e.j.at_label));
          if (e.j.note) main.appendChild(mk("p", "tl-note", e.j.note));
        }
        li.appendChild(main);
        ul.appendChild(li);
      });
      s.appendChild(ul);
    }
    s.appendChild(noteForm(page, notes));
    host.appendChild(s);
  }

  function renderVersion(host, page, hist, e, auto) {
    const v = e.v;
    const head = mk("div", "tl-what");
    if (!e.prev) head.textContent = v.version === "worktree" ? t("工作区里还没有提交的改动") : t("最早记下的版本");
    else head.textContent = v.version === "worktree" ? t("工作区里还没有提交的改动") : (v.kind === "data" ? t("数据有改动") : t("内容有改动"));
    host.appendChild(head);
    const meta = [v.who_label, sourceWords(v)];
    if (v.approved_by) meta.push(t("经 {who} 批准", { who: v.approved_by_label || v.approved_by }));
    host.appendChild(mk("div", "tl-meta", meta.filter(Boolean).join(" · ")));
    if (v.note && v.version !== "worktree") host.appendChild(mk("p", "tl-note", v.note));
    if (!e.prev) {
      const words = tableWords(v.summary);
      if (words) host.appendChild(mk("p", "tl-summary", words));
      return;
    }
    const slot = mk("div", "tl-diff");
    host.appendChild(slot);
    const key = String(e.prev.version) + ".." + String(v.version);
    const load = () => loadDiff(slot, page, hist, e.prev, v);
    if (auto || nav.shownDiffs.has(key)) load();
    else slot.appendChild(mkButton(t("查看这一版的改动"), "btn btn-small", () => { nav.shownDiffs.add(key); load(); }));
  }

  async function loadDiff(slot, page, hist, a, b) {
    slot.innerHTML = "";
    slot.appendChild(mk("span", "node-sub", t("载入中…")));
    let d;
    try {
      d = await apiGet("/api/history/diff?node=" + encodeURIComponent(hist.node || page.id) + "&a=" +
        encodeURIComponent(a.version) + "&b=" + encodeURIComponent(b.version));
    } catch (err) {
      slot.innerHTML = "";
      const box = mk("p", "trace-break");
      renderBlockingError(box, t("没能比较这两个版本"), err);
      slot.appendChild(box);
      return;
    }
    slot.innerHTML = "";
    // 12.13: a table leads with its rows and columns; a small one shows its
    // line diff below, a large one only says it was left out.
    const words = d.summary_words || "";
    if (words) slot.appendChild(mk("p", "tl-summary", words));
    if (d.diff) slot.appendChild(diffBlock(diffRows(d.diff), d.truncated));
    else if (d.diff_left_out) slot.appendChild(mk("p", "node-sub", t("表格较大：只比较行和列，不逐行对比。")));
    else if (!words && d.same) slot.appendChild(mk("p", "tl-summary", t("内容相同")));
  }

  function diffBlock(rows, truncated) {
    const wrap = mk("div", "diff");
    const render = (all) => {
      wrap.innerHTML = "";
      const shown = all ? rows : rows.slice(0, DIFF_SHOWN);
      shown.forEach((r) => wrap.appendChild(mk("div", "dl-row " + r.cls, r.text || " ")));
      if (rows.length > DIFF_SHOWN) {
        const more = mkButton(all ? t("收起") : t("显示其余 {n} 行", { n: rows.length - DIFF_SHOWN }), "btn btn-small diff-more has-chevron",   // 12.13: the chevron, turned while the rest is shown
          () => render(!all));
        more.setAttribute("aria-expanded", String(all));
        wrap.appendChild(more);
      }
      if (truncated) wrap.appendChild(mk("p", "node-sub", t("改动太长，只比较了开头的一部分。")));
    };
    render(false);
    return wrap;
  }

  function renderNote(host, page, note, me) {
    const head = mk("div", "tl-what", t("备注", { n: 1 }));
    host.appendChild(head);
    host.appendChild(mk("div", "tl-meta", note.label || note.name || note.by || t("最初的研究者")));
    const text = mk("p", "tl-note" + (note.withdrawn ? " withdrawn" : ""), note.text || "");
    host.appendChild(text);
    if (note.withdrawn) {
      host.appendChild(mk("div", "tl-meta", note.withdrawn_at ? t("已撤回（{when}）", { when: when(note.withdrawn_at) }) : t("已撤回")));
      return;
    }
    if (noteIsMine(note, me)) {
      const status = mk("div", "notice-status");
      const b = mkButton(t("撤回"), "btn btn-small", async () => {
        b.disabled = true;
        setStatus(status, "", t("正在撤回…"));
        try {
          await apiPost("/api/notes", { action: "withdraw", id: note.id });
        } catch (err) {
          b.disabled = false;
          setStatus(status, "err", t("没能撤回这条备注"), err);
          return;
        }
        loadNode(views.node, true);
      });
      const blocked = humanRecordsBlocked();
      if (blocked) { b.disabled = true; b.title = blocked; }
      const row = mk("div", "tl-actions");
      row.appendChild(b);
      host.append(row, status);
    }
  }

  // 12.12: in a member's working copy a note, a link judgment or a drawn
  // link travels without approval -- said where it is made.
  function travelsWords(kind, ctx) {
    const c = ctx || (typeof RODesk !== "undefined" ? RODesk.context() : null);
    if (!c || c.mode !== "member") return "";
    const me = c.me && c.me.me ? c.me.me.id : t("你的邮箱");
    const what = { note: t("这条备注"), link: t("这条连线"), judgment: t("你的连线确认"),
      unlink: t("这次删除"), paper: t("「设为论文正文」的标记"), notinpaper: t("「不属于论文」的标记") }[kind] || t("这条记录");
    const record = kind === "link" ? t("正式的 mappings.toml") : (kind === "paper" || kind === "notinpaper") ? t("正式的 papers.toml") : t("正式记录");
    const then = kind === "unlink" ? t("PI 下次发布时从正式的 mappings.toml 里删去这条连线")
      : t("PI 下次发布时加入{record}", { record });
    const mine = c.share && c.share.mine && c.share.mine.path;
    const where = mine ? t("你自己的提议文件夹") : t("公盘的「{folder}」", { folder: "提议/" + me + "/" });
    return t("{what}先记在你的工作副本里；下次同步时写入{where}，{then}，署你的名字，不需要批准。", { what, where, then });
  }
  function noteForm(page, notes) {
    const form = mk("div", "node-note");
    const input = mk("textarea", "form-input node-note-input");
    input.rows = 3;
    input.placeholder = t("写一条备注：为什么这样做、要注意什么");
    input.setAttribute("aria-label", t("备注", { n: 1 }));
    input.value = nav.notesDraft.get(page.id) || "";
    input.addEventListener("input", () => nav.notesDraft.set(page.id, input.value));
    const status = mk("div", "notice-status");
    const add = mkButton(t("添加备注"), "btn btn-small", async () => {
      const text = input.value.trim();
      if (!text) { setStatus(status, "err", t("备注是空的")); return; }
      add.disabled = true;
      setStatus(status, "", t("正在保存…"));
      try {
        await apiPost("/api/notes", { action: "add", node: page.id, text: text });
      } catch (err) {
        add.disabled = false;
        setStatus(status, "err", t("备注没有保存"), err);
        return;
      }
      nav.notesDraft.delete(page.id);
      loadNode(views.node, true);
    });
    const blocked = humanRecordsBlocked() || (notes && notes.trusted === false ? (notes.message || t("备注记录文件现在无法写入")) : null);
    if (blocked) { add.disabled = true; add.title = blocked; }
    const row = mk("div", "tl-actions");
    row.appendChild(add);
    form.append(input, row, status);
    const travels = travelsWords("note");
    if (travels) form.appendChild(mk("p", "node-sub writes", travels));
    return form;
  }

  // -- 连线确认 ----------------------------------------------------------------------------

  function renderJudgments(host, page) {
    const s = sec(t("连线确认"));
    const links = page.links || [];
    if (!links.length) {
      s.appendChild(mk("p", "node-empty", t("还没有和它关联的连线。")));
      host.appendChild(s);
      return;
    }
    s.appendChild(mk("p", "node-sub", t("机器提取的关联由你确认或否决；人工标注的关联来自 mappings.toml。")));
    const travels = travelsWords("judgment");
    if (travels) s.appendChild(mk("p", "node-sub writes", travels));
    const ul = mk("ul", "node-links");
    const render = (all) => {
      ul.innerHTML = "";
      (all ? links : links.slice(0, LINKS_SHOWN)).forEach((l) => ul.appendChild(linkRow(page, l)));
      if (links.length > LINKS_SHOWN) {
        const li = mk("li", "node-links-more");
        const more = mkButton(all ? t("收起") : t("显示全部 {n} 条", { n: links.length }), "btn btn-small has-chevron", () => render(!all));   // 12.13
        more.setAttribute("aria-expanded", String(all));
        li.appendChild(more);
        ul.appendChild(li);
      }
    };
    render(false);
    s.appendChild(ul);
    host.appendChild(s);
  }

  function linkRow(page, l) {
    const li = mk("li", "link-row" + (l.status === "rejected" ? " rejected" : ""));
    const head = mk("div", "link-head");
    const other = l.other || {};
    const srcEl = l.src === page.id ? mk("span", "link-self", l.src_label) : link(l.src_label, "", () => openNode(l.src));
    const dstEl = l.dst === page.id ? mk("span", "link-self", l.dst_label) : link(l.dst_label, "", () => openNode(l.dst));
    head.append(srcEl, mk("span", "link-rel", t(l.relation)), dstEl);
    const tone = l.human ? "plain" : (l.review || l.conflict) ? "ochre" : l.status === "confirmed" ? "olive" : l.status === "rejected" ? "gray" : "plain";
    head.appendChild(mk("span", "status-label tone-" + tone, linkStateWords(l)));
    const own = ownMark(l);
    if (own) head.appendChild(own);
    li.appendChild(head);
    // 12.11: a path in the mono, 「第 N 行」 in the sans.
    const where = mk("div", "tl-meta");
    (l.evidence || []).forEach((e, i) => {
      if (i) where.append(t("；"));
      if (e.file && e.file !== l.other.path && e.file !== (page.path || "")) where.append(mk("span", "mono", e.file), " ");
      where.append(t("第 {n} 行", { n: e.line }));
      if (e.callee) where.append(t("（"), mk("span", "mono", e.callee), t("）"));
      // 15.3: a link made through a confirmed answer carries it.
      if (e.anchor) where.append(" ", t("{global} 已确认指{folder}", { global: "$" + e.anchor.global, folder: stataFolder(e.anchor.folder) }));
    });
    if ((l.evidence || []).length) li.appendChild(where);
    if (l.judgement && (l.review || l.conflict) && l.judgement.label) li.appendChild(mk("div", "tl-meta", l.judgement.label));
    if (l.judgement && l.judgement.note) li.appendChild(mk("p", "tl-note", l.judgement.note));
    if (other.path && other.type !== page.type) li.title = other.path;
    const actions = mk("div", "link-actions");
    const status = mk("div", "notice-status");
    const blocked = humanRecordsBlocked();
    const buttons = [];
    judgeActions(l).forEach((a) => {
      const text = a === "propose_remove" ? t("提议删除这条连线") : a === "delete" ? t("删除标注") : a === "confirmed" ? t("确认")
        : a === "rejected" ? t("否决") : t("撤回");
      const b = mkButton(text, "btn btn-small", () => judge(l, a, status, buttons));
      if (blocked) { b.disabled = true; b.title = blocked; }
      buttons.push(b);
      actions.appendChild(b);
    });
    li.append(actions, status);
    return li;
  }

  async function judge(l, verdict, status, buttons) {
    // A 「源自」 line never travels in a packet (14.2): the no-approval sentence is never said of it.
    const travels = l.type === "derives_from" ? "" : travelsWords("unlink");
    if (verdict === "propose_remove") { await proposeRemoval(l, status, buttons); return; }
    if (verdict === "delete") {
      const epoch = state.dataEpoch, id = nav.id;
      if (!(await ask(t("删除这条人工标注？\n\n{link}\n\n它会从 .researchos/mappings.toml 里移除。", { link: linkSentence(l) }) +
        (travels ? "\n\n" + travels : ""), { yes: t("删除标注"), danger: true }))) return;
      if (epoch !== state.dataEpoch || nav.id !== id) return; // the project or the page changed while the question stood
    }
    buttons.forEach((b) => { b.disabled = true; });
    setStatus(status, "", t("正在记下…"));
    try {
      if (verdict === "delete") {
        const r = await apiPost("/api/mappings/delete", mappingEnds(l));
        if (r.ingest_error) {
          setStatus(status, "err", t("已经从 mappings.toml 删除，但图谱还没有更新；稍后会自动重试"), r.ingest_error);
          return;
        }
      } else {
        await apiPost("/api/judgements", { src: l.src, dst: l.dst, type: l.type, extractor: l.extractor, verdict: verdict });
      }
    } catch (err) {
      buttons.forEach((b) => { b.disabled = false; });
      setStatus(status, "err", (verdict === "delete" && lineRefusal(err)) || (verdict === "delete" ? t("没能删除这条标注") : t("没能记下这条连线确认")), err);
      return;
    }
    loadNode(views.node, true);
  }

  // A refused 「源自」 line says the route map's own sentence (8.8), when the map is loaded.
  function lineRefusal(err) {
    return typeof RORouteMap !== "undefined" && RORouteMap.lineRefusal ? RORouteMap.lineRefusal(err && err.state) : null;
  }

  // A member removes a 「源自」 line by proposing it (14.2), as the desk's map and panel do.
  async function proposeRemoval(l, status, buttons) {
    const epoch = state.dataEpoch, id = nav.id;
    if (!(await ask(t("提议删除这条连线？PI 批准后它才会从路线图上消失。"), { yes: t("提议删除这条连线") }))) return;
    if (epoch !== state.dataEpoch || nav.id !== id) return; // the project or the page changed while the question stood
    buttons.forEach((b) => { b.disabled = true; });
    setStatus(status, "", t("正在写入公盘…"));
    try {
      await apiPost("/api/proposals", { kind: "route_link", op: "remove", child: l.src, parent: l.dst, write: true });
    } catch (err) {
      buttons.forEach((b) => { b.disabled = false; });
      setStatus(status, "err", lineRefusal(err) || t("没能删除这条连线"), err);
      return;
    }
    setStatus(status, "ok", t("已把删除这条连线作为提议交给 PI。"));
    if (typeof markViewsStale === "function") markViewsStale(); // the desk marks the line 提议删除
    if (typeof RODesk !== "undefined" && RODesk.refreshSidebar) RODesk.refreshSidebar();
  }

  // -- 关系图 (the canvas, scoped to this node's neighbourhood) ----------------------------

  function renderGraphSection(host, page) {
    const s = sec(t("关系图"));
    const canvasable = ["script", "dataset", "figure"].indexOf(page.type) >= 0 && page.in_index;
    if (!canvasable) {
      s.appendChild(mk("p", "node-empty", t("关系图只画脚本、数据和图表；它的关联见上面的来龙去脉。")));
      host.appendChild(s);
      return;
    }
    const holder = mk("div", "node-graph" + (nav.graphOpen ? "" : " hidden"));
    const toggle = mkButton(nav.graphOpen ? t("收起关系图") : t("打开关系图"), "btn btn-small has-chevron", () => {   // 12.13: the chevron, turned when it is open
      nav.graphOpen = !nav.graphOpen;
      toggle.textContent = nav.graphOpen ? t("收起关系图") : t("打开关系图");
      toggle.setAttribute("aria-expanded", String(nav.graphOpen));
      holder.classList.toggle("hidden", !nav.graphOpen);
      if (nav.graphOpen) RCECanvas.load(holder, "near:" + page.id);
    });
    toggle.setAttribute("aria-expanded", String(nav.graphOpen));
    s.appendChild(toggle);
    s.appendChild(holder);
    host.appendChild(s);
    if (nav.graphOpen) RCECanvas.load(holder, "near:" + page.id);
  }

  // -- 图表与论断 (12.9) ---------------------------------------------------------------------

  // 图表与论断 (12.9). A row says its state in the colour 21.5 gives it: the warning colour for a figure or table the
  // chosen paper includes that is not complete, plain for the rest (`trace.tone`, from the engine's one rule), olive
  // for a complete one.
  function stateLabel(trace) {
    const value = trace || {};
    const tone = value.tone === "warning" ? "clay" : value.tone === "quiet" ? "plain" : value.tone === "ok" ? "olive" : traceTone(value.state);
    const el = mk("span", "status-label tone-" + tone, t(value.label || ""));
    if (value.breaks && value.breaks.length && !(value.causes && value.causes.length)) el.title = value.breaks.map((text) => t(text)).join(t("；"));
    return el;
  }

  // Why a row is not complete, in words on the row (21.5), not in a tooltip.
  function causeLine(trace) {
    const found = (trace && trace.causes) || [];
    if (!found.length) return null;
    return mk("span", "res-cause" + (trace.tone === "warning" ? " warn" : ""), found.map((c) => t(c.label)).join(t("；")));
  }

  // 21.5: the small picture on a figure's row. The engine says whether the asset route can serve it (`thumb`: a png,
  // jpeg, gif or webp that is there and not too large); it loads when it scrolls into view, and one that cannot be
  // read leaves no broken image behind.
  function thumbnail(item) {
    if (!item.thumb || !item.path) return null;
    const img = mk("img", "res-thumb");
    img.alt = "";
    img.loading = "lazy";
    img.src = "/api/workspace/asset?path=" + encodeURIComponent(item.path);
    img.addEventListener("error", () => { if (img.remove) img.remove(); });
    return img;
  }

  // A quiet field of a row: its label (already in the page's language), then its values (links or plain text), as
  // `res-field`.
  function fieldLine(label, parts) {
    const line = mk("div", "res-field");
    line.appendChild(mk("span", "res-field-label", label));
    parts.forEach((part, i) => {
      if (i) line.appendChild(mk("span", "res-field-sep", t("、")));
      line.appendChild(part);
    });
    return line;
  }

  // The attempts a row belongs to (21.5), as '#n 描述' (the engine's `attempt_labels`), the first two and how many
  // there are in all; nothing at all for a row with none -- lacking an attempt is a warning only where the paper
  // includes the file, and that is the row's state.
  function attemptsLine(ids, labels) {
    if (!ids || !ids.length) return null;
    const names = labels || {};
    const parts = ids.slice(0, 2).map((id) => link(names[id] || id, "", () => openNode(id), t("打开它的来龙去脉")));
    const line = fieldLine(t("尝试"), parts);
    if (ids.length > 2) line.appendChild(mk("span", "res-field-more", t("等 {n} 条", { n: ids.length })));
    line.classList.add("res-attempts");
    return line;
  }

  // The drafts that include a figure or table (21.5): one row names them all. Two of one name carry their nearest
  // folder (`where`, from the engine).
  function draftsLine(item, ctx) {
    if (!item.drafts || !item.drafts.length) return null;
    const nodes = ctx.nodes || {};
    const where = ctx.where || {};
    const parts = item.drafts.map((file) => {
      const name = file.split("/").pop();
      const shown = where[file] ? t("{name}（{folder}）", { name: name, folder: where[file] }) : name;
      return nodes[file] ? link(shown, "", () => openNode(nodes[file]), t("打开这份文稿的页面")) : mk("span", null, shown);
    });
    const line = fieldLine(t("出现在"), parts);
    line.classList.add("res-drafts-line");
    return line;
  }

  // 「不属于论文」 / 「放回论文」 on a figure or table (21.5): one entry in papers.toml, written at once; the row moves,
  // and 撤销 (18.3) stands at the top of the page until used. In a member's copy it travels with the next sync.
  function outButton(item, ctx, status) {
    const out = !!(item.paper && item.paper.out);
    const b = mkButton(out ? t("放回论文") : t("不属于论文"), "btn btn-small", async () => {
      const kept = lastOut;  // 撤销 is drawn by the reload the write ends with, so it is set before it
      lastOut = !out && !ctx.quiet ? { file: item.path, name: item.title || item.label || item.path } : null;
      const done = await writePaper({ file: item.path, not_in_paper: !out }, status, out ? t("已放回论文。") : t("已放到「不属于论文」里。"), b);
      if (!done) lastOut = kept;
    });
    const blocked = humanRecordsBlocked();
    if (blocked) { b.disabled = true; b.title = blocked; }
    const travels = travelsWords("notinpaper");
    if (travels) b.title = (b.title ? b.title + "\n" : "") + travels;
    return b;
  }

  function resultRow(item, ctx) {
    const li = mk("li", "res-row");
    li.appendChild(mk("span", "res-kind", t(item.kind || item.type_label || "")));
    const picture = thumbnail(item);
    if (picture) li.appendChild(picture);
    const main = mk("div", "res-main");
    const name = link(item.title || item.label, "", () => openNode(item.id), t("打开它的来龙去脉"));
    main.appendChild(name);
    if (item.exists === false) main.appendChild(mk("span", "status-label tone-" + (item.in_paper ? "clay" : "plain"), t("文件不存在")));
    const own = ownMark(item);
    if (own) main.appendChild(own);
    // 21.7: the path is the quiet second line under the name, never the line itself
    if (item.path) main.appendChild(mk("span", "res-path mono", item.path));
    const cause = causeLine(item.trace);
    if (cause) main.appendChild(cause);
    const drafts = ctx && draftsLine(item, ctx);
    if (drafts) main.appendChild(drafts);
    const attempts = attemptsLine(item.attempts, ctx && ctx.labels);
    if (attempts) main.appendChild(attempts);
    // 21.5: a file put out of the paper stands with the day, and in a team who put it out.
    if (item.paper && item.paper.out && item.paper.at) {
      const who = [mk("span", null, when(item.paper.at))];
      if (item.paper.by) who.push(mk("span", null, item.paper.by));
      main.appendChild(fieldLine(t("放入「不属于论文」"), who));
    }
    // 21.5: the actions beside what is missing -- a generating script, or an attempt -- and 「不属于论文」, on one line.
    const repair = item.trace && item.trace.repair;
    const put = ctx && item.paper && item.path;
    if (ctx && (repair || put)) {
      const actions = mk("div", "res-repair");
      if (repair) actions.appendChild(repairControl({ type: item.type, id: item.id, path: item.path, name: item.label, choices: ctx.choices, refresh: ctx.refresh }, repair.type));
      if (put) {
        const status = mk("div", "notice-status");
        actions.append(outButton(item, ctx, status), status);
      }
      main.appendChild(actions);
    }
    li.append(main, stateLabel(item.trace));
    return li;
  }

  function rowList(items, ctx) {
    const ul = mk("ul", "res-list");
    items.forEach((item) => ul.appendChild(resultRow(item, ctx)));
    return ul;
  }

  // The line under 图与表 for the paper's open work (21.5): how many of the figures and tables it includes are
  // warnings. What was put out of the paper is not counted.
  function openLine(count) {
    if (!count) return null;
    return mk("p", "node-sub res-open warn", t("论文用到的图和表里，{n} 项缺来源或缺尝试。", { n: count }));
  }

  // A line for a registered-outputs read that was not whole (19.6): the rows still list, without the titles and attempts
  // the unreadable catalogs would have given.
  function registeredNote(registered) {
    if (!registered || !registered.error) return null;
    const line = mk("p", "notice-status err", t("输出列表暂时无法读取。"));
    (registered.broken || []).slice(0, 3).forEach((file) => line.appendChild(mk("span", "mono lit-hint", " " + file)));
    return line;
  }

  // 撤销 after 「不属于论文」 (18.3), drawn on the page the write reloaded, until used or the next fresh visit.
  function outNotice() {
    if (!lastOut) return null;
    const box = mk("div", "dc-undo");
    const status = mk("span", "notice-status");
    const done = lastOut;
    const undo = mkButton(t("撤销"), "btn btn-small", async () => {
      lastOut = null;
      if (!(await writePaper({ file: done.file, not_in_paper: false }, status, t("已放回论文。"), undo))) lastOut = done;
    });
    const blocked = humanRecordsBlocked();
    if (blocked) { undo.disabled = true; undo.title = blocked; }
    box.append(mk("span", "dc-undo-text", t("已放到「不属于论文」里：{name}", { name: done.name })), undo, status);
    return box;
  }

  async function loadResults(host, refresh) {
    const epoch = state.dataEpoch;
    if (!refresh) { host.replaceChildren(mk("p", "empty-note", t("载入中…"))); lastOut = null; }
    let data;
    try {
      data = await apiGet("/api/results");
    } catch (err) {
      if (epoch !== state.dataEpoch) return;
      renderViewFailure(host, err);
      return;
    }
    if (epoch !== state.dataEpoch) return;
    if (typeof clearProjectState === "function") clearProjectState();
    const top = window.scrollY;
    host.innerHTML = "";
    const page = mk("div", "results");
    const undone = outNotice();
    if (undone) page.appendChild(undone);
    const note = registeredNote(data.registered);
    if (note) page.appendChild(note);
    page.appendChild(mk("p", "node-sub", t("文稿里的图、表和论断。每一项都能打开它的来龙去脉。论文用到的图和表如果缺来源或缺尝试，会标成红色，并在旁边给出补救的办法；其余的只淡淡地说一句。")));
    renderPaperChoice(page, data);
    const nodes = {};
    (data.drafts || []).forEach((d) => { nodes[d.file] = d.node; });
    const ctx = { choices: data.choices || {}, refresh: () => loadResults(host, true), labels: data.attempt_labels || {},
      nodes: nodes, where: (data.where && data.where.drafts) || {} };
    const items = data.items || [], other = data.other || [], loose = data.loose || [], excluded = data.excluded || [];
    const figs = mk("section", "res-block");
    figs.appendChild(mk("h2", "desk-title", t("图与表")));
    const open = openLine((data.counts || {}).open);
    if (open) figs.appendChild(open);
    if (!items.length && !other.length && !loose.length && !excluded.length) figs.appendChild(mk("p", "node-empty", t("文稿里还没有引用图或表。")));
    if (items.length) figs.appendChild(rowList(items, ctx));
    if (loose.length) {
      const group = mk("div", "res-group");
      group.appendChild(mk("div", "res-group-title", t("没有被文稿引用的图和表")));
      group.appendChild(rowList(loose, ctx));
      figs.appendChild(group);
    }
    // 21.5: what only the drafts the paper does not include cite, and what the researcher put out of the paper, are
    // folded away: neither is the paper's open work.
    if (other.length) figs.appendChild(fold(t("其他文稿（{n}）", { n: other.length }), (body) => body.appendChild(rowList(other, ctx)), "res-fold"));
    if (excluded.length) figs.appendChild(fold(t("不属于论文（{n}）", { n: excluded.length }), (body) => {
      body.appendChild(rowList(excluded, ctx));
    }, "res-fold"));
    page.appendChild(figs);
    const claims = mk("section", "res-block");
    claims.appendChild(mk("h2", "desk-title", t("论断")));
    renderPapers(claims, data);
    page.appendChild(claims);
    host.appendChild(page);
    host.dataset.loaded = "1";
    if (refresh) window.scrollTo(0, top);
  }

  // 12.13, 21.5: a draft marked 「设为论文正文」 or not any more, or a figure or table put out of the paper or back --
  // one entry appended to .researchos/papers.toml; in a member's copy it travels with the next sync. 18.4 item 1: as
  // every other write of the page does, it keeps the generation the POST returns (so the poll does not find a move
  // this page has already read) and refreshes the page's views itself -- once, not once here and again when the poll
  // sees the generation move. Resolves to whether it was written.
  async function writePaper(body, status, done, button) {
    if (button) button.disabled = true;
    setStatus(status, "", t("正在记下…"));
    let res;
    try {
      res = await apiPost("/api/papers", body);
    } catch (err) {
      if (button) button.disabled = false;
      setStatus(status, "err", t("没能记下"), err);
      return false;
    }
    setStatus(status, "ok", done);
    if (res && typeof res.generation === "number" && typeof lastGeneration !== "undefined") lastGeneration = res.generation;
    if (typeof refreshCurrentView === "function") await refreshCurrentView();
    return true;
  }

  // 「设为论文正文」 / 「不再作为论文正文」 on a draft's own page and for a draft of the paper.
  function paperButton(draft, marked, status) {
    const b = mkButton(marked ? t("不再作为论文正文") : t("设为论文正文"), "btn btn-small", () =>
      writePaper({ draft: draft, marked: !marked }, status,
        marked ? t("已不再作为论文正文。") : t("已设为论文正文：它的论断会出现在图表与论断里。"), b));
    const blocked = humanRecordsBlocked();
    if (blocked) { b.disabled = true; b.title = blocked; }
    const travels = travelsWords("paper");
    if (travels) b.title = (b.title ? b.title + "\n" : "") + travels;
    return b;
  }

  // A quiet line chevron for disclosure (12.13), turned by CSS when open;
  // the browser's own triangle is hidden.
  function chevron() {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("class", "res-chevron");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", "M6 4l4 4-4 4");
    svg.appendChild(p);
    return svg;
  }

  // 21.5: the paper is chosen once. The drafts of the paper stand in a line each, with 「不再作为论文正文」; one control,
  // 「设为论文正文」, opens the list of the drafts it can still take -- the one changed most recently first, five shown
  // and the rest under 「更多」 -- and choosing one writes the mark. A paper can be several drafts (the main text and
  // an appendix).
  function renderPaperChoice(page, data) {
    const papers = data.papers || {};
    const drafts = data.drafts || [];
    const marked = drafts.filter((d) => d.marked);
    const block = mk("section", "res-block res-paper");
    block.appendChild(mk("h2", "desk-title", t("论文正文")));
    if (papers.message) {
      const p = mk("p", "trace-break");
      renderBlockingError(p, papers.message, "");
      block.appendChild(p);
    }
    const status = mk("div", "notice-status");
    const byFile = {};
    drafts.forEach((d) => { byFile[d.file] = d; });
    const choices = (papers.recent || []).map((file) => byFile[file]).filter(Boolean);
    if (!marked.length && !choices.length) {  // nothing to choose from (the attempt table is no paper): no instruction to press a control that is not there
      block.appendChild(mk("p", "node-empty", t("还没有读到文稿。")));
      page.appendChild(block);
      return;
    }
    if (!marked.length) {
      block.appendChild(mk("p", "node-sub", t("图表与论断只列出论文正文里的论断：修订记录、审稿意见里的数字不算。还没有文稿设为论文正文——") +
        t("点「设为论文正文」，从文稿里选一份；在选定之前，所有文稿的图和表都当作论文用到的。")));
    } else {
      const ul = mk("ul", "res-list res-paper-list"), countsSaid = {};   // the ledger's message once for all rows (22.2)
      marked.forEach((d) => {
        const li = mk("li", "res-row");
        const main = mk("div", "res-main");
        // 21.5: every mark stands, whether or not the index reads the file. A file that has gone from the project has a name that is
        // text -- its page would open nothing -- and one quiet sentence; the way to take the mark back is the same.
        const gone = d.exists === false;
        main.append(gone ? mk("span", "mono", d.file) : link(d.file, "mono", () => openNode(d.node), t("打开这份文稿的页面")),
          mk("span", "node-sub-inline", t("{n} 条论断", { n: d.claims })));
        if (gone) main.appendChild(mk("div", "node-sub-inline res-gone", t("这个文件现在不在项目里")));
        else if (/\.tex$/.test(d.file) && window.ROLatex) {
          main.appendChild(mkButton(t("编辑"), "ws-text-link", () => ROLatex.open(d.file)));   // 22.1
          ROLatex.paperCounts(main, d.file, countsSaid);   // 22.2: 「{n} 段有依据文件」, 「{n} 段待复核」
        }
        li.append(main, paperButton(d.file, true, status));
        ul.appendChild(li);
      });
      block.appendChild(ul);
    }
    if (choices.length) {
      const shown = papers.shown || 5;
      const control = mk("div", "res-picker");
      const list = mk("div", "res-picker-list hidden");
      // 21.8: a file name is text and never the control; the choice is a button of its own (a name that wrote the mark
      // would look like the links that open a draft).
      const pick = (d) => {
        const row = mk("div", "res-picker-row");
        row.appendChild(mk("span", "mono", d.file));
        row.appendChild(mk("span", "node-sub-inline", d.modified ? t("改动于 {when}", { when: when(d.modified) }) : ""));
        const b = mkButton(t("选这份"), "btn btn-small", () => writePaper({ draft: d.file, marked: true }, status,
          t("已设为论文正文：它的论断会出现在图表与论断里。"), b));
        const blocked = humanRecordsBlocked();
        if (blocked) { b.disabled = true; b.title = blocked; }
        row.appendChild(b);
        return row;
      };
      choices.slice(0, shown).forEach((d) => list.appendChild(pick(d)));
      if (choices.length > shown) {
        const more = mk("details", "dc-fold res-picker-more");
        const summary = mk("summary", "res-draft-summary");
        summary.append(chevron(), mk("span", null, t("更多")));
        const body = mk("div", "dc-fold-body");
        choices.slice(shown).forEach((d) => body.appendChild(pick(d)));
        more.append(summary, body);
        list.appendChild(more);
      }
      const open = mkButton(t("设为论文正文"), "btn btn-small" + (marked.length ? "" : " btn-primary"), () => {
        const shownNow = list.classList.contains("hidden");
        list.classList.toggle("hidden", !shownNow);
        open.setAttribute("aria-expanded", String(shownNow));
      });
      open.setAttribute("aria-expanded", "false");
      const blocked = humanRecordsBlocked();
      if (blocked) { open.disabled = true; open.title = blocked; }
      const travels = travelsWords("paper");
      if (travels) open.title = (open.title ? open.title + "\n" : "") + travels;
      control.append(open, list);
      block.appendChild(control);
    }
    block.appendChild(status);
    page.appendChild(block);
  }

  // 12.13: the claims of the drafts marked 「设为论文正文」, each loaded when it is opened.
  function renderPapers(section, data) {
    const marked = (data.drafts || []).filter((d) => d.marked);
    if (!marked.length) {
      section.appendChild(mk("p", "node-sub", t("还没有选定论文正文，这里暂时没有论断。")));
      return;
    }
    const there = marked.filter((d) => d.exists !== false);   // a file that has gone has nothing to open
    if (!there.length) {   // 21.5: every mark is of a file that has gone: no row to expand, so no instruction to expand one
      section.appendChild(mk("p", "node-sub", t("设为论文正文的文件现在不在项目里，所以这里没有论断。")));
      return;
    }
    section.appendChild(mk("p", "node-sub", t("只列出设为论文正文的文稿里的论断；展开一份文稿才载入它的论断。")));
    const list = mk("div", "res-drafts");
    there.forEach((d) => list.appendChild(draftClaims(d)));
    section.appendChild(list);
  }

  // 22.3: 「人工声明的依据文件：{file}」, one line per file, quiet; a file gone from the project says so in ochre (22.2).
  function declaredLines(files, tag, cls) {
    const box = mk("div", cls);
    files.forEach((d) => {
      const line = mk(tag, "node-sub-inline", t("人工声明的依据文件：{file}", { file: d.file }));
      if (d.missing) line.append(" ", mk("span", "status-label tone-ochre", t("这个文件现在不在项目里")));
      box.appendChild(line);
    });
    return box;
  }

  function draftClaims(c) {
    const box = mk("details", "res-draft");
    const summary = mk("summary", "res-draft-summary");
    summary.append(chevron(), mk("span", "mono", c.file), mk("span", "node-sub-inline", t("{n} 条论断", { n: c.claims != null ? c.claims : c.count })));
    box.appendChild(summary);
    const body = mk("div", "res-draft-body");
    box.appendChild(body);
    // 21.5: a draft that holds no claims (the project's own 研究问题与计划, which the index does not read, is one) opens to a sentence
    // that says so, never to an empty box; the row already says 0, so the engine is not asked.
    const none = () => body.replaceChildren(mk("p", "node-empty", t("这份文稿里没有论断。")));
    const fill = async () => {
      if ((c.claims != null ? c.claims : c.count) === 0) { none(); return; }
      body.replaceChildren(mk("p", "empty-note", t("载入中…")));
      let d;
      try {
        d = await apiGet("/api/results?draft=" + encodeURIComponent(c.file));
      } catch (err) {
        body.innerHTML = "";
        const p = mk("p", "trace-break");
        renderBlockingError(p, t("没能载入这份文稿的论断"), err);
        body.appendChild(p);
        return;
      }
      body.innerHTML = "";
      if (!d.sections.some((g) => g.claims.length)) { none(); return; }   // asked for, and the draft holds none (changed since the list was read)
      d.sections.forEach((g) => {
        body.appendChild(mk("div", "res-group-title", g.section ? g.title || "" : t("（不在任何章节下）")));
        const ul = mk("ul", "res-list");
        g.claims.forEach((cl) => {
          const li = mk("li", "res-row");
          const main = mk("div", "res-main");
          main.appendChild(link(cl.sentence || cl.id, "claim", () => openNode(cl.id), t("打开它的来龙去脉")));
          // 21.8: a claim's number is drawn by the one number function, as a number of a table is -- to four significant digits when
          // it is longer than six, the value as written on hover. The sentence is the paper's own text and stays as written.
          if (cl.number || cl.line) {
            const where = mk("span", "node-sub-inline");
            if (cl.number) {
              const shown = typeof RODesk.formatNumber === "function" ? RODesk.formatNumber(cl.number) : String(cl.number);
              const number = mk("span", "claim-number", t("数字 {number}", { number: shown }));
              if (shown !== String(cl.number)) number.title = String(cl.number);
              where.appendChild(number);
            }
            if (cl.line) where.append((cl.number ? " · " : "") + t("第 {n} 行", { n: cl.line }));
            main.appendChild(where);
          }
          const why = causeLine(cl.trace);
          if (why) main.appendChild(why);
          li.appendChild(main);
          // 22.3: the supporting file of a passage the claim lies in, in quiet text and a column of its own -- never under
          // 依据, and the state beside it stays what backed_by makes it (a declaration does not clear 缺来源, 22.0.4).
          if ((cl.declared || []).length) li.appendChild(declaredLines(cl.declared, "div", "res-declared"));
          li.appendChild(stateLabel(cl.trace));
          ul.appendChild(li);
        });
        body.appendChild(ul);
      });
      if (d.total > d.shown) body.appendChild(mk("p", "node-sub", t("这份文稿共有 {total} 条，只列出了前 {shown} 条。", { total: d.total, shown: d.shown })));
    };
    if (res.open.has(c.file)) { box.open = true; fill(); }
    box.addEventListener("toggle", () => {
      if (box.open) { res.open.add(c.file); if (!body.childElementCount) fill(); } else res.open.delete(c.file);
    });
    return box;
  }

  // -- 数据与代码 (12.9) ------------------------------------------------------------------

  // The filters count only what is wrong as problems (21.5): 缺生成脚本 is a table of the paper that no script
  // writes, 断链 a script that names a file that is not there. A file nothing writes that is only read (a download in
  // raw/) is quiet and has a neutral filter of its own, 没有生成脚本; 中间数据 and 同名文件 are facts, not problems.
  function inFilter(f, filter) {
    if (filter === "missing") return f.no_generator === "warning";
    if (filter === "raw") return f.no_generator === "quiet";
    if (filter === "chains") return f.type === "dataset" && (f.written_by || []).length > 0 && (f.read_by || []).length > 0;
    if (filter === "broken") return !!(f.broken && f.broken.length);
    if (filter === "duplicates") return !!(f.other_copies && f.other_copies.length);
    return true;
  }

  // The first three files of a list by their names; two of one name carry the nearest folder that tells them
  // apart (`f.where`, from the engine): 复核诊断.R（交付_20260927_审查修订）.
  function fileNames(f, key, list) {
    const where = (f.where && f.where[key]) || {};
    return list.slice(0, 3).map((p) => {
      const name = p.split("/").pop();
      return where[p] ? t("{name}（{folder}）", { name: name, folder: where[p] }) : name;
    }).join(t("、")) +
      (list.length > 3 ? t(" 等 {n} 个", { n: list.length }) : "");
  }

  function fileRelations(f) {
    const lines = [];
    if (f.type === "script") {
      if (f.reads && f.reads.length) lines.push(t("读取 {files}", { files: fileNames(f, "reads", f.reads) }));
      if (f.writes && f.writes.length) lines.push(t("写出 {files}", { files: fileNames(f, "writes", f.writes) }));
      if (!lines.length) lines.push(t("未识别到读写关联"));
    } else {
      if (f.written_by && f.written_by.length) lines.push(t("由这些脚本写出：{files}", { files: fileNames(f, "written_by", f.written_by) }));
      if (f.read_by && f.read_by.length) lines.push(t("被这些脚本读取：{files}", { files: fileNames(f, "read_by", f.read_by) }));
      if (!lines.length) lines.push(t("未识别到读写关联"));
    }
    return lines;
  }

  // A file nothing writes (21.5): quiet text with the action, unless the paper includes it (a table of the paper),
  // when it is the warning 缺生成脚本 and the action stands beside it.
  function noGenerator(f, ctx) {
    const line = mk("div", "dc-rel dc-nogen");
    if (f.no_generator === "quiet") line.appendChild(mk("span", null, t("没有生成脚本")));
    if (f.repair) {
      const stands = { type: f.type, id: f.id, path: f.path, name: f.path, choices: ctx.choices, refresh: ctx.refresh };
      line.appendChild(repairControl(stands, f.repair.type));
    }
    return line;
  }

  function fileRow(f, ctx) {
    const li = mk("li", "dc-row");
    const kind = mk("span", "dc-kind");
    kind.append(icon(f.type), mk("span", null, t(f.type_label)));
    const main = mk("div", "dc-main");
    const head = mk("div", "dc-head");
    // 21.5, 21.7: a file is titled by the title an agent or a person registered it with, else by its file name; its path is
    // the quiet second line under the title (below, after the marks), never the line itself
    head.appendChild(link(f.title || fileName(f.path), "", () => openNode(f.id), t("打开它的来龙去脉")));
    // 21.5: a file that is not there, or a script that cannot be read, is a plain fact; the script that names the
    // missing file carries the warning.
    if (f.exists === false) head.appendChild(mk("span", "status-label tone-plain", t("文件不存在")));
    if (f.unreadable) head.appendChild(mk("span", "status-label tone-plain", t("暂时无法读取")));
    if (f.no_generator === "warning") head.appendChild(mk("span", "status-label tone-clay", t("缺生成脚本")));
    if (f.paper && f.paper.out) head.appendChild(mk("span", "status-label tone-plain", t("不属于论文")));
    if (f.review) {
      const tag = mkButton(t("{n} 条关联待复核", { n: f.review }), "review-tag", () => { if (mayReplace()) openReviewPanel(null); });
      tag.title = t("打开待复核的连线确认");
      head.appendChild(tag);
    }
    const own = ownMark(f);
    if (own) head.appendChild(own);
    main.appendChild(head);
    main.appendChild(mk("div", "res-path dc-path mono", f.path));
    fileRelations(f).forEach((line) => main.appendChild(mk("div", "dc-rel", line)));
    const attempts = attemptsLine(f.attempts, ctx && ctx.labels);  // 21.5: the attempt it belongs to, if it has one
    if (attempts) main.appendChild(attempts);
    if (f.no_generator && ctx) main.appendChild(noGenerator(f, ctx));
    (f.broken || []).forEach((b) => main.appendChild(brokenLine(b, Object.assign({}, ctx, { here: f.path }))));
    if (f.paper && ctx) {  // a table the paper includes, or one put out of it (21.5)
      const status = mk("div", "notice-status");
      const put = mk("div", "res-repair");
      put.append(outButton({ path: f.path, label: f.path, title: f.title, paper: f.paper }, ctx, status), status);
      main.appendChild(put);
    }
    if (f.other_copies && f.other_copies.length) {
      main.appendChild(fold(t("其他同名文件 {n} 个", { n: f.other_copies.length }), (body) => f.other_copies.forEach((p) => body.appendChild(mk("div", "dc-rel mono", p))), "", true));
    }
    li.append(kind, main);
    return li;
  }

  async function loadDataCode(host, refresh) {
    const epoch = state.dataEpoch;
    if (!refresh) { host.replaceChildren(mk("p", "empty-note", t("载入中…"))); lastLink = null; lastOut = null; }
    let data;
    try {
      data = await apiGet("/api/data-code");
    } catch (err) {
      if (epoch !== state.dataEpoch) return;
      renderViewFailure(host, err);
      return;
    }
    if (epoch !== state.dataEpoch) return;
    if (typeof clearProjectState === "function") clearProjectState();
    dc.data = data;
    const top = window.scrollY;
    host.innerHTML = "";
    const bar = mk("div", "dc-filters");
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", t("筛选"));
    const counts = Object.assign({}, data.counts || {});
    counts.chains = (data.files || []).filter((f) => inFilter(f, "chains")).length;
    counts.missing = counts.no_generator;
    const again = () => loadDataCode(host, true);
    const ctx = { choices: data.choices || {}, refresh: again, labels: data.attempt_labels || {} };
    const list = mk("ul", "dc-list");
    const draw = () => {
      list.innerHTML = "";
      const shown = (data.files || []).filter((f) => inFilter(f, dc.filter));
      if (!shown.length) list.appendChild(mk("li", "node-empty", dc.filter === "all" ? t("还没有扫描到脚本或数据文件。") : t("没有。")));
      shown.forEach((f) => list.appendChild(fileRow(f, ctx)));
      bar.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.filter === dc.filter)));
    };
    filters().forEach(([key, text]) => {
      const n = key === "all" ? counts.all : counts[key];
      // the two filters that count problems turn the warning colour while they count some
      const b = mkButton(text + " " + (n || 0), "dc-filter" + ((key === "missing" || key === "broken") && n ? " problem" : ""), () => { dc.filter = key; draw(); });
      b.dataset.filter = key;
      bar.appendChild(b);
    });
    const stata = mk("div", "dc-stata-slot");
    const undone = undoNotice(again);
    if (undone) host.appendChild(undone);
    const putOut = outNotice();
    if (putOut) host.appendChild(putOut);
    const note = registeredNote(data.registered);
    if (note) host.appendChild(note);
    host.append(stata, bar, list);
    draw();
    host.dataset.loaded = "1";
    if (refresh) window.scrollTo(0, top);
    loadStata(stata, host);
  }

  // -- Stata globals and the project folders they stand for (DESIGN.md 15.3) --
  // Research OS proposes, with its evidence (the engine's sentence, in the
  // page's language); the PI or a single researcher answers 「是」 or 「不是」,
  // a member sees the proposal; the paths 展开不了 are listed by reason.

  function stataFolder(folder) {
    return folder === "." ? t("项目文件夹本身") : t("项目里的文件夹 {folder}", { folder: String(folder || "") + "/" });
  }

  function stataReasonWords(code) {
    if (code === "undefined") return t("全局变量没有定义");
    if (code === "outside") return t("指向项目以外的位置");
    if (code === "reassigned") return t("被赋了不同的值");
    if (code === "not_literal") return t("不是写定的值");
    if (code === "loop") return t("在循环里拼出");
    if (code === "cd") return t("改变工作文件夹的 cd 无法跟随");
    if (code === "working_folder") return t("工作文件夹无法确定");
    if (code === "two_folders") return t("从两个工作文件夹运行");
    if (code === "cycle") return t("do 文件相互运行");
    return t("展开不了");
  }

  async function stataAnswer(host, name, folder, status, buttons) {
    buttons.forEach((b) => { b.disabled = true; });
    setStatus(status, "", t("正在记下回答…"));
    try {
      await apiPost("/api/stata/answer", { global: name, folder: folder });
    } catch (err) {
      buttons.forEach((b) => { b.disabled = false; });
      setStatus(status, "err", (err && err.engineMessage) || t("没能记下这个回答"), err);
      return;
    }
    loadDataCode(host, true);
  }

  function stataAnswerButtons(host, s, name, folder, item) {
    const status = mk("div", "notice-status");
    if (!s.may_answer) {
      if (s.refusal) item.appendChild(mk("div", "tl-meta", s.refusal));
      return;
    }
    const row = mk("div", "tl-actions");
    const buttons = [];
    if (folder != null) buttons.push(mkButton(t("是"), "btn btn-small", () => stataAnswer(host, name, folder, status, buttons)));
    buttons.push(mkButton(t("不是"), "btn btn-small", () => stataAnswer(host, name, null, status, buttons)));
    const blocked = humanRecordsBlocked();
    buttons.forEach((b) => { if (blocked) { b.disabled = true; b.title = blocked; } row.appendChild(b); });
    item.append(row, status);
  }

  function renderStata(slot, host, s) {
    slot.replaceChildren();
    if (!s || !s.has_do) return;
    const proposals = s.proposals || [], confirmed = s.confirmed || [], groups = s.unresolved || [];
    const untrusted = s.record && s.record.state !== "ok";
    if (!proposals.length && !confirmed.length && !groups.length && !untrusted) return;
    const box = mk("section", "dc-stata");
    box.appendChild(mk("h3", "dc-stata-title", t("Stata 全局变量")));
    if (untrusted) {
      const line = mk("p", "dc-rel bad");
      renderBlockingError(line, s.record.message || t("全局变量记录文件当前无法读取"), s.record.detail || "");
      box.appendChild(line);
    }
    proposals.forEach((p) => {
      const item = mk("div", "dc-stata-item");
      item.appendChild(mk("p", "dc-stata-sentence", p.sentence || ""));
      if (p.answer && p.answer.answer === "no") item.appendChild(mk("div", "tl-meta", t("上次的回答是「不是」（{who}）", { who: p.answer.by || "" })));
      stataAnswerButtons(host, s, p.global, p.folder, item);
      box.appendChild(item);
    });
    confirmed.forEach((c) => {
      const item = mk("div", "dc-stata-item");
      item.appendChild(mk("p", "dc-stata-sentence", t("{global} 已确认指{folder}", { global: "$" + c.global, folder: stataFolder(c.folder) })));
      if (c.by) item.appendChild(mk("div", "tl-meta", t("回答的人：{who}", { who: c.by })));
      stataAnswerButtons(host, s, c.global, null, item);
      box.appendChild(item);
    });
    if (groups.length) {
      const total = groups.reduce((n, g) => n + (g.items || []).length, 0);
      const details = mk("details", "dc-stata-unresolved");
      const summary = mk("summary", "res-draft-summary"); // 12.13: the quiet chevron, not the browser's triangle
      summary.append(chevron(), mk("span", null, t("展开不了（{n}）", { n: total })));
      details.appendChild(summary);
      groups.forEach((g) => {
        details.appendChild(mk("div", "dc-stata-reason", t("{reason}（{n}）", { reason: stataReasonWords(g.reason), n: (g.items || []).length })));
        const ul = mk("ul", "dc-stata-list");
        (g.items || []).forEach((i) => {
          const li = mk("li", "tl-meta");
          li.append(mk("span", "mono", String(i.file || "")), " ", t("第 {n} 行", { n: i.line }), " ",
            mk("span", "mono", (String(i.command || "") + " " + String(i.text || "")).trim()));
          ul.appendChild(li);
        });
        details.appendChild(ul);
      });
      box.appendChild(details);
    }
    slot.appendChild(box);
  }

  async function loadStata(slot, host) {
    const epoch = state.dataEpoch;
    let s;
    try {
      s = await apiGet("/api/stata");
    } catch (err) {
      if (epoch !== state.dataEpoch) return;
      const line = mk("p", "dc-rel bad");
      renderBlockingError(line, t("没能读取 Stata 全局变量"), err);
      slot.replaceChildren(line);
      return;
    }
    if (epoch !== state.dataEpoch) return;
    renderStata(slot, host, s);
  }

  window.RONode = Object.freeze({
    openNode, back, section, loadNode, loadResults, loadDataCode, current: () => nav.id, diffBlock,
    // the desk's side panel (14.3): an attempt's 来龙去脉, and its lines drawn once it shows
    renderTrace: renderTraceSection, drawTraceLines: drawAllLines,
    // and its timeline of what changed since the last visit (14.5): a row's move, where a version came from
    verdictMove, sourceWords,
    // pure, for tests/test_v8_u3.py
    _diffRows: diffRows, _traceTone: traceTone, _travelsWords: travelsWords, _linkSentence: linkSentence, _linkStateWords: linkStateWords,
    _judgeActions: judgeActions, _linkRow: linkRow, _mappingEnds: mappingEnds, _noteIsMine: noteIsMine, _verdictMove: verdictMove,
    _tableWords: tableWords, _timeline: timeline, _when: when, _timeKey: timeKey, _inFilter: inFilter, _fileRelations: fileRelations, _sourceWords: sourceWords,
    _renderStata: renderStata, _stataReasonWords: stataReasonWords, _judgmentSentence: judgmentSentence,
    _back: back, _nav: nav,
  });
})();
