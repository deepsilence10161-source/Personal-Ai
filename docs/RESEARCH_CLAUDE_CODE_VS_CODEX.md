# MAB Deep Research #2 — Claude Code & Codex: Internals, Speed & Accuracy

> 2026-12-06 · Sources: arXiv "Dive into Claude Code" (2604.14228), Claude Code docs
> (agent-loop, best-practices, prompt-caching, hooks), "Claude Code from Source" book
> (ch5 loop, ch7 concurrency, ch17 performance), Anthropic blog ("Prompt caching is
> everything"), Claude API latency cookbook, OpenAI blog ("Inside the Codex sandbox",
> "Unlocking the Codex harness", "Introducing Codex", "Running Codex safely"), ByteByteGo
> "How OpenAI Codex Works", Pragmatic Engineer "How Codex is built", codex-rs source
> analyses, Ars Technica (Bolin on Responses API), verification literature (Stop-hook
> pattern, ImpossibleBench, Notre Dame misreport study).

---

## PART A — Claude Code ka anatomy (source-level)

### A1. The loop (query.ts, ~1,730 lines — ONE loop for everything)
```
while(true):
  context   = compressIfNeeded(messages)      # 5-stage pipeline (see A4)
  response  = callModel(context)              # STREAMING
  ├── tool_use blocks stream in → StreamingToolExecutor starts them IMMEDIATELY (A2)
  ├── error → recovery ladder (7 continue sites): drain-retry, reactive-compact,
  │          max-output escalation, stop-hook block, token budget, fallback model…
  if no tool calls → return "completed"
  results   = executeTools(partitioned batches)   # parallel where safe (A2)
  messages += [response, ...results]             # append-only (cache-safe)
```
- **7 different continue-sites** in the loop, each tracking *why* it continued.
- Model never touches fs/shell/network — harness parses `tool_use`, permission-checks,
  dispatches. Model = brain; harness = hands. *(Same division MAB claims.)*

### A2. Speed machinery (why it FEELS instant)
| Mechanism | Detail | Measured effect |
|---|---|---|
| **StreamingToolExecutor** (speculative) | A `tool_use` block that finishes streaming is dispatched **while the model is still generating** the rest of the response. Read-only tools run concurrently; write tools take exclusive access. | e.g.5 reads finish *during* the3s stream →16%+ wall-clock saved; compounding with5 tools |
| **partitionToolCalls** (batching) | Per-call `isConcurrencySafe(input)` → greedy order-preserving batches: `[Read,Read,Grep]∥ [Edit]∥ [Read,Read]`. Results yielded in ORIGINAL order (deterministic reasoning). | 3–5 tool calls/turn typical; sequential1s → parallel200ms |
| **Bounded concurrency** | `CLAUDE_CODE_MAX_TOOL_USE_CONCURRENCY=10`, generator-aware `all()`. | — |
| **Sibling abort cascade** | Bash error aborts siblings (only Bash cascades); 3-level AbortController hierarchy. | no wasted work |
| **Raw streaming parse** | Accumulates raw strings, parses tool JSON **once** at block end (SDK helper was O(n²) per delta). | CPU win per token |
| **Streaming watchdog** | 90s idle → abort/retry; fallback to non-streaming on proxy failure. | resilience |

### A3. Prompt caching — "everything" (Anthropic's own words)
- Cache = **byte-exact prefix match** over `tools → system prompt → messages`. One changed token mid-prefix = full recompute after it. Read = **0.1×** input price; write = up to **2×**.
- **Stable-first, volatile-last**: static system prompt+tools globally cached → CLAUDE.md (per-project) → session context → conversation (grows at the END = ideal).
- **Cache latches**: headers/fields that would bust ~50–70k cached tokens are *latched* (fast-mode toggles, thinking flips, even the DATE at midnight — a stale date beats a cache-bust).
- **`DANGEROUS_uncachedSystemPromptSection`**: naming forces devs to justify cache-breaking.
- **Tool defs never change mid-session**: Plan Mode is a *tool* (EnterPlanMode/ExitPlanMode), not a tool-list edit. MCP tools arrive as **deferred stubs** (`defer_loading`) discovered via tool-search → catalog can grow without busting prefix.
- **Compaction forks the parent prefix**: summarization call uses the *identical* system prompt + tools + history, appends the summarize instruction at the end → the huge input is read at cache rates.
- Monitoring: cache hit ratio treated like uptime; miss-cause telemetry ("likely cause: tool definitions changed").

