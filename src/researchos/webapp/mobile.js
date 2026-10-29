(function () {
  "use strict";
  function fillVars(s, v) { return String(s).replace(/\{(\w+)\}/g, function (m, k) { return v && Object.prototype.hasOwnProperty.call(v, k) ? String(v[k]) : m; }); }
  function t(s, v) { var I = typeof window !== "undefined" && window.ROI18N; return I ? I.t(s, v) : fillVars(s, v); }
  function el(tag, text, cls) { const value = document.createElement(tag); if (text) value.textContent = text; if (cls) value.className = cls; return value; }
  function button(text, action) { const value = el("button", text, "btn"); value.type = "button"; value.addEventListener("click", action); return value; }
  async function open() {
    const subject = { kind: "mobile" }; state.panelSubject = subject;
    panelTitle.textContent = t("手机连接"); panelSubtitle.textContent = ""; panelBody.replaceChildren(); openPanel();
    const live = () => state.panelSubject === subject;
    const feedback = el("p", "", "notice-status"); panelBody.append(feedback);
    async function act(path, body) {
      feedback.textContent = t("正在处理…");
      try { const result = await apiPost(path, body); if (!live()) return null; feedback.textContent = ""; return result; }
      catch (error) { if (live()) feedback.textContent = t("手机连接未能完成。") + " " + (error.message || error); return null; }
    }
    async function draw() {
      let status; try { status = await apiGet("/api/mobile/status"); } catch (error) { if (live()) feedback.textContent = t("没能读取手机连接状态。"); return; }
      if (!live()) return;
      panelBody.replaceChildren();
      panelBody.append(el("p", t("Mac 需要保持开机并运行 Research OS。")), el("p", status.running ? t("手机连接已开启") : t("手机连接已关闭"), "team-help"));
      if (status.error) panelBody.append(el("p", status.error, "notice-status"));
      if (!status.running) {
        panelBody.append(button(t("开启手机连接"), async () => { if (await act("/api/mobile/start", {})) draw(); }));
      } else {
        const address = el("input"); address.className = "form-input"; address.type = "text"; address.value = (status.addresses || [])[0] || "";
        address.placeholder = "192.168.1.10"; address.maxLength = 253;
        const label = el("label", t("Mac 的连接地址")); label.append(address); panelBody.append(label);
        panelBody.append(el("p", t("同一 Wi-Fi 使用本机 IP；异地访问填写 Mac 的私网地址。"), "team-help"));
        const code = el("textarea"); code.className = "form-textarea"; code.rows = 5; code.readOnly = true; code.hidden = true;
        code.setAttribute("aria-label", t("手机连接码"));
        const copy = button(t("复制连接码"), async () => { try { await navigator.clipboard.writeText(code.value); feedback.textContent = t("连接码已复制。"); } catch (error) { code.focus(); code.select(); feedback.textContent = t("请选择连接码后复制。"); } }); copy.hidden = true;
        const expiry = el("p", "", "team-help");
        panelBody.append(button(t("生成连接码"), async () => {
          const result = await act("/api/mobile/pair", { host: address.value.trim() });
          if (result && live()) { code.value = result.connection_code; code.hidden = copy.hidden = false; expiry.textContent = t("连接码十分钟内有效，只能使用一次。请粘贴到 Android App 中。"); }
        }), code, copy, expiry);
        panelBody.append(button(t("关闭手机连接"), async () => { if (await act("/api/mobile/stop", {})) draw(); }));
      }
      panelBody.append(el("h3", t("已配对的手机")));
      (status.devices || []).forEach(device => { const row = el("div", "", "form-actions"); row.append(el("span", device.name), button(t("撤销手机权限"), async () => { if (await act("/api/mobile/revoke", { id: device.id })) draw(); })); panelBody.append(row); });
      if (!(status.devices || []).length) panelBody.append(el("p", t("还没有配对的手机。"), "team-help"));
      panelBody.append(feedback);
    }
    await draw();
  }
  window.ROMobile = { open: open };
})();
