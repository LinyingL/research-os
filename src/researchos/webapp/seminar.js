// 研讨会 (the Seminar) -- DESIGN.md 24.3; task V19, part 3. Served verbatim at /seminar.js and loaded by app.html with a plain
// same-origin <script src>, as /latex.js is. It defines one global, window.ROSeminar, and calls app.html's helpers (mk, mkButton,
// apiGet, apiPost, setStatus, askConfirm, openResultOnHome, state) only at run time; it makes no request of its own.
//
// The page: one line saying what a seminar is and what it sends where, whether Claude Code can be used (GET /api/seminar/ready), the
// form (a question, the files to discuss, a model) and the seminar on screen. A running seminar is asked for by id every 2.5 s while
// its page is shown (the pace backs off on failures as the status poll does, 23.3) and ends the asking when it ends; the section
// shown again, or the page reloaded, finds `latest` and shows that one. What the roles said is put in the page as text, never as markup.
(function () {
  "use strict";

  function fillVars(s, v) { return String(s).replace(/\{(\w+)\}/g, function (m, k) { return v && Object.prototype.hasOwnProperty.call(v, k) ? String(v[k]) : m; }); }
  function t(s, v) { var I = typeof window !== "undefined" && window.ROI18N; return I ? I.t(s, v) : fillVars(s, v); }

  const POLL_MS = 2500, MAX_POLL_MS = 30000, MAX_FILES = 12, READY_FRESH_MS = 60000, SENT_KEY = "rce.seminar.sent";
  const ROLES = () => [["discussant", t("讨论人")], ["referee", t("审稿人")], ["methodologist", t("方法论专家")], ["skeptic", t("唱反调者")]];

  // What the page keeps while it is open; a project switch (state.dataEpoch) starts it over.
  const mine = { epoch: -1, question: "", picked: new Set(), model: "", id: null, run: null, fails: 0, timer: null, ready: null, readyAt: 0, ui: null, data: null };

  async function ask(question, opts) {
    return typeof askConfirm === "function" ? askConfirm(question, opts) : window.confirm(question);
  }
  function sentBefore() { try { return window.localStorage.getItem(SENT_KEY) === "1"; } catch (e) { return false; } }
  function rememberSent() { try { window.localStorage.setItem(SENT_KEY, "1"); } catch (e) { /* a private window asks every time */ } }

  function alive(epoch, id) {
    const ui = mine.ui;
    return !!ui && mine.epoch === epoch && state.dataEpoch === epoch && mine.id === id && !ui.host.classList.contains("hidden");
  }
  function running() { return !!mine.run && mine.run.state === "running"; }

  function field(label, control) {
    const box = mk("div", "form-field");
    box.append(mk("label", null, label), control);
    return box;
  }

  function chosenPaths() {
    return (mine.data.materials || []).map((m) => m.path).filter((p) => mine.picked.has(p));
  }

  function drawMaterials() {
    const ui = mine.ui, rows = mine.data.materials || [];
    ui.matLabel.textContent = t("材料（已选 {n}，最多 {max}）", { n: mine.picked.size, max: MAX_FILES });
    const full = mine.picked.size >= MAX_FILES, kids = [];
    if (!rows.length) kids.push(mk("p", "empty-note", t("项目里还没有可选的笔记、报告或文稿。")));
    [["overview", t("研究问题与计划")], ["note", t("笔记")], ["result", t("报告")], ["tex", t("正文")]].forEach((group) => {
      const own = rows.filter((m) => m.kind === group[0]);
      if (!own.length) return;
      const box = mk("div", "sem-group");
      box.appendChild(mk("p", "node-sub", group[1]));
      own.forEach((m) => {
        const line = mk("label", "sem-pick"), box1 = mk("input");
        box1.type = "checkbox";
        box1.checked = mine.picked.has(m.path);
        box1.disabled = full && !box1.checked;
        box1.addEventListener("change", () => {
          if (box1.checked) mine.picked.add(m.path); else mine.picked.delete(m.path);
          drawMaterials();
        });
        line.append(box1, mk("span", null, m.title || m.path), mk("span", "node-sub-inline mono", m.path));
        box.appendChild(line);
      });
      kids.push(box);
    });
    ui.matBox.replaceChildren(...kids);
  }

  function drawReady() {
    const ui = mine.ui, r = mine.ready;
    if (!r) setStatus(ui.ready, "", t("正在检查 Claude Code…"));
    else if (r.error) setStatus(ui.ready, "err", t("没能检查 Claude Code 是否可用"), r.error);
    else if (!r.ready) setStatus(ui.ready, "err", r.message || t("Claude Code 现在不能用。"));
    else setStatus(ui.ready, "", "");
    drawButtons();
  }

  function drawButtons() {
    const ui = mine.ui, ok = !!mine.ready && mine.ready.ready === true;
    ui.start.disabled = !ok || ui.starting || running();
    ui.stop.classList.toggle("hidden", !running());
  }

  async function checkReady(epoch) {
    mine.readyAt = Date.now();
    try { mine.ready = await apiGet("/api/seminar/ready"); } catch (err) { mine.ready = { ready: false, error: err }; mine.readyAt = 0; }
    if (mine.epoch === epoch && mine.ui) drawReady();
  }

  function turnBlock(slotLabel, turn) {
    const box = mk("div", "sem-turn");
    box.appendChild(mk("p", "sem-role", turn ? turn.label || slotLabel : slotLabel));
    if (!turn) box.appendChild(mk("p", "node-sub", t("正在发言…")));
    else if (turn.absent) box.appendChild(mk("p", "node-sub", t("{role}没有发言。", { role: turn.label || slotLabel })));
    else box.appendChild(mk("div", "sem-text", turn.text));   // text, never markup
    return box;
  }

  function failureWords(error) {
    return {
      not_logged_in: t("Claude Code 的登录失效了，研讨会中断，没有存报告。请在终端运行 claude auth login 后再试。"),
      moderator_failed: t("主持人两次都没能写出总结，没有存报告。"),
      no_participants: t("四个角色都没能发言，没有存报告。"),
    }[error] || t("研讨会没能完成，没有存报告。");
  }

  function drawRun() {
    const ui = mine.ui, run = mine.run, kids = [];
    if (!run) { ui.runBox.replaceChildren(); return; }
    const turns = run.turns || [], roles = ROLES();
    const at = (round, role) => turns.find((x) => x.round === round && x.role === role);
    const moderator = turns.find((x) => x.role === "moderator" || x.round === 3);
    kids.push(mk("p", "node-sub", t("问题：{q}", { q: run.question || "" })));
    (run.notices || []).forEach((n) => kids.push(mk("p", "node-sub", n)));
    if (run.state === "failed") kids.push(mk("p", "notice-status err", failureWords(run.error)));
    if (run.state === "cancelled") kids.push(mk("p", "notice-status", t("已停止，没有存报告。已有的发言留在下面。")));
    if (run.state === "done") {
      kids.push(mk("p", "notice-status", t("研讨会结束了。")));
      if (run.report && run.report.path) {
        const line = mk("p", "sem-report");
        line.appendChild(mkButton(t("打开报告"), "ws-text-link", () => { if (typeof openResultOnHome === "function") openResultOnHome(run.report.path); }));
        line.appendChild(mk("span", "node-sub-inline", run.report.title || run.report.path));
        kids.push(line);
      } else kids.push(mk("p", "notice-status err", t("报告没能保存：{why}", { why: run.report_error || "" })));
    }
    const summary = () => {
      const box = mk("section", "sem-round");
      box.append(mk("h3", "section-title", t("主持人总结")), turnBlock(t("主持人"), moderator || null));
      return box;
    };
    const ended = run.state !== "running";
    if (run.state === "done" && moderator) kids.push(summary());
    const round = (n, heading, slots) => {
      const box = mk("section", "sem-round");
      box.appendChild(mk("h3", "section-title", heading));
      slots.forEach(([role, label]) => {
        const turn = at(n, role);
        if (turn || !ended) box.appendChild(turnBlock(label, turn));
      });
      if (box.children.length > 1) kids.push(box);
    };
    const first = roles.every(([role]) => at(1, role));
    const speaking = roles.filter(([role]) => { const one = at(1, role); return one && !one.absent; });
    round(1, t("第一轮"), roles);
    if (first || turns.some((x) => x.round === 2)) round(2, t("第二轮"), speaking);
    const second = first && speaking.every(([role]) => at(2, role));
    if (run.state !== "done" && (moderator || (!ended && second))) kids.push(summary());
    ui.runBox.replaceChildren(...kids);
  }

  function stopPolling() { if (mine.timer !== null) clearTimeout(mine.timer); mine.timer = null; }
  function schedule(ms) {
    stopPolling();
    const epoch = mine.epoch, id = mine.id;
    mine.timer = setTimeout(() => { mine.timer = null; tick(epoch, id); }, ms);
  }

  async function tick(epoch, id) {
    if (!alive(epoch, id)) return;
    let out;
    try { out = await apiGet("/api/seminar/" + encodeURIComponent(id)); } catch (err) {
      if (!alive(epoch, id)) return;
      if (err && err.status === 404) {   // kept ten minutes, then gone
        mine.id = null; mine.run = null;
        drawRun(); drawButtons();
        setStatus(mine.ui.status, "", t("没有这场研讨会，可能已经过期了。"));
        return;
      }
      mine.fails += 1;
      if (mine.fails >= 3) mine.ui.conn.textContent = t("暂时连不上 Research OS，正在重试。");   // 23.3: from the third failure in a row
      schedule(Math.min(MAX_POLL_MS, POLL_MS * Math.pow(2, mine.fails - 1)));
      return;
    }
    if (!alive(epoch, id)) return;
    mine.fails = 0;
    mine.ui.conn.textContent = "";
    mine.run = out;
    drawRun(); drawButtons();
    if (out.state === "running") schedule(POLL_MS);
  }

  function attach(id) {
    mine.id = id; mine.fails = 0;
    stopPolling();
    if (!id) { mine.run = null; drawRun(); drawButtons(); return; }
    tick(mine.epoch, id);
  }

  async function start() {
    const ui = mine.ui, epoch = mine.epoch;
    const note = (words) => setStatus(ui.status, "err", words);
    if (!mine.question.trim()) return note(t("先写下你的问题。"));
    const paths = chosenPaths();
    if (!paths.length) return note(t("请至少选一份材料。"));
    if (paths.length > MAX_FILES) return note(t("材料最多选 {max} 份。", { max: MAX_FILES }));
    if (!sentBefore()) {
      const yes = await ask(t("研讨会会把你选的 {n} 个文件的内容通过 Claude Code 发给 Anthropic，并计入你的 Claude 用量，每场约调用 9 次。这个问题只问这一次。要开始吗？", { n: paths.length }), { yes: t("开始研讨") });
      if (!yes || mine.epoch !== epoch) return;
      rememberSent();
    }
    ui.starting = true; drawButtons();
    setStatus(ui.status, "", t("正在开始…"));
    let res;
    try { res = await apiPost("/api/seminar", { question: mine.question.trim(), paths: paths, model: mine.model }); } catch (err) {
      ui.starting = false; drawButtons();
      if (mine.epoch === epoch) setStatus(ui.status, "err", t("没能开始研讨"), err);
      return;
    }
    ui.starting = false;
    if (mine.epoch !== epoch) return;
    setStatus(ui.status, "", "");
    mine.run = { seminar: res.seminar, state: "running", question: mine.question.trim(), turns: [], notices: [] };
    mine.id = res.seminar; mine.fails = 0;
    drawRun(); drawButtons();
    schedule(POLL_MS);
  }

  async function stop() {
    const epoch = mine.epoch, id = mine.id;
    if (!id) return;
    try { await apiPost("/api/seminar/" + encodeURIComponent(id) + "/cancel", {}); } catch (err) {
      if (mine.epoch === epoch) setStatus(mine.ui.status, "err", t("没能停止研讨"), err);
      return;
    }
    if (mine.epoch === epoch && mine.id === id) { stopPolling(); tick(epoch, id); }
  }

  function build(host) {
    const ui = { host: host, starting: false };
    const question = mk("textarea", "form-textarea");
    question.value = mine.question; question.rows = 4;
    question.addEventListener("input", () => { mine.question = question.value; });
    ui.matLabel = mk("label", null, "");
    ui.matBox = mk("div", "sem-materials");
    const matField = mk("div", "form-field");
    matField.append(ui.matLabel, ui.matBox);
    const model = mk("select", "form-input");
    const names = (mine.data.models || []).slice();
    if (mine.model && names.indexOf(mine.model) < 0) names.unshift(mine.model);
    names.forEach((name) => { const o = mk("option", null, name); o.value = name; model.appendChild(o); });
    model.value = mine.model;
    model.addEventListener("change", () => { mine.model = model.value; });
    ui.start = mkButton(t("开始研讨"), "btn btn-primary", start);
    ui.stop = mkButton(t("停止"), "btn", stop);
    ui.stop.classList.add("hidden");
    ui.status = mk("div", "notice-status");
    ui.conn = mk("span", "node-sub-inline");
    ui.ready = mk("div", "notice-status sem-ready");
    ui.runBox = mk("div", "sem-run");
    const actions = mk("div", "latex-export-line");
    actions.append(ui.start, ui.stop, ui.status, ui.conn);
    const form = mk("div", "attempt-form");
    form.append(field(t("问题"), question), matField, field(t("模型"), model), actions);
    host.replaceChildren(
      mk("p", "node-sub", t("四个由 Claude Code 扮演的 AI 角色围绕你的问题讨论你选的文件，最后由主持人总结。所选文件的内容会通过 Claude Code 发给 Anthropic，计入你的 Claude 用量，每场约调用 9 次。")),
      ui.ready, form, ui.runBox);
    mine.ui = ui;
    drawMaterials();
  }

  // The section is shown (or its data is read again): the files that can be chosen, whether Claude Code can be used, and the
  // seminar to show. A page already drawn for this project keeps what was typed and chosen; only the list of files is drawn again.
  async function load(host) {
    const epoch = state.dataEpoch;
    if (mine.epoch !== epoch) {
      stopPolling();
      Object.assign(mine, { epoch: epoch, question: "", picked: new Set(), model: "", id: null, run: null, fails: 0, ready: null, readyAt: 0, ui: null, data: null });
    }
    if (!host.children.length) host.replaceChildren(mk("p", "empty-note", t("载入中…")));
    let data;
    try { data = await apiGet("/api/seminar/materials"); } catch (err) {
      if (epoch !== state.dataEpoch) return;
      const box = mk("div", "notice-status");
      setStatus(box, "err", t("没能读到可选的材料"), err);
      host.replaceChildren(box);
      mine.ui = null;
      return;
    }
    if (epoch !== state.dataEpoch) return;
    host.dataset.loaded = "1";
    mine.data = data;
    const paths = new Set((data.materials || []).map((m) => m.path));
    mine.picked.forEach((p) => { if (!paths.has(p)) mine.picked.delete(p); });
    if (!mine.model) mine.model = data.model || "";
    const fresh = !mine.ui || mine.ui.host !== host;
    if (fresh) build(host); else drawMaterials();
    if (fresh || !mine.ready || !mine.ready.ready || Date.now() - mine.readyAt > READY_FRESH_MS) { drawReady(); checkReady(epoch); }
    if (mine.id === null && data.latest) attach(data.latest);
    else if (mine.id !== null && running() && mine.timer === null) schedule(POLL_MS);
    drawRun(); drawButtons();
  }

  window.ROSeminar = Object.freeze({ load: load });
})();