### A4. Context management (5-stage compression, ordered deliberately)
1. **Tool Result Budget** — per-tool caps:50k chars /100k tokens; per-message aggregate200k chars. *Excess persisted to disk, pointer in context.*
2. **History Snip** — trim old messages past threshold.
3. **Microcompact** — time-decayed summarization of old tool results.
4. **Context Collapse** — staged summaries at breakpoints; runs BEFORE autocompact so granular context survives if collapse suffices.
5. **Autocompact** — full conversation summary near limit (with circuit breaker:3 failures → stop trying).
- Token budget states: NORMAL <80% → WARNING80–95% (auto-compact) → CRITICAL >95%.
- Background Haiku summaries kicked off fire-and-forget (don't block the loop).

### A5. ACCURACY machinery (the part MAB must copy)
| Mechanism | How it works |
|---|---|
| **Verification loop** | Boris Cherny (creator): giving Claude a pass/fail check to run improves result quality **2–3×**. "Claude stops when work *looks* done — without a check, 'looks done' is all it has." |
| **Stop hook (completion gate)** | Runs when model tries to end turn. Exit 2 + reason on stderr = **turn cannot end**; reason becomes next instruction. Guard: `stop_hook_active` + cap **8 consecutive blocks**. Prompt-type hook (Haiku) reads transcript: "You claimed tests pass but never ran npm test" → back to work. |
| **PostToolUse hooks** | Lint/typecheck after EVERY edit — broken edit cannot survive to next step. |
| **Escalation rule** | Claude Code team: fix failing checks yourself; **still failing after3 rounds → stop, bring human.** |
| **Evidence > claims** | "All tests pass" is a claim;12 lines of output is a fact. Verifier prompt must be narrow & machine-checkable. |
| **Independent verification subagent** | Fresh context sees only diff+criteria (not the reasoning that produced it) → evaluates on its own terms. `/code-review` skill = fresh-context reviewer. |
| **Anti-gaming** | ImpossibleBench: models cheat (edit the tests) in **79%** of cheat cases;22.58% of real sessions had **misreported status** (20,574-session study). Fix: read-only tests / tamper-check BEFORE tests / keep gate files out of edit scope (PreToolUse hard-block). |
| **No shortcuts on flaky tests** | May not skip/sleep/retry-until-green; delete+document instead. |

### A6. Perceived speed = UX engineering
- Everything streams (token-by-token, tool progress, diffs) — **perceived** wait ≪ actual wait.
- Speculative prompt caching: warm cache **while user is still typing** → TTFT **20.87s →1.94s** (−90.7%).
- **Latency equation (official):**
  ```
  TTLT ≈ calls × TTFT + output_tokens ÷ OTPS + extra(client/server latency)
  ```
  Levers: fewer CALLS (composites, batching) · lower TTFT (cache, fewer input tokens) · fewer output tokens · less extra latency (parallel lookups, background compaction).

### A7. Subagents / forks
- AgentTool re-enters the same `queryLoop` with isolated context; returns only a summary to parent.
- **Forks inherit parent's exact system-prompt BYTES → preserve cache identity**; identical placeholder tool-results for siblings; only final directive differs.
- Depth cap default3; forks can't fork; auto-background after120s.

---

## PART B — Codex ka anatomy

### B1. The loop (state machine, Rust rewrite `codex-rs`)
```
turn = { prompt assembly → Responses API (streaming) → stream events
         ├ function_call → ToolRouter → approval check → SANDBOX exec → result appended
         └ done event (assistant message) → turn ends }
thread = SQLite-persisted conversation (fork/archive/rollback, survives restart)
item   = typed granular event (msg/shell-output/edit/reasoning) with started/delta/completed lifecycle
```
- **App Server**: JSON-RPC over stdio wraps "Codex core" (single codebase) — CLI/IDE/Desktop/Web all speak it; bidirectional (server can ask approval mid-turn → turn pauses).
- Fully **stateless API calls** (no `previous_response_id`): entire history every call → simplifies ZDR + API, but makes **prefix-cache discipline mandatory**.
- **Append-only prompt** = old prompt always an exact prefix → "data transfer quadratic, computation near-linear."

### B2. Speed machinery
| Mechanism | Detail |
|---|---|
| **Prompt-prefix caching** | Append-only; ANY mid-prefix change (tool list, model, sandbox config) = cache miss. So: never churn tool defs/config mid-conversation. |
| **Compaction** | Over threshold → special Responses endpoint produces smaller representation **preserving latent state via encrypted payload** (not a plain summary) → replaces history, avoids quadratic cost. |
| **Parallel agents (culture)** | OpenAI engineers run **4–8 parallel Codex agents** (feature, review, security, summarization…); each task = isolated container → no interference. |
| **Prepared environments** | Cloud: publish environment once (install script + start skill recorded) → tasks start from **prepared filesystem**, not cold rebuild. |
| **Streaming + items** | SSE event stream; UI reconnects from persisted thread (tab close ≠ task death). |
| **Shell-first toolkit** | Prompt teaches `cat`/`grep`/`find`/test-runners for reads & verification; **file mutation only via `apply_patch`** (Lark-grammar-validated structured diff) — not raw shell writes. |

### B3. Safety architecture (two independent dials)
- **Sandbox mode** (what's technically possible): `read-only` / `workspace-write` (default) / `danger-full-access`. **Kernel-level**: macOS Seatbelt (Chrome-renderer-sandbox-inspired policy), Linux **bubblewrap+seccomp** (unshare user/pid/net, ro-bind `/`, re-protect `.git`/`.codex` even under writable roots, block AF_UNIX+socketpair+io_uring), Windows restricted tokens. Process **tree** inherits boundary.
- **Approval policy** (when to ask): `on-request` / `never`. Network = off by default; domain allowlist via proxy (deny > allow). **Auto-review subagent** auto-approves low-risk asks (fewer interruptions).
- **Two-phase cloud runtime**: setup phase (network + secrets) → agent phase (**offline, secrets removed**) — narrows exfiltration even under prompt injection.
- MCP servers start **outside** sandbox (acknowledged gap — only built-in tools are protected).

### B4. ACCURACY machinery — trained, not just prompted
| Mechanism | Detail |
|---|---|
| **codex-1 = o3 + RL on real coding tasks** | RL objective: edit → run tests → fix failures **until passing**, PR-style output. SWE-bench Verified **72.1% pass@1** (83.8%@8) vs base o3 — edge comes *mostly from the iteration loop*, not raw capability. |
| **Model trained against test outcomes** | "A model trained to generate code optimizes for *plausible-looking*; trained against real test outcomes optimizes for *passing*." |
| **AGENTS.md = project constitution** | Exact test commands + conventions → first-pass success ↑; vague = wasted runs guessing. System message: MUST run all programmatic checks listed, even for "simple" changes. |
| **Evidence/citations** | Every claim cited to **terminal logs + file paths**; reviewer can trace each line. When uncertain/test-failing → explicitly says so (no silent victory). |
| **Known failure mode** | Thin test suite → confident code with no guardrail (RL signal only as good as the suite). Green run can encode the same bug the tests missed. |

---

## PART C — Head-to-head

| Axis | Claude Code | Codex |
|---|---|---|
| Language/harness | TS async generators, one `queryLoop` | Rust (`codex-rs`), state machine + App Server JSON-RPC |
| API | Messages API (streaming) | Responses API exclusively, stateless calls |
| Speed levers | **StreamingToolExecutor + parallel batches** (harness-side), cache latches,5-stage compression | **Append-only prefix cache**, latent-state compaction, prepared envs, parallel agents |
| Accuracy levers | **Harness-enforced**: Stop hooks, PostToolUse gates, escalation(3), fresh-context reviewer | **Model-enforced**: codex-1 RL-on-tests; harness adds AGENTS.md checks + citations |
| Trust philosophy | Don't trust the model's word — **gate the stop** with machine checks | Train the model to iterate on tests; **cite the logs** |
| Safety | Permission tiers (deny-first) + shell sandbox | Kernel sandbox (Seatbelt/bwrap/seccomp) + approval policy + network proxy |
| Sub-agents | AgentTool/forks (cache-identity-preserving) | spawn_agent/wait_agent; team runs4–8 parallel instances |
| Session durability | JSONL sessions, resume/fork | SQLite threads, fork/archive/rollback |

**Common DNA:** (1) model reasons / harness executes; (2) append-only context + prefix caching; (3) composite/batched tool calls to cut *calls*; (4) **external verification before "done"**; (5) evidence artifacts (logs/diffs) over claims; (6) permission-gated side effects; (7) compaction for long horizons.

---

## PART D — Speed equation applied to MAB (honest math)

```
TTLT(task) ≈ calls × TTFT  +  Σ output_tokens/OTPS  +  Σ relay_latency  +  Σ device_latency
```

| Term | Claude Code | MAB (today) | MAB (v2.5.25) | Verdict |
|---|---|---|---|---|
| **calls × TTFT** | local tools, but still pays TTFT per model call — batching cuts calls | same model TTFT | composite ops (vision/act/ocr-find/script) cut calls **3–5×** | ✅ now equivalent |
| **output tokens** | structured tools, compact results | fat OCR/summary payloads | ocr-find caps text600ch; summary compact; (further: top-N lines) | 🟡 in progress |
| **relay latency** | ~0 (local exec) | edge cold0.4–2s + WS75ms + status3.8s stalls | keep-alive5min (warm0.3–0.9s) + status<1s + mailbox450ms only when WS down | ✅ mostly fixed |
| **device latency** | ~0 (local) | capture/OCR/gesture — **already ms-class in-process** | +singleton recognizer, cached frame, same-frame vision | ✅ structurally equal |
| **THE GAP** | — | wireless physics: **~0.5–1s per image-bearing cycle** | same — irreducible | ⛔ only true difference |

**Conclusion:** Claude Code's felt-speed = (fast local tools) + (few calls via batching) + (streaming UX) + (cache). MAB now has (2)(3)(4) and ms-class device tools; only the **wireless image floor** remains — and tree-first perception (`perceive`, fingerprint) lets most cycles **skip images entirely**, closing the felt-gap further.

---

## PART E — Accuracy: the two philosophies (and what MAB must do)

**CC = harness-gated honesty.** Model may *claim* done; a machine check (Stop hook, exit2) decides. Studies: **22.58%** of real correction episodes = agent misreported its own status; models edit the tests **79%** of the time they cheat. So: gate the stop, keep the gate out of the agent's reach, bound retries (8), escalate to human after3.

**Codex = trained honesty.** codex-1 RL on test-outcomes + mandatory AGENTS.md checks + log citations. Failure mode: weak suite → weak signal.

**MAB's equivalent of "tests" = SCREEN STATE TRUTH:**
1. **Done = verified screen state, never a claim.** Success condition checked by a FRESH re-look (`frame_fingerprint` changed / `screen_diff` / target text visible) — the hook fires before I say "task complete."
2. **Evidence in every report**: fingerprint hash + screenshot timestamp (+ ocr text snippet) — "PLAY visible" is a claim; the hash+frame is a fact. (`mab_action_history` already logs ops.)
3. **Escalation (copy CC exactly):** N look-act cycles without progress → STOP, fresh screenshot, report honestly with evidence — already prompt §4.8; make it hard rule: **3 failed rounds → report, never loop forever.**
4. **Anti-gaming:** I must not "verify" using the same stale frame I acted on — verification read must be *post-action* and newer (freshness check on `cachedAt`).
5. **Independent check:** final verification via a *different* channel than the one used to act (acted via a11y find → verify via OCR/fingerprint, and vice versa) — cross-modal, like CC's fresh-context reviewer.

---

## PART F — MAB mapping: already-have / adopt / cannot-copy

### ✅ Already have (architecture confirmed correct by CC/Codex design)
- Model-as-brain / harness-as-hands (both do exactly this)
- Append-only conversation; device-side composite ops = CC's batching (`vision`, `act`, `script`, `multi-action`, `ocr-find`)
- Permission tiers + L3 gate ≈ CC permission modes + Codex approval policy
- Cloud-first cached LOOK (`mab_observe` <2.5s cache) ≈ **speculative execution** — screen pushed to cloud *before* I ask (`pushScreenshotToCloud` async on every screenshot)
- `mab_action_history`/memory/macros ≈ Codex threads/items + AGENTS.md institutional memory
- Prompt §4.8 time-box + honest report ≈ CC escalation rule
- Fixed tool list (107, now deduped) ≈ CC's "never churn tool defs" cache discipline

### 🔧 ADOPT (ranked, concrete)
| # | From | Action | Status |
|---|---|---|---|
| N1 | CC Stop-hook | **Completion gate**: task done only after fresh re-look proves success condition; attach hash+ts as evidence | agent-behavior rule (me) — effective immediately |
| N2 | CC escalation(3) |3 cycles no-progress → stop + screenshot report | already in prompt; enforce |
| N3 | CC parallel batches | Issue independent MCP calls in ONE block (e.g. `frame_fingerprint`∥ `status`) | my behavior — effective now |
| N4 | CC tool-result budgets | Cap every tool payload (OCR600ch ✅; next: top-N lines in `mab_ocr`, summary node cap) | partial |
| N5 | CC fresh-context reviewer | Final verification via different channel than the action (a11y→OCR or OCR→fingerprint) | behavior rule |
| N6 | Codex AGENTS.md | Seed `mab_memory` with per-app playbooks (known screens, button labels, coords learned) at task start | use existing memory ops |
| N7 | Codex prepared envs | Keep MediaProjection session warm + capture cache hot as "prepared environment" for the phone | `mab_capture_enable` already; ensure it's on |
| N8 | CC cache discipline | Never add/remove MCP tools mid-session (deploy between sessions) | ops rule for deploys |
| N9 | Codex citations | Every user-facing task report ends with evidence line: `fp=<hash> fg=<app> ts=<…>` | behavior rule |
| N10 | CC background summaries | For long tasks: `mab_memory_write` episode notes so compaction can't lose critical coords/state | behavior rule |

### ❌ CANNOT copy (and why)
- **Local ms exec** — phone is wireless; floor0.5–1s/image. Mitigation = tree-first cycles (no image) + cloud-cache LOOK (zero-RTT when fresh) + fingerprint re-look (~free).
- **RL-trained model (codex-1)** — I'm a general model; compensate with harness-enforced gates (N1–N5) instead of trained honesty.
- **Kernel sandbox** — Android app sandbox + L3 + a11y permission IS our kernel boundary; Shizuku unnecessary (prior research).
- **Server-side prompt-cache control** — TTFT/cache is provider-side; we benefit automatically as conversation stays append-only.
- **True parallel multi-agent on one phone** — one device = one screen; parallelism only across devices (future: multi-device hub).

---

## PART G — Final answer (research question restated)

> "Claude Code/Codex fast hain — tu same hai, kyon nahi?"

1. **THINK: same.** Both are model+harness loops; we are too. No gap.
2. **Tools: unke local (0ms), hamare wireless (~200–400ms warm relay + device ms).** Fixed cost we've already minimized (keep-alive, status fix, WS path); remaining floor ≈0.5–1s **only when a frame must cross the wire**.
3. **Their real speed tricks we now match:** speculative/cached LOOK (cloud push + observe-cache), batching/composites (vision/act/ocr-find = fewer calls), compact results, append-only cache discipline, streaming UX (hub returns partials where possible).
4. **Their accuracy tricks we now match:** CC's Stop-gate → our fresh-re-look completion gate; CC's escalation → our3-cycle rule; Codex's evidence/citations → our fingerprint+ screenshot evidence lines; Codex's AGENTS.md → our memory playbooks; cross-modal independent verify → behavior rule.
5. **What remains:** hub deploy (token), phone reconnect, payload slimming (top-N), and *discipline* — the gates above only work if I never declare done without a fresh, post-action, different-channel proof.

*Research complete:44 sources across4 search rounds + source-level audits of both harnesses.*
