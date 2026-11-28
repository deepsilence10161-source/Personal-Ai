# MAB Bridge — Android app

The **Mobile Agent Bridge** Android app (`dev.mab.bridge`). A local WebSocket
bridge that lets an AI agent on the user's own server read the phone UI and
perform tap / swipe / type / back / home / screenshot / battery / clipboard /
notification / open-app actions — with the user's explicit permission.

Recovered from the installed v1.1.1 APK via `jadx` decompilation, then rebuilt
as clean Kotlin source. This is **v1.1.2** (versionCode 10).

## Build (GitHub Actions)

The APK is built by CI — see `.github/workflows/build-apk.yml`:

- pushes to `main` and manual `workflow_dispatch` trigger a build
- builds **debug** (installable) + **release** (unsigned) APKs
- uploads both as workflow artifacts (`mab-bridge-debug-apk`, `mab-bridge-release-apk`)

## Local build

```bash
cd android
./gradlew :app:assembleDebug
# → app/build/outputs/apk/debug/app-debug.apk
```

Requires JDK 17 and the Android SDK (platform 34, build-tools 34.0.0).

## v1.1.2 changes (FIX_BACKLOG)

- **`type` op fix** — `MabAccessibilityService.typeText` previously always
  *appended* to the focused field's existing text. It now supports a `mode`
  argument: `"replace"` (default, sets the field to exactly `text`) or
  `"append"`. See `CommandExecutor` `type` branch.
- Battery-op exposure (`btnBattery`) retained; battery reading via
  `BatteryManager` exposed through the `battery` op.
- WebSocket connection-guard + exponential reconnect backoff retained.

## Layout

```
app/src/main/
  AndroidManifest.xml
  kotlin/dev/mab/bridge/
    MabApp.kt                 # Application + notification channel
    A11y.kt                   # accessibility service holder
    MabAccessibilityService.kt # gestures, typeText, snapshot, DFS
    CommandExecutor.kt        # op dispatcher (tap/swipe/type/open-app/battery/…)
    NodeBridgeService.kt      # foreground service + WebSocket + reconnect
    ScreenCapture.kt          # MediaProjection screen capture
    SettingsRepository.kt     # encrypted (AndroidKeyStore) server URL + token
    Status.kt                 # status listener hub
    MabNotificationListener.kt # notification listener
    BootReceiver.kt           # auto-start on boot
    MainActivity.kt           # UI + permissions + battery-op button
  res/                       # layout, drawables, strings, xml configs
```
