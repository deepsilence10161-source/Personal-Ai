import { config, ALLOWED_OPS, SENSITIVE_RULES } from './config.js';
import { bridge } from './bridge.js';
import { logEvent } from './logger.js';
import { levelCheck } from './levels.js';

export class ApiError extends Error {
  constructor(status, code, message, data) {
    super(message);
    this.status = status; this.code = code; this.data = data;
  }
}

const OP_TIMEOUTS = { screenshot: config.screenshotTimeoutMs };

function sensitiveMatch(pkg) {
  if (!pkg) return null;
  for (const r of SENSITIVE_RULES) {
    for (const p of r.prefixes) if (pkg.startsWith(p)) return r;
  }
  return null;
}

// कोर ऑर्केस्ट्रेशन: API और MCP दोनों यहीं से जाते हैं।
// ctx = { keyId, via, confirmedConfId? }
export async function handleAction(action, args = {}, ctx = {}) {
  if (!ALLOWED_OPS.includes(action)) {
    throw new ApiError(400, 'VALIDATION', `अनुमत op नहीं: ${action} (संभव: ${ALLOWED_OPS.join(', ')})`);
  }
  // कुंजी-स्तर जाँच (levels.js): कम-स्तर की कुंजी ऊँची-स्तर की क्रिया नहीं चला सकती
  const lvl = levelCheck(ctx.keyLevel, action);
  if (!lvl.ok) {
    logEvent('level_forbidden', { op: action, keyId: ctx.keyId, need: lvl.need, have: lvl.have });
    throw new ApiError(403, 'LEVEL_FORBIDDEN', lvl.message, { needLevel: lvl.need, haveLevel: lvl.have });
  }
  bridge.pruneConfirmations();

  if (bridge.panic) throw new ApiError(503, 'DEVICE_IN_PANIC', 'Panic Stop सक्रिय है — फोन-ऐप में Resume दबाएँ');
  if (!bridge.connected) throw new ApiError(409, 'DEVICE_OFFLINE', 'फोन-ऐप (bridge) जुड़ा नहीं है — ऐप खोलकर Connect दबाएँ');

  // संवेदनशील ऐप-जाँच (best-effort, अंतिम ज्ञात foreground पर)
  const rule = sensitiveMatch(bridge.lastForeground);
  if (rule && (rule.ops.includes('*') || rule.ops.includes(action))) {
    const conf = ctx.confirmedConfId ? bridge.takeConfirmation(ctx.confirmedConfId) : null;
    if (!conf || conf.action !== action) {
      const confId = bridge.addConfirmation(action, args, ctx);
      throw new ApiError(403, 'CONFIRMATION_REQUIRED', `संवेदनशील क्रिया: ${rule.reason} — पुष्टि आवश्यक`, {
        confId, category: rule.category, reason: rule.reason, action,
        expiresInMs: config.confirmTtlMs, hint: 'इसे /v1/confirm (या mab_confirm टूल) से confId भेजकर स्वीकृत करें, या फोन-ऐप के Panic से रोकें।',
      });
    }
    logEvent('confirmation_used', { confId: ctx.confirmedConfId, action, keyId: ctx.keyId });
  }

  const started = Date.now();
  const timeoutMs = OP_TIMEOUTS[action] ?? config.deviceOpTimeoutMs;
  let data;
  try {
    data = await bridge.callDevice(action, args, timeoutMs);
  } catch (e) {
    const status = e.code === 'DEVICE_TIMEOUT' || e.code === 'DEVICE_BUSY' ? 504
      : e.code === 'DEVICE_IN_PANIC' ? 503 : 409;
    logEvent('op_failed', { op: action, code: e.code, ms: Date.now() - started, keyId: ctx.keyId, via: ctx.via });
    throw new ApiError(status, e.code || 'DEVICE_ERROR', e.message || 'डिवाइस त्रुटि');
  }
  if (data?.foreground) bridge.lastForeground = String(data.foreground);
  if (action === 'open-app') bridge.startTask(data.app || args.app, ctx);
  logEvent('op_result', { op: action, ok: true, ms: Date.now() - started, keyId: ctx.keyId, via: ctx.via });
  return data;
}

function matchNodes(scr, { text, desc, id }) {
  const pool = scr.nodes.filter((n) => n.clickable || n.editable || n.text || n.desc);
  return pool.filter((n) => {
    const hay = `${n.text || ''} ${n.desc || ''} ${n.id || ''}`.toLowerCase();
    if (text && hay.includes(String(text).toLowerCase())) return true;
    if (desc && (n.desc || '').toLowerCase().includes(String(desc).toLowerCase())) return true;
    if (id && n.id === id) return true;
    return false;
  });
}

function centerOf(n) {
  const m = n.bounds.match(/\d+/g).map(Number);
  return { x: Math.round((m[0] + m[2]) / 2), y: Math.round((m[1] + m[3]) / 2) };
}

