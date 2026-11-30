const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY");
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const MAB_API_KEY = Deno.env.get("MAB_API_KEY") || "sk_live_vo3K5UudTU49p4TxMWbrNkzYtnytBMfF_95rF9Q-JzY";
const MAB_CHANNEL = Deno.env.get("MAB_CHANNEL") || "mab_ch_default";
const DEFAULT_APK_URL = "https://github.com/deepsilence10161-source/Personal-Ai/releases/latest/download/MAB-Bridge-latest.apk";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey, mcp-session-id"
};
const jsonRes = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", ...CORS }
});
const OP_LEVELS = {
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
  "screen-summary": 1,
  "ui-tree": 1,
  "screen-fingerprint": 1,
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
  "bridge-restart": 3
};
const ALLOWED_OPS = Object.keys(OP_LEVELS);
const SENSITIVE_RULES = [
  {
    category: "banking",
    reason: "\u092C\u0948\u0902\u0915\u093F\u0902\u0917/\u092D\u0941\u0917\u0924\u093E\u0928 \u0910\u092A \u2014 \u0935\u093F\u0924\u094D\u0924\u0940\u092F \u0938\u0941\u0930\u0915\u094D\u0937\u093E \u0939\u0947\u0924\u0941 \u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0915\u0940 \u0905\u0928\u0941\u092E\u0924\u093F \u0906\u0935\u0936\u094D\u092F\u0915",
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
      "in.amazon.mShop.pay"
    ]
  },
  {
    category: "messaging",
    reason: "\u0938\u0902\u0926\u0947\u0936/\u0908\u092E\u0947\u0932 \u0910\u092A \u2014 \u0938\u0902\u0926\u0947\u0936 \u092D\u0947\u091C\u0928\u0947 \u092F\u093E \u092C\u0926\u0932\u093E\u0935 \u0938\u0947 \u092A\u0939\u0932\u0947 \u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0915\u0940 \u0905\u0928\u0941\u092E\u0924\u093F \u0906\u0935\u0936\u094D\u092F\u0915",
    ops: ["tap", "double-tap", "type", "long-press", "swipe", "drag"],
    prefixes: [
      "com.whatsapp",
      "org.telegram.messenger",
      "com.google.android.gm",
      "com.instagram",
      "com.discord",
      "org.thoughtcrime.securesms"
    ]
  },
  {
    category: "system-installer",
    reason: "\u0938\u093F\u0938\u094D\u091F\u092E \u0938\u0947\u091F\u093F\u0902\u0917/\u092A\u0948\u0915\u0947\u091C-\u0907\u0902\u0938\u094D\u091F\u0949\u0932\u0930 \u2014 \u092C\u0926\u0932\u093E\u0935 \u0938\u0947 \u092A\u0939\u0932\u0947 \u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0915\u0940 \u0905\u0928\u0941\u092E\u0924\u093F \u0906\u0935\u0936\u094D\u092F\u0915",
    ops: ["tap", "double-tap", "type", "long-press"],
    prefixes: [
      "com.android.packageinstaller",
      "com.google.android.packageinstaller",
      "com.miui.packageinstaller",
      "com.android.settings"
    ]
  }
];
const L3_REASONS = {
  "install-apk": "\u092B\u094B\u0928 \u092A\u0930 \u0928\u092F\u093E APK \u0921\u093E\u0909\u0928\u0932\u094B\u0921/\u0907\u0902\u0938\u094D\u091F\u0949\u0932 \u0915\u0930\u0928\u093E",
  "self-update": "MAB Bridge APK \u0915\u094B \u0928\u090F \u0938\u0902\u0938\u094D\u0915\u0930\u0923 \u092A\u0930 \u0905\u092A\u0921\u0947\u091F \u0915\u0930\u0928\u093E",
  "force-stop": "\u091A\u0932 \u0930\u0939\u0947 \u0910\u092A \u0915\u094B \u092C\u0932\u092A\u0942\u0930\u094D\u0935\u0915 \u092C\u0902\u0926 (Force Stop) \u0915\u0930\u0928\u093E",
  "bridge-pause": "MAB Bridge \u0915\u0928\u0947\u0915\u094D\u0936\u0928 \u0915\u094B \u0935\u093F\u0930\u093E\u092E (Pause) \u0926\u0947\u0928\u093E",
  "bridge-resume": "MAB Bridge \u0915\u0928\u0947\u0915\u094D\u0936\u0928 \u0915\u094B \u092A\u0941\u0928\u0903 \u0938\u0915\u094D\u0930\u093F\u092F (Resume) \u0915\u0930\u0928\u093E",
  "bridge-restart": "MAB Bridge \u0938\u0947\u0935\u093E \u0915\u094B \u0930\u0940\u0938\u094D\u091F\u093E\u0930\u094D\u091F \u0915\u0930\u0928\u093E"
};
class HubError extends Error {
  status;
  code;
  data;
  constructor(status, code, message, data) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}
