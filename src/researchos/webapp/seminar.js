// Project seminar form, live transcript and report link. Speaker text is rendered as plain text.
(function () {
  "use strict";

  function fillVars(s, v) { return String(s).replace(/\{(\w+)\}/g, function (m, k) { return v && Object.prototype.hasOwnProperty.call(v, k) ? String(v[k]) : m; }); }
  function t(s, v) { var I = typeof window !== "undefined" && window.ROI18N; return I ? I.t(s, v) : fillVars(s, v); }

  const POLL_MS = 2500, MAX_POLL_MS = 30000, MAX_FILES = 12, READY_FRESH_MS = 60000, SENT_KEY = "rce.seminar.sent";
  const ROLES = () => [["discussant", t("讨论人")], ["referee", t("审稿人")], ["methodologist", t("方法论专家")], ["skeptic", t("唱反调者")]];

  // What the page keeps while it is open; a project switch (state.dataEpoch) starts it over.
  const mine = { epoch: -1, question: "", picked: new Set(), panel: {}, probe: 0, id: null, run: null, fails: 0, timer: null, ready: null, readyAt: 0, ui: null, data: null };
  let codexCatalog = null;

  async function ask(question, opts) {
    return typeof askConfirm === "function" ? askConfirm(question, opts) : window.confirm(question);
  }
  function sentBefore(key) { try { return window.localStorage.getItem(key) === "1"; } catch (e) { return false; } }
  function rememberSent(key) { try { window.localStorage.setItem(key, "1"); } catch (e) { /* a private window asks every time */ } }

  function alive(epoch, id) {
    const ui = mine.ui;
    return !!ui && mine.epoch === epoch && state.dataEpoch === epoch && mine.id === id && !ui.host.classList.contains("hidden");
  }
  function running() { return !!mine.run && mine.run.state === "running"; }

  function field(label, control, id) {
    const box = mk("div", "form-field");
    const caption = mk("label", null, label);
    control.id = id;
    caption.htmlFor = id;
    box.append(caption, control);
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
    if (!r) setStatus(ui.ready, "", t("正在检查所选模型服务…"));
    else if (r.error) setStatus(ui.ready, "err", t("无法检查模型服务"), r.error);
    else if (!r.ready) setStatus(ui.ready, "err", r.message || t("模型服务暂不可用。"));
    else setStatus(ui.ready, "", "");
    drawButtons();
  }

  function drawButtons() {
    const ui = mine.ui, ok = !!mine.ready && mine.ready.ready === true;
    ui.start.disabled = !ok || ui.starting || running();
    ui.stop.classList.toggle("hidden", !running());
  }

  async function checkReady(epoch) {
    const ticket = ++mine.probe;
    const ui = mine.ui;
    mine.readyAt = Date.now();
    mine.ready = null;
    drawReady();
    const providers = [...new Set(Object.values(mine.panel).map((s) => s.runner))];
    try {
      const results = await Promise.all(providers.map((r) =>
        apiGet("/api/seminar/ready" + (r === "claude-code" ? "" : "?runner=" + encodeURIComponent(r)))));
      if (state.dataEpoch !== epoch || mine.ui !== ui || ticket !== mine.probe) return;
      mine.ready = results.find((r) => !r.ready) || {ready: true};
    } catch (err) {
      if (state.dataEpoch !== epoch || mine.ui !== ui || ticket !== mine.probe) return;
      mine.ready = {ready: false, error: err}; mine.readyAt = 0;
    }
    drawReady();
  }

  async function loadCodexChoices() {
    const epoch = mine.epoch, ui = mine.ui;
    if (!codexCatalog) {
      codexCatalog = apiGet("/api/agents/models?runner=codex")
        .then((result) => result.models || [])
        .catch(() => { codexCatalog = null; return []; });
    }
    const models = await codexCatalog;
    if (state.dataEpoch !== epoch || mine.ui !== ui || !models.length) return;
    mine.data.model_choices.codex = [...new Set([...mine.data.model_choices.codex, ...models])];
    ui.refreshChoices.forEach((refresh) => refresh());
  }

  function turnBlock(slotLabel, turn) {
    const box = mk("div", "sem-turn");
    box.appendChild(mk("p", "sem-role", turn ? turn.label || slotLabel : slotLabel));
    if (turn && turn.model) {
      const provider = mine.data.providers[turn.runner];
      box.appendChild(mk("p", "node-sub", provider ? provider + " · " + turn.model : turn.model));
    }
    if (!turn) box.appendChild(mk("p", "node-sub", t("正在发言…")));
    else if (turn.absent) box.appendChild(mk("p", "node-sub", t("{role}没有发言。", { role: turn.label || slotLabel })));
    else box.appendChild(mk("div", "sem-text", turn.text));   // text, never markup
    return box;
  }

  function failureWords(error) {
    return {
      codex_auth: t("Codex 登录已失效，请运行 codex login。"),
      deepseek_auth: t("DeepSeek 拒绝了此次请求，请检查 API 密钥。"),
      openrouter_auth: t("OpenRouter 拒绝了此次请求，请检查 API 密钥。"),
      not_logged_in: t("Claude Code 的登录失效了，研讨会中断，没有存报告。请在终端运行 claude auth login 后再试。"),
      moderator_failed: t("主持人两次都没能写出总结，没有存报告。"),
      no_participants: t("四个角色都没能发言，没有存报告。"),
    }[error] || t("研讨会没能完成，没有存报告。");
  }

  function drawRun() {
    const ui = mine.ui, run = mine.run, kids = [];
    if (!run) { ui.runBox.replaceChildren(); return; }
    const turns = run.turns || [], roles = ROLES().map(([id, label]) => [id, run.panel && run.panel[id] ? run.panel[id].label : label]);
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
      box.append(mk("h3", "section-title", t("主持人总结")), turnBlock(run.panel ? run.panel.moderator.label : t("主持人"), moderator || null));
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
    const question = mine.question.trim(), panel = {};
    for (const [id, seat] of Object.entries(mine.panel)) {
      panel[id] = Object.assign({}, seat);
      if (![seat.model, seat.definition, seat.label].every((v) => v.trim())) return note(t("请为每个席位填写角色、职责和模型。"));
    }
    const names = mine.data.providers;
    const recipients = [...new Set(Object.values(panel).map((s) =>
      s.runner === "openrouter" ? names[s.runner] + " · " + s.model :
      s.runner === "claude-code" ? "Anthropic" : s.runner === "codex" ? "OpenAI" : names[s.runner]))].sort();
    const key = SENT_KEY + "." + JSON.stringify(recipients);
    ui.starting = true; drawButtons();
    if (!sentBefore(key)) {
      const yes = await ask(t("将问题、所选 {n} 个文件和各轮发言发送给 {providers}。开始研讨？",
        {n: paths.length, providers: recipients.join(", ")}), {yes: t("开始研讨")});
      if (!yes || state.dataEpoch !== epoch || mine.ui !== ui) {
        ui.starting = false;
        if (mine.ui === ui) drawButtons();
        return;
      }
      rememberSent(key);
    }
    setStatus(ui.status, "", t("正在开始…"));
    let res;
    try { res = await apiPost("/api/seminar", { question: question, paths: paths, panel: panel }); } catch (err) {
      ui.starting = false;
      if (state.dataEpoch === epoch && mine.ui === ui) {
        drawButtons();
        setStatus(ui.status, "err", t("没能开始研讨"), err);
      }
      return;
    }
    ui.starting = false;
    if (state.dataEpoch !== epoch || mine.ui !== ui) return;
    setStatus(ui.status, "", "");
    mine.run = { seminar: res.seminar, state: "running", question: question, panel: panel, turns: [], notices: [] };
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

  function panelFields(ui) {
    const seats = mk("div", "sem-panel");
    ui.refreshChoices = [];
    Object.entries(mine.panel).forEach(([id, seat]) => {
      const card = mk("fieldset", "sem-seat"), legend = mk("legend", null, seat.label);
      card.appendChild(legend);
      const provider = mk("select", "form-input");
      Object.entries(mine.data.providers).forEach(([value, name]) => {
        const option = mk("option", null, name); option.value = value; provider.appendChild(option);
      });
      provider.value = seat.runner;
      const model = mk("input", "form-input"), choices = mk("datalist");
      choices.id = "sem-models-" + id; model.setAttribute("list", choices.id);
      model.value = seat.model; model.maxLength = 120;
      model.addEventListener("input", () => { seat.model = model.value.trim(); });
      function refresh() {
        model.placeholder = seat.runner === "openrouter" ? "provider/model" : t("模型");
        const names = mine.data.model_choices[seat.runner] || [];
        choices.replaceChildren(...names.map((name) => {
          const option = mk("option", null, name); option.value = name; return option;
        }));
        if (model.value === "" && names.length) model.value = seat.model = names[0];
      }
      ui.refreshChoices.push(refresh); refresh();
      provider.addEventListener("change", () => {
        seat.runner = provider.value; seat.model = ""; model.value = ""; refresh(); checkReady(mine.epoch);
        if (seat.runner === "codex") loadCodexChoices();
      });
      const details = mk("details"), name = mk("input", "form-input"), brief = mk("textarea", "form-textarea");
      name.value = seat.label; name.maxLength = 80;
      name.addEventListener("input", () => { seat.label = name.value; legend.textContent = name.value; });
      brief.value = seat.definition; brief.rows = 3; brief.maxLength = 2000;
      brief.addEventListener("input", () => { seat.definition = brief.value; });
      details.append(mk("summary", null, t("角色定义")),
        field(t("角色名称"), name, "sem-name-" + id), field(t("职责"), brief, "sem-brief-" + id));
      const row = mk("div", "sem-model-row");
      row.append(field(t("模型服务"), provider, "sem-provider-" + id), field(t("模型"), model, "sem-model-" + id), choices);
      card.append(row, details); seats.appendChild(card);
    });
    return seats;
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
    const seats = panelFields(ui);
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
    form.append(field(t("问题"), question, "sem-question"), matField, seats, actions);
    host.replaceChildren(
      mk("p", "node-sub", t("为四位发言人和主持人选择模型。两轮讨论、一次总结，共 9 次发言。")),
      ui.ready, form, ui.runBox);
    mine.ui = ui;
    drawMaterials();
  }

  // The section is shown (or its data is read again): the files that can be chosen, provider availability, and the
  // seminar to show. A page already drawn for this project keeps what was typed and chosen; only the list of files is drawn again.
  async function load(host) {
    const epoch = state.dataEpoch;
    if (mine.epoch !== epoch) {
      stopPolling();
      Object.assign(mine, { epoch: epoch, question: "", picked: new Set(), panel: {}, probe: 0, id: null, run: null, fails: 0, ready: null, readyAt: 0, ui: null, data: null });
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
    if (!Object.keys(mine.panel).length) {
      Object.entries(data.panel).forEach(([id, seat]) => { mine.panel[id] = Object.assign({}, seat); });
    }
    const fresh = !mine.ui || mine.ui.host !== host;
    if (fresh) build(host); else drawMaterials();
    if (fresh || !mine.ready || !mine.ready.ready || Date.now() - mine.readyAt > READY_FRESH_MS) checkReady(epoch);
    if (Object.values(mine.panel).some((seat) => seat.runner === "codex")) loadCodexChoices();
    if (mine.id === null && data.latest) attach(data.latest);
    else if (mine.id !== null && running() && mine.timer === null) schedule(POLL_MS);
    drawRun(); drawButtons();
  }

  window.ROSeminar = Object.freeze({ load: load });
})();
