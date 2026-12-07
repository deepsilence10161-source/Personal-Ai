# MAB Agent Loop Rules (the Claude Code / Codex-derived discipline)

> Yeh file hamara "AGENTS.md" hai. Har MAB agent session me yeh rules enforce hain.
> Source: docs/RESEARCH_CLAUDE_CODE_VS_CODEX.md (Stop-hooks, escalation, evidence,
> batching, cross-channel verify — sab unke internals se derive).

## R1 — Completion Gate (Stop-hook equivalent)
**"Done" kabhi claim mat karo bina FRESH post-action proof ke.**
- Action ke BAAD li gayi re-look hi verify karti hai (jo frame action se PEHLE ka tha
  usse verify kabhi mat karo — stale proof = lie).
- Success condition: target text visible (OCR/a11y) YA expected screen change
  (`frame_fingerprint.changed == true` / `screen_diff`).
- Report me hamesha evidence line do: `fp=<hash> fg=<foreground> ts=<…>`.

## R2 — Escalation (3-strike rule, Claude Code team se)
- Ek screen par **3 look-act cycles** me progress nahi → **RUK JAO**.
- Fresh screenshot capture karo, actual state screenshot ke saath honestly report karo.
- Kabhi infinite loop mat chalao, failure mat chhupao.

## R3 — Parallel batches (partitionToolCalls pattern)
- Jo MCP calls INDEPENDENT ho, ek hi message me **batch me do** —
  e.g. `frame_fingerprint` ∥ `status`, `ocr` ∥ `screen-summary`.
- Dependent calls (find → tap) sequential — unhe composite op me daalo (`ocr_find tap=true`).

## R4 — Tool-result budgets (50k-char pattern)
- Har observation payload chhota rakho: `perceive`/`screen_summary` prefer karo full
  tree se; OCR me `lines≤60 / words≤150` (device-enforced v2.5.26), `ocrText` 600ch.
- Agar payload bada aaye toh apne agle sawaal me usko **narrows** karo, context me mat
  daal do.

## R5 — Cross-channel independent verify (fresh-context reviewer pattern)
- Jis channel se ACT kiya, verify **dusre** channel se karo:
  - a11y `find/tap` se act → OCR ya `frame_fingerprint` se verify
  - OCR `ocr_find` se act → a11y tree ya fingerprint se verify
- Dono ek hi stale source = independent check nahi.

## R6 — Memory = hamara AGENTS.md (Codex pattern)
- Task shuru hote hi `mab_memory_search` se playbook load karo (known screens,
  button labels, learned coords).
- Naya kuch learn kiya (app ka layout, working sequence) → task ke end me
  `mab_memory_write` me daalo. Memory session ke baad bhi rehti hai.

## R7 — Evidence citations (Codex pattern)
- Har user-facing task report last line me:
  `evidence: fp=<frame-hash> fg=<pkg> ops=<n> elapsed=<s>s`
- Claims mat do: "PLAY visible" — uske saath box/coords/fingerprint do.

## R8 — Cache discipline (prompt-cache pattern)
- Session ke beech MCP tool-set churn mat karo (deploy between sessions karo).
- Conversation append-only rakho; history rewrite mat karo.

## Default LOOK strategy (speed ladder — cheapest se expensive)
1. `mab_observe` cloud-cache (<2.5s fresh = ZERO device RTT) — normal apps, pehli choice
2. `mab_perceive` (tree-first, screenshot-free) — standard apps
3. `mab_frame_fingerprint` (~free) — "kya screen badli?" re-look ke liye
4. `mab_vision` (1 RTT: shot+OCR+summary) — canvas/games ya jab tree empty ho
5. `mab_screenshot` — sirf jab visual detail chahiye (ads, images, layout)

## Default ACT strategy
- Normal app: `mab_act` / `mab_auto_act` (find+act+settle+verify =1 RTT)
- Canvas/game: `mab_ocr_find(text, tap=true)` (find+tap =1 RTT) — **kabhi blind
  coordinate grid sweep mat karo**
- Known sequence: `mab_multi_action` / `mab_script` (sirf predictable flows)
- L3 ops: hamesha user confirmation gate ke through


## R9 — Canvas/game ladder (MAB-HANDOFF v2.5.28)
a11y tree empty (games/Flutter/canvas) par **text targeting kabhi try mat karo**:
1. `mab_classify_screen {profile}` → named state (ff.lobby, ff.room_settings…) — unknown state = handler, NOT guess.
2. State ke anchors: `mab_wait_image` → `mab_tap_image` (match ≥0.88 hi tap; jitter auto).
3. Text padhna ho: `mab_ocr {mode:"digits"}` (room-ID) ya plain `mab_ocr`.
4. Library refresh (game update ke baad): `mab_propose_anchors` → `mab_capture_templates` (flat crops auto-reject).
5. NEVER blind coordinate tap on a game screen — find-image hi coordinate source hai (safety rule 2).
