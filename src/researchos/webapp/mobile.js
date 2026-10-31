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
        const remote = status.remote || {};
        panelBody.append(el("h3", t("异地连接")), el("p", remote.connected ? t("Mac 已接入 Tailscale，手机可使用移动网络连接。") : t("Mac 尚未连接 Tailscale。")));
        panelBody.append(el("p", t("手机和 Mac 的 Tailscale 需使用同一账号并保持连接。"), "team-help"));
        if (!remote.connected) {
          panelBody.append(el("p", t("在菜单栏打开 Tailscale，完成登录并连接，再刷新状态。"), "team-help"));
          if (!remote.installed) {
            const install = el("a", t("安装 Tailscale")); install.href = "https://tailscale.com/docs/install/mac"; install.target = "_blank"; install.rel = "noopener"; panelBody.append(install);
          }
        }
        panelBody.append(button(t("刷新连接状态"), draw));
        const code = el("textarea"); code.className = "form-textarea"; code.rows = 5; code.readOnly = true; code.hidden = true;
        code.setAttribute("aria-label", t("手机连接码"));
        const copy = button(t("复制连接码"), async () => { try { await navigator.clipboard.writeText(code.value); feedback.textContent = t("连接码已复制。"); } catch (error) { code.focus(); code.select(); feedback.textContent = t("请选择连接码后复制。"); } }); copy.hidden = true;
        const expiry = el("p", "", "team-help");
        function showCode(result) {
          if (result && live()) { code.value = result.connection_code; code.hidden = copy.hidden = false; expiry.textContent = t("连接码十分钟内有效，只能使用一次。请粘贴到 Android App 中。"); }
        }
        const generate = button(t("生成异地连接码"), async () => showCode(await act("/api/mobile/pair", { mode: "remote" })));
        generate.disabled = !remote.connected;
        panelBody.append(generate, code, copy, expiry);
        const lan = el("details"), heading = el("summary", t("同一网络连接")); lan.append(heading);
        const address = el("input"); address.className = "form-input"; address.type = "text"; address.value = (status.addresses || [])[0] || ""; address.maxLength = 253;
        const label = el("label", t("局域网地址")); label.append(address);
        lan.append(el("p", t("仅在手机和 Mac 位于同一网络时使用。"), "team-help"), label,
          button(t("生成局域网连接码"), async () => showCode(await act("/api/mobile/pair", { mode: "lan", host: address.value.trim() }))));
        panelBody.append(lan);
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
