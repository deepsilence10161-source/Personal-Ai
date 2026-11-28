# MAB Project — FIX_BACKLOG Status & System Map

> यह doc project काcomplete map है — koi bhi AI isse padh kar poora system samajh sake.
> Repo: `deepsilence10161-source/Personal-Ai` (branch `main`).

## Architecture (3 parts)

```
GitHub (durable source + CI)
├── server/     — Node.js bridge server v2.1.1 (port 8917)
├── android/    — MAB Bridge Android app v1.1.2 (Kotlin, Gradle)
├── docs/       — documents (ye file + others)
├── releases/   — mab-bridge-debug.apk (latest, stable download)
└── .github/workflows/build-apk.yml — CI builds APK on every push

Phone (Termux)
├── ~/mab/server/src/  — deployed server (runs node src/server.js)
├── ~/mab/server/beacon.sh — keeps cloudflared alive every 60s
└── MAB Bridge app (dev.mab.bridge) — WebSocket client, a11y, capture

Tunnel: cloudflared → https://<tunnel>.trycloudflare.com → 127.0.0.1:8917
```

## Communication flow
1. Agent → MCP `POST /mcp` (Bearer key) → server → WebSocket → phone app
2. Phone app executes op (a11y gestures, capture, battery, …) → returns result
3. REST equivalents: `POST/GET /v1/*` (Bearer key)

## FIX_BACKLOG — Status (ALL COMPLETE)

| # | Item | Status | Where |
|---|------|--------|-------|
| 1 | **open-app resolver** | ✅ COMPLETE | `server/src/device.js` `open-app` dispatch + app `CommandExecutor.openApp()` (validates package, `getLaunchIntentForPackage`, 5s verified-wait) |
| 2 | **type append bug** | ✅ COMPLETE (FIXED) | `android/.../MabAccessibilityService.typeText(text, mode)` — `mode="replace"` (default, sets field to exactly text) / `"append"` (appends). Was: always appended. Server `type` op passes `mode`. |
| 3 | **battery-op exposure** | ✅ COMPLETE | App: `CommandExecutor.battery()` (BatteryManager) + `btnBattery` UI button. Server: `GET /v1/battery` + `mab_battery` MCP tool. |

## API endpoints (server v2.1.1)

Device actions (Bearer key): `GET /v1/status`, `GET /v1/screen`, `POST /v1/screenshot|tap|swipe|long-press|type|scroll|open-app|back|home|battery`, `POST /v1/confirm|find-tap|wait-foreground|multi-action|stop`, `GET /v1/battery`, `GET /v1/device/info`, `GET /v1/screen/context`, `POST /v1/ui/find|tap|swipe|type|scroll`, `POST /v1/app/launch`, `POST /v1/navigation/back|home`, `POST /v1/task/create`, `GET /v1/task/list|status`.

MCP tools: `mab_status`, `mab_screen`, `mab_screenshot`, `mab_tap`, `mab_swipe`, `mab_long_press`, `mab_type`, `mab_scroll`, `mab_open_app`, `mab_back`, `mab_home`, `mab_battery`, `mab_find_tap`, `mab_wait_foreground`, `mab_multi_action`, `mab_stop`, `mab_confirm`, + phone-sandbox (`mab_shell`, `mab_fs`, `mab_proc`, `mab_net`, `mab_sandbox_list`, `mab_sandbox_confirm`).

## Android app v1.1.2
- Recovered from installed v1.1.1 APK (jadx decompile) → clean Kotlin rebuild.
- versionCode 10, versionName 1.1.2.
- Ops: tap, swipe, long-press, type (replace/append), scroll, back, home, screenshot, screen, battery, apps-list, clipboard-read/write, notifications, open-app, files-list (stub).
- Connection-guard + exponential reconnect backoff (flap fix).
- **Latest APK download:** `https://github.com/deepsilence10161-source/Personal-Ai/raw/main/releases/mab-bridge-debug.apk`
- Debug-signed → uninstall old v1.1.1 before install (signature mismatch).

## Build & Deploy
- **APK:** push to `main` → `.github/workflows/build-apk.yml` builds debug+release, uploads artifacts. Commit APK to `releases/` for stable link.
- **Server:** edit `server/src/*.js` → commit+push → deploy to phone via `phone_fs` write → restart `node src/server.js` in Termux (detached: `nohup node src/server.js >~/mab/server.log 2>&1 &`).

## Notes / Gotchas
- `phone_exec` hosted by node server → killing node kills phone_exec (can't self-restart remotely). Restart server via Termux.
- Beacon edge function runtime unresponsive → use direct REST on `mab_beacon` table.
- GitHub fine-grained PAT: write on `Personal-Ai` only; **cannot** upload release assets (404) → commit APK to repo instead.
- Sandbox `/home/user` resets → durable work on GitHub + phone.
