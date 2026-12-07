# AAPM_FALLBACK_DESIGN — Android17 Advanced Protection Mode resilience (MAB-HANDOFF P0-2)

**Threat:** AAPM (opt-in today) blocks the Accessibility API for any app that is not a
verified `isAccessibilityTool="true"` tool. Google explicitly excludes "automation tools"
— MAB Bridge would lose ALL a11y ops (observe/act/tree) the day the user enables it.
Device is already Android 17 / sdk37 (CPH2823), so this is a live risk, not theoretical.

## Detection (ships v2.5.28)
- A11y service stays enabled but `getRootInActiveWindow()` returns null / events stop
  arriving while the app is foreground → set `device.meta.aapmBlocked=true` in hub status.
- Op errors surface as `AAPM_BLOCKED` (not generic APP_ERROR) so the agent switches
  ladders instead of retry-looping.
- LOOK ladder under AAPM: `mab_screenshot` / `mab_ocr` / `mab_frame_fingerprint`
  (MediaProjection path — UNAFFECTED by AAPM) already covers perception100%.
- ACT under AAPM is the real gap (see input paths below).

## Input paths (ranked)
| # | Path | Effort | Status |
|---|---|---|---|
| 1 | **Wireless-debugging ADB companion** — user pairs once (`adb pair` code), hub relays `input tap/swipe/text` over the paired socket. No root, no Shizuku. | M | **Recommended next** — design locked, needs pairing UI + relay in bridge |
| 2 | **Shizuku** — `IShell` via wireless debugging; clean API for gestures. | M | **SKIPPED for v2.5.x** (standing user decision) — revisit if AAPM actually enabled |
| 3 | `Instrumentation.sendPointerSync` — requires `INJECT_EVENTS` (system/signature). Sideloaded APK **cannot** hold it. | — | Dead end for us; documented so nobody re-explores it |
| 4 | **Play-verified accessibility tool** (`isAccessibilityTool=true` + Play App Signing + store policy) | L | Long-term only — changes app distribution model |

## Rules under AAPM
1. Never pretend a tap happened — `tap` returns `AAPM_BLOCKED` with the chosen fallback hint.
2. Perception NEVER degrades (projection capture unaffected).
3. Pairing flow is one-time and user-visible (QR/settings deep-link), never silent.