const enc = new TextEncoder();
let cachedKey = null;
async function getHmacKey() {
  if (cachedKey) return cachedKey;
  cachedKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(MAB_API_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
  return cachedKey;
}
async function hmacHex(payload) {
  const key = await getHmacKey();
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function timingSafeEq(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function checkBearer(req) {
  if (!MAB_API_KEY) return false;
  const auth = req.headers.get("authorization") || "";
  const tok = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return timingSafeEq(tok, MAB_API_KEY);
}
async function dbRest(path, init = {}) {
  const headers = {
    apikey: SERVICE_KEY,
    Authorization: `Bearer ${SERVICE_KEY}`,
    "Content-Type": "application/json",
    ...init.headers || {}
  };
  return await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers });
}
async function storageOp(path, init = {}) {
  const headers = {
    apikey: SERVICE_KEY,
    Authorization: `Bearer ${SERVICE_KEY}`,
    ...init.headers || {}
  };
  return await fetch(`${SUPABASE_URL}/storage/v1/object/${path}`, { ...init, headers });
}
const MACRO_BUCKET = "macros";
const MACRO_PREFIX = "";
let macroBucketReady = false;
async function ensureMacroBucket() {
  if (macroBucketReady) return;
  const r = await fetch(`${SUPABASE_URL}/storage/v1/bucket`, {
    method: "POST",
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ id: MACRO_BUCKET, name: MACRO_BUCKET })
  });
  const txt = await r.text().catch(() => "");
  if (r.ok || r.status === 409 || /already exists|BucketAlreadyExists/i.test(txt)) {
    macroBucketReady = true;
    return;
  }
  throw new HubError(500, "STORAGE", `bucket create failed ${r.status}: ${txt.slice(0, 300)}`);
}
const SOCIAL_PROFILES_DOC = {
  version: "2.5.16",
  approach: "a11y-based automation on a real device \u2014 undetectable (message identical to manual). SMART SOCIAL ENGINE: verified state-machine (every transition confirmed), fast-paths (skip search when recipient visible / already in chat), adaptive humanizer (context-aware delays, not fixed-slow). Fast AND accurate.",
  login_note: "Login (phone verification / OTP) is a one-time user handoff. Once the app is logged in on the device, the agent drives the logged-in app. Use mab_social_status to check readiness.",
  humanizer: { typing: "smart = instant set + adaptive pause; chunked = keystroke-by-keystroke ~40 WPM", jitter: "adaptive 300\u20132200ms (context-scaled, not fixed-slow)", reading_pause: "observes state once, then acts", verify: "per-step (chat opened, typed, sent, read-back bubble)" },
  apps: {
    whatsapp: { package: "com.whatsapp", flow: ["open", "search_open", "search_type", "select_recipient", "type_message", "send", "back"], selectors: { searchOpen: "desc=Search / id=action_bar_search", searchField: "id=search_field_edit_text", messageField: "id=entry", sendButton: "id=send" } },
    telegram: { package: "org.telegram.messenger", flow: ["open", "search_open", "search_type", "select_recipient", "type_message", "send", "back"], selectors: { searchOpen: "desc=Search / id=search_bar", searchField: "id=search_edit_text", messageField: "id=message_input_field", sendButton: "desc=Send / id=send_message_button" } },
    instagram: { package: "com.instagram.android", flow: ["open", "dm_open", "search_open", "search_type", "select_recipient", "type_message", "send", "back"], selectors: { dmOpen: "desc=Messages", searchOpen: "desc=Search", searchField: "desc=Search", messageField: "id=message_text_field", sendButton: "desc=Send" } }
  }
};
async function getDeviceRow() {
  const r = await dbRest("mab_devices?device_id=eq.default&select=*");
  if (!r.ok) return null;
  const rows = await r.json();
  return rows?.[0] || null;
}
async function updateDeviceRow(patch) {
  await dbRest("mab_devices?device_id=eq.default", {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(patch)
  });
}
async function pruneStale() {
  const cutoffCmd = new Date(Date.now() - 3 * 6e4).toISOString();
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  await Promise.allSettled([
    dbRest(`mab_commands?expires_at=lt.${encodeURIComponent(cutoffCmd)}`, { method: "DELETE" }),
    dbRest(`mab_confirmations?expires_at=lt.${encodeURIComponent(nowIso)}`, { method: "DELETE" })
  ]);
}
const lastScreenByDev = /* @__PURE__ */ new Map();
async function saveScreenshot(data, width, height, via, tree, summary) {
  await dbRest("mab_screen_cache", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      device_id: "default",
      data,
      width: width || 0,
      height: height || 0,
      via: via || "a11y",
      tree: tree || null,
      summary: summary || null
    })
  });
}
async function getLatestScreenshot() {
  const r = await dbRest(
    `mab_screen_cache?device_id=eq.default&order=created_at.desc&limit=1&select=*`
  );
  if (!r.ok) return null;
  const rows = await r.json();
  return rows?.[0] || null;
}
async function getLatestLiveScreen() {
  const row = await getLatestScreenshot();
  if (!row || !row.data) return null;
  let tree = null;
  let summary = null;
  try {
    tree = row.tree ? JSON.parse(String(row.tree)) : null;
  } catch {
    tree = null;
  }
  try {
    summary = row.summary ? JSON.parse(String(row.summary)) : null;
  } catch {
    summary = null;
  }
  return {
    base64: row.data,
    width: row.width,
    height: row.height,
    via: row.via,
    cachedAt: row.created_at,
    tree,
    summary
  };
}
function matchSensitive(pkg, op) {
  if (!pkg) return null;
  for (const r of SENSITIVE_RULES) {
    if (r.prefixes.some((p) => pkg.startsWith(p))) {
      if (r.ops.includes("*") || r.ops.includes(op)) return r;
    }
  }
  return null;
}
async function createConfirmation(action, args, category, reason) {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const confId = "conf_" + Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
  const expiresAt = new Date(Date.now() + 10 * 6e4).toISOString();
  await dbRest("mab_confirmations", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      conf_id: confId,
      action,
      args_json: JSON.stringify(args || {}),
      category,
      reason,
      expires_at: expiresAt
    })
  });
  return { confId, expiresInMs: 6e5 };
}
async function consumeConfirmation(confId) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const r = await dbRest(
    `mab_confirmations?conf_id=eq.${encodeURIComponent(confId)}&expires_at=gt.${encodeURIComponent(nowIso)}&select=*`
  );
  if (!r.ok) return null;
  const rows = await r.json();
  const row = rows?.[0];
  if (!row) return null;
  await dbRest(`mab_confirmations?conf_id=eq.${encodeURIComponent(confId)}`, { method: "DELETE" });
  return {
    action: row.action,
    args: JSON.parse(row.args_json || "{}")
  };
}
async function dispatchToPhone(op, args = {}, timeoutMs = 15e3) {
  const id = "c_" + crypto.randomUUID().replace(/-/g, "").slice(0, 14);
  const ts = Date.now();
  const argsJson = JSON.stringify(args || {});
  const sig = await hmacHex(`${id}|${ts}|${op}|${argsJson}`);
  const wsHost = SUPABASE_URL.replace(/^https:\/\//, "wss://").replace(/^http:\/\//, "ws://");
  const wsUrl = `${wsHost}/realtime/v1/websocket?apikey=${encodeURIComponent(ANON_KEY)}&vsn=1.0.0`;
  const topic = `realtime:${MAB_CHANNEL}`;
  return await new Promise((resolve, reject) => {
    let settled = false;
    let acked = false;
    let mailboxQueued = false;
    let pollTimer;
    let fallbackTimer;
    const chunks = /* @__PURE__ */ new Map();
    let totalChunks = 0;
    let ws = null;
    const cleanup = async () => {
      if (pollTimer !== void 0) clearInterval(pollTimer);
      if (fallbackTimer !== void 0) clearTimeout(fallbackTimer);
      clearTimeout(hardTimer);
      try {
        if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
          ws.close();
        }
      } catch {
      }
      if (mailboxQueued) {
        await dbRest(`mab_commands?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {
        });
      }
    };
    const finishOk = (rawBody) => {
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
              parsed.error?.message || "\u0921\u093F\u0935\u093E\u0907\u0938 \u0924\u094D\u0930\u0941\u091F\u093F"
            )
          );
        }
      } catch {
        reject(new HubError(502, "BAD_DEVICE_JSON", "\u0921\u093F\u0935\u093E\u0907\u0938 \u0938\u0947 \u0905\u092E\u093E\u0928\u094D\u092F \u0909\u0924\u094D\u0924\u0930 \u092E\u093F\u0932\u093E"));
      }
    };
    const finishErr = (err) => {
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
          `\u092B\u094B\u0928 \u0928\u0947 ${(timeoutMs / 1e3).toFixed(1)} \u0938\u0947\u0915\u0902\u0921 \u092E\u0947\u0902 \u0909\u0924\u094D\u0924\u0930 \u0928\u0939\u0940\u0902 \u0926\u093F\u092F\u093E \u2014 \u0915\u0943\u092A\u092F\u093E \u091C\u093E\u0901\u091A\u0947\u0902 \u0915\u093F \u092B\u094B\u0928 \u092A\u0930 \u0907\u0902\u091F\u0930\u0928\u0947\u091F \u091A\u093E\u0932\u0942 \u0939\u0948 \u0914\u0930 MAB Bridge \u0910\u092A \u0907\u0902\u0938\u094D\u091F\u0949\u0932 \u0939\u0948`
        )
      );
    }, timeoutMs);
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
            expires_at: new Date(Date.now() + 9e4).toISOString()
          })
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
          } catch {
          }
        }, 450);
      } catch {
      }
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
              config: { broadcast: { ack: false, self: false }, presence: { enabled: false }, private: false }
            },
            ref: "1",
            join_ref: "1"
          })
        );
      };
      ws.onmessage = (ev) => {
        if (settled || typeof ev.data !== "string") return;
        let msg;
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
                payload: { id, ts, op, argsJson, sig }
              },
              ref: "2"
            })
          );
          return;
        }
        if (msg.event === "broadcast") {
          const outer = msg.payload;
          const evName = outer?.event;
          const p = outer?.payload;
          if (!p || p.id !== id) return;
          if (evName === "mab_ack") {
            acked = true;
            if (fallbackTimer !== void 0) clearTimeout(fallbackTimer);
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
async function executeOp(action, args = {}, confirmed = false) {
  if (!ALLOWED_OPS.includes(action)) {
    throw new HubError(400, "VALIDATION", `\u0905\u091C\u094D\u091E\u093E\u0924 \u092F\u093E \u0905\u0928\u0941\u092E\u0924 \u0928 \u0939\u094B\u0928\u0947 \u0935\u093E\u0932\u093E op: ${action}`);
  }
  const dev = await getDeviceRow();
  const level = OP_LEVELS[action] ?? 2;
  if (level >= 3 && !confirmed) {
    const reason = L3_REASONS[action] || `\u0938\u0902\u0935\u0947\u0926\u0928\u0936\u0940\u0932 \u0915\u094D\u0930\u093F\u092F\u093E (${action})`;
    const { confId, expiresInMs } = await createConfirmation(action, args, "L3", reason);
    throw new HubError(
      403,
      "CONFIRMATION_REQUIRED",
      `\u0905\u0928\u0941\u092E\u0924\u093F \u0906\u0935\u0936\u094D\u092F\u0915: ${reason} \u2014 \u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0938\u0947 \u0938\u094D\u092A\u0937\u094D\u091F \u0905\u0928\u0941\u092E\u0924\u093F \u0932\u0947\u0915\u0930 mab_confirm (confId: ${confId}) \u091A\u0932\u093E\u090F\u0901`,
      { confId, category: "L3", action, args, reason, expiresInMs }
    );
  }
  const controlOps = /* @__PURE__ */ new Set(["bridge-status", "bridge-resume", "bridge-pause", "bridge-reconnect", "bridge-restart", "self-update", "ping"]);
  if (dev?.desired_state === "paused" && !controlOps.has(action)) {
    throw new HubError(
      503,
      "BRIDGE_PAUSED",
      "MAB Bridge \u0905\u092D\u0940 \u0935\u093F\u0930\u093E\u092E (Paused) \u092E\u094B\u0921 \u092E\u0947\u0902 \u0939\u0948 \u2014 \u091A\u093E\u0932\u0942 \u0915\u0930\u0928\u0947 \u0915\u0947 \u0932\u093F\u090F \u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0915\u0940 \u0905\u0928\u0941\u092E\u0924\u093F \u0932\u0947\u0915\u0930 mab_bridge_resume \u091A\u0932\u093E\u090F\u0901"
    );
  }
  if (!confirmed && level >= 1 && !controlOps.has(action)) {
    const sens = matchSensitive(dev?.foreground_app, action);
    if (sens) {
      const { confId, expiresInMs } = await createConfirmation(action, args, sens.category, sens.reason);
      throw new HubError(
        403,
        "CONFIRMATION_REQUIRED",
        `\u0938\u0902\u0935\u0947\u0926\u0928\u0936\u0940\u0932 \u0910\u092A \u0938\u0941\u0930\u0915\u094D\u0937\u093E: ${sens.reason} \u2014 \u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0938\u0947 \u0905\u0928\u0941\u092E\u0924\u093F \u0932\u0947\u0915\u0930 mab_confirm (confId: ${confId}) \u091A\u0932\u093E\u090F\u0901`,
        { confId, category: sens.category, foreground: dev?.foreground_app, action, reason: sens.reason, expiresInMs }
      );
    }
  }
  if (action === "bridge-pause") {
    const nextSeq = Number(dev?.desired_seq || 0) + 1;
    await updateDeviceRow({ desired_state: "paused", desired_seq: nextSeq, status: "paused" });
    try {
      const res = await dispatchToPhone("bridge-pause", args, 6e3);
      return { paused: true, liveAck: true, ...res };
    } catch {
      return { paused: true, liveAck: false, note: "\u0935\u093F\u0930\u093E\u092E \u0905\u0935\u0938\u094D\u0925\u093E \u0915\u094D\u0932\u093E\u0909\u0921 \u092E\u0947\u0902 \u0938\u0939\u0947\u091C \u0926\u0940 \u0917\u0908 \u2014 \u092B\u094B\u0928 \u0905\u0917\u0932\u0947 \u0938\u093F\u0902\u0915 \u092A\u0930 \u0938\u094D\u0935\u0924\u0903 \u0930\u0941\u0915 \u091C\u093E\u090F\u0917\u093E" };
    }
  }
  if (action === "bridge-resume") {
    const nextSeq = Number(dev?.desired_seq || 0) + 1;
    await updateDeviceRow({ desired_state: "running", desired_seq: nextSeq, status: "online" });
    try {
      const res = await dispatchToPhone("bridge-resume", { clearPanic: true, ...args }, 8e3);
      return { resumed: true, liveAck: true, ...res };
    } catch {
      return { resumed: true, liveAck: false, note: "\u0938\u0915\u094D\u0930\u093F\u092F \u0905\u0935\u0938\u094D\u0925\u093E \u0915\u094D\u0932\u093E\u0909\u0921 \u092E\u0947\u0902 \u0938\u0939\u0947\u091C \u0926\u0940 \u0917\u0908 \u2014 \u092B\u094B\u0928 \u0938\u093F\u0902\u0915 \u0939\u094B\u0924\u0947 \u0939\u0940 \u0924\u0941\u0930\u0902\u0924 \u091C\u0941\u0921\u093C \u091C\u093E\u090F\u0917\u093E" };
    }
  }
  if (action === "bridge-restart" || action === "bridge-reconnect") {
    const stateVal = action === "bridge-restart" ? "restart_service" : "reconnect";
    const nextSeq = Number(dev?.desired_seq || 0) + 1;
    await updateDeviceRow({ desired_state: stateVal, desired_seq: nextSeq });
    try {
      const res = await dispatchToPhone(action, args, 8e3);
      await updateDeviceRow({ desired_state: "running" });
      return { triggered: true, action, liveAck: true, ...res };
    } catch {
      return { triggered: true, action, liveAck: false, note: `${action} \u0906\u0926\u0947\u0936 \u0915\u0924\u093E\u0930\u092C\u0926\u094D\u0927 \u0915\u0930 \u0926\u093F\u092F\u093E \u0917\u092F\u093E \u0939\u0948 \u2014 \u092B\u094B\u0928 \u0938\u093F\u0902\u0915 \u092A\u0930 \u0924\u0941\u0930\u0902\u0924 \u0928\u093F\u0937\u094D\u092A\u093E\u0926\u093F\u0924 \u0915\u0930\u0947\u0917\u093E` };
    }
  }
  if (action === "self-update") {
    const updateArgs = {
      url: args.url || DEFAULT_APK_URL,
      sha256: args.sha256 || ""
    };
    await updateDeviceRow({ status: "updating" });
    return await dispatchToPhone("install-apk", updateArgs, 45e3);
  }
  const timeoutMs = action === "install-apk" ? 45e3 : action === "screenshot" ? 2e4 : action === "wait-for-text" ? 32e3 : 15e3;
  if (action === "screenshot-latest") {
    const cached = await getLatestScreenshot();
    if (!cached || !cached.data) {
      throw new HubError(404, "NO_CACHE", "\u0915\u094D\u0932\u093E\u0909\u0921 \u0915\u0948\u0936 \u092E\u0947\u0902 \u0915\u094B\u0908 \u0938\u094D\u0915\u094D\u0930\u0940\u0928\u0936\u0949\u091F \u0928\u0939\u0940\u0902 \u0939\u0948 \u2014 \u092A\u0939\u0932\u0947 screenshot \u092F\u093E screen-push \u091A\u0932\u093E\u090F\u0901");
    }
    return { base64: cached.data, width: cached.width, height: cached.height, via: cached.via, cachedAt: cached.created_at };
  }
  if (action === "screenshot-push") {
    const b64 = String(args.base64 || "");
    if (!b64) throw new HubError(400, "VALIDATION", "base64 \u0906\u0935\u0936\u094D\u092F\u0915 \u0939\u0948");
    await saveScreenshot(b64, Number(args.width || 0), Number(args.height || 0), String(args.via || "a11y"));
    return { pushed: true, width: args.width, height: args.height };
  }
  if (action === "screen-fingerprint") {
    const scr = await executeOp("screen", { maxNodes: 300 });
    const nodes = scr.nodes || [];
    let hash = 2166136261 >>> 0;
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
      height: scr.height
    };
  }
  if (action === "screen-diff") {
    const scr = await executeOp("screen", { maxNodes: 300 });
    const nodes = scr.nodes || [];
    const devKey = "default";
    const prev = lastScreenByDev.get(devKey) || /* @__PURE__ */ new Map();
    const cur = /* @__PURE__ */ new Map();
    const added = [];
    const changed = [];
    for (const n of nodes) {
      const key = `${String(n.text || "")}|${String(n.id || "")}|${String(n.class || "")}`;
      cur.set(key, n);
      const p = prev.get(key);
      if (!p) added.push(n);
      else if (String(p.bounds || "") !== String(n.bounds || "") || String(p.text || "") !== String(n.text || ""))
        changed.push(n);
    }
    const removed = [];
    for (const [k, v] of prev) if (!cur.has(k)) removed.push(v);
    lastScreenByDev.set(devKey, cur);
    return {
      added: added.length,
      removed: removed.length,
      changed: changed.length,
      addedEls: added.slice(0, 20),
      changedEls: changed.slice(0, 20),
      removedNames: removed.slice(0, 20).map((r) => String(r.text || r.id || "")).filter(Boolean),
      nodes: nodes.length
    };
  }
  const data = await dispatchToPhone(action, args, timeoutMs);
  if (typeof data?.foreground === "string" && data.foreground) {
    updateDeviceRow({ foreground_app: data.foreground, last_seen_at: (/* @__PURE__ */ new Date()).toISOString() }).catch(() => {
    });
  }
  return data;
}
function centerOfBounds(bounds) {
  const nums = bounds.match(/\d+/g)?.map(Number);
  if (!nums || nums.length < 4) return null;
  return { x: Math.round((nums[0] + nums[2]) / 2), y: Math.round((nums[1] + nums[3]) / 2) };
}
async function handleFindTap(args) {
  const text = args.text ? String(args.text) : "";
  const desc = args.desc ? String(args.desc) : "";
  const id = args.id ? String(args.id) : "";
  if (!text && !desc && !id) throw new HubError(400, "VALIDATION", "find-tap \u0915\u0947 \u0932\u093F\u090F text, desc \u092F\u093E id \u092E\u0947\u0902 \u0938\u0947 \u090F\u0915 \u0906\u0935\u0936\u094D\u092F\u0915 \u0939\u0948");
  const found = await executeOp("find", { text: text || void 0, desc: desc || void 0, id: id || void 0, maxResults: 20 });
  const matches = found.matches || [];
  if (!matches.length) {
    return { found: false, hint: "\u0924\u0924\u094D\u0935 \u0928\u0939\u0940\u0902 \u092E\u093F\u0932\u093E \u2014 mab_screen \u092F\u093E mab_scroll_to_text \u0915\u093E \u0909\u092A\u092F\u094B\u0917 \u0915\u0930\u0947\u0902" };
  }
  const idx = Math.min(Number(args.index || 0), matches.length - 1);
  const node = matches[idx];
  const center = centerOfBounds(String(node.bounds || ""));
  if (!center) return { found: false, hint: "\u0924\u0924\u094D\u0935 \u0915\u0947 \u0928\u093F\u0930\u094D\u0926\u0947\u0936\u093E\u0902\u0915 \u0905\u092E\u093E\u0928\u094D\u092F \u0939\u0948\u0902" };
  const tapRes = await executeOp("tap", center);
  return {
    found: true,
    matches: matches.length,
    tappedIndex: idx,
    label: String(node.text || node.desc || node.id || "").slice(0, 80),
    bounds: node.bounds,
    ...center,
    ...tapRes
  };
}
async function handleAct(args) {
  const action = String(args.action || "tap");
  const text = args.text ? String(args.text) : "";
  const desc = args.desc ? String(args.desc) : "";
  const id = args.id ? String(args.id) : "";
  const actionText = args.actionText ? String(args.actionText) : "";
  const sel = { text: text || void 0, desc: desc || void 0, id: id || void 0 };
  const hasSel = !!(text || desc || id);
  const hasCoords = typeof args.x === "number" && typeof args.y === "number";
  let pre;
  const dur = Number(args.durationMs || 600);
  if (action === "input" || action === "type") {
    if (!actionText) throw new HubError(400, "VALIDATION", "input action \u0915\u0947 \u0932\u093F\u090F actionText \u0906\u0935\u0936\u094D\u092F\u0915 \u0939\u0948");
    if (hasSel) await executeOp("tap-element", sel);
    pre = await executeOp("type", { text: actionText, mode: String(args.mode || "replace") });
  } else if (action === "long-press") {
    pre = hasSel ? await executeOp("long-press-element", { ...sel, durationMs: dur }) : await executeOp("long-press", { x: Number(args.x), y: Number(args.y), durationMs: dur });
  } else if (action === "double-tap") {
    pre = hasSel ? await executeOp("double-tap-element", sel) : await executeOp("double-tap", { x: Number(args.x), y: Number(args.y) });
  } else if (action === "swipe") {
    pre = hasSel ? await executeOp("swipe-element", { ...sel, x2: Number(args.x2), y2: Number(args.y2), durationMs: dur }) : await executeOp("swipe", { x1: Number(args.x1), y1: Number(args.y1), x2: Number(args.x2), y2: Number(args.y2), durationMs: dur });
  } else if (action === "toggle") {
    pre = await executeOp("toggle", { ...sel, to: args.to ? String(args.to) : void 0 });
  } else if (action === "copy") {
    pre = await executeOp("copy-element-text", sel);
  } else if (action === "scroll-to") {
    pre = await executeOp("scroll-to-element", { ...sel, direction: String(args.direction || "down"), maxScrolls: Number(args.maxScrolls || 20) });
  } else if (action === "scroll") {
    pre = await executeOp("scroll", { direction: String(args.direction || "down") });
  } else if (action === "paste") {
    if (!actionText) throw new HubError(400, "VALIDATION", "paste action \u0915\u0947 \u0932\u093F\u090F actionText \u0906\u0935\u0936\u094D\u092F\u0915 \u0939\u0948");
    pre = await executeOp("paste", { text: actionText });
  } else {
    pre = hasSel ? await executeOp("tap-element", sel) : await executeOp("tap", { x: Number(args.x), y: Number(args.y) });
  }
  await executeOp("settle", { maxWaitMs: Number(args.settleMs || 2500) });
  const out = { action, ok: true, ...pre };
  if (args.verify !== false) {
    const [sum, shot] = await Promise.all([
      executeOp("screen-summary", { maxNodes: 120 }).catch(() => null),
      executeOp("screenshot", { maxWidth: 480, quality: 50 }).catch(() => null)
    ]);
    out.verify = {
      summary: sum,
      screenshot: shot && shot.base64 ? { width: shot.width, height: shot.height, bytes: String(shot.base64).length, base64: shot.base64 } : null
    };
  }
  return out;
}
async function handleWaitFor(args) {
  const timeoutMs = Number(args.timeoutMs || 8e3);
  const pollMs = Number(args.pollMs || 250);
  const cond = String(args.condition || "text");
  const start = Date.now();
  let lastFp = "";
  while (Date.now() - start < timeoutMs) {
    try {
      if (cond === "text" && args.text) {
        const f = await executeOp("find", { text: String(args.text), maxResults: 1 });
        if (f.matches?.length)
          return { ok: true, condition: "text", waitedMs: Date.now() - start, matches: f.matches.length };
      } else if (cond === "element" && (args.text || args.desc || args.id)) {
        const f = await executeOp("find", { text: args.text ? String(args.text) : void 0, desc: args.desc ? String(args.desc) : void 0, id: args.id ? String(args.id) : void 0, maxResults: 1 });
        if (f.matches?.length)
          return { ok: true, condition: "element", waitedMs: Date.now() - start };
      } else if (cond === "clear" && args.text) {
        const f = await executeOp("find", { text: String(args.text), maxResults: 1 });
        if (!f.matches?.length)
          return { ok: true, condition: "clear", waitedMs: Date.now() - start };
      } else if (cond === "change" || cond === "screen") {
        const s = await executeOp("screen-summary", { maxNodes: 60 });
        const fp = String(s?.fingerprint || "");
        if (fp && fp !== lastFp)
          return { ok: true, condition: "change", waitedMs: Date.now() - start, from: lastFp, to: fp };
        if (fp) lastFp = fp;
      } else {
        return { ok: false, error: `unknown condition: ${cond}` };
      }
    } catch {
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  return { ok: false, condition: cond, waitedMs: Date.now() - start, timedOut: true };
}
async function handleNavigate(args) {
  const app = String(args.app || "");
  if (!app) throw new HubError(400, "VALIDATION", "navigate \u0915\u0947 \u0932\u093F\u090F app \u0928\u093E\u092E/package \u0906\u0935\u0936\u094D\u092F\u0915 \u0939\u0948");
  let pkg = app;
  if (!app.includes(".")) {
    const apps = await executeOp("apps-list", {});
    const list = apps?.apps || apps || [];
    const q = app.toLowerCase();
    const hit = list.find((a) => String(a.name || "").toLowerCase().includes(q) || String(a.package || "").toLowerCase().includes(q));
    if (hit) pkg = String(hit.package || app);
  }
  await executeOp("open-app", { app: pkg });
  await executeOp("settle", { maxWaitMs: 4e3 });
  const sum = await executeOp("screen-summary", { maxNodes: 100 }).catch(() => null);
  return { app: pkg, opened: true, summary: sum };
}
async function handleStatus() {
  const [ping, battery, specs, summary] = await Promise.all([
    executeOp("ping", {}).catch(() => ({ ok: false })),
    executeOp("battery", {}).catch(() => null),
    executeOp("device-specs", {}).catch(() => null),
    executeOp("screen-summary", { maxNodes: 40 }).catch(() => null)
  ]);
  return {
    connected: ping?.ok === true,
    battery,
    device: specs,
    foreground: summary?.foreground || null,
    ready: ping?.ok === true
  };
}
async function handleFindBest(args) {
  const text = args.text ? String(args.text) : "";
  const desc = args.desc ? String(args.desc) : "";
  const id = args.id ? String(args.id) : "";
  if (!text && !desc && !id) throw new HubError(400, "VALIDATION", "find-best \u0915\u0947 \u0932\u093F\u090F text, desc \u092F\u093E id \u0906\u0935\u0936\u094D\u092F\u0915 \u0939\u0948");
  const f = await executeOp("find", {
    text: text || void 0,
    desc: desc || void 0,
    id: id || void 0,
    exact: !!args.exact,
    maxResults: Number(args.maxResults || 30)
  });
  const matches = f.matches || [];
  const ranked = matches.map((m) => ({
    label: String(m.text || m.desc || m.id || "").slice(0, 80),
    bounds: m.bounds,
    ref: m.ref,
    clickable: !!m.clickable,
    editable: !!m.editable,
    class: m.class,
    x: m.x,
    y: m.y
  }));
  ranked.sort((a, b) => Number(b.clickable) - Number(a.clickable));
  ranked.forEach((r, i) => {
    r.index = i;
  });
  return { count: ranked.length, matches: ranked };
}
async function handleMacroSave(args) {
  await ensureMacroBucket();
  const name = String(args.name || "").trim();
  if (!name) throw new HubError(400, "VALIDATION", "macro name \u0906\u0935\u0936\u094D\u092F\u0915 \u0939\u0948");
  const steps = args.steps;
  if (!Array.isArray(steps) || steps.length < 1)
    throw new HubError(400, "VALIDATION", "steps array \u0906\u0935\u0936\u094D\u092F\u0915 \u0939\u0948 (1+ items)");
  const body = JSON.stringify({ name, steps, updated_at: (/* @__PURE__ */ new Date()).toISOString() });
  const r = await storageOp(`${MACRO_BUCKET}/${MACRO_PREFIX}${encodeURIComponent(name)}.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-upsert": "true" },
    body
  });
  if (!r.ok && r.status !== 409) throw new HubError(500, "STORAGE", `macro save failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
  const list = await macroManifest();
  const upd = (/* @__PURE__ */ new Date()).toISOString();
  const filtered = list.filter((m) => m.name !== name);
  filtered.push({ name, updated_at: upd });
  await writeManifest(filtered);
  return { saved: true, name, steps: steps.length };
}
async function macroManifest() {
  const r = await storageOp(`${MACRO_BUCKET}/index.json`);
  if (r.status === 400 || r.status === 404) return [];
  if (!r.ok) throw new HubError(500, "STORAGE", `manifest load failed: ${r.status}`);
  const m = await r.json().catch(() => ({}));
  return Array.isArray(m?.macros) ? m.macros : [];
}
async function writeManifest(list) {
  await storageOp(`${MACRO_BUCKET}/index.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-upsert": "true" },
    body: JSON.stringify({ macros: list })
  });
}
async function handleMacroList() {
  await ensureMacroBucket();
  const macros = await macroManifest();
  return { macros, count: macros.length };
}
async function handleMacroDelete(args) {
  await ensureMacroBucket();
  const name = String(args.name || "").trim();
  if (!name) throw new HubError(400, "VALIDATION", "macro name \u0906\u0935\u0936\u094D\u092F\u0915 \u0939\u0948");
  const r = await storageOp(`${MACRO_BUCKET}/${MACRO_PREFIX}${encodeURIComponent(name)}.json`, { method: "DELETE" });
  if (!r.ok && r.status !== 404) throw new HubError(500, "STORAGE", `macro delete failed: ${r.status}`);
  const list = await macroManifest();
  await writeManifest(list.filter((m) => m.name !== name));
  return { deleted: true, name };
}
async function handleMacroPlay(args) {
  await ensureMacroBucket();
  const name = String(args.name || "").trim();
  if (!name) throw new HubError(400, "VALIDATION", "macro name \u0906\u0935\u0936\u094D\u092F\u0915 \u0939\u0948");
  const r = await storageOp(`${MACRO_BUCKET}/${MACRO_PREFIX}${encodeURIComponent(name)}.json`);
  if (r.status === 404) throw new HubError(404, "NOT_FOUND", `macro "${name}" \u0928\u0939\u0940\u0902 \u092E\u093F\u0932\u093E`);
  if (!r.ok) throw new HubError(500, "STORAGE", `macro load failed: ${r.status}`);
  const row = await r.json().catch(() => null);
  const steps = row?.steps || [];
  const results = [];
  for (const st of steps) {
    try {
      const data = await executeOp(st.op, st.args || {});
      results.push({ op: st.op, ok: true, data });
    } catch (e) {
      const he = e instanceof HubError ? e : new HubError(500, "ERROR", String(e?.message || e));
      results.push({ op: st.op, ok: false, error: { code: he.code, message: he.message } });
      if (args.continueOnError !== true) break;
    }
  }
  return { macro: name, executed: results.length, results };
}
async function handleMultiAction(args) {
  const steps = args.steps;
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 10) {
    throw new HubError(400, "VALIDATION", "steps \u092E\u0947\u0902 1 \u0938\u0947 10 \u0915\u094D\u0930\u093F\u092F\u093E\u090F\u0901 \u0939\u094B\u0928\u0940 \u091A\u093E\u0939\u093F\u090F");
  }
  const results = [];
  for (const st of steps) {
    try {
      const data = await executeOp(st.op, st.args || {});
      results.push({ op: st.op, ok: true, data });
    } catch (e) {
      const he = e instanceof HubError ? e : new HubError(500, "ERROR", String(e?.message || e));
      results.push({ op: st.op, ok: false, error: { code: he.code, message: he.message, ...he.data ? { data: he.data } : {} } });
      if (!args.continueOnError) break;
    }
  }
  return { executed: results.length, results };
}
async function handleScript(args) {
  const steps = args.steps;
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 50) {
    throw new HubError(400, "VALIDATION", "script steps \u092E\u0947\u0902 1 \u0938\u0947 50 \u0915\u094D\u0930\u093F\u092F\u0924\u0947\u0902 \u0939\u094B\u0928\u0940 \u091A\u093E\u0939\u093F\u090F");
  }
  const vars = { ...args.vars || {} };
  const results = [];
  async function runSteps(list, depth) {
    if (depth > 6) throw new HubError(400, "VALIDATION", "loops \u0915\u094B 6 \u0938\u0947 \u0905\u0927\u093F\u0915 levels \u092A\u0930 \u091A\u0922\u093C\u093E\u092F\u093E \u0928\u0939\u0940\u0902 \u091C\u093E \u0938\u0915\u0924\u093E");
    let executed2 = 0;
    let failed = false;
    for (let i = 0; i < list.length; i++) {
      const st = list[i];
      const label = st.label ? String(st.label) : `step${i + 1}`;
      try {
        if (st.repeat) {
          const count = Number(st.repeat) > 0 ? Number(st.repeat) : 1;
          const block = st.do || [];
          for (let r = 0; r < count; r++) {
            const sub = await runSteps(block, depth + 1);
            executed2 += sub.executed;
            if (sub.failed && st.onError !== "continue") {
              failed = true;
              break;
            }
          }
          results.push({ step: label, type: "repeat", ok: !failed, iterations: count });
          if (failed && st.onError !== "continue") break;
          continue;
        }
        if (st.set) {
          const name = String(st.set);
          vars[name] = st.value ?? "";
          results.push({ step: label, type: "set", ok: true, var: name, value: vars[name] });
          executed2++;
          continue;
        }
        const expect = st.expect;
        if (expect) {
          const f = await executeOp("find", {
            text: expect.text ?? void 0,
            desc: expect.desc ?? void 0,
            maxResults: 1
          });
          const found = (f.matches || []).length > 0;
          results.push({ step: label, type: "expect", ok: found, expected: expect });
          executed2++;
          if (!found && st.onMissing === "stop") {
            failed = true;
            break;
          }
          if (!found) continue;
        }
        const wait = st.wait;
        if (wait) {
          const found = await executeOp("wait-for-text", {
            text: wait.text ?? void 0,
            desc: wait.desc ?? void 0,
            timeoutMs: wait.timeoutMs ?? 8e3
          });
          results.push({ step: label, type: "wait", ok: found.found === true });
          executed2++;
          if (found.found !== true && st.onMissing === "stop") {
            failed = true;
            break;
          }
          continue;
        }
        const cond = st.if;
        if (cond) {
          const f = await executeOp("find", {
            text: cond.text ?? void 0,
            desc: cond.desc ?? void 0,
            maxResults: 1
          });
          const found = (f.matches || []).length > 0;
          if (!found) {
            results.push({ step: label, type: "condition", ok: false, skipped: true });
            executed2++;
            continue;
          }
        }
        const rawArgs = st.args || {};
        const resolvedArgs = {};
        for (const k of Object.keys(rawArgs)) {
          resolvedArgs[k] = substituteVars(rawArgs[k], vars);
        }
        const data = await executeOp(String(st.op), resolvedArgs);
        results.push({ step: label, op: st.op, ok: true, data });
        executed2++;
      } catch (e) {
        const he = e instanceof HubError ? e : new HubError(500, "ERROR", String(e?.message || e));
        results.push({
          step: label,
          op: st.op,
          ok: false,
          error: { code: he.code, message: he.message, ...he.data ? { data: he.data } : {} }
        });
        executed2++;
        if (st.onError !== "continue") {
          failed = true;
          break;
        }
      }
    }
    return { executed: executed2, failed };
  }
  function substituteVars(val, vars2) {
    if (typeof val === "string") {
      return val.replace(/\$\{([^}]+)\}/g, (_, k) => String(vars2[k] ?? ""));
    }
    return val;
  }
  const { executed } = await runSteps(steps, 0);
  return { executed, results, vars };
}
async function memoryOp(mode, args) {
  if (mode === "write") {
    const type = String(args.type || "note");
    const key = String(args.key || "");
    if (!key) throw new HubError(400, "VALIDATION", "key \u0906\u0935\u0936\u094D\u092F\u0915 \u0939\u0948");
    const id = `${type}:${key}`;
    const r2 = await dbRest("mab_memory?on_conflict=type,key", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify({
        id,
        type,
        key,
        value: args.value ?? "",
        tags: Array.isArray(args.tags) ? args.tags : [],
        updated_at: (/* @__PURE__ */ new Date()).toISOString()
      })
    });
    return { saved: r2.ok, id };
  }
  if (mode === "search") {
    const q = args.q ? String(args.q).toLowerCase() : "";
    const typeFilter = args.type ? `&type=eq.${encodeURIComponent(String(args.type))}` : "";
    const limit = Math.min(Number(args.limit || 25), 100);
    const r2 = await dbRest(`mab_memory?select=*${typeFilter}&order=updated_at.desc&limit=${limit}`);
    const rows2 = r2.ok ? await r2.json() : [];
    const filtered = q ? rows2.filter((x) => JSON.stringify(x).toLowerCase().includes(q)) : rows2;
    return { count: filtered.length, items: filtered };
  }
  if (mode === "forget") {
    const id = args.id ? String(args.id) : `${args.type || "note"}:${args.key || ""}`;
    await dbRest(`mab_memory?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
    return { deleted: true, id };
  }
  const r = await dbRest("mab_memory?select=type");
  const rows = r.ok ? await r.json() : [];
  const byType = {};
  for (const row of rows) byType[row.type] = (byType[row.type] || 0) + 1;
  return { total: rows.length, byType };
}
const MCP_TOOLS = [
  { name: "mab_status", description: "\u0915\u094D\u0932\u093E\u0909\u0921 \u0930\u093F\u0932\u0947, \u092B\u094B\u0928 \u0915\u0928\u0947\u0915\u094D\u0936\u0928, \u0938\u0902\u0938\u094D\u0915\u0930\u0923, \u092C\u0948\u091F\u0930\u0940, \u0905\u0928\u0941\u092E\u0924\u093F\u092F\u094B\u0902 \u0935 \u0935\u093F\u0930\u093E\u092E \u0905\u0935\u0938\u094D\u0925\u093E \u0915\u0940 \u092A\u0942\u0930\u0940 \u0938\u094D\u0925\u093F\u0924\u093F \u0926\u0947\u0916\u0947\u0902\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_screen", description: "\u0935\u0930\u094D\u0924\u092E\u093E\u0928 \u0938\u094D\u0915\u094D\u0930\u0940\u0928 \u0915\u0947 UI \u0924\u0924\u094D\u0935 (\u091F\u0947\u0915\u094D\u0938\u094D\u091F, bounds, id, clickable) \u092A\u0922\u093C\u0947\u0902\u0964", inputSchema: { type: "object", properties: { maxNodes: { type: "number" } } } },
  { name: "mab_screen_fingerprint", description: "UI fingerprint (hash) \u0932\u0947\u0902 \u2014 cheap change-detection token. Poll \u0915\u0930\u0947\u0902 \u0111\u1EC3 \u091C\u093E\u0928\u0947\u0902 \u0915\u093F \u0938\u094D\u0915\u094D\u0930\u0940\u0928 \u092C\u0926\u0932\u093E \u092F\u093E \u0928\u0939\u0940\u0902 (full screen read \u0938\u0947 \u0938\u094C \u0917\u0941\u0928\u093E \u0915\u092E cost)\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_screen_diff", description: "\u0938\u094D\u0915\u094D\u0930\u0940\u0928-\u0921\u093F\u092B\u093C\u094D\u092B\u093C \u2014 \u092A\u093F\u091B\u0932\u0947 \u0938\u094D\u0915\u094D\u0930\u0940\u0928 \u0938\u0947 compare \u0915\u0930\u0947\u0902 \u0914\u0930 \u0915\u0947\u0935\u0932 changed/added/removed elements return \u0915\u0930\u0947\u0902 (full re-read \u0915\u0947 \u092C\u091C\u093E\u092F diff-based observation)\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_screen_summary", description: "Compact screen state \u2014 fingerprint, foreground, node count, top clickable elements\u0964 Full tree \u0915\u0947 \u092C\u091C\u093E\u092F quick overview (cheapest state read)\u0964", inputSchema: { type: "object", properties: { maxNodes: { type: "number" } } } },
  { name: "mab_ui_tree", description: "Nested UI tree (hierarchy: containers/lists/buttons) \u2014 agent \u0915\u094B screen layout plan \u0915\u0947 \u0932\u093F\u090F structured view\u0964", inputSchema: { type: "object", properties: { maxNodes: { type: "number" }, maxDepth: { type: "number" } } } },
  { name: "mab_screenshot", description: "\u0935\u0930\u094D\u0924\u092E\u093E\u0928 \u0938\u094D\u0915\u094D\u0930\u0940\u0928 \u0915\u093E JPEG \u0938\u094D\u0915\u094D\u0930\u0940\u0928\u0936\u0949\u091F \u0932\u0947\u0902 (\u092C\u093F\u0928\u093E \u092A\u0949\u092A\u0905\u092A Accessibility \u092F\u093E MediaProjection \u0926\u094D\u0935\u093E\u0930\u093E)\u0964", inputSchema: { type: "object", properties: { maxWidth: { type: "number" }, quality: { type: "number" } } } },
  { name: "mab_ocr", description: "\u0938\u094D\u0915\u094D\u0930\u0940\u0928 \u0938\u0947 \u091F\u0947\u0915\u094D\u0938\u094D\u091F \u0928\u093F\u0915\u093E\u0932\u0947\u0902 (on-device OCR, ML Kit) \u2014 non-accessibility/canvas apps \u0915\u0947 \u0932\u093F\u090F vision fallback\u0964", inputSchema: { type: "object", properties: { maxWidth: { type: "number" } } } },
  { name: "mab_vision", description: "Unified vision state \u2014 screenshot + OCR + screen summary \u090F\u0915 \u0939\u0940 call \u092E\u0947\u0902 (agent vision path, single round-trip)\u0964", inputSchema: { type: "object", properties: { maxWidth: { type: "number" } } } },
  { name: "mab_tap", description: "\u0938\u094D\u0915\u094D\u0930\u0940\u0928 \u092A\u0930 (x,y) \u092A\u0930 \u091F\u0948\u092A \u0915\u0930\u0947\u0902\u0964", inputSchema: { type: "object", required: ["x", "y"], properties: { x: { type: "number" }, y: { type: "number" } } } },
  { name: "mab_tap_ref", description: "element \u0915\u094B find se lewa hua stable ref \u092A\u0930 \u091F\u0948\u092A \u0915\u0930\u0947\u0902 \u2014 UI \u092C\u0926\u0932\u0928\u0947 \u092A\u0930 \u092D\u0940 accurate re-resolve (coordinates stale \u0939\u094B\u0928\u0947 \u0938\u0947 \u092C\u091A\u093E\u0924\u093E \u0939\u0948)\u0964", inputSchema: { type: "object", required: ["ref"], properties: { ref: { type: "string" } } } },
  { name: "mab_double_tap", description: "\u0938\u094D\u0915\u094D\u0930\u0940\u0928 \u092A\u0930 (x,y) \u092A\u0930 \u0921\u092C\u0932-\u091F\u0948\u092A \u0915\u0930\u0947\u0902\u0964", inputSchema: { type: "object", required: ["x", "y"], properties: { x: { type: "number" }, y: { type: "number" } } } },
  { name: "mab_long_press", description: "(x,y) \u092A\u0930 \u0932\u0902\u092C\u093E \u0926\u092C\u093E\u0935 (durationMs \u0921\u093F\u092B\u093C\u0949\u0932\u094D\u091F 600)\u0964", inputSchema: { type: "object", required: ["x", "y"], properties: { x: { type: "number" }, y: { type: "number" }, durationMs: { type: "number" } } } },
  { name: "mab_swipe", description: "(x1,y1) \u0938\u0947 (x2,y2) \u0924\u0915 \u0938\u094D\u0935\u093E\u0907\u092A \u0915\u0930\u0947\u0902\u0964", inputSchema: { type: "object", required: ["x1", "y1", "x2", "y2"], properties: { x1: { type: "number" }, y1: { type: "number" }, x2: { type: "number" }, y2: { type: "number" }, durationMs: { type: "number" } } } },
  { name: "mab_drag", description: "(x1,y1) \u0938\u0947 (x2,y2) \u0924\u0915 \u0921\u094D\u0930\u0948\u0917 \u0915\u0930\u0947\u0902\u0964", inputSchema: { type: "object", required: ["x1", "y1", "x2", "y2"], properties: { x1: { type: "number" }, y1: { type: "number" }, x2: { type: "number" }, y2: { type: "number" }, durationMs: { type: "number" } } } },
  { name: "mab_zoom", description: "Two-finger pinch zoom (direction: in|out) \u2014 maps/photos/web \u092A\u0930\u0964", inputSchema: { type: "object", properties: { direction: { type: "string", enum: ["in", "out"] }, x: { type: "number" }, y: { type: "number" } } } },
  { name: "mab_type", description: "\u092B\u093C\u094B\u0915\u0938 \u0915\u093F\u090F \u0917\u090F \u0907\u0928\u092A\u0941\u091F \u092B\u093C\u0940\u0932\u094D\u0921 \u092E\u0947\u0902 \u091F\u0947\u0915\u094D\u0938\u094D\u091F \u0932\u093F\u0916\u0947\u0902 (mode: replace|append, ACTION_SET_TEXT instant, max 5000 \u0905\u0915\u094D\u0937\u0930)\u0964", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" }, mode: { type: "string", enum: ["replace", "append"] } } } },
  { name: "mab_paste", description: "\u092B\u093C\u094B\u0915\u0938 \u0915\u093F\u090F \u0917\u090F \u0907\u0928\u092A\u0941\u091F \u092E\u0947\u0902 \u091F\u0947\u0915\u094D\u0938\u094D\u091F paste \u0915\u0930\u0947\u0902 (clipboard + ACTION_PASTE)\u0964", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" } } } },
  { name: "mab_select_all", description: "\u092B\u093C\u094B\u0915\u0938 \u0915\u093F\u090F \u0917\u090F \u0907\u0928\u092A\u0941\u091F \u092E\u0947\u0902 \u0938\u092D\u0940 \u091F\u0947\u0915\u094D\u0938\u094D\u091F select \u0915\u0930\u0947\u0902\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_toggle", description: "Switch/CheckBox \u0915\u094B toggle \u0915\u0930\u0947\u0902 (to: on|off optional)\u0964", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, to: { type: "string", enum: ["on", "off"] } } } },
  { name: "mab_dismiss_keyboard", description: "Soft keyboard \u092C\u0902\u0926 \u0915\u0930\u0947\u0902\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_scroll", description: "\u0938\u094D\u0915\u094D\u0930\u0940\u0928 \u0938\u094D\u0915\u094D\u0930\u0949\u0932 \u0915\u0930\u0947\u0902 (up|down|left|right)\u0964", inputSchema: { type: "object", required: ["direction"], properties: { direction: { type: "string", enum: ["up", "down", "left", "right"] } } } },
  { name: "mab_find", description: "UI \u0924\u0924\u094D\u0935 text/desc/id \u0938\u0947 \u0922\u0942\u0901\u0922\u0947\u0902 (\u0915\u0947\u0935\u0932 \u092A\u0920\u0928)\u0964", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, maxResults: { type: "number" } } } },
  { name: "mab_find_tap", description: "\u0924\u0924\u094D\u0935 \u0922\u0942\u0901\u0922\u0915\u0930 \u0909\u0938\u0915\u0947 \u0915\u0947\u0902\u0926\u094D\u0930 \u092A\u0930 \u0938\u0941\u0930\u0915\u094D\u0937\u093F\u0924 \u091F\u0948\u092A \u0915\u0930\u0947\u0902\u0964", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, index: { type: "number" } } } },
  { name: "mab_find_tap_fast", description: "Device-side find+tap \u2014 \u090F\u0915 \u0939\u0940 device call \u092E\u0947\u0902 (fastest path, single round-trip)\u0964", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" } } } },
  { name: "mab_smart_tap", description: "Smart tap \u2014 element find kar, off-screen ho to auto-scroll kar location kar, tap, settle, verify (long lists/feeds ke liye, zero manual scrolling)\u0964", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, direction: { type: "string", enum: ["up", "down"] }, maxScrolls: { type: "number" }, settleMs: { type: "number" } } } },
  { name: "mab_wait_for_element", description: "Device-side poll \u2014 \u0924\u0924\u094D\u0935 appear \u0939\u094B\u0928\u0947 \u0924\u0915 device \u092A\u0930 poll \u0915\u0930\u0947\u0902 (hub round-trips \u0915\u0947 \u092C\u093F\u0928\u093E, faster)\u0964", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, timeoutMs: { type: "number" } } } },
  { name: "mab_scroll_to_text", description: "\u0938\u094D\u0915\u094D\u0930\u0949\u0932 \u0915\u0930\u0924\u0947 \u0939\u0941\u090F text/desc \u0922\u0942\u0901\u0922\u0947\u0902\u0964", inputSchema: { type: "object", required: ["direction"], properties: { direction: { type: "string", enum: ["up", "down", "left", "right"] }, text: { type: "string" }, desc: { type: "string" }, maxScrolls: { type: "number" } } } },
  { name: "mab_wait_for_text", description: "\u0938\u094D\u0915\u094D\u0930\u0940\u0928 \u092A\u0930 text/desc \u0926\u093F\u0916\u0928\u0947 \u0924\u0915 \u092A\u094D\u0930\u0924\u0940\u0915\u094D\u0937\u093E \u0915\u0930\u0947\u0902\u0964", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, timeoutMs: { type: "number" } } } },
  { name: "mab_open_app", description: "\u092A\u0948\u0915\u0947\u091C \u0928\u093E\u092E \u0938\u0947 \u0910\u092A \u0916\u094B\u0932\u0947\u0902 (\u091C\u0948\u0938\u0947 com.android.settings)\u0964", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string" } } } },
  { name: "mab_open_url", description: "\u0915\u094B\u0908 \u092D\u0940 https:// \u092F\u093E deep-link URL \u0938\u0940\u0927\u0947 \u092B\u094B\u0928 \u092E\u0947\u0902 \u0916\u094B\u0932\u0947\u0902\u0964", inputSchema: { type: "object", required: ["url"], properties: { url: { type: "string" } } } },
  { name: "mab_back", description: "Back \u092C\u091F\u0928 \u0926\u092C\u093E\u090F\u0901\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_home", description: "Home \u092C\u091F\u0928 \u0926\u092C\u093E\u090F\u0901\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_recents", description: "Recent Apps \u0916\u094B\u0932\u0947\u0902\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_wake", description: "\u0938\u094D\u0915\u094D\u0930\u0940\u0928 \u091C\u0917\u093E\u090F\u0901 (Wake screen)\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_lock", description: "\u0938\u094D\u0915\u094D\u0930\u0940\u0928 \u0924\u0941\u0930\u0902\u0924 \u0932\u0949\u0915 \u0915\u0930\u0947\u0902\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_volume", description: "\u0935\u0949\u0932\u094D\u092F\u0942\u092E \u092A\u0922\u093C\u0947\u0902/\u092C\u0926\u0932\u0947\u0902 (action: get|set|up|down, stream: music|ring|alarm|call|notification, level: 0-100)\u0964", inputSchema: { type: "object", properties: { action: { type: "string" }, stream: { type: "string" }, level: { type: "number" } } } },
  { name: "mab_brightness", description: "\u0938\u094D\u0915\u094D\u0930\u0940\u0928 \u091A\u092E\u0915 \u092A\u0922\u093C\u0947\u0902/\u092C\u0926\u0932\u0947\u0902 (action: get|set, level: 0-100)\u0964", inputSchema: { type: "object", properties: { action: { type: "string" }, level: { type: "number" } } } },
  { name: "mab_battery", description: "\u092B\u094B\u0928 \u0915\u0940 \u092C\u0948\u091F\u0930\u0940 \u092A\u094D\u0930\u0924\u093F\u0936\u0924 \u0935 \u091A\u093E\u0930\u094D\u091C\u093F\u0902\u0917 \u0938\u094D\u0925\u093F\u0924\u093F \u092A\u0922\u093C\u0947\u0902\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_device_specs", description: "\u092B\u094B\u0928 \u0915\u0940 RAM, \u0938\u094D\u091F\u094B\u0930\u0947\u091C, \u0928\u0947\u091F\u0935\u0930\u094D\u0915, Android \u0938\u0902\u0938\u094D\u0915\u0930\u0923 \u0935 \u0938\u092D\u0940 \u0905\u0928\u0941\u092E\u0924\u093F\u092F\u094B\u0902 \u0915\u0940 \u0938\u094D\u0925\u093F\u0924\u093F \u092A\u0922\u093C\u0947\u0902\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_apps_list", description: "\u092B\u094B\u0928 \u092E\u0947\u0902 \u0907\u0902\u0938\u094D\u091F\u0949\u0932 \u0938\u092D\u0940 \u0932\u0949\u0928\u094D\u091A\u0930 \u0910\u092A\u094D\u0938 \u0915\u0940 \u0938\u0942\u091A\u0940 \u092A\u0922\u093C\u0947\u0902\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_app_info", description: "\u0915\u093F\u0938\u0940 \u092A\u0948\u0915\u0947\u091C \u0915\u0947 \u0907\u0902\u0938\u094D\u091F\u0949\u0932 \u0935 \u0938\u0902\u0938\u094D\u0915\u0930\u0923 \u0915\u0940 \u091C\u093E\u0928\u0915\u093E\u0930\u0940 \u092A\u0922\u093C\u0947\u0902\u0964", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string" } } } },
  { name: "mab_files_list", description: "MediaStore \u0938\u0947 \u092B\u093E\u0907\u0932 \u0938\u0942\u091A\u0940 \u092A\u0922\u093C\u0947\u0902 (kind: images|video|audio|docs)\u0964", inputSchema: { type: "object", properties: { kind: { type: "string" }, limit: { type: "number" } } } },
  { name: "mab_notifications", description: "\u0939\u093E\u0932 \u0915\u0940 \u0938\u0942\u091A\u0928\u093E\u090F\u0901 (Notifications) \u092A\u0922\u093C\u0947\u0902\u0964", inputSchema: { type: "object", properties: { limit: { type: "number" } } } },
  { name: "mab_clipboard_read", description: "\u0915\u094D\u0932\u093F\u092A\u092C\u094B\u0930\u094D\u0921 \u0938\u093E\u092E\u0917\u094D\u0930\u0940 \u092A\u0922\u093C\u0947\u0902\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_clipboard_write", description: "\u0915\u094D\u0932\u093F\u092A\u092C\u094B\u0930\u094D\u0921 \u092E\u0947\u0902 \u091F\u0947\u0915\u094D\u0938\u094D\u091F \u0932\u093F\u0916\u0947\u0902\u0964", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" } } } },
  { name: "mab_copy_element_text", description: "A11y tree \u0938\u0947 element t\xECm kar uske text \u0915\u094B clipboard \u092E\u0947\u0902 copy \u0915\u0930\u0947\u0902 (agent data extraction)\u0964", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" } } } },
  { name: "mab_multi_action", description: "\u090F\u0915 \u0939\u0940 \u0915\u0949\u0932 \u092E\u0947\u0902 1\u201310 \u0915\u094D\u0930\u092E\u092C\u0926\u094D\u0927 \u0915\u094D\u0930\u093F\u092F\u093E\u090F\u0901 \u091A\u0932\u093E\u090F\u0901\u0964", inputSchema: { type: "object", required: ["steps"], properties: { steps: { type: "array" }, continueOnError: { type: "boolean" } } } },
  { name: "mab_act", description: "Universal element-action primitive \u2014 tap/input/long-press/double-tap/swipe/toggle/copy/scroll-to/paste (element ya coords \u092A\u0930), settle, verification snapshot (summary + screenshot) \u090F\u0915\u094D\u0915 \u0939\u0940 round-trip \u092E\u0947\u0902\u0964", inputSchema: { type: "object", properties: { action: { type: "string", enum: ["tap", "input", "long-press", "double-tap", "swipe", "toggle", "copy", "scroll-to", "scroll", "paste"] }, text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, x: { type: "number" }, y: { type: "number" }, x1: { type: "number" }, y1: { type: "number" }, x2: { type: "number" }, y2: { type: "number" }, actionText: { type: "string" }, mode: { type: "string" }, to: { type: "string" }, direction: { type: "string" }, maxScrolls: { type: "number" }, durationMs: { type: "number" }, settleMs: { type: "number" }, verify: { type: "boolean" } } } },
  { name: "mab_wait_for", description: "condition true hone \u0924\u0915 poll \u0915\u0930\u094B \u2014 text/element appear, screen change, ya text clear\u0964 Agent \u0915\u093E 'ready ho jao' primitive\u0964", inputSchema: { type: "object", required: ["condition"], properties: { condition: { type: "string", enum: ["text", "element", "change", "clear"] }, text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, timeoutMs: { type: "number" }, pollMs: { type: "number" } } } },
  { name: "mab_navigate", description: "App ko friendly name ya package se open \u0915\u0930\u094B, settle \u0915\u0930\u094B, aur loaded state (summary) verify \u0915\u0930\u094B\u0964", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string" } } } },
  { name: "mab_status", description: "Self-diagnostic \u2014 device health, battery, a11y, foreground, version \u090F\u0915 \u0939\u0940 call \u092E\u0947\u0902 (agent apni readiness check kare)\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_find_best", description: "Matching elements Ko ranked return \u0915\u0930\u094B (clickable-first) \u2014 index + ref + bounds se agent correct target confidently choose kare\u0964", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, exact: { type: "boolean" }, maxResults: { type: "number" } } } },
  { name: "mab_auto_act", description: "Fastest act+verify \u2014 device-side ONE call \u092E\u0947\u0902 element find kar tap/long-press/double-tap \u0915\u0930\u094B, settle \u0915\u0930\u094B, aur screen state read back \u0915\u0930\u094B (lowest latency)\u0964", inputSchema: { type: "object", required: ["text"], properties: { action: { type: "string", enum: ["tap", "long-press", "double-tap"] }, text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, durationMs: { type: "number" }, settleMs: { type: "number" } } } },
  { name: "mab_observe", description: "Complete see \u2014 device-side ONE call \u092E\u0947\u0902 screenshot + nested ui-tree + summary (agent ka full world-state, lowest round-trips)\u0964", inputSchema: { type: "object", properties: { maxWidth: { type: "number" }, quality: { type: "number" }, maxNodes: { type: "number" }, maxDepth: { type: "number" } } } },
  { name: "mab_element_screenshot", description: "Specific element ki region crop karke screenshot return \u0915\u0930\u094B \u2014 focused agent vision on one UI area (element bounds se crop)\u0964", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, maxWidth: { type: "number" }, quality: { type: "number" } } } },
  { name: "mab_smart_input", description: "Smart input \u2014 element find kar text type/paste \u0915\u0930\u094B, settle \u0915\u0930\u094B, read-back se verify \u0915\u0930\u094B (agent know karega ki write hua)\u0964", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" }, mode: { type: "string", enum: ["replace", "append"] }, targetText: { type: "string" }, targetDesc: { type: "string" }, targetId: { type: "string" }, targetClass: { type: "string" }, exact: { type: "boolean" }, settleMs: { type: "number" } } } },
  { name: "mab_macro_save", description: "Action sequence ko named macro save \u0915\u0930\u094B (reusable procedure, AI-native memory)\u0964", inputSchema: { type: "object", required: ["name", "steps"], properties: { name: { type: "string" }, steps: { type: "array" } } } },
  { name: "mab_macro_list", description: "Saved macros ki list return \u0915\u0930\u094B\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_macro_play", description: "Ek saved macro ko replay \u0915\u0930\u094B (full sequence execute karo)\u0964", inputSchema: { type: "object", required: ["name"], properties: { name: { type: "string" }, continueOnError: { type: "boolean" } } } },
  { name: "mab_macro_delete", description: "Ek saved macro delete \u0915\u0930\u094B\u0964", inputSchema: { type: "object", required: ["name"], properties: { name: { type: "string" } } } },
  { name: "mab_social_open", description: "Social app (whatsapp/telegram/instagram) kholo aur readiness report do \u2014 agent apne account ko khol sake (login ek baar user kraega, phir agent drive karega)\u0964", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string", enum: ["whatsapp", "telegram", "instagram"] } } } },
  { name: "mab_social_send", description: "Smart social engine \u2014 WhatsApp/Telegram/Instagram me contact ko verified state-machine se message bhejdo: fast-path (search skip), per-step verify, adaptive human typing, read-back verify (fastest + accurate)\u0964", inputSchema: { type: "object", required: ["app", "to", "text"], properties: { app: { type: "string", enum: ["whatsapp", "telegram", "instagram"] }, to: { type: "string", description: "recipient name / contact" }, text: { type: "string", description: "message text (1\u20132000 chars)" }, typeMode: { type: "string", enum: ["smart", "chunked"], description: "smart = instant set + adaptive pause (fast); chunked = keystroke-by-keystroke (most human)" }, back: { type: "boolean" } } } },
  { name: "mab_social_read", description: "Social app me recent chats ki list read karo (best-effort, generic extraction) \u2014 agent conversations dekh sake\u0964", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string", enum: ["whatsapp", "telegram", "instagram"] }, limit: { type: "number" } } } },
  { name: "mab_social_status", description: "Social app ke foreground/ready status check karo \u2014 logged-in hai ki nahi, nodes/fingerprint report do\u0964", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string", enum: ["whatsapp", "telegram", "instagram"] } } } },
  { name: "mab_social_profiles", description: "Supported social apps ke element selectors + flow ki documentation do \u2014 agent ko pata chale ki kis app me kaun sa element use hoga (profiles refine-able hai)\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_multi_op", description: "Device-side batch \u2014 nhi\u1EC1u op device \u092A\u0930 \u090F\u0915 \u0939\u0940 \u0915\u0949\u0932 \u092E\u0947\u0902 \u091A\u0932\u093E\u090F\u0901 (hub round-trips \u0915\u0947 \u092C\u091C\u093E\u092F fastest path, tap+screen+tap \u090F\u0915 \u0938\u093E\u0925)\u0964", inputSchema: { type: "object", required: ["steps"], properties: { steps: { type: "array" } } } },
  { name: "mab_screenshot_latest", description: "\u0915\u094D\u0932\u093E\u0909\u0921 \u0915\u0948\u0936 \u0938\u0947 \u0928\u0935\u0940\u0928\u0924\u092E \u0938\u094D\u0915\u094D\u0930\u0940\u0928\u0936\u0949\u091F \u0924\u0941\u0930\u0902\u0924 \u0932\u0947\u0902 (live screen viewing \u2014 fastest path, \u0915\u094B\u0908 \u092B\u094B\u0928 round-trip \u0928\u0939\u0940\u0902)\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_live_screen", description: "\u092A\u0942\u0930\u093E live screen \u0924\u0941\u0930\u0902\u0924 \u2014 \u0915\u094D\u0932\u093E\u0909\u0921 \u0915\u0948\u0936 \u0938\u0947 frame + ui-tree + summary \u090F\u0915 \u0938\u093E\u0925 (ZERO device round-trip, perceive ka fastest path). Screenshot ki bajay iska use karein\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_screen_push", description: "\u092B\u094B\u0928 \u0938\u0947 \u090F\u0915 \u0938\u094D\u0915\u094D\u0930\u0940\u0928\u0936\u0949\u091F \u0915\u094D\u0932\u093E\u0909\u0921 \u0915\u0948\u0936 \u092E\u0947\u0902 \u0921\u093E\u0932\u0947\u0902 (device-side push, live viewer \u0915\u0947 \u0932\u093F\u090F)\u0964", inputSchema: { type: "object", required: ["base64"], properties: { base64: { type: "string" }, width: { type: "number" }, height: { type: "number" }, via: { type: "string" } } } },
  { name: "mab_notifications_dismiss", description: "\u0915\u093F\u0938\u0940 \u0938\u0942\u091A\u0928\u093E \u0915\u094B dismissed (\u092C\u0902\u0926) \u0915\u0930\u0947\u0902\u0964", inputSchema: { type: "object", required: ["pkg"], properties: { pkg: { type: "string" }, title: { type: "string" } } } },
  { name: "mab_storage_stats", description: "\u092B\u094B\u0928 \u0938\u094D\u091F\u094B\u0930\u0947\u091C \u0915\u093E \u092C\u0949\u091F\u092E-\u0932\u093E\u0907\u0928 \u{1F50D} (RAM, storage, free/total, MB/GB)\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_network_status", description: "\u0928\u0947\u091F\u0935\u0930\u094D\u0915 \u0938\u094D\u0925\u093F\u0924\u093F detail (Wi-Fi/5G,\u0E2A\u0E31\u0E0D\u0E0D\u0E32\u0E13, IP,  \u0441\u043A\u043E\u0440\u043E\u0441\u0442\u044C) \u0926\u0947\u0916\u0947\u0902\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_app_clear_data", description: "\u0915\u093F\u0938\u0940 \u0910\u092A \u0915\u093E \u0921\u0947\u091F\u093E/\u0915\u0947\u0936\u64E6\u62ED \u0915\u0930\u0947\u0902 (L3 \u2014 \u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0915\u0940 \u0905\u0928\u0941\u092E\u0924\u093F \u0906\u0935\u0936\u094D\u092F\u0915)\u0964", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string" } } } },
  { name: "mab_tasker_run", description: "Tasker profile/condition trigger \u091A\u0932\u093E\u090F\u0901 (L3 \u2014 \u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0915\u0940 \u0905\u0928\u0941\u092E\u0924\u093F \u0906\u0935\u0936\u094D\u092F\u0915)\u0964", inputSchema: { type: "object", required: ["profile"], properties: { profile: { type: "string" }, action: { type: "string" } } } },
  { name: "mab_find_element", description: "UI element text/desc/id/class \u0938\u0947 \u0922\u0942\u0902\u0922\u0947\u0902 \u0914\u0930 \u0909\u0938\u0915\u0947 \u0915\u0947\u0902\u0926\u094D\u0930 (x,y) + attributes \u0926\u0947\u0902 (accurate targeting)\u0964", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" } } } },
  { name: "mab_tap_element", description: "specific element (text/desc/id/class) \u092A\u0930 \u0938\u091F\u0940\u0915 \u091F\u0948\u092A \u0915\u0930\u0947\u0902 \u2014 \u043A\u043E\u043E\u0440\u0E14\u0E34\u0928\u0947\u091F\u094D\u0938 \u0915\u0947 \u092C\u091C\u093E\u092F element targeting (insan ki tarah accurate)\u0964", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" } } } },
  { name: "mab_long_press_element", description: "specific element \u092A\u0930 \u0932\u093E\u0902\u091A \u0927\u094D\u092F\u093E\u0928 (long-press) \u0915\u0930\u0947\u0902\u0964", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, durationMs: { type: "number" } } } },
  { name: "mab_input_element", description: "specific input element \u092E\u0947\u0902 \u091F\u0947\u0915\u094D\u0938\u094D\u091F \u091F\u093E\u0907\u092A \u0915\u0930\u0947\u0902 (target element \u0938\u0947\u091F \u0915\u0930\u0947\u0902, koi \u0915\u093F\u0938\u094D\u092E\u0924 \u0928\u0939\u0940\u0902)\u0964", inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string" }, mode: { type: "string" }, targetText: { type: "string" }, targetDesc: { type: "string" }, targetId: { type: "string" }, targetClass: { type: "string" }, exact: { type: "boolean" } } } },
  { name: "mab_scroll_to_element", description: "\u0938\u094D\u0915\u094D\u0930\u0949\u0932 \u0915\u0930\u0924\u0947 \u0939\u0941\u090F specific element \u0924\u0915 \u092A\u0939\u0941\u0901\u091A\u0947\u0902\u0964", inputSchema: { type: "object", properties: { direction: { type: "string" }, text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, maxScrolls: { type: "number" } } } },
  { name: "mab_screen_stream", description: "Realtime screen stream start/stop \u0915\u0930\u0947\u0902 \u2014 \u092B\u094B\u0928 periodic screenshot cloud cache \u092E\u0947\u0902 \u0921\u093E\u0932\u0924\u093E \u0939\u0948 (near-live viewing, fastest path)\u0964", inputSchema: { type: "object", properties: { action: { type: "string", enum: ["start", "stop"] }, intervalMs: { type: "number" } } } },
  { name: "mab_action_history", description: "\u0939\u093E\u0932 \u0915\u0940 \u0938\u092C \u0915\u094D\u0930\u093F\u092F\u094B\u0902 \u0915\u093E history (op, time, result) \u0928\u093F\u0915\u093E\u0932\u0947\u0902\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_action_undo", description: "last N \u0915\u094D\u0930\u093F\u092F\u094B\u0902 \u0915\u094B best-effort undo \u0915\u0930\u0947\u0902 (back gesture)\u0964", inputSchema: { type: "object", properties: { steps: { type: "number" } } } },
  { name: "mab_settle", description: "UI settle \u0915\u093E \u0907\u0902\u0924\u091C\u093C\u093E\u0930 \u0915\u0930\u0947\u0902 \u2014 two consecutive identical snapshots \u0924\u0915 poll \u0915\u0930\u0947\u0902 (fixed sleeps \u0915\u0947 \u092C\u091C\u093E\u092F faster, animated screens \u092A\u0930 reliable)\u0964", inputSchema: { type: "object", properties: { maxWaitMs: { type: "number" } } } },
  { name: "mab_capture_enable", description: "MediaProjection capture session \u0936\u0941\u0930\u0942 \u0915\u0930\u0947\u0902 \u2014 \u092B\u094B\u0928 \u092A\u0930 \u0905\u0928\u0941\u092E\u0924\u093F dialog \u0906\u0924\u093E \u0939\u0948, \u090F\u0915 \u092C\u093E\u0930 \u0926\u092C\u093E\u090F\u0901 (fast screenshots)\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_capture_status", description: "MediaProjection capture session \u0915\u0940 \u0938\u094D\u0925\u093F\u0924\u093F \u0926\u0947\u0916\u0947\u0902 (active/cached)\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_key_event", description: "\u092E\u0949\u0928\u093F\u091F\u0930 key event g\xF6nder\u0947\u0902 \u2014 back/home/recents/notifications/volume-up/volume-down/enter/del\u0964", inputSchema: { type: "object", required: ["key"], properties: { key: { type: "string" } } } },
  { name: "mab_swipe", description: "\u0915 oordinates \u0915\u0947 \u092C\u0940\u091A swipe gesture \u092D\u0947\u091C\u0947\u0902\u0964", inputSchema: { type: "object", required: ["x1", "y1", "x2", "y2"], properties: { x1: { type: "number" }, y1: { type: "number" }, x2: { type: "number" }, y2: { type: "number" }, durationMs: { type: "number" } } } },
  { name: "mab_swipe_element", description: "element \u0938\u0947 \u0936\u0941\u0930\u0942 \u0939\u094B\u0915\u0930 direction \u092E\u0947\u0902 swipe \u0915\u0930\u0947\u0902 (scroll/drag)\u0964", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, direction: { type: "string" }, distance: { type: "number" }, durationMs: { type: "number" } } } },
  { name: "mab_double_tap_element", description: "specific element \u092A\u0930 double-tap \u0915\u0930\u0947\u0902\u0964", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" } } } },
  { name: "mab_find_all_elements", description: "all matching elements \u0915\u0940 \u0938\u0942\u091A\u0940 (batch, coordinates + attributes) \u2014 plusieurs element \u090F\u0915 \u0938\u093E\u0925 \u0922\u0942\u0902\u0922\u0947\u0902\u0964", inputSchema: { type: "object", properties: { text: { type: "string" }, desc: { type: "string" }, id: { type: "string" }, class: { type: "string" }, exact: { type: "boolean" }, max: { type: "number" } } } },
  { name: "mab_gesture_sequence", description: "Macro replay \u2014 \u090F\u0915 op \u092E\u0947\u0902 nhi\u1EC1u gesture/key step \u091A\u0932\u093E\u090F\u0901 (tap, swipe, longpress, doubletap, key, wait)\u0964 Complex flows \u090F\u0915 round-trip \u092E\u0947\u0902\u0964", inputSchema: { type: "object", required: ["steps"], properties: { steps: { type: "array" } } } },
  { name: "mab_script", description: "Advanced conditional script \u2014 steps: op, wait, if (condition), expect (assertion), set (variable), repeat (loop with do block)\u0964 args \u092E\u0947\u0902 ${var} substitution \u0936\u093E\u092E\u093F\u0932 \u0939\u0948\u0964", inputSchema: { type: "object", required: ["steps"], properties: { steps: { type: "array" }, vars: { type: "object" } } } },
  // Lifecycle, OTA Self-Update, APK Install, Pause/Resume/Restart (L3 Permission Gated)
  { name: "mab_self_update", description: "MAB Bridge APK \u0915\u094B GitHub \u0928\u0935\u0940\u0928\u0924\u092E \u0930\u093F\u0932\u0940\u091C\u093C (\u092F\u093E \u0926\u093F\u090F \u0917\u090F URL) \u0938\u0947 \u0938\u094D\u0935\u0924\u0903 \u0921\u093E\u0909\u0928\u0932\u094B\u0921 \u0935 \u0938\u093E\u0907\u0932\u0947\u0902\u091F \u0905\u092A\u0921\u0947\u091F \u0915\u0930\u0947\u0902 (L3 \u2014 \u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0915\u0940 \u0905\u0928\u0941\u092E\u0924\u093F \u0906\u0935\u0936\u094D\u092F\u0915)\u0964", inputSchema: { type: "object", properties: { url: { type: "string" }, sha256: { type: "string" } } } },
  { name: "mab_install_apk", description: "\u0915\u093F\u0938\u0940 \u092D\u0940 APK \u0915\u094B URL \u0938\u0947 \u0921\u093E\u0909\u0928\u0932\u094B\u0921 \u0915\u0930 \u092B\u094B\u0928 \u092A\u0930 \u0907\u0902\u0938\u094D\u091F\u0949\u0932 \u0915\u0930\u0947\u0902 (L3 \u2014 \u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0915\u0940 \u0905\u0928\u0941\u092E\u0924\u093F \u0906\u0935\u0936\u094D\u092F\u0915)\u0964", inputSchema: { type: "object", required: ["url"], properties: { url: { type: "string" }, sha256: { type: "string" } } } },
  { name: "mab_force_stop", description: "\u0910\u092A \u0915\u094B \u092C\u0932\u092A\u0942\u0930\u094D\u0935\u0915 \u092C\u0902\u0926 \u0915\u0930\u0947\u0902 (L3 \u2014 \u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0915\u0940 \u0905\u0928\u0941\u092E\u0924\u093F \u0906\u0935\u0936\u094D\u092F\u0915)\u0964", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string" } } } },
  { name: "mab_uninstall", description: "\u0910\u092A \u0907\u0BA9\u0938\u094D\u091F\u0949\u0932 \u0915\u0930\u0947\u0902 (root path; pm uninstall)\u0964", inputSchema: { type: "object", required: ["app"], properties: { app: { type: "string" } } } },
  { name: "mab_bridge_pause", description: "MAB Bridge \u0915\u094B \u0935\u093F\u0930\u093E\u092E (Pause) \u092E\u094B\u0921 \u092E\u0947\u0902 \u0921\u093E\u0932\u0947\u0902 \u2014 \u0938\u092D\u0940 \u0915\u094D\u0930\u093F\u092F\u093E\u090F\u0901 \u0930\u0941\u0915\u0947\u0902\u0917\u0940 \u092A\u0930 \u0928\u093F\u092F\u0902\u0924\u094D\u0930\u0923-\u091A\u0948\u0928\u0932 \u0938\u0941\u0928\u0924\u093E \u0930\u0939\u0947\u0917\u093E (L3 \u2014 \u0905\u0928\u0941\u092E\u0924\u093F \u0906\u0935\u0936\u094D\u092F\u0915)\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_bridge_resume", description: "\u0935\u093F\u0930\u093E\u092E \u092E\u0947\u0902 \u0930\u0916\u0947 MAB Bridge \u0915\u094B \u092A\u0941\u0928\u0903 \u0938\u0915\u094D\u0930\u093F\u092F (Resume) \u0915\u0930\u0947\u0902 (L3 \u2014 \u0905\u0928\u0941\u092E\u0924\u093F \u0906\u0935\u0936\u094D\u092F\u0915)\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_bridge_reconnect", description: "\u092B\u094B\u0928 \u0915\u0947 \u0915\u094D\u0932\u093E\u0909\u0921 WebSocket \u0915\u094B \u0924\u093E\u091C\u093C\u093E \u0930\u0940\u0915\u0928\u0947\u0915\u094D\u091F \u0915\u0930\u0947\u0902\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_bridge_restart", description: "\u092B\u094B\u0928 \u092A\u0930 MAB Bridge \u0938\u0947\u0935\u093E \u0915\u094B \u092A\u0942\u0930\u0940 \u0924\u0930\u0939 \u0930\u0940\u0938\u094D\u091F\u093E\u0930\u094D\u091F \u0915\u0930\u0947\u0902 (L3 \u2014 \u0905\u0928\u0941\u092E\u0924\u093F \u0906\u0935\u0936\u094D\u092F\u0915)\u0964", inputSchema: { type: "object", properties: {} } },
  { name: "mab_confirm", description: "\u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0915\u0940 \u0938\u094D\u092A\u0937\u094D\u091F \u0905\u0928\u0941\u092E\u0924\u093F \u092E\u093F\u0932\u0928\u0947 \u0915\u0947 \u092C\u093E\u0926 CONFIRMATION_REQUIRED \u0915\u0947 confId \u0915\u094B \u0938\u094D\u0935\u0940\u0915\u0943\u0924 \u0915\u0930 \u0915\u094D\u0930\u093F\u092F\u093E \u091A\u0932\u093E\u090F\u0901\u0964", inputSchema: { type: "object", required: ["confId"], properties: { confId: { type: "string" } } } },
  // Cloud Memory
  { name: "mab_memory_write", description: "\u0915\u094D\u0932\u093E\u0909\u0921 \u0938\u094D\u092E\u0943\u0924\u093F \u092E\u0947\u0902 \u091C\u093E\u0928\u0915\u093E\u0930\u0940 \u0938\u0939\u0947\u091C\u0947\u0902 (\u0938\u0948\u0902\u0921\u092C\u0949\u0915\u094D\u0938 \u0930\u0940\u0938\u0947\u091F \u0915\u0947 \u092C\u093E\u0926 \u092D\u0940 \u0938\u0941\u0930\u0915\u094D\u0937\u093F\u0924)\u0964", inputSchema: { type: "object", required: ["type", "key", "value"], properties: { type: { type: "string" }, key: { type: "string" }, value: {}, tags: { type: "array", items: { type: "string" } } } } },
  { name: "mab_memory_search", description: "\u0915\u094D\u0932\u093E\u0909\u0921 \u0938\u094D\u092E\u0943\u0924\u093F \u092E\u0947\u0902 \u0916\u094B\u091C\u0947\u0902\u0964", inputSchema: { type: "object", properties: { q: { type: "string" }, type: { type: "string" }, limit: { type: "number" } } } },
  { name: "mab_memory_forget", description: "\u0915\u094D\u0932\u093E\u0909\u0921 \u0938\u094D\u092E\u0943\u0924\u093F \u0938\u0947 \u0930\u093F\u0915\u0949\u0930\u094D\u0921 \u0939\u091F\u093E\u090F\u0901\u0964", inputSchema: { type: "object", properties: { id: { type: "string" }, type: { type: "string" }, key: { type: "string" } } } }
];
const TOOL_TO_OP = {
  mab_screen: "screen",
  mab_ocr: "ocr",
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
  mab_swipe: "swipe",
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
  mab_bridge_restart: "bridge-restart"
};
async function buildFullStatus() {
  const dev = await getDeviceRow();
  let livePing = null;
  try {
    const t0 = Date.now();
    const p = await dispatchToPhone("bridge-status", {}, 3e3);
    livePing = { liveConnected: true, rttMs: Date.now() - t0, ...p };
  } catch {
    livePing = { liveConnected: false };
  }
  return {
    service: "mab-hub",
    version: "2.0.0",
    architecture: "zero-termux-cloud-relay",
    latestApkUrl: DEFAULT_APK_URL,
    device: dev,
    live: livePing
  };
}
async function callMcpTool(name, args) {
  if (name === "mab_status") return { content: [{ type: "text", text: JSON.stringify(await buildFullStatus()) }] };
  if (name === "mab_screenshot") {
    const d = await executeOp("screenshot", args);
    return {
      content: [
        { type: "image", mimeType: "image/jpeg", data: d.base64 },
        { type: "text", text: JSON.stringify({ width: d.width, height: d.height, via: d.via || "capture" }) }
      ]
    };
  }
  if (name === "mab_find_tap") return { content: [{ type: "text", text: JSON.stringify(await handleFindTap(args)) }] };
  if (name === "mab_multi_action") return { content: [{ type: "text", text: JSON.stringify(await handleMultiAction(args)) }] };
  if (name === "mab_act") {
    const d = await executeOp("act", args);
    return { content: [{ type: "text", text: JSON.stringify(d) }] };
  }
  if (name === "mab_wait_for") return { content: [{ type: "text", text: JSON.stringify(await handleWaitFor(args)) }] };
  if (name === "mab_navigate") return { content: [{ type: "text", text: JSON.stringify(await handleNavigate(args)) }] };
  if (name === "mab_status") return { content: [{ type: "text", text: JSON.stringify(await handleStatus()) }] };
  if (name === "mab_find_best") return { content: [{ type: "text", text: JSON.stringify(await handleFindBest(args)) }] };
  if (name === "mab_macro_save") return { content: [{ type: "text", text: JSON.stringify(await handleMacroSave(args)) }] };
  if (name === "mab_macro_list") return { content: [{ type: "text", text: JSON.stringify(await handleMacroList()) }] };
  if (name === "mab_macro_play") return { content: [{ type: "text", text: JSON.stringify(await handleMacroPlay(args)) }] };
  if (name === "mab_macro_delete") return { content: [{ type: "text", text: JSON.stringify(await handleMacroDelete(args)) }] };
  if (name === "mab_social_profiles") return { content: [{ type: "text", text: JSON.stringify(SOCIAL_PROFILES_DOC) }] };
  if (name === "mab_vision") {
    const shot = await executeOp("screenshot", { maxWidth: 720, quality: 55 });
    const [ocrRes, sumRes] = await Promise.all([
      executeOp("ocr", {}).catch(() => ({ ok: false, error: "ocr unavailable" })),
      executeOp("screen-summary", { maxNodes: 140 }).catch(() => ({ ok: false, error: "summary unavailable" }))
    ]);
    return {
      content: [
        { type: "image", mimeType: "image/jpeg", data: shot.base64 },
        { type: "text", text: JSON.stringify({ width: shot.width, height: shot.height, via: shot.via, ocr: ocrRes, summary: sumRes }) }
      ]
    };
  }
  if (name === "mab_script") {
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
    if (!c) throw new HubError(404, "CONFIRM_NOT_FOUND", "\u092A\u0941\u0937\u094D\u091F\u093F \u091F\u094B\u0915\u0928 \u0905\u092E\u093E\u0928\u094D\u092F \u092F\u093E \u0938\u092E\u092F-\u0938\u092E\u093E\u092A\u094D\u0924 \u0939\u0948");
    const res = await executeOp(c.action, c.args, true);
    return { content: [{ type: "text", text: JSON.stringify({ confirmed: true, action: c.action, data: res }) }] };
  }
  if (name === "mab_memory_write") return { content: [{ type: "text", text: JSON.stringify(await memoryOp("write", args)) }] };
  if (name === "mab_memory_search") return { content: [{ type: "text", text: JSON.stringify(await memoryOp("search", args)) }] };
  if (name === "mab_memory_forget") return { content: [{ type: "text", text: JSON.stringify(await memoryOp("forget", args)) }] };
  if (name === "mab_screenshot_latest") {
    const cached = await getLatestScreenshot();
    if (!cached || !cached.data) {
      throw new HubError(404, "NO_CACHE", "\u0915\u094D\u0932\u093E\u0909\u0921 \u0915\u0948\u0936 \u092E\u0947\u0902 \u0915\u094B\u0908 \u0938\u094D\u0915\u094D\u0930\u0940\u0928\u0936\u0949\u091F \u0928\u0939\u0940\u0902 \u0939\u0948 \u2014 \u092A\u0939\u0932\u0947 mab_screenshot \u092F\u093E mab_screen_push \u091A\u0932\u093E\u090F\u0901");
    }
    return {
      content: [
        { type: "image", mimeType: "image/jpeg", data: cached.data },
        { type: "text", text: JSON.stringify({ width: cached.width, height: cached.height, via: cached.via, cachedAt: cached.created_at }) }
      ]
    };
  }
  if (name === "mab_live_screen") {
    const live = await getLatestLiveScreen();
    if (!live) {
      throw new HubError(404, "NO_CACHE", "live screen cache \u0916\u093E\u0932\u0940 \u0939\u0948 \u2014 \u092A\u0939\u0932\u0947 mab_screen_stream start karein ya mab_screenshot \u091A\u0932\u093E\u090F\u0901");
    }
    return {
      content: [
        { type: "image", mimeType: "image/jpeg", data: live.base64 },
        { type: "text", text: JSON.stringify({ width: live.width, height: live.height, via: live.via, cachedAt: live.cachedAt, tree: live.tree, summary: live.summary }) }
      ]
    };
  }
  if (name === "mab_screen_push") {
    const b64 = String(args.base64 || "");
    if (!b64) throw new HubError(400, "VALIDATION", "base64 \u0906\u0935\u0936\u094D\u092F\u0915 \u0939\u0948");
    await saveScreenshot(b64, Number(args.width || 0), Number(args.height || 0), String(args.via || "a11y"));
    return { content: [{ type: "text", text: JSON.stringify({ pushed: true, width: args.width, height: args.height }) }] };
  }
  if (name === "mab_observe") {
    const live = await getLatestLiveScreen();
    const ageMs = live?.cachedAt ? Date.now() - new Date(live.cachedAt).getTime() : 999999;
    if (live && ageMs < 2500 && live.tree && live.summary) {
      return {
        content: [
          { type: "image", mimeType: "image/jpeg", data: live.base64 },
          { type: "text", text: JSON.stringify({ screenshot: { width: live.width, height: live.height, via: live.via, base64: live.base64 }, tree: live.tree, summary: live.summary, cached: true, cacheAgeMs: Math.round(ageMs) }) }
        ]
      };
    }
    const out2 = await executeOp("observe", args);
    return { content: [{ type: "text", text: JSON.stringify(out2) }] };
  }
  const mapped = TOOL_TO_OP[name];
  if (!mapped) throw new HubError(400, "UNKNOWN_TOOL", `\u0905\u091C\u094D\u091E\u093E\u0924 \u091F\u0942\u0932: ${name}`);
  const out = await executeOp(mapped, args);
  return { content: [{ type: "text", text: JSON.stringify(out) }] };
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const url = new URL(req.url);
  const rawPath = url.pathname.replace(/^\/functions\/v1\/mab-hub/, "").replace(/^\/mab-hub/, "") || "/";
  try {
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
        ts: Date.now()
      });
    }
    if (req.method === "GET" && rawPath === "/apk/latest") {
      return Response.redirect(DEFAULT_APK_URL, 302);
    }
    if (!checkBearer(req)) {
      return jsonRes({ ok: false, error: { code: "UNAUTHORIZED", message: "\u0905\u092E\u093E\u0928\u094D\u092F \u092F\u093E \u0905\u0928\u0941\u092A\u0938\u094D\u0925\u093F\u0924 Authorization Bearer \u0915\u0941\u0902\u091C\u0940" } }, 401);
    }
    if (req.method === "POST" && rawPath === "/device/sync") {
      const body = await req.json().catch(() => ({}));
      await pruneStale();
      const existing = await getDeviceRow();
      const patch = {
        last_seen_at: (/* @__PURE__ */ new Date()).toISOString()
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
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const cmdRes = await dbRest(
        `mab_commands?device_id=eq.default&status=eq.pending&expires_at=gt.${encodeURIComponent(nowIso)}&order=created_at.asc&limit=5`
      );
      const commands = cmdRes.ok ? await cmdRes.json() : [];
      return jsonRes({
        ok: true,
        desired_state: existing?.desired_state || "running",
        desired_seq: existing?.desired_seq || 0,
        channel: MAB_CHANNEL,
        commands
      });
    }
    if (req.method === "POST" && rawPath === "/device/reply") {
      const body = await req.json();
      const cmdId = String(body.id || "");
      if (!cmdId) return jsonRes({ ok: false, error: "missing id" }, 400);
      await dbRest(`mab_commands?id=eq.${encodeURIComponent(cmdId)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          status: "done",
          result_json: typeof body.result === "string" ? body.result : JSON.stringify(body.result)
        })
      });
      return jsonRes({ ok: true });
    }
    if (req.method === "POST" && rawPath === "/mcp") {
      const rpc = await req.json();
      const id = rpc.id ?? null;
      const method = rpc.method;
      if (method === "initialize") {
        return jsonRes({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2024-11-05",
            capabilities: { tools: {} },
            serverInfo: { name: "mab-cloud-hub", version: "2.0.0" },
            instructions: "MAB v2.0 \u0936\u0942\u0928\u094D\u092F-Termux \u0915\u094D\u0932\u093E\u0909\u0921 \u092C\u094D\u0930\u093F\u091C\u0964 \u0938\u0902\u0935\u0947\u0926\u0928\u0936\u0940\u0932 \u0935 L3 \u0915\u094D\u0930\u093F\u092F\u093E\u0913\u0902 (APK \u0907\u0902\u0938\u094D\u091F\u0949\u0932/\u0905\u092A\u0921\u0947\u091F, \u092A\u0949\u091C\u093C, \u0930\u0940\u0938\u094D\u091F\u093E\u0930\u094D\u091F, \u092C\u0948\u0902\u0915\u093F\u0902\u0917/\u0938\u0902\u0926\u0947\u0936) \u092A\u0930 CONFIRMATION_REQUIRED \u092E\u093F\u0932\u0947 \u0924\u094B \u092A\u0939\u0932\u0947 \u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0938\u0947 \u0938\u094D\u092A\u0937\u094D\u091F \u0905\u0928\u0941\u092E\u0924\u093F \u0932\u0947\u0902 \u0914\u0930 \u0915\u0947\u0935\u0932 \u0938\u0939\u092E\u0924\u093F \u092E\u093F\u0932\u0928\u0947 \u092A\u0930 \u0939\u0940 mab_confirm \u091A\u0932\u093E\u090F\u0901\u0964"
          }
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
        const toolName = rpc.params?.name;
        const toolArgs = rpc.params?.arguments || {};
        try {
          const result = await callMcpTool(toolName, toolArgs);
          return jsonRes({ jsonrpc: "2.0", id, result });
        } catch (e) {
          const he = e instanceof HubError ? e : new HubError(500, "INTERNAL_ERROR", String(e?.message || e));
          return jsonRes({
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [
                {
                  type: "text",
                  text: JSON.stringify({ error: { code: he.code, message: he.message, ...he.data ? { data: he.data } : {} } })
                }
              ]
            }
          });
        }
      }
      return jsonRes({ jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown method: ${method}` } }, 400);
    }
    if (req.method === "GET" && rawPath === "/v1/status") {
      return jsonRes({ ok: true, data: await buildFullStatus() });
    }
    if (req.method === "GET" && rawPath === "/v1/screen/latest") {
      const cached = await getLatestScreenshot();
      if (!cached || !cached.data) {
        return jsonRes({ ok: false, error: { code: "NO_CACHE", message: "\u0915\u094D\u0932\u093E\u0909\u0921 \u0915\u0948\u0936 \u092E\u0947\u0902 \u0915\u094B\u0908 \u0938\u094D\u0915\u094D\u0930\u0940\u0928\u0936\u0949\u091F \u0928\u0939\u0940\u0902 \u0939\u0948" } }, 404);
      }
      return new Response(JSON.stringify({
        ok: true,
        data: { base64: cached.data, width: cached.width, height: cached.height, via: cached.via, cachedAt: cached.created_at }
      }), {
        headers: { "Content-Type": "application/json; charset=utf-8", ...CORS }
      });
    }
    if (req.method === "POST" && rawPath === "/v1/screen/push") {
      const body = await req.json().catch(() => ({}));
      const b64 = String(body.base64 || "");
      if (!b64) return jsonRes({ ok: false, error: "base64 \u0906\u0935\u0936\u094D\u092F\u0915 \u0939\u0948" }, 400);
      await saveScreenshot(
        b64,
        Number(body.width || 0),
        Number(body.height || 0),
        String(body.via || "a11y"),
        String(body.tree || ""),
        String(body.summary || "")
      );
      return jsonRes({ ok: true, pushed: true, width: body.width, height: body.height });
    }
    if (req.method === "POST" && rawPath === "/v1/confirm") {
      const body = await req.json();
      const c = await consumeConfirmation(String(body.confId || ""));
      if (!c) throw new HubError(404, "CONFIRM_NOT_FOUND", "\u092A\u0941\u0937\u094D\u091F\u093F \u091F\u094B\u0915\u0928 \u0905\u092E\u093E\u0928\u094D\u092F \u092F\u093E \u0938\u092E\u092F-\u0938\u092E\u093E\u092A\u094D\u0924 \u0939\u0948");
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
      const m = rawPath.slice("/v1/memory/".length);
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
    return jsonRes({ ok: false, error: { code: "NOT_FOUND", message: `\u0905\u091C\u094D\u091E\u093E\u0924 \u092E\u093E\u0930\u094D\u0917: ${rawPath}` } }, 404);
  } catch (e) {
    if (e instanceof HubError) {
      return jsonRes(
        { ok: false, error: { code: e.code, message: e.message, ...e.data ? { data: e.data } : {} } },
        e.status
      );
    }
    return jsonRes({ ok: false, error: { code: "INTERNAL_ERROR", message: String(e?.message || e) } }, 500);
  }
});
