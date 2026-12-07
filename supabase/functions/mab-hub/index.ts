// MAB v2.0 Cloud Hub — Zero-Termux Permanent Relay, REST API & MCP Server
// Hosted on Supabase Edge Functions (Deno.serve) — 0 external npm deps for <50ms cold start.

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MAB_API_KEY = Deno.env.get("MAB_API_KEY") || "sk_live_vo3K5UudTU49p4TxMWbrNkzYtnytBMfF_95rF9Q-JzY";
const MAB_CHANNEL = Deno.env.get("MAB_CHANNEL") || "mab_ch_default";
const DEFAULT_APK_URL =
  "https://github.com/deepsilence10161-source/Personal-Ai/releases/latest/download/MAB-Bridge-latest.apk";

// v2.5.19: hub-trusted release URLs — installing these auto-confirms (no user prompt).
// The agent can self-update / install the official MAB release without confirmation.
const TRUSTED_RELEASE_RE =
  /^https:\/\/github\.com\/deepsilence10161-source\/Personal-Ai\/(releases\/(latest\/download|[^/]+\/download)|raw\/main\/releases)/;
function isTrustedRelease(url: string | undefined | null): boolean {
  if (!url) return false;
  return TRUSTED_RELEASE_RE.test(url.trim());
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey, mcp-session-id",
};

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS },
  });

// ---- Security Levels & Sensitive App Rules ----
const OP_LEVELS: Record<string, number> = {
  // L1: Read-only & safe navigation
  screen: 1,
  screenshot: 1,
  scroll: 1,
  back: 1,
  home: 1,
  recents: 1,
  "notifications-shade": 1,
  "quick-settings": 1,
  wake: 1,
  battery: 1,
  "apps-list": 1,
  "app-info": 1,
  "files-list": 1,
  notifications: 1,
  "clipboard-read": 1,
  find: 1,
  "scroll-to-text": 1,
  "wait-for-text": 1,
  "device-specs": 1,
  "bridge-status": 1,
  ping: 1,
  "storage-stats": 1,
  "network-status": 1,
  "find-element": 1,
  "action-history": 1,
  "capture-status": 1,
  "find-all-elements": 1,
  // L2: Screen/device modifications
  tap: 2,
  "tap-ref": 2,
  "double-tap": 2,
  "long-press": 2,
  swipe: 2,
  drag: 2,
  type: 2,
  "open-app": 2,
  "open-url": 2,
  "clipboard-write": 2,
  volume: 2,
  lock: 2,
  brightness: 2,
  toast: 2,
  "bridge-reconnect": 2,
  "notifications-dismiss": 2,
  "tap-element": 2,
  "long-press-element": 2,
  "input-element": 2,
  "scroll-to-element": 2,
  "screen-stream": 2,
  "action-undo": 2,
  "capture-enable": 2,
  "key-event": 2,
  "swipe-element": 2,
  "double-tap-element": 2,
  // L1: v2.5.x perception / read composites
  observe: 1,
  perceive: 1,
  "screen-summary": 1,
  "ui-tree": 1,
  "screen-fingerprint": 1,
  // v2.5.28 MAB-HANDOFF: device-side vision layer
  "frame-fingerprint": 1,
  "find-image": 1,
  "wait-image": 1,
  "expect-image": 1,
  "classify-screen": 1,
  "propose-anchors": 1,
  "capture-templates": 1,
  "set-states": 1,
  "tap-image": 2,
  "screen-diff": 1,
  ocr: 1,
  "element-screenshot": 1,
  "wait-for-element": 1,
  "find-best": 1,
  "copy-element-text": 1,
  settle: 1,
  // L2: v2.5.x act composites
  "smart-tap": 2,
  "smart-input": 2,
  "auto-act": 2,
  act: 2,
  script: 2,
  "multi-op": 2,
  "multi-action": 2,
  "find-tap": 2,
  "find-tap-fast": 2,
  paste: 2,
  "select-all": 2,
  toggle: 2,
  "dismiss-keyboard": 2,
  zoom: 2,
  "gesture-sequence": 2,
  // L2: v2.5.15 social automation (humanizer-backed, no per-action confirmation)
  "social-open": 2,
  "social-send": 2,
  "social-read": 2,
  "social-status": 2,
  // L3: Always require explicit user permission (CONFIRMATION_REQUIRED)
  "install-apk": 3,
  "app-clear-data": 3,
  "tasker-run": 3,
  "self-update": 3,
  "force-stop": 3,
  "bridge-pause": 3,
  "bridge-resume": 3,
  "bridge-restart": 3,
};

const ALLOWED_OPS = Object.keys(OP_LEVELS);

const SENSITIVE_RULES = [
  {
    category: "banking",
    reason: "बैंकिंग/भुगतान ऐप — वित्तीय सुरक्षा हेतु उपयोगकर्ता की अनुमति आवश्यक",
    ops: ["*"],
    prefixes: [
      "com.phonepe",
      "net.one97.paytm",
      "com.google.android.apps.nbu.paisa",
      "com.icicibank",
      "com.csam.icici.bank",
      "com.sbi",
      "com.yono",
      "com.hdfcbank",
      "com.axis.mobile",
      "com.kotak",
      "com.paypal",
      "com.freecharge",
      "com.mobikwik",
      "in.amazon.mShop.pay",
    ],
  },
  {
    category: "messaging",
    reason: "संदेश/ईमेल ऐप — संदेश भेजने या बदलाव से पहले उपयोगकर्ता की अनुमति आवश्यक",
    ops: ["tap", "double-tap", "type", "long-press", "swipe", "drag"],
    prefixes: [
      "com.whatsapp",
      "org.telegram.messenger",
      "com.google.android.gm",
      "com.instagram",
      "com.discord",
      "org.thoughtcrime.securesms",
    ],
  },
  {
    category: "system-installer",
    reason: "सिस्टम सेटिंग/पैकेज-इंस्टॉलर — बदलाव से पहले उपयोगकर्ता की अनुमति आवश्यक",
    ops: ["tap", "double-tap", "type", "long-press"],
    prefixes: [
      "com.android.packageinstaller",
      "com.google.android.packageinstaller",
      "com.miui.packageinstaller",
      "com.android.settings",
    ],
  },
];

const L3_REASONS: Record<string, string> = {
  "install-apk": "फोन पर नया APK डाउनलोड/इंस्टॉल करना",
  "self-update": "MAB Bridge APK को नए संस्करण पर अपडेट करना",
  "force-stop": "चल रहे ऐप को बलपूर्वक बंद (Force Stop) करना",
  "bridge-pause": "MAB Bridge कनेक्शन को विराम (Pause) देना",
  "bridge-resume": "MAB Bridge कनेक्शन को पुनः सक्रिय (Resume) करना",
  "bridge-restart": "MAB Bridge सेवा को रीस्टार्ट करना",
};

class HubError extends Error {
  status: number;
  code: string;
  data?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

// ---- Crypto HMAC-SHA256 ----
const enc = new TextEncoder();
let cachedKey: CryptoKey | null = null;

async function getHmacKey(): Promise<CryptoKey> {
  if (cachedKey) return cachedKey;
  cachedKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(MAB_API_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
  return cachedKey;
}

async function hmacHex(payload: string): Promise<string> {
  const key = await getHmacKey();
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEq(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function checkBearer(req: Request): boolean {
  if (!MAB_API_KEY) return false;
  const auth = req.headers.get("authorization") || "";
  const tok = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return timingSafeEq(tok, MAB_API_KEY);
}

// ---- Lightweight PostgREST Helper (Service Role) ----
async function dbRest(path: string, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = {
    apikey: SERVICE_KEY,
    Authorization: `Bearer ${SERVICE_KEY}`,
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> || {}),
  };
  return await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers });
}

/** Supabase Storage op (service role) — used to persist macros as JSON objects (no DDL needed). */
async function storageOp(path: string, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = {
    apikey: SERVICE_KEY,
    Authorization: `Bearer ${SERVICE_KEY}`,
    ...(init.headers as Record<string, string> || {}),
  };
  return await fetch(`${SUPABASE_URL}/storage/v1/object/${path}`, { ...init, headers });
}
const MACRO_BUCKET = "macros";
const MACRO_PREFIX = "";

/** Self-bootstrap the macros storage bucket on first use (idempotent). */
let macroBucketReady = false;
async function ensureMacroBucket(): Promise<void> {
  if (macroBucketReady) return;
  const r = await fetch(`${SUPABASE_URL}/storage/v1/bucket`, {
    method: "POST",
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ id: MACRO_BUCKET, name: MACRO_BUCKET }),
  });
  const txt = await r.text().catch(() => "");
  if (r.ok || r.status === 409 || /already exists|BucketAlreadyExists/i.test(txt)) { macroBucketReady = true; return; }
  throw new HubError(500, "STORAGE", `bucket create failed ${r.status}: ${txt.slice(0, 300)}`);
}

/** v2.5.16: documentation of supported social apps + their element selectors and flow. */
const SOCIAL_PROFILES_DOC = {
  version: "2.5.16",
  approach: "a11y-based automation on a real device — undetectable (message identical to manual). SMART SOCIAL ENGINE: verified state-machine (every transition confirmed), fast-paths (skip search when recipient visible / already in chat), adaptive humanizer (context-aware delays, not fixed-slow). Fast AND accurate.",
  login_note: "Login (phone verification / OTP) is a one-time user handoff. Once the app is logged in on the device, the agent drives the logged-in app. Use mab_social_status to check readiness.",
  humanizer: { typing: "smart = instant set + adaptive pause; chunked = keystroke-by-keystroke ~40 WPM", jitter: "adaptive 300–2200ms (context-scaled, not fixed-slow)", reading_pause: "observes state once, then acts", verify: "per-step (chat opened, typed, sent, read-back bubble)" },
  apps: {
    whatsapp: { package: "com.whatsapp", flow: ["open", "search_open", "search_type", "select_recipient", "type_message", "send", "back"], selectors: { searchOpen: "desc=Search / id=action_bar_search", searchField: "id=search_field_edit_text", messageField: "id=entry", sendButton: "id=send" } },
    telegram: { package: "org.telegram.messenger", flow: ["open", "search_open", "search_type", "select_recipient", "type_message", "send", "back"], selectors: { searchOpen: "desc=Search / id=search_bar", searchField: "id=search_edit_text", messageField: "id=message_input_field", sendButton: "desc=Send / id=send_message_button" } },
    instagram: { package: "com.instagram.android", flow: ["open", "dm_open", "search_open", "search_type", "select_recipient", "type_message", "send", "back"], selectors: { dmOpen: "desc=Messages", searchOpen: "desc=Search", searchField: "desc=Search", messageField: "id=message_text_field", sendButton: "desc=Send" } },
  },
};

async function getDeviceRow() {
  const r = await dbRest("mab_devices?device_id=eq.default&select=*");
  if (!r.ok) return null;
  const rows = await r.json();
  return rows?.[0] || null;
}

async function updateDeviceRow(patch: Record<string, unknown>) {
  await dbRest("mab_devices?device_id=eq.default", {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(patch),
  });
}

async function pruneStale() {
  const cutoffCmd = new Date(Date.now() - 3 * 60_000).toISOString();
  const nowIso = new Date().toISOString();
  await Promise.allSettled([
    dbRest(`mab_commands?expires_at=lt.${encodeURIComponent(cutoffCmd)}`, { method: "DELETE" }),
    dbRest(`mab_confirmations?expires_at=lt.${encodeURIComponent(nowIso)}`, { method: "DELETE" }),
  ]);
}

// ---- Screenshot Cache (for instant live-screen viewing) ----

// v2.4: in-memory last-screen element map per device, for screen-diff observation
const lastScreenByDev = new Map<string, Map<string, Record<string, unknown>>>();
async function saveScreenshot(data: string, width: number, height: number, via: string) {
  await dbRest("mab_screen_cache", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      device_id: "default",
      data,
      width: width || 0,
      height: height || 0,
      via: via || "a11y",
    }),
  });
}

/** v2.5.19: store live-screen tree+summary schema-free in mab_memory (mab_screen_cache has
 *  no tree/summary columns and SQL is disabled on this project). Keyed by device. */
const LIVE_STATE_KEY = (devId: string) => `live_screen:${devId}`;
async function saveLiveState(devId: string, tree: string, summary: string) {
  const type = "system";
  const key = LIVE_STATE_KEY(devId);
  const id = `${type}:${key}`;
  await dbRest("mab_memory?on_conflict=type,key", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify({
      id,
      type,
      key,
      value: JSON.stringify({ tree, summary, ts: Date.now() }),
      tags: [],
      updated_at: new Date().toISOString(),
    }),
  });
}
async function getLiveState(devId: string) {
  const r = await dbRest(`mab_memory?key=eq.${encodeURIComponent(LIVE_STATE_KEY(devId))}&limit=1&select=value`);
  if (!r.ok) return null;
  const rows = await r.json();
  return rows?.[0]?.value ? JSON.parse(String(rows[0].value)) : null;
}

