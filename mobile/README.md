# Research OS for Android

Android companion **0.2.0** follows the Research OS 1.0 workflow. The home page
shows questions and unread handbacks; research attempts hold their tasks; the
library contains reports, notes, literature abstracts and variable definitions.
The Mac runs the agents and retains the project files.

Create a task for yourself or an agent, choose its attempt and predecessor,
select the model and reasoning effort, answer questions, and inspect a handback
alongside its source files. Opening a handback marks it read. Confirming its
research assessment is a separate, explicit action, available in single-user
and PI modes. Team submission, approval and publication remain on the Mac.

Install the accompanying **Mac update with phone protocol 2** first. The public
`v1.0.0` tag does not include phone access. An older host displays an upgrade
message without deleting saved pairing credentials. See the
[installation guide](../docs/android.zh.md) for pairing, Tailscale access over
4G/5G, diagnostics and current limits. This is a personal test APK, not an
app-store release.

The bundled Capacitor interface uses a native transport that pins the Mac
certificate and encrypts credentials with Android Keystore. Phone access uses
an explicit HTTPS gateway and a route allowlist; the desktop engine remains on
loopback. A network check reports whether this app's default network uses a VPN;
it does not prove that Tailscale or the Mac is reachable.

## Build

Use Node.js 22+, JDK 21 and Android SDK 36. Set `JAVA_HOME` and `ANDROID_HOME`:

```sh
npm ci
npm run sync
cd android
./gradlew assembleDebug
```

The APK is `android/app/build/outputs/apk/debug/app-debug.apk`.
For an update, reuse the previous signing key and increase `versionCode` to
preserve the installation and its pairing. Never commit that key.

## Test

Install the engine's development extras at the repository root with
`pip install -e '.[dev]'`, then run in this directory:

```sh
npx playwright install chromium
npm test
npm run sync
```

The final sync creates production assets without the browser test bridge.

The browser test uses a fictional project, the real TLS gateway and a fake
agent program. It checks task ownership, attempt and predecessor links, model
and effort, agent questions, source previews, explicit assessment confirmation,
concurrent changes, draft preservation, and recovery after a lost save response.
It also checks reconnecting after an offline Mac and the old-host upgrade path.
The transport is substituted in this test; Android cryptography requires the
native check below. A physical phone's 4G/5G connection must be verified separately.

`ConnectionTest` in `android/app/src/androidTest` checks the actual Android
plugin: certificate pin rejection, encrypted credentials, activity recreation,
network diagnostics, task creation, a question and reply, and report/SVG reading.
Build it with `./gradlew :app:assembleDebugAndroidTest`. Run only on a disposable
emulator with a `connectionCode` instrumentation argument from the fictional
fixture, advertising `10.0.2.2` as the Mac address. Without this argument the test
is skipped. CI builds the test APK but does not claim to run a device check.
