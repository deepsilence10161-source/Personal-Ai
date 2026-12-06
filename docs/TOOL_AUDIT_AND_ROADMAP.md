# MAB — Deep Audit: Kya Galat Hai, Kya Sahi Hai, Kya Banaya (v2.5.25)

> 2026-12-06 · Maximum-depth audit:106 MCP tools ka source-level review + online
> state-of-the-art research (DroidRun/AppAgent/Mobile-Agent benchmarks, NeuralBridge,
> agent-device, droid-agent, computer-use design guides) + production agent-optimization
> literature.

---

## 0. Pehle sawaal: "Claude Code fast hai — tu same hai, phir slow kyon?"

**Bilkul sahi observation — dono me AI model server par hai.** Fark model me nahi,
**tool-execution path** me hai:

```
Claude Code:   model(cloud) → tool = LOCAL file/bash on same machine (~10–100 ms) → result
MAB (pehle):   model(cloud) → HTTPS → edge → WSS → phone op → capture+OCR → wapas (300–800 ms/image)
```

1. **THINK time identical hai** — controller model same hai. Ye kabhi nahi badlega na chahiye.
2. **Raw tool latency:** CC ke tools local hain (ms). MAB ke tools phone par hain —
   wireless physics: har image-bearing cycle ka **hard floor ≈0.5–1 s**. Koi architecture
   ise 50ms nahi banayega.