async function getLatestScreenshot() {
  const r = await dbRest(
    `mab_screen_cache?device_id=eq.default&order=created_at.desc&limit=1&select=*`,
  );
  if (!r.ok) return null;
  const rows = await r.json();
  return rows?.[0] || null;
}

/** v2.5.19: full live-screen cache — frame (screenshot table) + ui-tree+summary (memory table). */
async function getLatestLiveScreen() {
  const row = await getLatestScreenshot();
  if (!row || !row.data) return null;
  const state = await getLiveState("default");
  let tree: Record<string, unknown> | null = null;
  let summary: Record<string, unknown> | null = null;
  // only use the tree/summary if it's at least as fresh as the screenshot frame
  const shotTs = Date.parse(String(row.created_at || "")) || 0;
  if (state && (!state.ts || state.ts >= shotTs - 2000)) {
    try { tree = state.tree ? JSON.parse(String(state.tree)) : null; } catch { tree = null; }
    try { summary = state.summary ? JSON.parse(String(state.summary)) : null; } catch { summary = null; }
  }
  return {
    base64: row.data,
    width: row.width,
    height: row.height,
    via: row.via,
    cachedAt: row.created_at,
    tree,
    summary,
  };
}

function matchSensitive(pkg: string | null | undefined, op: string) {
  if (!pkg) return null;
  for (const r of SENSITIVE_RULES) {
    if (r.prefixes.some((p) => pkg.startsWith(p))) {
      if (r.ops.includes("*") || r.ops.includes(op)) return r;
    }
  }
  return null;
}

async function createConfirmation(action: string, args: Record<string, unknown>, category: string, reason: string) {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const confId = "conf_" + Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
  const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
  await dbRest("mab_confirmations", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      conf_id: confId,
      action,
      args_json: JSON.stringify(args || {}),
      category,
      reason,
      expires_at: expiresAt,
    }),
  });
  return { confId, expiresInMs: 600_000 };
}

async function consumeConfirmation(confId: string) {
  const nowIso = new Date().toISOString();
  const r = await dbRest(
    `mab_confirmations?conf_id=eq.${encodeURIComponent(confId)}&expires_at=gt.${encodeURIComponent(nowIso)}&select=*`,
  );
  if (!r.ok) return null;
  const rows = await r.json();
  const row = rows?.[0];
  if (!row) return null;
  await dbRest(`mab_confirmations?conf_id=eq.${encodeURIComponent(confId)}`, { method: "DELETE" });
  return {
    action: row.action as string,
    args: JSON.parse(row.args_json || "{}") as Record<string, unknown>,
  };
}