// read-only खोज (POST /v1/ui/find) — कोई टैप नहीं, केवल मैच + केंद्र-निर्देशांक
export async function handleFind(args = {}, ctx = {}) {
  const { text, desc, id, limit } = args;
  if (!text && !desc && !id) throw new ApiError(400, 'VALIDATION', 'text, desc या id में से एक आवश्यक है');
  const scr = await handleAction('screen', {}, ctx);
  const matches = matchNodes(scr, { text, desc, id });
  const capped = matches.slice(0, Math.min(Number(limit) || 10, 30));
  return {
    found: matches.length > 0, total: matches.length,
    foreground: scr.foreground, width: scr.width, height: scr.height,
    nodes: capped.map((n) => {
      const { x, y } = centerOf(n);
      return { text: n.text, desc: n.desc, id: n.id, bounds: n.bounds, x, y, clickable: !!n.clickable, editable: !!n.editable };
    }),
    ...(matches.length ? {} : { hint: 'mab_screen से पूरी सूची देखें; scroll करके फिर प्रयास करें' }),
  };
}

export async function handleFindTap(args = {}, ctx = {}) {
  const { text, desc, id, index } = args;
  if (!text && !desc && !id) throw new ApiError(400, 'VALIDATION', 'text, desc या id में से एक आवश्यक है');
  const scr = await handleAction('screen', {}, ctx);
  const matches = matchNodes(scr, { text, desc, id });
  if (!matches.length) {
    return { found: false, foreground: scr.foreground, width: scr.width, height: scr.height, hint: 'mab_screen से पूरी सूची देखें; scroll करके फिर प्रयास करें' };
  }
  const idx = Math.min(Number(index) || 0, matches.length - 1);
  const n = matches[idx];
  const { x, y } = centerOf(n);
  const tapRes = await handleAction('tap', { x, y }, ctx);
  return {
    found: true, matches: matches.length, tappedIndex: idx,
    label: (n.text || n.desc || n.id || '').slice(0, 60), bounds: n.bounds, x, y, ...tapRes,
  };
}

// foreground किसी ऐप पर आने तक प्रतीक्षा (एजेंट के open-app के बाद स्थिरता के लिए)
export async function handleWaitForeground(args = {}, ctx = {}) {
  const app = String(args.app || '');
  if (!/^[A-Za-z][A-Za-z0-9._]+$/.test(app)) throw new ApiError(400, 'VALIDATION', 'app package-name अमान्य');
  const timeoutMs = Math.min(Number(args.timeoutMs) || 8000, 15000);
  const deadline = Date.now() + timeoutMs;
  let last = bridge.lastForeground;
  while (Date.now() < deadline) {
    last = bridge.lastForeground;
    if (last === app) return { reached: true, foreground: last, waitedMs: timeoutMs - (deadline - Date.now()) };
    await new Promise((r) => setTimeout(r, 350));
  }
  return { reached: false, foreground: last, waitedMs: timeoutMs };
}

// एडवांस: एक ही कॉल में क्रमबद्ध क्रियाएँ (कम round-trip = तेज़ एजेंट)
export async function handleMultiAction(args = {}, ctx = {}) {
  const steps = args.steps;
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 10) {
    throw new ApiError(400, 'VALIDATION', 'steps: 1–10 की सूची चाहिए, हर step { op, args? }');
  }
  const results = [];
  for (const st of steps) {
    const op = st?.op;
    if (!op || typeof op !== 'string') {
      results.push({ op: String(op ?? ''), ok: false, error: { code: 'VALIDATION', message: 'step में op आवश्यक' } });
      if (!args.continueOnError) break;
      continue;
    }
    try {
      const data = op === 'wait-foreground'
        ? await handleWaitForeground(st.args || {}, ctx)
        : await handleAction(op, st.args || {}, ctx);
      results.push({ op, ok: true, data });
    } catch (e) {
      results.push({ op, ok: false, error: { code: e.code || 'ERROR', message: e.message, ...(e.data ? { data: e.data } : {}) } });
      if (!args.continueOnError) break;
    }
  }
  return { executed: results.length, results };
}


// कुंजी-प्रबंधन पुष्टि समापन बिंदु: /v1/confirm
export async function confirmAction(confId, ctx) {
  if (!confId || typeof confId !== 'string' || !confId.startsWith('conf_')) {
    throw new ApiError(400, 'VALIDATION', 'confId आवश्यक है (CONFIRMATION_REQUIRED उत्तर से)');
  }
  const c = bridge.peekConfirmation(confId);
  if (!c) throw new ApiError(404, 'CONFIRM_NOT_FOUND', 'पुष्टि नहीं मिली या समय समाप्त');
  if (c.keyId !== ctx.keyId) throw new ApiError(403, 'CONFIRM_FORBIDDEN', 'यह पुष्टि दूसरी कुंजी के लिए है');
  // handleAction भीतर takeConfirmation इसे consume करेगा
  return handleAction(c.action, c.args, { ...ctx, confirmedConfId: confId, via: ctx.via + '+confirm' });
}
