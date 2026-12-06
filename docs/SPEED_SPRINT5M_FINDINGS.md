# SPEED_SPRINT5M_FINDINGS — 5-min max-depth research → implementation (2026-12-06)

13 web searches (4 rounds), converted to code in v2.5.27. Sources + verdicts below.

## What shipped (v2.5.27)

| # | Finding (source) | Implementation |
|---|---|---|
| 1 | **Speculative prefetch** — pattern-prediction pre-warms next step, 20–48% latency cuts; only read-only speculation is safe (max-gherman.dev streaming/speculative-execution, dev.to branch-prediction-for-tool-calls) | `NodeBridgeService.scheduleSpeculativePush()`: after EVERY gesture (`strokeSync`, back/home/recents), a fresh frame is captured at +450ms (post-settle) and pushed to the hub → the agent's NEXT `mab_observe`/`mab_perceive` is **zero round-trips**. Latest-wins via generation counter; `ScreenCapture.grab(fresh=true)` skips the stale pre-tap cache. |
| 2 | **OCR result cache by frame hash** — perceptual-hash skip when frame unchanged = biggest re-look-loop win (dev.to "Optimizing OCR: 5s→<1s") | `ocrCacheHash()` (48×96 luma FNV-1a) keyed single-entry cache in `ocrFromBitmap` — static screen re-OCR → `cached:true`, ~0ms, zero ML Kit. |
| 3 | **Event-driven settle** — a11y event quiet-window 200ms (= two Android a11y throttle intervals) beats fixed sleeps: worst case <300ms vs ~600ms; never block main looper in gesture callback (tapsmith PR#496, auto-mobile#6445, trailblaze dispatchAndAwaitSettle) | `MabAccessibilityService.awaitQuiet(quietMs, capMs)` on real `onAccessibilityEvent` timestamps + `settleSmart(capMs)` = 150ms floor + 200ms quiet, capped at old settleMs. Wired into `act`, `auto-act`, `ocr-find` post-tap. (v2.5.21 already fixed the main-looper half — research confirmed it.) |
| 4 | **OCR confidence filtering** — ML Kit per-element confidence 0–1; drop <0.6 to kill false positives (softwarehouse.au ML Kit guide, developers.google.com ml-kit text-recognition v2) | words[] now carry `conf` (0–100) when available — agent filters weak matches before tapping. |
| 5 | **Gesture timing validation** — click 50–100ms (FGA: 50ms typical), swipe 300–500ms, dispatch end-to-end 50–120ms, duration MUST be coerced (coda#352), dispatchGesture=true means *accepted* not *completed* (FGA deepwiki, PulsePad, coda#352, tandem#365) | Verified: our `strokeSync` already coerces 30–10000ms ✅, tap=60ms ✅, swipe default=300ms ✅, completion callback via latch ✅ — no change needed. |

## Deferred (documented, not coded)

- **Binary WS frames** (base64-in-JSON = permanent ~33% overhead; native binary = 0% — kestreltools 2026): needs both-ends protocol change (OkHttp `ByteString` + hub `Deno` decode) → v2.5.28 candidate.
- **ROI OCR** (adaptive-threshold contour crop → OCR only text regions, 2500→800ms): bigger change, needs benchmark on device.
- **MCP tool search / defer-loading** — research: >30–50 tools degrades selection accuracy (Opus 49→74% with tool search, anthropic tool-use); MAB surface = 107 tools. Mitigation = compact tool index + on-demand full schema (host-side, document in TOOL_AUDIT).
- **Per-op latency budgets + `input_hash` duplicate detection** (turn budget, >2 dups = loop alert; tianpan/optscale): hub-side, ships with the staged index.ts deploy.
- **WS head-of-line avoidance** — chunking exists ✅; verify control-frame priority + heartbeats (25s ✅ within 20–30s) on live device.

## Key sources
supabase realtime binary broadcast changelog · kestreltools base64-overhead · handsets.dev adb-screencap-slow · dev.to OCR optimization · tapsmith#496 · auto-mobile#6445 · trailblaze · max-gherman.dev speculative-execution · anthropic tool-use (defer) · FGA deepwiki accessibility-service · ml-kit text-recognition v2 · systemoverflow websocket · hpbn.co websocket.
