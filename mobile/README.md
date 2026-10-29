# Research OS for Android

A personal companion to Research OS on your Mac. Pair a phone, create and
follow agent tasks, answer questions, and read research records and their
materials. The Mac runs the analysis and retains the project files.

The first client uses bundled web assets in Capacitor. A small native plugin
pins the Mac gateway's certificate and keeps device credentials in encrypted
Android Keystore-backed storage. The core desktop engine remains on loopback;
phone access is an explicit, separate HTTPS listener with a route allowlist.

See the [Chinese installation guide](../docs/android.zh.md) for pairing, private
network access and current limits. This client requires the unreleased engine
with **Phone access**, not the `v0.5.0` tag.

## Build

Use Node.js 22+, JDK 21 and Android SDK 36. Set `JAVA_HOME` and `ANDROID_HOME`, then:

```sh
npm ci
npm run sync
cd android
./gradlew assembleDebug
```

The installable debug APK is `android/app/build/outputs/apk/debug/app-debug.apk`.
It is an internal test build, not an app-store release.

## Test

Install the engine with development extras (`pip install -e '.[dev]'` at the
repository root), then run:

```sh
npx playwright install chromium
npm test
```

The test runs a fictional project, the real TLS gateway and a fake agent
program. It checks task context, model and effort, a question and reply, result
reading, an SVG preview, concurrent edits and an indeterminate save response.
It also checks reconnecting after an offline Mac without pairing again. Native
certificate pinning and Keystore behavior additionally require an Android
device or emulator; browser tests substitute the native transport only.

`ConnectionTest` under `android/app/src/androidTest` verifies the real Android
plugin: a wrong certificate pin is rejected, credentials survive activity
recreation, and the bundled UI creates a task, answers the fake agent and
reads its result and SVG. Build it with `./gradlew :app:assembleDebugAndroidTest`.
Run only on a disposable emulator with a `connectionCode` instrumentation
argument from the fictional fixture, advertising `10.0.2.2` as the Mac address.
Without that explicit argument the test is skipped; CI compiles the test APK
but does not claim to run this device check.
