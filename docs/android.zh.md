# Android 内测客户端

手机连接你自己的 Mac，发起任务、回答 Agent 的问题，并阅读研究结果。
项目文件和分析程序由 Mac 管理；远程使用时，Mac 需要保持开机并运行 Research OS。

## 安装和配对

1. Mac 需要使用包含“手机连接”入口的 Research OS 版本。此功能尚未包含在 `v0.5.0` 标签中。
2. 在 Android 手机上安装提供的测试 APK。系统询问时，允许本次 APK 的安装来源。
3. 在 Mac 和手机上安装 Tailscale，登录同一账号并保持连接。
4. 在 Mac 的 Research OS 左下角打开 **手机连接**，点击 **开启手机连接**，再点 **生成异地连接码**。应用自动使用 Tailscale 地址，不需要填写 IP。
5. 将连接码粘贴到 Android App，填写手机名称，点击 **配对并连接**。

连接码十分钟内有效，只能使用一次。手机核对 Mac 的证书后，通过加密连接领取自己的访问凭据。
在 Mac 的 **已配对的手机** 列表中点击 **撤销手机权限**，该手机即失去访问权限。
**关闭手机连接** 会停止入口；重新开启后，已授权的手机可以继续连接。

Mac 防火墙询问入站连接时，需要允许 Research OS 所用的 Python 引擎。
如果连接失败，先确认手机和 Mac 的地址可达，且 Mac 的 **手机连接** 显示已开启。

## 在外使用

异地连接不要求同一 Wi-Fi。手机可以使用 4G/5G，Mac 留在家中运行 Research OS；两端的 Tailscale 都需保持连接。
Research OS 会识别 Mac 的 Tailscale 地址，只有就绪后才提供异地连接码。断开时不会自动改用局域网地址。
如果曾用局域网连接码配对，首次改用异地连接时，请用新的异地连接码重新配对一次。
仅在同一网络内使用时，可展开 Mac 面板中的 **同一网络连接**，生成局域网连接码。
网络方案可参见 [Tailscale 文档](https://tailscale.com/docs)。

网关默认使用 TCP 7358。手机与 Mac 共用当前打开的项目：在手机切换项目，也会切换 Mac 的项目视图。

## 第一版可以做什么

- 新建任务，选择 Mac 已配置的执行者、模型版本、推理强度及背景研究记录。
- 启动和停止任务，查看状态和运行记录，回答 Agent 的问题，继续已结束的任务。
- 阅读方案、笔记、结果记录及关联材料，预览文本、PNG/JPEG/WebP/GIF 和 SVG 图表。
- 查看已有文献摘要和变量版本。

Mac 暂时离线时，手机保留连接配置，可点击 **重新连接**。任务保存发生冲突时，输入会保留；
读取最新任务列表后再次保存。第一版需要联网阅读，PDF/Word 的完整排版请在 Mac 上查看。
手机使用这台 Mac 上的身份；团队成员独立登录与后台推送通知不属于本次内测范围。

## 从源码构建

Python 引擎仍然没有新增必装依赖。Android 构建使用 Node.js 22+、JDK 21、Android SDK 36：

```sh
python -m pip install -e '.[dev]'
cd mobile
npm ci
npm run sync
cd android
./gradlew assembleDebug
```

设置 `JAVA_HOME` 和 `ANDROID_HOME` 指向各自工具目录。测试 APK 位于
`mobile/android/app/build/outputs/apk/debug/app-debug.apk`。这是调试签名内测包，尚未上架应用商店。

完整界面测试会创建虚构项目和模拟执行器，通过真实 HTTPS 网关检查配对、研究背景、Agent 问答、
图表和并发保存，不调用付费模型：

```sh
cd mobile
npx playwright install chromium
npm test
```

可用 `RESEARCHOS_PYTHON` 指定安装了本项目开发依赖的 Python，`RESEARCHOS_CHROMIUM` 指定已有 Chromium，
`RESEARCHOS_MOBILE_SCREENSHOTS` 指定测试截图目录。