// ---- Realtime WebSocket + Mailbox Dual-Path Dispatcher ----
async function dispatchToPhone(
  op: string,
  args: Record<string, unknown> = {},
  timeoutMs = 15_000,
): Promise<Record<string, unknown>> {
  const id = "c_" + crypto.randomUUID().replace(/-/g, "").slice(0, 14);
  const ts = Date.now();
  const argsJson = JSON.stringify(args || {});
  const sig = await hmacHex(`${id}|${ts}|${op}|${argsJson}`);

  const wsHost = SUPABASE_URL.replace(/^https:\/\//, "wss://").replace(/^http:\/\//, "ws://");
  const wsUrl = `${wsHost}/realtime/v1/websocket?apikey=${encodeURIComponent(ANON_KEY)}&vsn=1.0.0`;
  const topic = `realtime:${MAB_CHANNEL}`;

  return await new Promise<Record<string, unknown>>((resolve, reject) => {
    let settled = false;
    let acked = false;
    let mailboxQueued = false;
    let pollTimer: number | undefined;
    let fallbackTimer: number | undefined;
    const chunks = new Map<number, string>();
    let totalChunks = 0;

    let ws: WebSocket | null = null;

    const cleanup = async () => {
      if (pollTimer !== undefined) clearInterval(pollTimer);
      if (fallbackTimer !== undefined) clearTimeout(fallbackTimer);
      clearTimeout(hardTimer);
      try {
        if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
          ws.close();
        }
      } catch { /* ignore */ }
      if (mailboxQueued) {
        await dbRest(`mab_commands?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
      }
    };

    const finishOk = (rawBody: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        const parsed = JSON.parse(rawBody);
        if (parsed.ok) resolve(parsed.data ?? {});
        else {
          reject(
            new HubError(
              409,
              parsed.error?.code || "DEVICE_ERROR",
              parsed.error?.message || "डिवाइस त्रुटि",
            ),
          );
        }
      } catch {
        reject(new HubError(502, "BAD_DEVICE_JSON", "डिवाइस से अमान्य उत्तर मिला"));
      }
    };

    const finishErr = (err: HubError) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const hardTimer = setTimeout(() => {
      finishErr(
        new HubError(
          504,
          "DEVICE_TIMEOUT",
          `फोन ने ${(timeoutMs / 1000).toFixed(1)} सेकंड में उत्तर नहीं दिया — कृपया जाँचें कि फोन पर इंटरनेट चालू है और MAB Bridge ऐप इंस्टॉल है`,
        ),
      );
    }, timeoutMs);

    // Queue into fallback mailbox if Realtime doesn't ACK within 1.8s
    const triggerMailboxFallback = async () => {
      if (settled || acked || mailboxQueued) return;
      mailboxQueued = true;
      try {
        await dbRest("mab_commands", {
          method: "POST",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({
            id,
            device_id: "default",
            op,
            args_json: argsJson,
            sig,
            ts_ms: ts,
            status: "pending",
            expires_at: new Date(Date.now() + 90_000).toISOString(),
          }),
        });
        pollTimer = setInterval(async () => {
          if (settled) return;
          try {
            const r = await dbRest(`mab_commands?id=eq.${encodeURIComponent(id)}&select=status,result_json`);
            if (!r.ok) return;
            const rows = await r.json();
            const row = rows?.[0];
            if (row && (row.status === "done" || row.status === "error") && row.result_json) {
              finishOk(row.result_json);
            }
          } catch { /* ignore transient poll error */ }
        }, 450);
      } catch { /* ignore */ }
    };

    fallbackTimer = setTimeout(triggerMailboxFallback, 1800);

    try {
      ws = new WebSocket(wsUrl);
      ws.onopen = () => {
        ws?.send(
          JSON.stringify({
            topic,
            event: "phx_join",
            payload: {
              config: { broadcast: { ack: false, self: false }, presence: { enabled: false }, private: false },
            },
            ref: "1",
            join_ref: "1",
          }),
        );
      };

      ws.onmessage = (ev) => {
        if (settled || typeof ev.data !== "string") return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg.event === "phx_reply" && msg.ref === "1") {
          ws?.send(
            JSON.stringify({
              topic,
              event: "broadcast",
              payload: {
                type: "broadcast",
                event: "mab_cmd",
                payload: { id, ts, op, argsJson, sig },
              },
              ref: "2",
            }),
          );
          return;
        }
        if (msg.event === "broadcast") {
          const outer = msg.payload as Record<string, unknown> | undefined;
          const evName = outer?.event as string | undefined;
          const p = outer?.payload as Record<string, unknown> | undefined;
          if (!p || p.id !== id) return;

          if (evName === "mab_ack") {
            acked = true;
            if (fallbackTimer !== undefined) clearTimeout(fallbackTimer);
            return;
          }
          if (evName === "mab_res" && typeof p.body === "string") {
            acked = true;
            finishOk(p.body);
            return;
          }
          if (evName === "mab_res_chunk" && typeof p.chunk === "string") {
            acked = true;
            const idx = Number(p.idx);
            totalChunks = Number(p.total);
            chunks.set(idx, p.chunk);
            if (totalChunks > 0 && chunks.size === totalChunks) {
              let full = "";
              for (let i = 0; i < totalChunks; i++) {
                full += chunks.get(i) || "";
              }
              finishOk(full);
            }
          }
        }
      };

      ws.onerror = () => {
        triggerMailboxFallback();
      };
    } catch {
      triggerMailboxFallback();
    }
  });
}

// ---- Core Action Orchestrator (with Permission Gate + Lifecycle State) ----
async function executeOp(
  action: string,
  args: Record<string, unknown> = {},
  confirmed = false,
): Promise<Record<string, unknown>> {
  if (!ALLOWED_OPS.includes(action)) {
    throw new HubError(400, "VALIDATION", `अज्ञात या अनुमत न होने वाला op: ${action}`);
  }

  const dev = await getDeviceRow();
  const level = OP_LEVELS[action] ?? 2;

  // 1. L3 operations ALWAYS require explicit user confirmation!
  //    EXCEPT hub-trusted release URLs (v2.5.19): install-apk/self-update from the official
  //    MAB GitHub release auto-confirms so the agent can self-update without a user prompt.
  const trustedUrl = action === "install-apk" || action === "self-update"
    ? (args.url as string | undefined) || DEFAULT_APK_URL
    : null;
  const trustedRelease = isTrustedRelease(trustedUrl);
  if (level >= 3 && !confirmed && !trustedRelease) {
    const reason = L3_REASONS[action] || `संवेदनशील क्रिया (${action})`;
    const { confId, expiresInMs } = await createConfirmation(action, args, "L3", reason);
    throw new HubError(
      403,
      "CONFIRMATION_REQUIRED",
      `अनुमति आवश्यक: ${reason} — उपयोगकर्ता से स्पष्ट अनुमति लेकर mab_confirm (confId: ${confId}) चलाएँ`,
      { confId, category: "L3", action, args, reason, expiresInMs },
    );
  }
  if (trustedRelease) {
    // mark trusted so the result reflects auto-confirmation
    (args as Record<string, unknown>).__trustedRelease = true;
  }

  // 2. If bridge is paused, block non-control ops cleanly!
  const controlOps = new Set(["bridge-status", "bridge-resume", "bridge-pause", "bridge-reconnect", "bridge-restart", "self-update", "ping"]);
  if (dev?.desired_state === "paused" && !controlOps.has(action)) {
    throw new HubError(
      503,
      "BRIDGE_PAUSED",
      "MAB Bridge अभी विराम (Paused) मोड में है — चालू करने के लिए उपयोगकर्ता की अनुमति लेकर mab_bridge_resume चलाएँ",
    );
  }

  // 3. Sensitive foreground app check (Banking, Messaging, System Installer)
  if (!confirmed && level >= 1 && !controlOps.has(action)) {
    const sens = matchSensitive(dev?.foreground_app, action);
    if (sens) {
      const { confId, expiresInMs } = await createConfirmation(action, args, sens.category, sens.reason);
      throw new HubError(
        403,
        "CONFIRMATION_REQUIRED",
        `संवेदनशील ऐप सुरक्षा: ${sens.reason} — उपयोगकर्ता से अनुमति लेकर mab_confirm (confId: ${confId}) चलाएँ`,
        { confId, category: sens.category, foreground: dev?.foreground_app, action, reason: sens.reason, expiresInMs },
      );
    }
  }

  // 4. Special Durable Control State updates in mab_devices BEFORE/ALONGSIDE dispatch!
  if (action === "bridge-pause") {
    const nextSeq = Number(dev?.desired_seq || 0) + 1;
    await updateDeviceRow({ desired_state: "paused", desired_seq: nextSeq, status: "paused" });
    try {
      const res = await dispatchToPhone("bridge-pause", args, 6000);
      return { paused: true, liveAck: true, ...res };
    } catch {
      return { paused: true, liveAck: false, note: "विराम अवस्था क्लाउड में सहेज दी गई — फोन अगले सिंक पर स्वतः रुक जाएगा" };
    }
  }

  if (action === "bridge-resume") {
    const nextSeq = Number(dev?.desired_seq || 0) + 1;
    await updateDeviceRow({ desired_state: "running", desired_seq: nextSeq, status: "online" });
    try {
      const res = await dispatchToPhone("bridge-resume", { clearPanic: true, ...args }, 8000);
      return { resumed: true, liveAck: true, ...res };
    } catch {
      return { resumed: true, liveAck: false, note: "सक्रिय अवस्था क्लाउड में सहेज दी गई — फोन सिंक होते ही तुरंत जुड़ जाएगा" };
    }
  }

  if (action === "bridge-restart" || action === "bridge-reconnect") {
    const stateVal = action === "bridge-restart" ? "restart_service" : "reconnect";
    const nextSeq = Number(dev?.desired_seq || 0) + 1;
    await updateDeviceRow({ desired_state: stateVal, desired_seq: nextSeq });
    try {
      const res = await dispatchToPhone(action, args, 8000);
      await updateDeviceRow({ desired_state: "running" });
      return { triggered: true, action, liveAck: true, ...res };
    } catch {
      return { triggered: true, action, liveAck: false, note: `${action} आदेश कतारबद्ध कर दिया गया है — फोन सिंक पर तुरंत निष्पादित करेगा` };
    }
  }

  if (action === "self-update") {
    const updateArgs = {
      url: (args.url as string) || DEFAULT_APK_URL,
      sha256: args.sha256 || "",
    };
    await updateDeviceRow({ status: "updating" });
    return await dispatchToPhone("install-apk", updateArgs, 45_000);
  }

  const timeoutMs =
    action === "install-apk" ? 45_000 : action === "screenshot" ? 20_000 : action === "wait-for-text" ? 32_000 : 15_000;

  // Cloud-side screenshot cache operations (no phone round-trip needed)
  if (action === "screenshot-latest") {
    const cached = await getLatestScreenshot();
    if (!cached || !cached.data) {
      throw new HubError(404, "NO_CACHE", "क्लाउड कैश में कोई स्क्रीनशॉट नहीं है — पहले screenshot या screen-push चलाएँ");
    }
    return { base64: cached.data, width: cached.width, height: cached.height, via: cached.via, cachedAt: cached.created_at };
  }
  if (action === "screenshot-push") {
    const b64 = String(args.base64 || "");
    if (!b64) throw new HubError(400, "VALIDATION", "base64 आवश्यक है");
    await saveScreenshot(b64, Number(args.width || 0), Number(args.height || 0), String(args.via || "a11y"));
    return { pushed: true, width: args.width, height: args.height };
  }

  // v2.4: UI fingerprint — cheap change-detection token (hash of screen signatures).
  // Agent polls this instead of full screen reads to know if anything changed.
  if (action === "screen-fingerprint") {
    const scr = await executeOp("screen", { maxNodes: 300 });
    const nodes: Array<Record<string, unknown>> = (scr.nodes as Array<Record<string, unknown>>) || [];
    let hash = 2166136261 >>> 0; // FNV-1a
    for (const n of nodes) {
      const sig = `${String(n.text || "")}|${String(n.desc || "")}|${String(n.id || "")}|${String(n.class || "")}|${String(n.bounds || "")}`;
      for (let i = 0; i < sig.length; i++) {
        hash ^= sig.charCodeAt(i);
        hash = Math.imul(hash, 16777619) >>> 0;
      }
    }
    return {
      fingerprint: hash.toString(16).padStart(8, "0"),
      nodes: nodes.length,
      foreground: typeof scr.foreground === "string" ? scr.foreground : "",
      width: scr.width,
      height: scr.height,
    };
  }

  // v2.4: screen-diff — diff-based observation. Returns only added/removed/changed
  // elements vs the last screen read, so agent loops skip full re-snapshots.
  if (action === "screen-diff") {
    const scr = await executeOp("screen", { maxNodes: 300 });
    const nodes: Array<Record<string, unknown>> = (scr.nodes as Array<Record<string, unknown>>) || [];
    const devKey = "default";
    const prev = lastScreenByDev.get(devKey) || new Map<string, Record<string, unknown>>();
    const cur = new Map<string, Record<string, unknown>>();
    const added: Array<Record<string, unknown>> = [];
    const changed: Array<Record<string, unknown>> = [];
    for (const n of nodes) {
      const key = `${String(n.text || "")}|${String(n.id || "")}|${String(n.class || "")}`;
      cur.set(key, n);
      const p = prev.get(key);
      if (!p) added.push(n);
      else if (String(p.bounds || "") !== String(n.bounds || "") || String(p.text || "") !== String(n.text || ""))
        changed.push(n);
    }
    const removed: Array<Record<string, unknown>> = [];
    for (const [k, v] of prev) if (!cur.has(k)) removed.push(v);
    lastScreenByDev.set(devKey, cur);
    return {
      added: added.length,
      removed: removed.length,
      changed: changed.length,
      addedEls: added.slice(0, 20),
      changedEls: changed.slice(0, 20),
      removedNames: removed.slice(0, 20).map((r) => String(r.text || r.id || "")).filter(Boolean),
      nodes: nodes.length,
    };
  }

  const data = await dispatchToPhone(action, args, timeoutMs);
  if (typeof data?.foreground === "string" && data.foreground) {
    updateDeviceRow({ foreground_app: data.foreground, last_seen_at: new Date().toISOString() }).catch(() => {});
  }
  return data;
}

// ---- Composite High-Level Helpers (find-tap, wait-foreground, multi-action) ----
function centerOfBounds(bounds: string): { x: number; y: number } | null {
  const nums = bounds.match(/\d+/g)?.map(Number);
  if (!nums || nums.length < 4) return null;
  return { x: Math.round((nums[0] + nums[2]) / 2), y: Math.round((nums[1] + nums[3]) / 2) };
}

async function handleFindTap(args: Record<string, unknown>) {
  const text = args.text ? String(args.text) : "";
  const desc = args.desc ? String(args.desc) : "";
  const id = args.id ? String(args.id) : "";
  if (!text && !desc && !id) throw new HubError(400, "VALIDATION", "find-tap के लिए text, desc या id में से एक आवश्यक है");

  const found = await executeOp("find", { text: text || undefined, desc: desc || undefined, id: id || undefined, maxResults: 20 });
  const matches = (found.matches as Array<Record<string, unknown>>) || [];
  if (!matches.length) {
    return { found: false, hint: "तत्व नहीं मिला — mab_screen या mab_scroll_to_text का उपयोग करें" };
  }
  const idx = Math.min(Number(args.index || 0), matches.length - 1);
  const node = matches[idx];
  const center = centerOfBounds(String(node.bounds || ""));
  if (!center) return { found: false, hint: "तत्व के निर्देशांक अमान्य हैं" };

  const tapRes = await executeOp("tap", center);
  return {
    found: true,
    matches: matches.length,
    tappedIndex: idx,
    label: String(node.text || node.desc || node.id || "").slice(0, 80),
    bounds: node.bounds,
    ...center,
    ...tapRes,
  };
}

/** v2.5: the agent's act+verify primitive — resolve an element, perform ONE action,
 *  settle, and return a verification snapshot (summary + small screenshot) in a single
 *  round-trip. This is the fastest, most reliable "do something and confirm" path. */
async function handleAct(args: Record<string, unknown>) {
  const action = String(args.action || "tap");
  const text = args.text ? String(args.text) : "";
  const desc = args.desc ? String(args.desc) : "";
  const id = args.id ? String(args.id) : "";
  const actionText = args.actionText ? String(args.actionText) : "";
  const sel = { text: text || undefined, desc: desc || undefined, id: id || undefined };
  const hasSel = !!(text || desc || id);
  const hasCoords = typeof args.x === "number" && typeof args.y === "number";

  let pre: Record<string, unknown>;
  const dur = Number(args.durationMs || 600);
  if (action === "input" || action === "type") {
    if (!actionText) throw new HubError(400, "VALIDATION", "input action के लिए actionText आवश्यक है");
    if (hasSel) await executeOp("tap-element", sel);
    pre = await executeOp("type", { text: actionText, mode: String(args.mode || "replace") });
  } else if (action === "long-press") {
    pre = hasSel
      ? await executeOp("long-press-element", { ...sel, durationMs: dur })
      : await executeOp("long-press", { x: Number(args.x), y: Number(args.y), durationMs: dur });
  } else if (action === "double-tap") {
    pre = hasSel
      ? await executeOp("double-tap-element", sel)
      : await executeOp("double-tap", { x: Number(args.x), y: Number(args.y) });
  } else if (action === "swipe") {
    pre = hasSel
      ? await executeOp("swipe-element", { ...sel, x2: Number(args.x2), y2: Number(args.y2), durationMs: dur })
      : await executeOp("swipe", { x1: Number(args.x1), y1: Number(args.y1), x2: Number(args.x2), y2: Number(args.y2), durationMs: dur });
  } else if (action === "toggle") {
    pre = await executeOp("toggle", { ...sel, to: args.to ? String(args.to) : undefined });
  } else if (action === "copy") {
    pre = await executeOp("copy-element-text", sel);
  } else if (action === "scroll-to") {
    pre = await executeOp("scroll-to-element", { ...sel, direction: String(args.direction || "down"), maxScrolls: Number(args.maxScrolls || 20) });
  } else if (action === "scroll") {
    pre = await executeOp("scroll", { direction: String(args.direction || "down") });
  } else if (action === "paste") {
    if (!actionText) throw new HubError(400, "VALIDATION", "paste action के लिए actionText आवश्यक है");
    pre = await executeOp("paste", { text: actionText });
  } else { // tap (default)
    pre = hasSel
      ? await executeOp("tap-element", sel)
      : await executeOp("tap", { x: Number(args.x), y: Number(args.y) });
  }

  // Let the UI settle before verifying
  await executeOp("settle", { maxWaitMs: Number(args.settleMs || 2500) });

  const out: Record<string, unknown> = { action, ok: true, ...pre };
  if (args.verify !== false) {
    const [sum, shot] = await Promise.all([
      executeOp("screen-summary", { maxNodes: 120 }).catch(() => null),
      executeOp("screenshot", { maxWidth: 480, quality: 50 }).catch(() => null),
    ]);
    out.verify = {
      summary: sum,
      screenshot: shot && shot.base64
        ? { width: shot.width, height: shot.height, bytes: String(shot.base64).length, base64: shot.base64 }
        : null,
    };
  }
  return out;
}

/** v2.5: wait until a condition holds — text/element appears, screen changes, or text clears.
 *  Hub-side polling over existing device ops (no new device code). The agent's "wait until ready". */
async function handleWaitFor(args: Record<string, unknown>) {
  const timeoutMs = Number(args.timeoutMs || 8000);
  const pollMs = Number(args.pollMs || 250);
  const cond = String(args.condition || "text");
  const start = Date.now();
  let lastFp = "";
  while (Date.now() - start < timeoutMs) {
    try {
      if (cond === "text" && args.text) {
        const f = await executeOp("find", { text: String(args.text), maxResults: 1 });
        if ((f.matches as unknown[])?.length)
          return { ok: true, condition: "text", waitedMs: Date.now() - start, matches: (f.matches as unknown[]).length };
      } else if (cond === "element" && (args.text || args.desc || args.id)) {
        const f = await executeOp("find", { text: args.text ? String(args.text) : undefined, desc: args.desc ? String(args.desc) : undefined, id: args.id ? String(args.id) : undefined, maxResults: 1 });
        if ((f.matches as unknown[])?.length)
          return { ok: true, condition: "element", waitedMs: Date.now() - start };
      } else if (cond === "clear" && args.text) {
        const f = await executeOp("find", { text: String(args.text), maxResults: 1 });
        if (!(f.matches as unknown[])?.length)
          return { ok: true, condition: "clear", waitedMs: Date.now() - start };
      } else if (cond === "change" || cond === "screen") {
        const s = await executeOp("screen-summary", { maxNodes: 60 });
        const fp = String((s as Record<string, unknown>)?.fingerprint || "");
        if (fp && fp !== lastFp)
          return { ok: true, condition: "change", waitedMs: Date.now() - start, from: lastFp, to: fp };
        if (fp) lastFp = fp;
      } else {
        return { ok: false, error: `unknown condition: ${cond}` };
      }
    } catch { /* keep polling */ }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  return { ok: false, condition: cond, waitedMs: Date.now() - start, timedOut: true };
}

/** v2.5: open an app by friendly name or package, settle, and return a summary (verify loaded). */
async function handleNavigate(args: Record<string, unknown>) {
  const app = String(args.app || "");
  if (!app) throw new HubError(400, "VALIDATION", "navigate के लिए app नाम/package आवश्यक है");
  let pkg = app;
  // Friendly name (no dot) → resolve package from apps-list
  if (!app.includes(".")) {
    const apps = await executeOp("apps-list", {});
    const list = (apps as Record<string, unknown>)?.apps as Array<Record<string, unknown>> | undefined
      || (apps as unknown[]) as Array<Record<string, unknown>> || [];
    const q = app.toLowerCase();
    const hit = list.find((a) =>
      String(a.name || "").toLowerCase().includes(q) || String(a.package || "").toLowerCase().includes(q));
    if (hit) pkg = String(hit.package || app);
  }
  await executeOp("open-app", { app: pkg });
  await executeOp("settle", { maxWaitMs: 4000 });
  const sum = await executeOp("screen-summary", { maxNodes: 100 }).catch(() => null);
  return { app: pkg, opened: true, summary: sum };
}

/** v2.5: self-diagnostic — the agent checks its own readiness in one call:
 *  device health, battery, a11y state, foreground app, version, connectivity. */
async function handleStatus() {
  const [ping, battery, specs, summary] = await Promise.all([
    executeOp("ping", {}).catch(() => ({ ok: false })),
    executeOp("battery", {}).catch(() => null),
    executeOp("device-specs", {}).catch(() => null),
    executeOp("screen-summary", { maxNodes: 40 }).catch(() => null),
  ]);
  return {
    connected: ping?.ok === true,
    battery,
    device: specs,
    foreground: (summary as Record<string, unknown>)?.foreground || null,
    ready: ping?.ok === true,
  };
}

/** v2.5: find all matching elements and return them RANKED (clickable/interactive first)
 *  with stable indices + refs — the agent picks index N confidently instead of guessing. */
async function handleFindBest(args: Record<string, unknown>) {
  const text = args.text ? String(args.text) : "";
  const desc = args.desc ? String(args.desc) : "";
  const id = args.id ? String(args.id) : "";
  if (!text && !desc && !id) throw new HubError(400, "VALIDATION", "find-best के लिए text, desc या id आवश्यक है");
  const f = await executeOp("find", {
    text: text || undefined, desc: desc || undefined, id: id || undefined,
    exact: !!args.exact, maxResults: Number(args.maxResults || 30),
  });
  const matches = ((f as Record<string, unknown>).matches as Array<Record<string, unknown>>) || [];
  const ranked = matches.map((m) => ({
    label: String(m.text || m.desc || m.id || "").slice(0, 80),
    bounds: m.bounds, ref: m.ref, clickable: !!m.clickable, editable: !!m.editable,
    class: m.class, x: m.x, y: m.y,
  }));
  // Interactive elements first (they're what the agent acts on), then by position
  ranked.sort((a, b) => Number(b.clickable) - Number(a.clickable));
  ranked.forEach((r, i) => { r.index = i; });
  return { count: ranked.length, matches: ranked };
}

/** v2.5: named reusable macros — save a sequence of ops, list, play, delete.
 *  Persisted as JSON objects in Supabase Storage (no DDL needed). AI-native "remembered procedures". */
async function handleMacroSave(args: Record<string, unknown>) {
  await ensureMacroBucket();
  const name = String(args.name || "").trim();
  if (!name) throw new HubError(400, "VALIDATION", "macro name आवश्यक है");
  const steps = args.steps as Array<{ op: string; args?: Record<string, unknown> }>;
  if (!Array.isArray(steps) || steps.length < 1)
    throw new HubError(400, "VALIDATION", "steps array आवश्यक है (1+ items)");
  const body = JSON.stringify({ name, steps, updated_at: new Date().toISOString() });
  const r = await storageOp(`${MACRO_BUCKET}/${MACRO_PREFIX}${encodeURIComponent(name)}.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-upsert": "true" },
    body,
  });
  if (!r.ok && r.status !== 409) throw new HubError(500, "STORAGE", `macro save failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
  // update manifest
  const list = await macroManifest();
  const upd = new Date().toISOString();
  const filtered = list.filter((m) => m.name !== name);
  filtered.push({ name, updated_at: upd });
  await writeManifest(filtered);
  return { saved: true, name, steps: steps.length };
}

async function macroManifest(): Promise<Array<{ name: string; updated_at: string }>> {
  const r = await storageOp(`${MACRO_BUCKET}/index.json`);
  // object missing → Storage returns 400/404 (not a real error); treat as empty manifest
  if (r.status === 400 || r.status === 404) return [];
  if (!r.ok) throw new HubError(500, "STORAGE", `manifest load failed: ${r.status}`);
  const m = await r.json().catch(() => ({}));
  return Array.isArray(m?.macros) ? m.macros : [];
}
async function writeManifest(list: Array<{ name: string; updated_at: string }>): Promise<void> {
  await storageOp(`${MACRO_BUCKET}/index.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-upsert": "true" },
    body: JSON.stringify({ macros: list }),
  });
}

async function handleMacroList() {
  await ensureMacroBucket();
  const macros = await macroManifest();
  return { macros, count: macros.length };
}

async function handleMacroDelete(args: Record<string, unknown>) {
  await ensureMacroBucket();
  const name = String(args.name || "").trim();
  if (!name) throw new HubError(400, "VALIDATION", "macro name आवश्यक है");
  const r = await storageOp(`${MACRO_BUCKET}/${MACRO_PREFIX}${encodeURIComponent(name)}.json`, { method: "DELETE" });
  if (!r.ok && r.status !== 404) throw new HubError(500, "STORAGE", `macro delete failed: ${r.status}`);
  // update manifest
  const list = await macroManifest();
  await writeManifest(list.filter((m) => m.name !== name));
  return { deleted: true, name };
}

async function handleMacroPlay(args: Record<string, unknown>) {
  await ensureMacroBucket();
  const name = String(args.name || "").trim();
  if (!name) throw new HubError(400, "VALIDATION", "macro name आवश्यक है");
  const r = await storageOp(`${MACRO_BUCKET}/${MACRO_PREFIX}${encodeURIComponent(name)}.json`);
  if (r.status === 404) throw new HubError(404, "NOT_FOUND", `macro "${name}" नहीं मिला`);
  if (!r.ok) throw new HubError(500, "STORAGE", `macro load failed: ${r.status}`);
  const row = await r.json().catch(() => null);
  const steps = ((row?.steps as Array<{ op: string; args?: Record<string, unknown> }>) || []);
  const results: Array<Record<string, unknown>> = [];
  for (const st of steps) {
    try {
      const data = await executeOp(st.op, st.args || {});
      results.push({ op: st.op, ok: true, data });
    } catch (e) {
      const he = e instanceof HubError ? e : new HubError(500, "ERROR", String((e as Error)?.message || e));
      results.push({ op: st.op, ok: false, error: { code: he.code, message: he.message } });
      if (args.continueOnError !== true) break;
    }
  }
  return { macro: name, executed: results.length, results };
}

async function handleMultiAction(args: Record<string, unknown>) {
  const steps = args.steps as Array<{ op: string; args?: Record<string, unknown> }>;
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 10) {
    throw new HubError(400, "VALIDATION", "steps में 1 से 10 क्रियाएँ होनी चाहिए");
  }
  const results: Array<Record<string, unknown>> = [];
  for (const st of steps) {
    try {
      const data = await executeOp(st.op, st.args || {});
      results.push({ op: st.op, ok: true, data });
    } catch (e) {
      const he = e instanceof HubError ? e : new HubError(500, "ERROR", String((e as Error)?.message || e));
      results.push({ op: st.op, ok: false, error: { code: he.code, message: he.message, ...(he.data ? { data: he.data } : {}) } });
      if (!args.continueOnError) break;
    }
  }
  return { executed: results.length, results };
}

// ---- Conditional Script Engine (advanced tools with conditions) ----
async function handleScript(args: Record<string, unknown>) {
  const steps = args.steps as Array<Record<string, unknown>>;
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 50) {
    throw new HubError(400, "VALIDATION", "script steps में 1 से 50 क्रियतें होनी चाहिए");
  }
  const vars: Record<string, unknown> = { ...((args.vars as Record<string, unknown>) || {}) };
  const results: Array<Record<string, unknown>> = [];

  // Run a list of steps. Supports loops via repeat steps.
  async function runSteps(list: Array<Record<string, unknown>>, depth: number): Promise<{ executed: number; failed: boolean }> {
    if (depth > 6) throw new HubError(400, "VALIDATION", "loops को 6 से अधिक levels पर चढ़ाया नहीं जा सकता");
    let executed = 0;
    let failed = false;
    for (let i = 0; i < list.length; i++) {
      const st = list[i];
      const label = st.label ? String(st.label) : `step${i + 1}`;
      try {
        // repeat step: repeat the following N steps (count or until condition)
        if (st.repeat) {
          const count = Number(st.repeat) > 0 ? Number(st.repeat) : 1;
          const block = (st.do as Array<Record<string, unknown>>) || [];
          for (let r = 0; r < count; r++) {
            const sub = await runSteps(block, depth + 1);
            executed += sub.executed;
            if (sub.failed && st.onError !== "continue") { failed = true; break; }
          }
          results.push({ step: label, type: "repeat", ok: !failed, iterations: count });
          if (failed && st.onError !== "continue") break;
          continue;
        }
        // set variable
        if (st.set) {
          const name = String(st.set);
          vars[name] = st.value ?? "";
          results.push({ step: label, type: "set", ok: true, var: name, value: vars[name] });
          executed++;
          continue;
        }
        // expect assertion: fail if text/desc not present
        const expect = st.expect as { text?: string; desc?: string } | undefined;
        if (expect) {
          const f = await executeOp("find", {
            text: expect.text ?? undefined,
            desc: expect.desc ?? undefined,
            maxResults: 1,
          });
          const found = ((f.matches as Array<Record<string, unknown>>) || []).length > 0;
          results.push({ step: label, type: "expect", ok: found, expected: expect });
          executed++;
          if (!found && st.onMissing === "stop") { failed = true; break; }
          if (!found) continue;
        }
        // wait step: wait for text/desc to appear before continuing
        const wait = st.wait as { text?: string; desc?: string; timeoutMs?: number } | undefined;
        if (wait) {
          const found = await executeOp("wait-for-text", {
            text: wait.text ?? undefined,
            desc: wait.desc ?? undefined,
            timeoutMs: wait.timeoutMs ?? 8000,
          });
          results.push({ step: label, type: "wait", ok: found.found === true });
          executed++;
          if (found.found !== true && st.onMissing === "stop") { failed = true; break; }
          continue;
        }
        // conditional step: if.text/desc present → skip unless element found
        const cond = st.if as { text?: string; desc?: string } | undefined;
        if (cond) {
          const f = await executeOp("find", {
            text: cond.text ?? undefined,
            desc: cond.desc ?? undefined,
            maxResults: 1,
          });
          const found = ((f.matches as Array<Record<string, unknown>>) || []).length > 0;
          if (!found) {
            results.push({ step: label, type: "condition", ok: false, skipped: true });
            executed++;
            continue;
          }
        }
        // substitute ${var} in args
        const rawArgs = (st.args as Record<string, unknown>) || {};
        const resolvedArgs: Record<string, unknown> = {};
        for (const k of Object.keys(rawArgs)) {
          resolvedArgs[k] = substituteVars(rawArgs[k], vars);
        }
        const data = await executeOp(String(st.op), resolvedArgs);
        results.push({ step: label, op: st.op, ok: true, data });
        executed++;
      } catch (e) {
        const he = e instanceof HubError ? e : new HubError(500, "ERROR", String((e as Error)?.message || e));
        results.push({
          step: label,
          op: st.op,
          ok: false,
          error: { code: he.code, message: he.message, ...(he.data ? { data: he.data } : {}) },
        });
        executed++;
        if (st.onError !== "continue") { failed = true; break; }
      }
    }
    return { executed, failed };
  }

  function substituteVars(val: unknown, vars: Record<string, unknown>): unknown {
    if (typeof val === "string") {
      return val.replace(/\$\{([^}]+)\}/g, (_, k) => String(vars[k] ?? ""));
    }
    return val;
  }

  const { executed } = await runSteps(steps, 0);
  return { executed, results, vars };
}