3. **Asli farq = round-trips per unit progress** (research: "tokens and roundtrips are
   multiplicative"): agar1 action =1 full LOOK+ACT+RELOOK =3 RTT, to task slow lagti hai.
   CC isi liye fast lagta hai kyunki uske tools itne fast hain ki model per-turn batching
   kar leta hai.

**MAB ka fix (ye v2.5.x me ho raha hai):** RTT÷ karna —
`vision` (LOOK=1 RTT) · `act/auto-act` (ACT+verify=1 RTT) · `ocr-find` (find+tap=1 RTT) ·
`wait-for-ocr`/`script`/`multi-action` (device-side loops, 0 hub RTT) ·
`frame-fingerprint` (RE-LOOK ≈ free) · hub warm (keep-alive5min) · status<1s.
**Target: per-task RTTs 3-5× kam → feel Claude Code jaisa.**

---

## 1. Kya GALAT tha (findings, severity-ordered)

### 🔴 Critical
| # | Problem | Proof | Fix |
|---|---|---|---|
| G1 | **OCR sirf flat text deta tha — koi bounding box nahi** | `ocr()` me sirf `result.text` | ✅ v2.5.24 `lines[]/words[]` + screen mapping |
| G2 | **OCR maxWidth 480** — ML Kit rule (chars ≥16px) ke kagaz ke kagaz; captions 16px ke edge par | code default `480` | ✅ v2.5.24 →720 |
| G3 | **`mab_status` 3.8s** — offline device par har status call 3s timeout tak atkti | live bench3.3–3.8s; `buildFullStatus` hamesha ping karta tha | ✅ v2.5.24 stale-skip |
| G4 | **Hub cold** — keep-alive12h tha; edge isolate ~5min me marr jata tha | health cold2.16s vs warm0.34s | ✅ v2.5.24 cron `*/5` |
| G5 | **Device offline/panic** (4 din) | health `lastSeenAt:2026-12-02` | ⏳ user reconnect |

### 🟠 High (is audit me mile)
| # | Problem | Impact | Fix |
|---|---|---|---|
| G6 | **Duplicate MCP tools**: `mab_status` ×2, `mab_swipe` ×2 | MCP clients ko confusion/spec violation; galat schema mil sakta hai | ✅ v2.5.25 dedupe |
| G7 | **Dead code**: doosra `mab_status` branch (`handleStatus`) kabhi run nahi hota tha | maintenance trap | ✅ v2.5.25 removed |
| G8 | **Canvas ke liye koi OCR-find nahi** — prompt ka core flow (PLAY dhundh→tap) agent ko3-4 manual RTT me khud karna padta tha | canvas tasks slow + galat-tap risk | ✅ v2.5.25 `mab_ocr_find` (1 RTT find+tap) |
| G9 | **Tree-fingerprint canvas par useless** — empty tree = hamesha same hash = "no change" galat | games me re-look blind | ✅ v2.5.25 `mab_frame_fingerprint` (pixel hash) |
| G10 | **OCR wait ke liye hub polling** — `wait-for-text` a11y-based; OCR text ka device-side wait nahi tha | transitions me hub round-trip waste | ✅ v2.5.25 `mab_wait_for_ocr_text` |

### 🟡 Medium (abhi bhi jaan-boojh chhoda — aage)
| # | Problem | Plan |
|---|---|---|
| G11 | `handleStatus` function ab unused (definition still there) | cleanup next |
| G12 | Vision response har baar poora OCR text+words bhejta hai — token bloat | cap words/lines by relevance (top-N), research: "return exactly what next decision needs" |
| G13 | Mailbox fallback poll 450ms +1.8s wait — offline path slow but rare | acceptable (WS path ~75ms) |
| G14 | Screenshot har baar cloud-push karta hai (async worker — OK, but bandwidth) | push only when viewer/stream active |
| G15 | Tool descriptions Hinglish mixed — model ke liye fine hai, lekin edges: enums/docs consistency | gradual cleanup |

### ✅ Kya SAHI hai (jaan-boojh nahi badla)
- **In-process CommandExecutor** — NeuralBridge class (tap ~2ms device-side), koi process spawn nahi
- **3-tier capture + cached frame** — research-optimal (warm mirror pattern)
- **Tree-first perceive + OCR fallback** — exactly what benchmarks recommend: DroidRun (a11y)91.4% vs AppAgent (vision-only)7% — MAB ka hybrid architecture SAHI hai
- **`mab_act`/`auto-act`/`observe`/`script`/`multi-action`** — device-side composition already present (research: batch RTTs)
- **L3 gate, HMAC, mailbox fallback, memory, macros** — production-grade
- **Fixed keystore signature** — OTA updates safe

---

## 2. Naye tools (v2.5.25 — is build me)

| Tool | Op | Kya karta hai | Kyun |
|---|---|---|---|
| `mab_ocr_find` | `ocr-find` | OCR → match (exact>contains>fuzzy) → box-center **screen coords** → tap — **1 RTT** | Canvas games ka missing primitive; blind-coordinate anti-pattern ka replacement |
| `mab_wait_for_ocr_text` | `wait-for-ocr` | Device-side bounded poll OCR text ke liye | Transitions me0 hub RTT |
| `mab_frame_fingerprint` | `frame-fingerprint` | 48×96 luma FNV-1a hash + `changed` flag | Canvas par bhi chalta wala cheapest RE-LOOK |

**Total MCP tools:106 →107** (dedupe −2, add +3), unique names ab guaranteed.

---

## 3. State of the art se kya seekha (research citations)

1. **Tree-first > vision-only**: DroidRun91.4%/$0.075/78s vs AppAgent7%/$0.90/180s
   (AndroidWorld65-task benchmark) → MAB ka perceive-first + OCR-fallback architecture
   confirmed. Vision sirf fallback (canvas), default nahi. ✅ already correct
2. **Numbered refs > raw coordinates**: droid-agent/agent-device "refs valid only in
   latest output; re-dump instead of tapping blind" → MAB ka `mab_tap_ref`/stable-refs
   already hai; `ocr-find` ab canvas ka ref-equivalent hai ✅
3. **Compound tools save round-trips**: droid-agent's `tap_text`, `type_into`,
   `wait_for`, `scroll_until` — "compound workflows that save agent round-trips" →
   hamare `act`, `auto-act`, `ocr-find`, `wait-for-ocr` isi philosophy pe ✅
4. **Roundtrip tax is multiplicative** (BaristaLabs):50% tokens×50% RTTs =75% saving →
   isliye vision1-RTT + status<1s + fingerprint re-look = compounding ✅
5. **Action batching** (Google computer-use guide): "Group5-20 actions if UI state
   allows; break batch ONLY on modal/critical delta" → `multi-action`/`script` ka
   agent-side right use — prompt §3 me already allowed ✅
6. **Predicted-effect verification** (Vibe Engines): action ke saath expected effect
   likho, phir re-look se verify → `mab_act` ka verify snapshot isi pattern ka ✅
7. **Cheap change detection pehle, full read tabhi jab change ho** → `frame-fingerprint`
   + `screen-diff` combo — canvas ke liye naya primitive zaruri tha (G9) ✅ ab hai
8. **Shizuku**: injection latency already ~2ms in-process; Shizuku ka real fayda sirf
   "user + agent same time input" aur "a11y off fallback" — **v2.5.x me NO** (prior turn
   me detailed)

---

## 4. Roadmap (agle steps, impact order)

1. **⏳ Hub deploy** (`index.ts`: status fast-path, vision1-RTT, naye3 tools, dedupe) —
   Supabase access token chahiye
2. **⏳ Phone reconnect + APK2.5.25 install** — phir live benchmark (LOOK→ACT→RELOOK seconds)
3. **⬜ Token slimming**: OCR response me top-N relevant lines (G12)
4. **⬜ `mab_look_act` mega-composite** (optional): fingerprint-changed check + perceive
   + act — aur RTTs bachane ke liye
5. **⬜ Hub-side2s status cache** (G13 ke alawa)
6. **⬜ Prompt/agent-side**: mera default loop ab hona chahiye —
   `perceive` (normal apps) / `vision`+`frame_fingerprint` (canvas) → decide →
   `act`/`ocr_find` → `frame_fingerprint`/`screen_diff` verify
7. **⬜ Shizuku fallback tier** — sirf agar kabhi "user phone chalate hue parallel
   control" zarurat pade

---

## 5. Final verdict

- **Galat the jo cheezein theek ki**: OCR boxes, OCR resolution, status stall, cold hub,
  duplicate tools, dead code, canvas find/wait/change-detection gaps (v2.5.24+v2.5.25).
- **Sahi jo the wo intact**: in-process architecture, tree-first+OCR hybrid, device-side
  composition ops, L3 safety,3-tier capture.
- **Speed ka answer**: THINK identical hai; ACT already ms-class; ab RTTs÷ ho rahe hain —
  wireless physics ka floor0.5–1s/image hai, uske baad loop Claude Code jaisa feel hoga.
