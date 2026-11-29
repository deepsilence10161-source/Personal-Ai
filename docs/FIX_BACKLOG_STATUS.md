# MAB Project — v2.0 Zero-Termux Cloud-Native Architecture & System Map

> **महत्त्वपूर्ण नियम (Standing Rules):**
> 1. **Termux का उपयोग १००% वर्जित है** — न टनल के लिए, न सर्वर के लिए, न किसी भी काम के लिए। फोन पर केवल `MAB Bridge` APK (`dev.mab.bridge`) चलता है।
> 2. **Supabase में केवल `ai-companion-server` (`lqfddcwwdofljmszfaqt`) का उपयोग करना है** — दूसरे प्रोजेक्ट (`hddhkculuyrfoevxmlwy`, mini eSports) को **कभी छूना भी नहीं है**।
> 3. उपयोगकर्ता से हमेशा शुद्ध **हिंदी** में बात करनी है (Hinglish नहीं)।
> 4. APK इंस्टॉल, सेल्फ़-अपडेट, पॉज़, रीज़्यूम, रीस्टार्ट व संवेदनशील ऐप्स की हर क्रिया एजेंट **स्वयं करता है — बस उपयोगकर्ता की स्पष्ट अनुमति (L3 `CONFIRMATION_REQUIRED` → `mab_confirm`) लेकर**।

---

## Architecture (MAB v2.0 — 100% Zero-Termux, Free Forever)

```
AI Agent (Arena / Claude Code / MCP / CLI)
   │  HTTPS (Bearer MAB_API_KEY) — Permanent Unchanging URL!
   ▼
Supabase Edge Function: mab-hub (ai-companion-server: lqfddcwwdofljmszfaqt, Mumbai ap-south-1)
   ├── POST /functions/v1/mab-hub/mcp       — Streamable HTTP MCP Server (43 tools)
   ├── GET/POST /functions/v1/mab-hub/v1/*  — REST API + L3 Confirmation Gate
   ├── GET /functions/v1/mab-hub/v1/health  — Public Health + 12h GitHub Cron Keep-Alive
   ├── GET /functions/v1/mab-hub/apk/latest — Redirects to latest signed APK on GitHub
   │
   ├── Fast-Path (~75ms, 0 DB bytes): Supabase Realtime WebSocket (HMAC-SHA256 signed + >135KB auto-chunked)
   └── Fallback-Path (auto-failover):  Postgres `mab_commands` + `mab_devices` durable state
   ▼
Phone: MAB Bridge Android APK v2.0.0 (dev.mab.bridge, versionCode 20) — ONLY THIS APP ON PHONE!
   ├── Outbound wss:// OkHttp Phoenix Realtime client + NetworkCallback (<1s 5G/Wi-Fi switch)
   ├── Immortal MabAccessibilityService watchdog + Android 11+ popup-free takeScreenshot()
   ├── Silent Self-Updater: PackageInstaller MODE_FULL_INSTALL + USER_ACTION_NOT_REQUIRED + MY_PACKAGE_REPLACED
   └── Remote Lifecycle Control: bridge-pause, bridge-resume, bridge-reconnect, bridge-restart
```

## Permanent Endpoints

- **Cloud Hub Base URL:** `https://lqfddcwwdofljmszfaqt.supabase.co/functions/v1/mab-hub`
- **MCP Endpoint:** `https://lqfddcwwdofljmszfaqt.supabase.co/functions/v1/mab-hub/mcp`
- **Health Check:** `https://lqfddcwwdofljmszfaqt.supabase.co/functions/v1/mab-hub/v1/health`
- **Latest Signed APK:** `https://github.com/deepsilence10161-source/Personal-Ai/raw/main/releases/mab-bridge-debug.apk`
- **CLI Helper:** `node scripts/mab-cloud.mjs status`

## Full Native Ops in APK v2.0.0 (Zero Termux)

- **UI & Screen:** `screen`, `screenshot` (popup-free Accessibility `takeScreenshot` + optional MediaProjection), `find`, `scroll-to-text`, `wait-for-text`
- **Gestures & Input:** `tap`, `double-tap`, `long-press`, `swipe`, `drag`, `scroll`, `type` (`replace`/`append`)
- **Navigation & System:** `back`, `home`, `recents`, `notifications-shade`, `quick-settings`, `lock`, `wake`, `open-app`, `open-url`, `toast`
- **Device Control & Read:** `battery`, `device-specs` (RAM/Storage/Net/Permissions), `volume`, `brightness`, `apps-list`, `app-info`, `files-list` (MediaStore), `notifications`, `clipboard-read`, `clipboard-write`
- **Autonomous Lifecycle & OTA (L3 — User Permission Required):** `self-update`, `install-apk`, `force-stop`, `bridge-pause`, `bridge-resume`, `bridge-reconnect`, `bridge-restart`, `bridge-status`