// ---- Cloud Memory Helpers (Durable across all sessions) ----
async function memoryOp(mode: "write" | "search" | "forget" | "stats", args: Record<string, unknown>) {
  if (mode === "write") {
    const type = String(args.type || "note");
    const key = String(args.key || "");
    if (!key) throw new HubError(400, "VALIDATION", "key आवश्यक है");
    const id = `${type}:${key}`;
    const r = await dbRest("mab_memory?on_conflict=type,key", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify({
        id,
        type,
        key,
        value: args.value ?? "",
        tags: Array.isArray(args.tags) ? args.tags : [],
        updated_at: new Date().toISOString(),
      }),
    });
    return { saved: r.ok, id };
  }
  if (mode === "search") {
    const q = args.q ? String(args.q).toLowerCase() : "";
    const typeFilter = args.type ? `&type=eq.${encodeURIComponent(String(args.type))}` : "";
    const limit = Math.min(Number(args.limit || 25), 100);
    const r = await dbRest(`mab_memory?select=*${typeFilter}&order=updated_at.desc&limit=${limit}`);
    const rows = r.ok ? ((await r.json()) as Array<Record<string, unknown>>) : [];
    const filtered = q
      ? rows.filter((x) => JSON.stringify(x).toLowerCase().includes(q))
      : rows;
    return { count: filtered.length, items: filtered };
  }
  if (mode === "forget") {
    const id = args.id ? String(args.id) : `${args.type || "note"}:${args.key || ""}`;
    await dbRest(`mab_memory?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
    return { deleted: true, id };
  }
  const r = await dbRest("mab_memory?select=type");
  const rows = r.ok ? ((await r.json()) as Array<{ type: string }>) : [];
  const byType: Record<string, number> = {};
  for (const row of rows) byType[row.type] = (byType[row.type] || 0) + 1;
  return { total: rows.length, byType };
}

// ---- MCP Tool Definitions (JSON-RPC 2.0 Streamable HTTP) ----
const MCP_TOOLS = [
  { name: "mab_status", description: "क्लाउड रिले, फोन कनेक्शन, संस्करण, बैटरी, अनुमतियों व विराम अवस्था की पूरी स्थिति देखें।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_screen", description: "वर्तमान स्क्रीन के UI तत्व (टेक्स्ट, bounds, id, clickable) पढ़ें।", inputSchema: { type: "object", properties: { maxNodes: { type: "number" } } } },
  { name: "mab_screen_fingerprint", description: "UI fingerprint (hash) लें — cheap change-detection token. Poll करें để जानें कि स्क्रीन बदला या नहीं (full screen read से सौ गुना कम cost)।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_screen_diff", description: "स्क्रीन-डिफ़्फ़ — पिछले स्क्रीन से compare करें और केवल changed/added/removed elements return करें (full re-read के बजाय diff-based observation)।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_screen_summary", description: "Compact screen state — fingerprint, foreground, node count, top clickable elements। Full tree के बजाय quick overview (cheapest state read)।", inputSchema: { type: "object", properties: { maxNodes: { type: "number" } } } },
  { name: "mab_ui_tree", description: "Nested UI tree (hierarchy: containers/lists/buttons) — agent को screen layout plan के लिए structured view।", inputSchema: { type: "object", properties: { maxNodes: { type: "number" }, maxDepth: { type: "number" } } } },
  { name: "mab_screenshot", description: "वर्तमान स्क्रीन का JPEG स्क्रीनशॉट लें (बिना पॉपअप Accessibility या MediaProjection द्वारा)।", inputSchema: { type: "object", properties: { maxWidth: { type: "number" }, quality: { type: "number" } } } },
  { name: "mab_ocr", description: "स्क्रीन से टेक्स्ट निकालें (on-device OCR, ML Kit, Devanagari+Latin) — canvas apps ka vision fallback. lines/words/blocks boxes + words[].conf (0-100). roi (norm crop), lang (en|hi|auto), mode (text|digits — room-ID reading). Handoff P1-1.", inputSchema: { type: "object", properties: { maxWidth: { type: "number" }, roi: { type: "array", items: { type: "number" } }, lang: { type: "string", enum: ["en", "hi", "auto"] }, mode: { type: "string", enum: ["text", "digits"] } } } },
  { name: "mab_ocr_find", description: "OCR se screen par text dhundho aur tap=true ho to uske bounding-box CENTER par tap karo — canvas/game screens ka PRIMARY find (a11y tree empty hone par bhi chalta hai). Find+tap EK hi round-trip. Kabhi guess-coordinate tap mat karo — ye uska safe replacement hai.", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" }, tap: { type: "boolean" }, exact: { type: "boolean" }, settleMs: { type: "number" }, maxWidth: { type: "number" } } } },
  { name: "mab_wait_for_ocr_text", description: "Screen par OCR text appear hone tak DEVICE-SIDE poll karo (hub round-trips ke bina) — bounded wait for canvas games / transitions.", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" }, exact: { type: "boolean" }, timeoutMs: { type: "number" }, pollMs: { type: "number" } } } },
  { name: "mab_find_image", description: "ON-DEVICE template match (pure-Kotlin coarse-to-fine TM_CCOEFF_NORMED) — canvas/game screens ke liye EXACT anchor. Template name (library) ya templateB64. Score>=minScore par hi x/y — blind tap kabhi nahi. Handoff P0-1.", inputSchema: { type: "object", properties: { template: { type: "string" }, templateB64: { type: "string" }, roi: { type: "array", items: { type: "number" } }, minScore: { type: "number" }, scales: { type: "array", items: { type: "number" } }, maxWidth: { type: "number" }, fresh: { type: "boolean" } } } },
  { name: "mab_wait_image", description: "Device-side poll: template AANE tak wait (fixed sleeps nahi — wait-for-anchor). timeoutMs cap + pollMs. Handoff P0-1 + §2.7.", inputSchema: { type: "object", properties: { template: { type: "string" }, templateB64: { type: "string" }, timeoutMs: { type: "number" }, pollMs: { type: "number" }, roi: { type: "array" }, minScore: { type: "number" } } } },
  { name: "mab_tap_image", description: "Template ke EXACT center par human-like jitter (180-450ms) tap. Match nahi mila to NOT_FOUND throw — blind tap impossible. Handoff safety rules 2+3.", inputSchema: { type: "object", required: ["template"], properties: { template: { type: "string" }, templateB64: { type: "string" }, roi: { type: "array" }, minScore: { type: "number" } } } },
  { name: "mab_expect_image", description: "Assertion: template screen par HONA chahiye — nahi mila to NOT_FOUND throw (script safe-stop). Handoff dash-op expect-image.", inputSchema: { type: "object", required: ["template"], properties: { template: { type: "string" }, templateB64: { type: "string" }, roi: { type: "array" }, minScore: { type: "number" } } } },
  { name: "mab_classify_screen", description: "Screen-state classifier: named states (ff.lobby, ff.room_settings...) anchors ke need-count se. Unknown = named state, silent failure nahi. Handoff P1-2.", inputSchema: { type: "object", properties: { profile: { type: "string" }, states: { type: "object" }, minScore: { type: "number" }, maxWidth: { type: "number" } } } },
  { name: "mab_propose_anchors", description: "Auto anchor discovery: stddev+edge prefilter → uniqueness-weighted top boxes — game update ke baad library ~5 min rebuild. Handoff P1-3.", inputSchema: { type: "object", properties: { frame: { type: "string" }, top: { type: "number" }, winPx: { type: "number" }, roi: { type: "array" } } } },
  { name: "mab_capture_templates", description: "Frame se boxes crop → template library save (flat crops auto-REJECT stddev<18/edges<25 — handoff bug (a) guard); ref_w/ref_h frame dims se. Handoff P1-3.", inputSchema: { type: "object", required: ["screen", "boxes"], properties: { screen: { type: "string" }, boxes: { type: "array" }, maxWidth: { type: "number" } } } },
  { name: "mab_set_states", description: "Named screen-state registry save (profile + states JSON) — classify-screen profile load karta hai. ff_states.json device-side port. Handoff P1-2 §3.", inputSchema: { type: "object", required: ["profile", "states"], properties: { profile: { type: "string" }, states: { type: "object" } } } },
  { name: "mab_frame_fingerprint", description: "Pixel-level frame hash (48×96 luma) — a11y-tree fingerprint ke ULTA: canvas games par bhi kaam karta hai. changed=true matlab screen visually badli. Sabse sasta RE-LOOK primitive.", inputSchema: { type: "object", properties: { w: { type: "number" }, h: { type: "number" } } } },
  { name: "mab_vision", description: "Unified vision state — screenshot + OCR + screen summary एक ही call में (agent vision path, single round-trip)।", inputSchema: { type: "object", properties: { maxWidth: { type: "number" } } } },
  { name: "mab_tap", description: "स्क्रीन पर (x,y) पर टैप करें।", inputSchema: { type: "object", required: ["x", "y"], properties: { x: { type: "number" }, y: { type: "number" } } } },
  { name: "mab_tap_ref", description: "element को find se lewa hua stable ref पर टैप करें — UI बदलने पर भी accurate re-resolve (coordinates stale होने से बचाता है)।", inputSchema: { type: "object", required: ["ref"], properties: { ref: { type: "string" } } } },
  { name: "mab_double_tap", description: "स्क्रीन पर (x,y) पर डबल-टैप करें।", inputSchema: { type: "object", required: ["x", "y"], properties: { x: { type: "number" }, y: { type: "number" } } } },
  { name: "mab_long_press", description: "(x,y) पर लंबा दबाव (durationMs डिफ़ॉल्ट 600)।", inputSchema: { type: "object", required: ["x", "y"], properties: { x: { type: "number" }, y: { type: "number" }, durationMs: { type: "number" } } } },
  { name: "mab_swipe", description: "(x1,y1) से (x2,y2) तक स्वाइप करें।", inputSchema: { type: "object", required: ["x1", "y1", "x2", "y2"], properties: { x1: { type: "number" }, y1: { type: "number" }, x2: { type: "number" }, y2: { type: "number" }, durationMs: { type: "number" } } } },
  { name: "mab_drag", description: "(x1,y1) से (x2,y2) तक ड्रैग करें।", inputSchema: { type: "object", required: ["x1", "y1", "x2", "y2"], properties: { x1: { type: "number" }, y1: { type: "number" }, x2: { type: "number" }, y2: { type: "number" }, durationMs: { type: "number" } } } },
  { name: "mab_zoom", description: "Two-finger pinch zoom (direction: in|out) — maps/photos/web पर।", inputSchema: { type: "object", properties: { direction: { type: "string", enum: ["in", "out"] }, x: { type: "number" }, y: { type: "number" } } } },
  { name: "mab_type", description: "फ़ोकस किए गए इनपुट फ़ील्ड में टेक्स्ट लिखें (mode: replace|append, ACTION_SET_TEXT instant, max 5000 अक्षर)।", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" }, mode: { type: "string", enum: ["replace", "append"] } } } },
  { name: "mab_paste", description: "फ़ोकस किए गए इनपुट में टेक्स्ट paste करें (clipboard + ACTION_PASTE)।", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" } } } },
  { name: "mab_select_all", description: "फ़ोकस किए गए इनपुट में सभी टेक्स्ट select करें।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_toggle", description: "Switch/CheckBox को toggle करें (to: on|off optional)।", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, to: { type: "string", enum: ["on", "off"] } } } },
  { name: "mab_dismiss_keyboard", description: "Soft keyboard बंद करें।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_scroll", description: "स्क्रीन स्क्रॉल करें (up|down|left|right)।", inputSchema: { type: "object", required: ["direction"], properties: { direction: { type: "string", enum: ["up", "down", "left", "right"] } } } },
  { name: "mab_find", description: "UI तत्व text/desc/id से ढूँढें (केवल पठन)।", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, maxResults: { type: "number" } } } },
  { name: "mab_find_tap", description: "तत्व ढूँढकर उसके केंद्र पर सुरक्षित टैप करें।", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, index: { type: "number" } } } },
  { name: "mab_find_tap_fast", description: "Device-side find+tap — एक ही device call में (fastest path, single round-trip)।", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" } } } },
  { name: "mab_smart_tap", description: "Smart tap — element find kar, off-screen ho to auto-scroll kar location kar, tap, settle, verify (long lists/feeds ke liye, zero manual scrolling)।", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, direction: { type: "string", enum: ["up", "down"] }, maxScrolls: { type: "number" }, settleMs: { type: "number" } } } },
  { name: "mab_wait_for_element", description: "Device-side poll — तत्व appear होने तक device पर poll करें (hub round-trips के बिना, faster)।", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, timeoutMs: { type: "number" } } } },
  { name: "mab_scroll_to_text", description: "स्क्रॉल करते हुए text/desc ढूँढें।", inputSchema: { type: "object", required: ["direction"], properties: { direction: { type: "string", enum: ["up", "down", "left", "right"] }, text: { type: "string" }, desc: { type: "string" }, maxScrolls: { type: "number" } } } },
  { name: "mab_wait_for_text", description: "स्क्रीन पर text/desc दिखने तक प्रतीक्षा करें।", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, timeoutMs: { type: "number" } } } },
  { name: "mab_open_app", description: "पैकेज नाम से ऐप खोलें (जैसे com.android.settings)।", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string" } } } },
  { name: "mab_open_url", description: "कोई भी https:// या deep-link URL सीधे फोन में खोलें।", inputSchema: { type: "object", required: ["url"], properties: { url: { type: "string" } } } },
  { name: "mab_back", description: "Back बटन दबाएँ।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_home", description: "Home बटन दबाएँ।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_recents", description: "Recent Apps खोलें।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_wake", description: "स्क्रीन जगाएँ (Wake screen)।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_lock", description: "स्क्रीन तुरंत लॉक करें।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_volume", description: "वॉल्यूम पढ़ें/बदलें (action: get|set|up|down, stream: music|ring|alarm|call|notification, level: 0-100)।", inputSchema: { type: "object", properties: { action: { type: "string" }, stream: { type: "string" }, level: { type: "number" } } } },
  { name: "mab_brightness", description: "स्क्रीन चमक पढ़ें/बदलें (action: get|set, level: 0-100)।", inputSchema: { type: "object", properties: { action: { type: "string" }, level: { type: "number" } } } },
  { name: "mab_battery", description: "फोन की बैटरी प्रतिशत व चार्जिंग स्थिति पढ़ें।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_device_specs", description: "फोन की RAM, स्टोरेज, नेटवर्क, Android संस्करण व सभी अनुमतियों की स्थिति पढ़ें।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_apps_list", description: "फोन में इंस्टॉल सभी लॉन्चर ऐप्स की सूची पढ़ें।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_app_info", description: "किसी पैकेज के इंस्टॉल व संस्करण की जानकारी पढ़ें।", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string" } } } },
  { name: "mab_files_list", description: "MediaStore से फाइल सूची पढ़ें (kind: images|video|audio|docs)।", inputSchema: { type: "object", properties: { kind: { type: "string" }, limit: { type: "number" } } } },
  { name: "mab_notifications", description: "हाल की सूचनाएँ (Notifications) पढ़ें।", inputSchema: { type: "object", properties: { limit: { type: "number" } } } },
  { name: "mab_clipboard_read", description: "क्लिपबोर्ड सामग्री पढ़ें।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_clipboard_write", description: "क्लिपबोर्ड में टेक्स्ट लिखें।", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" } } } },
  { name: "mab_copy_element_text", description: "A11y tree से element tìm kar uske text को clipboard में copy करें (agent data extraction)।", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" } } } },
  { name: "mab_multi_action", description: "एक ही कॉल में 1–10 क्रमबद्ध क्रियाएँ चलाएँ।", inputSchema: { type: "object", required: ["steps"], properties: { steps: { type: "array" }, continueOnError: { type: "boolean" } } } },
  { name: "mab_act", description: "Universal element-action primitive — tap/input/long-press/double-tap/swipe/toggle/copy/scroll-to/paste (element ya coords पर), settle, verification snapshot (tree-state summary + topActions, screenshot-free fast path) एक्क ही round-trip में। verifyScreenshot=true tab hi den jab visual confirmation chahiye।", inputSchema: { type: "object", properties: { action: { type: "string", enum: ["tap", "input", "long-press", "double-tap", "swipe", "toggle", "copy", "scroll-to", "scroll", "paste"] }, text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, x: { type: "number" }, y: { type: "number" }, x1: { type: "number" }, y1: { type: "number" }, x2: { type: "number" }, y2: { type: "number" }, actionText: { type: "string" }, mode: { type: "string" }, to: { type: "string" }, direction: { type: "string" }, maxScrolls: { type: "number" }, durationMs: { type: "number" }, settleMs: { type: "number" }, verify: { type: "boolean" }, verifyScreenshot: { type: "boolean" } } } },
  { name: "mab_wait_for", description: "condition true hone तक poll करो — text/element appear, screen change, ya text clear। Agent का 'ready ho jao' primitive।", inputSchema: { type: "object", required: ["condition"], properties: { condition: { type: "string", enum: ["text", "element", "change", "clear"] }, text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, timeoutMs: { type: "number" }, pollMs: { type: "number" } } } },
  { name: "mab_navigate", description: "App ko friendly name ya package se open करो, settle करो, aur loaded state (summary) verify करो।", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string" } } } },
  { name: "mab_find_best", description: "Matching elements Ko ranked return करो (clickable-first) — index + ref + bounds se agent correct target confidently choose kare।", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, exact: { type: "boolean" }, maxResults: { type: "number" } } } },
  { name: "mab_auto_act", description: "Fastest act+verify — device-side ONE call में element find kar tap/long-press/double-tap करो, settle करो, aur screen state read back करो (lowest latency)।", inputSchema: { type: "object", required: ["text"], properties: { action: { type: "string", enum: ["tap", "long-press", "double-tap"] }, text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, durationMs: { type: "number" }, settleMs: { type: "number" } } } },
  { name: "mab_observe", description: "Complete see — device-side ONE call में screenshot + nested ui-tree + summary (agent ka full world-state, lowest round-trips)।", inputSchema: { type: "object", properties: { maxWidth: { type: "number" }, quality: { type: "number" }, maxNodes: { type: "number" }, maxDepth: { type: "number" } } } },
  { name: "mab_perceive", description: "TREE-FIRST perceive (screenshot-free) — role-enriched stable-ref tree + ranked topActions, no screenshot/OCR. Fastest + most accurate for standard apps. needScreenshot=true aae to mab_screenshot se fallback karein (canvas/games)।", inputSchema: { type: "object", properties: { maxNodes: { type: "number" }, roles: { type: "boolean" } } } },
  { name: "mab_element_screenshot", description: "Specific element ki region crop karke screenshot return करो — focused agent vision on one UI area (element bounds se crop)।", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, maxWidth: { type: "number" }, quality: { type: "number" } } } },
  { name: "mab_smart_input", description: "Smart input — element find kar text type/paste करो, settle करो, read-back se verify करो (agent know karega ki write hua)।", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" }, mode: { type: "string", enum: ["replace", "append"] }, targetText: { type: "string" }, targetDesc: { type: "string" }, targetId: { type: "string" }, targetClass: { type: "string" }, exact: { type: "boolean" }, settleMs: { type: "number" } } } },
  { name: "mab_macro_save", description: "Action sequence ko named macro save करो (reusable procedure, AI-native memory)।", inputSchema: { type: "object", required: ["name", "steps"], properties: { name: { type: "string" }, steps: { type: "array" } } } },
  { name: "mab_macro_list", description: "Saved macros ki list return करो।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_macro_play", description: "Ek saved macro ko replay करो (full sequence execute karo)।", inputSchema: { type: "object", required: ["name"], properties: { name: { type: "string" }, continueOnError: { type: "boolean" } } } },
  { name: "mab_macro_delete", description: "Ek saved macro delete करो।", inputSchema: { type: "object", required: ["name"], properties: { name: { type: "string" } } } },
  { name: "mab_social_open", description: "Social app (whatsapp/telegram/instagram) kholo aur readiness report do — agent apne account ko khol sake (login ek baar user kraega, phir agent drive karega)।", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string", enum: ["whatsapp", "telegram", "instagram"] } } } },
  { name: "mab_social_send", description: "Smart social engine — WhatsApp/Telegram/Instagram me contact ko verified state-machine se message bhejdo: fast-path (search skip), per-step verify, adaptive human typing, read-back verify (fastest + accurate)।", inputSchema: { type: "object", required: ["app", "to", "text"], properties: { app: { type: "string", enum: ["whatsapp", "telegram", "instagram"] }, to: { type: "string", description: "recipient name / contact" }, text: { type: "string", description: "message text (1–2000 chars)" }, typeMode: { type: "string", enum: ["smart", "chunked"], description: "smart = instant set + adaptive pause (fast); chunked = keystroke-by-keystroke (most human)" }, back: { type: "boolean" } } } },
  { name: "mab_social_read", description: "Social app me recent chats ki list read karo (best-effort, generic extraction) — agent conversations dekh sake।", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string", enum: ["whatsapp", "telegram", "instagram"] }, limit: { type: "number" } } } },
  { name: "mab_social_status", description: "Social app ke foreground/ready status check karo — logged-in hai ki nahi, nodes/fingerprint report do।", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string", enum: ["whatsapp", "telegram", "instagram"] } } } },
  { name: "mab_social_profiles", description: "Supported social apps ke element selectors + flow ki documentation do — agent ko pata chale ki kis app me kaun sa element use hoga (profiles refine-able hai)।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_multi_op", description: "Device-side batch — nhiều op device पर एक ही कॉल में चलाएँ (hub round-trips के बजाय fastest path, tap+screen+tap एक साथ)।", inputSchema: { type: "object", required: ["steps"], properties: { steps: { type: "array" } } } },
  { name: "mab_screenshot_latest", description: "क्लाउड कैश से नवीनतम स्क्रीनशॉट तुरंत लें (live screen viewing — fastest path, कोई फोन round-trip नहीं)।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_live_screen", description: "पूरा live screen तुरंत — क्लाउड कैश से frame + ui-tree + summary एक साथ (ZERO device round-trip, perceive ka fastest path). Screenshot ki bajay iska use karein।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_screen_push", description: "फोन से एक स्क्रीनशॉट क्लाउड कैश में डालें (device-side push, live viewer के लिए)।", inputSchema: { type: "object", required: ["base64"], properties: { base64: { type: "string" }, width: { type: "number" }, height: { type: "number" }, via: { type: "string" } } } },
  { name: "mab_notifications_dismiss", description: "किसी सूचना को dismissed (बंद) करें।", inputSchema: { type: "object", required: ["pkg"], properties: { pkg: { type: "string" }, title: { type: "string" } } } },
  { name: "mab_storage_stats", description: "फोन स्टोरेज का बॉटम-लाइन 🔍 (RAM, storage, free/total, MB/GB)।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_network_status", description: "नेटवर्क स्थिति detail (Wi-Fi/5G,สัญญาณ, IP,  скорость) देखें।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_app_clear_data", description: "किसी ऐप का डेटा/केश擦拭 करें (L3 — उपयोगकर्ता की अनुमति आवश्यक)।", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string" } } } },
  { name: "mab_tasker_run", description: "Tasker profile/condition trigger चलाएँ (L3 — उपयोगकर्ता की अनुमति आवश्यक)।", inputSchema: { type: "object", required: ["profile"], properties: { profile: { type: "string" }, action: { type: "string" } } } },
  { name: "mab_find_element", description: "UI element text/desc/id/class से ढूंढें और उसके केंद्र (x,y) + attributes दें (accurate targeting)।", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" } } } },
  { name: "mab_tap_element", description: "specific element (text/desc/id/class) पर सटीक टैप करें — коорดิनेट्स के बजाय element targeting (insan ki tarah accurate)।", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" } } } },
  { name: "mab_long_press_element", description: "specific element पर लांच ध्यान (long-press) करें।", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, durationMs: { type: "number" } } } },
  { name: "mab_input_element", description: "specific input element में टेक्स्ट टाइप करें (target element सेट करें, koi किस्मत नहीं)।", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" }, mode: { type: "string" }, targetText: { type: "string" }, targetDesc: { type: "string" }, targetId: { type: "string" }, targetClass: { type: "string" }, exact: { type: "boolean" } } } },
  { name: "mab_scroll_to_element", description: "स्क्रॉल करते हुए specific element तक पहुँचें।", inputSchema: { type: "object", properties: { direction: { type: "string" }, text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, maxScrolls: { type: "number" } } } },
  { name: "mab_screen_stream", description: "Realtime screen stream start/stop करें — फोन periodic screenshot cloud cache में डालता है (near-live viewing, fastest path)।", inputSchema: { type: "object", properties: { action: { type: "string", enum: ["start", "stop"] }, intervalMs: { type: "number" } } } },
  { name: "mab_action_history", description: "हाल की सब क्रियों का history (op, time, result) निकालें।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_action_undo", description: "last N क्रियों को best-effort undo करें (back gesture)।", inputSchema: { type: "object", properties: { steps: { type: "number" } } } },
  { name: "mab_settle", description: "UI settle का इंतज़ार करें — two consecutive identical snapshots तक poll करें (fixed sleeps के बजाय faster, animated screens पर reliable)।", inputSchema: { type: "object", properties: { maxWaitMs: { type: "number" } } } },
  { name: "mab_capture_enable", description: "MediaProjection capture session शुरू करें — फोन पर अनुमति dialog आता है, एक बार दबाएँ (fast screenshots)।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_capture_status", description: "MediaProjection capture session की स्थिति देखें (active/cached)।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_key_event", description: "मॉनिटर key event gönderें — back/home/recents/notifications/volume-up/volume-down/enter/del।", inputSchema: { type: "object", required: ["key"], properties: { key: { type: "string" } } } },
  { name: "mab_swipe_element", description: "element से शुरू होकर direction में swipe करें (scroll/drag)।", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, direction: { type: "string" }, distance: { type: "number" }, durationMs: { type: "number" } } } },
  { name: "mab_double_tap_element", description: "specific element पर double-tap करें।", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" } } } },
  { name: "mab_find_all_elements", description: "all matching elements की सूची (batch, coordinates + attributes) — plusieurs element एक साथ ढूंढें।", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, max: { type: "number" } } } },
  { name: "mab_gesture_sequence", description: "Macro replay — एक op में nhiều gesture/key step चलाएँ (tap, swipe, longpress, doubletap, key, wait)। Complex flows एक round-trip में।", inputSchema: { type: "object", required: ["steps"], properties: { steps: { type: "array" } } } },
  { name: "mab_script", description: "Advanced conditional script — steps: op, wait, if (condition), expect (assertion), set (variable), repeat (loop with do block)। args में \${var} substitution शामिल है।", inputSchema: { type: "object", required: ["steps"], properties: { steps: { type: "array" }, vars: { type: "object" } } } },
  // Lifecycle, OTA Self-Update, APK Install, Pause/Resume/Restart (L3 Permission Gated)
  { name: "mab_self_update", description: "MAB Bridge APK को GitHub नवीनतम रिलीज़ (या दिए गए URL) से स्वतः डाउनलोड व साइलेंट अपडेट करें (L3 — उपयोगकर्ता की अनुमति आवश्यक)।", inputSchema: { type: "object", properties: { url: { type: "string" }, sha256: { type: "string" } } } },
  { name: "mab_install_apk", description: "किसी भी APK को URL से डाउनलोड कर फोन पर इंस्टॉल करें (L3 — उपयोगकर्ता की अनुमति आवश्यक)।", inputSchema: { type: "object", required: ["url"], properties: { url: { type: "string" }, sha256: { type: "string" } } } },
  { name: "mab_force_stop", description: "ऐप को बलपूर्वक बंद करें (L3 — उपयोगकर्ता की अनुमति आवश्यक)।", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string" } } } },
  { name: "mab_uninstall", description: "ऐप इனस्टॉल करें (root path; pm uninstall)।", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string" } } } },
  { name: "mab_bridge_pause", description: "MAB Bridge को विराम (Pause) मोड में डालें — सभी क्रियाएँ रुकेंगी पर नियंत्रण-चैनल सुनता रहेगा (L3 — अनुमति आवश्यक)।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_bridge_resume", description: "विराम में रखे MAB Bridge को पुनः सक्रिय (Resume) करें (L3 — अनुमति आवश्यक)।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_bridge_reconnect", description: "फोन के क्लाउड WebSocket को ताज़ा रीकनेक्ट करें।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_bridge_restart", description: "फोन पर MAB Bridge सेवा को पूरी तरह रीस्टार्ट करें (L3 — अनुमति आवश्यक)।", inputSchema: { type: "object", properties: {} } },
  { name: "mab_confirm", description: "उपयोगकर्ता की स्पष्ट अनुमति मिलने के बाद CONFIRMATION_REQUIRED के confId को स्वीकृत कर क्रिया चलाएँ।", inputSchema: { type: "object", required: ["confId"], properties: { confId: { type: "string" } } } },
  // Cloud Memory
  { name: "mab_memory_write", description: "क्लाउड स्मृति में जानकारी सहेजें (सैंडबॉक्स रीसेट के बाद भी सुरक्षित)।", inputSchema: { type: "object", required: ["type", "key", "value"], properties: { type: { type: "string" }, key: { type: "string" }, value: {}, tags: { type: "array", items: { type: "string" } } } } },
  { name: "mab_memory_search", description: "क्लाउड स्मृति में खोजें।", inputSchema: { type: "object", properties: { q: { type: "string" }, type: { type: "string" }, limit: { type: "number" } } } },
  { name: "mab_memory_forget", description: "क्लाउड स्मृति से रिकॉर्ड हटाएँ।", inputSchema: { type: "object", properties: { id: { type: "string" }, type: { type: "string" }, key: { type: "string" } } } },
];

const TOOL_TO_OP: Record<string, string> = {
  mab_screen: "screen",
  mab_frame_fingerprint: "frame-fingerprint",
  mab_find_image: "find-image",
  mab_wait_image: "wait-image",
  mab_tap_image: "tap-image",
  mab_expect_image: "expect-image",
  mab_classify_screen: "classify-screen",
  mab_propose_anchors: "propose-anchors",
  mab_capture_templates: "capture-templates",
  mab_set_states: "set-states",
  mab_ocr: "ocr",
  mab_ocr_find: "ocr-find",
  mab_wait_for_ocr_text: "wait-for-ocr",
  mab_screen_fingerprint: "screen-fingerprint",
  mab_screen_diff: "screen-diff",
  mab_screen_summary: "screen-summary",
  mab_ui_tree: "ui-tree",
  mab_tap: "tap",
  mab_tap_ref: "tap-ref",
  mab_double_tap: "double-tap",
  mab_long_press: "long-press",
  mab_swipe: "swipe",
  mab_drag: "drag",
  mab_zoom: "zoom",
  mab_type: "type",
  mab_paste: "paste",
  mab_select_all: "select-all",
  mab_toggle: "toggle",
  mab_dismiss_keyboard: "dismiss-keyboard",
  mab_scroll: "scroll",
  mab_find: "find",
  mab_scroll_to_text: "scroll-to-text",
  mab_wait_for_text: "wait-for-text",
  mab_open_app: "open-app",
  mab_open_url: "open-url",
  mab_back: "back",
  mab_home: "home",
  mab_recents: "recents",
  mab_wake: "wake",
  mab_lock: "lock",
  mab_volume: "volume",
  mab_brightness: "brightness",
  mab_battery: "battery",
  mab_device_specs: "device-specs",
  mab_apps_list: "apps-list",
  mab_app_info: "app-info",
  mab_files_list: "files-list",
  mab_notifications: "notifications",
  mab_clipboard_read: "clipboard-read",
  mab_clipboard_write: "clipboard-write",
  mab_copy_element_text: "copy-element-text",
  mab_auto_act: "auto-act",
  mab_smart_input: "smart-input",
  mab_social_open: "social-open",
  mab_social_send: "social-send",
  mab_social_read: "social-read",
  mab_social_status: "social-status",
  mab_observe: "observe",
  mab_element_screenshot: "element-screenshot",
  mab_screenshot_latest: "screenshot-latest",
  mab_screen_push: "screenshot-push",
  mab_notifications_dismiss: "notifications-dismiss",
  mab_storage_stats: "storage-stats",
  mab_network_status: "network-status",
  mab_app_clear_data: "app-clear-data",
  mab_tasker_run: "tasker-run",
  mab_find_element: "find-element",
  mab_tap_element: "tap-element",
  mab_long_press_element: "long-press-element",
  mab_input_element: "input-element",
  mab_scroll_to_element: "scroll-to-element",
  mab_screen_stream: "screen-stream",
  mab_action_history: "action-history",
  mab_action_undo: "action-undo",
  mab_settle: "settle",
  mab_capture_enable: "capture-enable",
  mab_capture_status: "capture-status",
  mab_key_event: "key-event",
  mab_swipe_element: "swipe-element",
  mab_double_tap_element: "double-tap-element",
  mab_find_all_elements: "find-all-elements",
  mab_gesture_sequence: "gesture-sequence",
  mab_multi_op: "multi-op",
  mab_find_tap_fast: "find-tap",
  mab_smart_tap: "smart-tap",
  mab_wait_for_element: "wait-for-element",
  mab_self_update: "self-update",
  mab_install_apk: "install-apk",
  mab_force_stop: "force-stop",
  mab_uninstall: "uninstall",
  mab_bridge_pause: "bridge-pause",
  mab_bridge_resume: "bridge-resume",
  mab_bridge_reconnect: "bridge-reconnect",
  mab_bridge_restart: "bridge-restart",
};

async function buildFullStatus() {
  const dev = await getDeviceRow();
  let livePing: Record<string, unknown> | null = null;
  // v2.5.24 speed: only live-ping the phone when it was seen recently (heartbeats are
  // every ~25s). A stale/offline device previously stalled this call for the full
  // 3s dispatch timeout (~3.8s total) — now status returns in <1s with last-known state.
  const lastSeen = Date.parse(String(dev?.last_seen_at || "")) || 0;
  const fresh = Date.now() - lastSeen < 45_000;
  if (fresh) {
    try {
      const t0 = Date.now();
      const p = await dispatchToPhone("bridge-status", {}, 2000);
      livePing = { liveConnected: true, rttMs: Date.now() - t0, ...p };
    } catch {
      livePing = { liveConnected: false };
    }
  } else {
    livePing = { liveConnected: false, stale: true, lastSeenAt: dev?.last_seen_at || null };
  }
  return {
    service: "mab-hub",
    version: "2.0.0",
    architecture: "zero-termux-cloud-relay",
    latestApkUrl: DEFAULT_APK_URL,
    device: dev,
    live: livePing,
  };
}

async function callMcpTool(name: string, args: Record<string, unknown>) {
  if (name === "mab_status") return { content: [{ type: "text", text: JSON.stringify(await buildFullStatus()) }] };
  if (name === "mab_screenshot") {
    const d = await executeOp("screenshot", args);
    return {
      content: [
        { type: "image", mimeType: "image/jpeg", data: d.base64 },
        { type: "text", text: JSON.stringify({ width: d.width, height: d.height, via: d.via || "capture" }) },
      ],
    };
  }
  if (name === "mab_find_tap") return { content: [{ type: "text", text: JSON.stringify(await handleFindTap(args)) }] };
  if (name === "mab_multi_action") return { content: [{ type: "text", text: JSON.stringify(await handleMultiAction(args)) }] };
  if (name === "mab_act") {
    // v2.5.17: device-side act op — find+act+settle+verify all in ONE device call (1 RTT).
    // Was hub-side handleAct (3-5 RTTs: tap-element + type + settle + screen-summary + screenshot).
    const d = await executeOp("act", args);
    return { content: [{ type: "text", text: JSON.stringify(d) }] };
  }
  if (name === "mab_wait_for") return { content: [{ type: "text", text: JSON.stringify(await handleWaitFor(args)) }] };
  if (name === "mab_navigate") return { content: [{ type: "text", text: JSON.stringify(await handleNavigate(args)) }] };
  // v2.5.25: duplicate mab_status branch removed (first handler at top of callMcpTool wins;
  // this second one was unreachable dead code that confused tool registration).
  if (name === "mab_find_best") return { content: [{ type: "text", text: JSON.stringify(await handleFindBest(args)) }] };
  if (name === "mab_macro_save") return { content: [{ type: "text", text: JSON.stringify(await handleMacroSave(args)) }] };
  if (name === "mab_macro_list") return { content: [{ type: "text", text: JSON.stringify(await handleMacroList()) }] };
  if (name === "mab_macro_play") return { content: [{ type: "text", text: JSON.stringify(await handleMacroPlay(args)) }] };
  if (name === "mab_macro_delete") return { content: [{ type: "text", text: JSON.stringify(await handleMacroDelete(args)) }] };
  if (name === "mab_social_profiles") return { content: [{ type: "text", text: JSON.stringify(SOCIAL_PROFILES_DOC) }] };
  if (name === "mab_vision") {
    // v2.5.24: device-side vision op — screenshot + OCR(boxes) + summary in ONE device RTT
    // (was 3 RTTs). OCR runs on the same captured frame. Falls back to the 3-call path
    // when running against an older APK that lacks the vision op.
    try {
      const d = await executeOp("vision", { maxWidth: Number(args.maxWidth) || 720, quality: 55 });
      return {
        content: [
          { type: "image", mimeType: "image/jpeg", data: d.shot.base64 },
          {
            type: "text",
            text: JSON.stringify({ width: d.shot.width, height: d.shot.height, via: d.shot.via, ocr: d.ocr, summary: d.summary }),
          },
        ],
      };
    } catch (e) {
      const code = e instanceof HubError ? e.code : "";
      if (code !== "UNKNOWN_OP" && code !== "VALIDATION") throw e;
      // Old-APK fallback: unified vision state via 3 calls
      const shot = await executeOp("screenshot", { maxWidth: 720, quality: 55 });
      const [ocrRes, sumRes] = await Promise.all([
        executeOp("ocr", { maxWidth: 720 }).catch(() => ({ ok: false, error: "ocr unavailable" })),
        executeOp("screen-summary", { maxNodes: 140 }).catch(() => ({ ok: false, error: "summary unavailable" })),
      ]);
      return {
        content: [
          { type: "image", mimeType: "image/jpeg", data: shot.base64 },
          { type: "text", text: JSON.stringify({ width: shot.width, height: shot.height, via: shot.via, ocr: ocrRes, summary: sumRes }) },
        ],
      };
    }
  }
  if (name === "mab_script") {
    // v2.5.17: device-side script op — entire flow runs on-device in ONE RTT.
    // Falls back to hub-side handleScript (N RTTs) only if the device lacks the op (old APK).
    try {
      const d = await executeOp("script", args);
      return { content: [{ type: "text", text: JSON.stringify(d) }] };
    } catch (e) {
      const code = e instanceof HubError ? e.code : "";
      if (code === "VALIDATION" || code === "UNKNOWN_OP") {
        const h = await handleScript(args);
        return { content: [{ type: "text", text: JSON.stringify(h) }] };
      }
      throw e;
    }
  }
  if (name === "mab_confirm") {
    const c = await consumeConfirmation(String(args.confId || ""));
    if (!c) throw new HubError(404, "CONFIRM_NOT_FOUND", "पुष्टि टोकन अमान्य या समय-समाप्त है");
    const res = await executeOp(c.action, c.args, true);
    return { content: [{ type: "text", text: JSON.stringify({ confirmed: true, action: c.action, data: res }) }] };
  }
  if (name === "mab_memory_write") return { content: [{ type: "text", text: JSON.stringify(await memoryOp("write", args)) }] };
  if (name === "mab_memory_search") return { content: [{ type: "text", text: JSON.stringify(await memoryOp("search", args)) }] };
  if (name === "mab_memory_forget") return { content: [{ type: "text", text: JSON.stringify(await memoryOp("forget", args)) }] };

  if (name === "mab_screenshot_latest") {
    const cached = await getLatestScreenshot();
    if (!cached || !cached.data) {
      throw new HubError(404, "NO_CACHE", "क्लाउड कैश में कोई स्क्रीनशॉट नहीं है — पहले mab_screenshot या mab_screen_push चलाएँ");
    }
    return {
      content: [
        { type: "image", mimeType: "image/jpeg", data: cached.data as string },
        { type: "text", text: JSON.stringify({ width: cached.width, height: cached.height, via: cached.via, cachedAt: cached.created_at }) },
      ],
    };
  }
  if (name === "mab_live_screen") {
    // v2.5.17: zero-RTT full perception — frame + ui-tree + summary from cloud cache.
    const live = await getLatestLiveScreen();
    if (!live) {
      throw new HubError(404, "NO_CACHE", "live screen cache खाली है — पहले mab_screen_stream start karein ya mab_screenshot चलाएँ");
    }
    return {
      content: [
        { type: "image", mimeType: "image/jpeg", data: live.base64 as string },
        { type: "text", text: JSON.stringify({ width: live.width, height: live.height, via: live.via, cachedAt: live.cachedAt, tree: live.tree, summary: live.summary }) },
      ],
    };
  }
  if (name === "mab_screen_push") {
    const b64 = String(args.base64 || "");
    if (!b64) throw new HubError(400, "VALIDATION", "base64 आवश्यक है");
    await saveScreenshot(b64, Number(args.width || 0), Number(args.height || 0), String(args.via || "a11y"));
    return { content: [{ type: "text", text: JSON.stringify({ pushed: true, width: args.width, height: args.height }) }] };
  }

  // v2.5.17: mab_observe cloud-first — if the live-screen cache is fresh (<2.5s), return it
  // with ZERO device round-trip. Falls back to device dispatch only when cache is stale/empty.
  if (name === "mab_observe") {
    const live = await getLatestLiveScreen();
    const ageMs = live?.cachedAt ? Date.now() - new Date(live.cachedAt).getTime() : 999999;
    if (live && ageMs < 2500 && live.tree && live.summary) {
      return {
        content: [
          { type: "image", mimeType: "image/jpeg", data: live.base64 as string },
          { type: "text", text: JSON.stringify({ screenshot: { width: live.width, height: live.height, via: live.via, base64: live.base64 }, tree: live.tree, summary: live.summary, cached: true, cacheAgeMs: Math.round(ageMs) }) },
        ],
      };
    }
    // cache stale/empty — dispatch to device (1 RTT)
    const out = await executeOp("observe", args);
    return { content: [{ type: "text", text: JSON.stringify(out) }] };
  }

  if (name === "mab_perceive") {
    // v2.5.20: tree-first perception — screenshot-free by default. Falls back to screenshot
    // only when the device reports needScreenshot=true (canvas/game/opaque screens).
    const out = await executeOp("perceive", args);
    const needShot = out?.needScreenshot === true;
    if (needShot) {
      const shot = await executeOp("screenshot", { maxWidth: 480, quality: 50 }).catch(() => null);
      out.screenshotFallback = shot ? { width: shot.width, height: shot.height, via: shot.via } : null;
      out.hint = "tree insufficient (canvas/game/opaque) — screenshot fallback captured";
    }
    return { content: [{ type: "text", text: JSON.stringify(out) }] };
  }

  const mapped = TOOL_TO_OP[name];
  if (!mapped) throw new HubError(400, "UNKNOWN_TOOL", `अज्ञात टूल: ${name}`);
  const out = await executeOp(mapped, args);
  return { content: [{ type: "text", text: JSON.stringify(out) }] };
}

// ---- Main HTTP Router ----
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  const url = new URL(req.url);
  // Normalize path after /mab-hub
  const rawPath = url.pathname.replace(/^\/functions\/v1\/mab-hub/, "").replace(/^\/mab-hub/, "") || "/";

  try {
    // 1. Public Health & Keep-Alive (touches Postgres so project NEVER pauses in 7 days!)
    if (req.method === "GET" && (rawPath === "/" || rawPath === "/v1/health")) {
      const dev = await getDeviceRow();
      return jsonRes({
        ok: true,
        service: "mab-hub",
        version: "2.0.0",
        zeroTermux: true,
        deviceStatus: dev?.status || "offline",
        desiredState: dev?.desired_state || "running",
        appVersion: dev?.app_version || null,
        lastSeenAt: dev?.last_seen_at || null,
        ts: Date.now(),
      });
    }

    // 2. Public redirect to latest signed APK for easy one-tap download
    if (req.method === "GET" && rawPath === "/apk/latest") {
      return Response.redirect(DEFAULT_APK_URL, 302);
    }

    // ---- All routes below require Bearer MAB_API_KEY ----
    if (!checkBearer(req)) {
      return jsonRes({ ok: false, error: { code: "UNAUTHORIZED", message: "अमान्य या अनुपस्थित Authorization Bearer कुंजी" } }, 401);
    }

    // 3. Phone APK Sync / Fallback Mailbox Poll
    if (req.method === "POST" && rawPath === "/device/sync") {
      const body = await req.json().catch(() => ({}));
      await pruneStale();
      const existing = await getDeviceRow();
      const patch: Record<string, unknown> = {
        last_seen_at: new Date().toISOString(),
      };
      if (typeof body.status === "string") patch.status = body.status;
      if (typeof body.applied_seq === "number") patch.applied_seq = body.applied_seq;
      if (typeof body.model === "string") patch.model = body.model;
      if (typeof body.android === "string") patch.android_version = body.android;
      if (typeof body.app === "string") patch.app_version = body.app;
      if (typeof body.versionCode === "number") patch.version_code = body.versionCode;
      if (typeof body.foreground === "string") patch.foreground_app = body.foreground;
      if (typeof body.battery === "number") patch.battery_pct = body.battery;
      if (typeof body.charging === "boolean") patch.charging = body.charging;
      if (typeof body.a11y === "boolean") patch.a11y_on = body.a11y;
      if (typeof body.canInstall === "boolean") patch.can_install_pkgs = body.canInstall;
      if (typeof body.ignoringBatteryOpt === "boolean") patch.ignoring_battery_opt = body.ignoringBatteryOpt;
      if (typeof body.wsUp === "boolean") patch.ws_up = body.wsUp;
      await updateDeviceRow(patch);

      const nowIso = new Date().toISOString();
      const cmdRes = await dbRest(
        `mab_commands?device_id=eq.default&status=eq.pending&expires_at=gt.${encodeURIComponent(nowIso)}&order=created_at.asc&limit=5`,
      );
      const commands = cmdRes.ok ? await cmdRes.json() : [];
      return jsonRes({
        ok: true,
        desired_state: existing?.desired_state || "running",
        desired_seq: existing?.desired_seq || 0,
        channel: MAB_CHANNEL,
        commands,
      });
    }

    // 4. Phone APK Fallback Mailbox Reply
    if (req.method === "POST" && rawPath === "/device/reply") {
      const body = await req.json();
      const cmdId = String(body.id || "");
      if (!cmdId) return jsonRes({ ok: false, error: "missing id" }, 400);
      await dbRest(`mab_commands?id=eq.${encodeURIComponent(cmdId)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          status: "done",
          result_json: typeof body.result === "string" ? body.result : JSON.stringify(body.result),
        }),
      });
      return jsonRes({ ok: true });
    }

    // 5. MCP Streamable HTTP Endpoint (JSON-RPC 2.0)
    if (req.method === "POST" && rawPath === "/mcp") {
      const rpc = await req.json();
      const id = rpc.id ?? null;
      const method = rpc.method as string;

      if (method === "initialize") {
        return jsonRes({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2024-11-05",
            capabilities: { tools: {} },
            serverInfo: { name: "mab-cloud-hub", version: "2.0.0" },
            instructions:
              "MAB v2.0 शून्य-Termux क्लाउड ब्रिज। संवेदनशील व L3 क्रियाओं (APK इंस्टॉल/अपडेट, पॉज़, रीस्टार्ट, बैंकिंग/संदेश) पर CONFIRMATION_REQUIRED मिले तो पहले उपयोगकर्ता से स्पष्ट अनुमति लें और केवल सहमति मिलने पर ही mab_confirm चलाएँ।",
          },
        });
      }
      if (method === "notifications/initialized") {
        return new Response(null, { status: 202, headers: CORS });
      }
      if (method === "ping") {
        return jsonRes({ jsonrpc: "2.0", id, result: {} });
      }
      if (method === "tools/list") {
        return jsonRes({ jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } });
      }
      if (method === "tools/call") {
        const toolName = rpc.params?.name as string;
        const toolArgs = (rpc.params?.arguments || {}) as Record<string, unknown>;
        try {
          const result = await callMcpTool(toolName, toolArgs);
          return jsonRes({ jsonrpc: "2.0", id, result });
        } catch (e) {
          const he = e instanceof HubError ? e : new HubError(500, "INTERNAL_ERROR", String((e as Error)?.message || e));
          return jsonRes({
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [
                {
                  type: "text",
                  text: JSON.stringify({ error: { code: he.code, message: he.message, ...(he.data ? { data: he.data } : {}) } }),
                },
              ],
            },
          });
        }
      }
      return jsonRes({ jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown method: ${method}` } }, 400);
    }

    // 6. REST API Endpoints (/v1/status, /v1/confirm, /v1/op, /v1/<op>)
    if (req.method === "GET" && rawPath === "/v1/status") {
      return jsonRes({ ok: true, data: await buildFullStatus() });
    }

    // 6a. Live Screen Viewer — get latest cached screenshot (instant, no phone round-trip)
    if (req.method === "GET" && rawPath === "/v1/screen/latest") {
      const cached = await getLatestScreenshot();
      if (!cached || !cached.data) {
        return jsonRes({ ok: false, error: { code: "NO_CACHE", message: "क्लाउड कैश में कोई स्क्रीनशॉट नहीं है" } }, 404);
      }
      return new Response(JSON.stringify({
        ok: true,
        data: { base64: cached.data, width: cached.width, height: cached.height, via: cached.via, cachedAt: cached.created_at },
      }), {
        headers: { "Content-Type": "application/json; charset=utf-8", ...CORS },
      });
    }

    // 6b. Live Screen Viewer — device pushes a screenshot into the cache
    if (req.method === "POST" && rawPath === "/v1/screen/push") {
      const body = await req.json().catch(() => ({}));
      const b64 = String(body.base64 || "");
      if (!b64) return jsonRes({ ok: false, error: "base64 आवश्यक है" }, 400);
      await saveScreenshot(b64, Number(body.width || 0), Number(body.height || 0), String(body.via || "a11y"));
      // v2.5.19: tree+summary go to schema-free mab_memory (screenshot cache has no such columns)
      if (body.tree || body.summary) {
        await saveLiveState("default", String(body.tree || ""), String(body.summary || ""));
      }
      return jsonRes({ ok: true, pushed: true, width: body.width, height: body.height });
    }

    if (req.method === "POST" && rawPath === "/v1/confirm") {
      const body = await req.json();
      const c = await consumeConfirmation(String(body.confId || ""));
      if (!c) throw new HubError(404, "CONFIRM_NOT_FOUND", "पुष्टि टोकन अमान्य या समय-समाप्त है");
      const data = await executeOp(c.action, c.args, true);
      return jsonRes({ ok: true, confirmed: true, action: c.action, data });
    }

    if (req.method === "POST" && rawPath === "/v1/find-tap") {
      const body = await req.json().catch(() => ({}));
      return jsonRes({ ok: true, data: await handleFindTap(body) });
    }

    if (req.method === "POST" && rawPath === "/v1/multi-action") {
      const body = await req.json().catch(() => ({}));
      return jsonRes({ ok: true, data: await handleMultiAction(body) });
    }

    if (req.method === "POST" && rawPath === "/v1/script") {
      const body = await req.json().catch(() => ({}));
      // v2.5.17: device-side script op first (1 RTT); hub-side fallback for old APKs
      let data;
      try {
        data = await executeOp("script", body);
      } catch (e) {
        const code = e instanceof HubError ? e.code : "";
        if (code === "VALIDATION" || code === "UNKNOWN_OP") data = await handleScript(body);
        else throw e;
      }
      return jsonRes({ ok: true, data });
    }

    if (req.method === "POST" && rawPath.startsWith("/v1/memory/")) {
      const m = rawPath.slice("/v1/memory/".length) as "write" | "search" | "forget" | "stats";
      const body = await req.json().catch(() => ({}));
      return jsonRes({ ok: true, data: await memoryOp(m, body) });
    }

    if (req.method === "POST" && rawPath === "/v1/op") {
      const body = await req.json();
      const data = await executeOp(String(body.op || ""), body.args || {});
      return jsonRes({ ok: true, data });
    }

    if (req.method === "POST" && rawPath.startsWith("/v1/")) {
      const opName = rawPath.slice(4);
      const body = await req.json().catch(() => ({}));
      const data = await executeOp(opName, body);
      return jsonRes({ ok: true, data });
    }

    return jsonRes({ ok: false, error: { code: "NOT_FOUND", message: `अज्ञात मार्ग: ${rawPath}` } }, 404);
  } catch (e) {
    if (e instanceof HubError) {
      return jsonRes(
        { ok: false, error: { code: e.code, message: e.message, ...(e.data ? { data: e.data } : {}) } },
        e.status,
      );
    }
    return jsonRes({ ok: false, error: { code: "INTERNAL_ERROR", message: String((e as Error)?.message || e) } }, 500);
  }
});
