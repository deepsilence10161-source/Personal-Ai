import { Router } from 'express';
import { z } from 'zod';
import { config, ALLOWED_OPS } from './config.js';
import { verifyKey, flushUsage, activeKeyCount, revokeKey } from './key-store.js';
import { bridge } from './bridge.js';
import { handleAction, confirmAction, handleFindTap, handleWaitForeground, handleMultiAction, ApiError } from './device.js';
import { logEvent } from './logger.js';
import { statusOf } from './status.js';
import { createTask, getTask, listTasks, controlTask, taskStats, recoverTasks } from './tasks.js';
import { memoryUpsert, memorySearch, memoryList, memoryForget, memoryStats, MEMORY_TYPES } from './memory.js';
import { handleFind } from './device.js';
import { runTool, toolsConfirm, TOOL_SPECS, ToolError } from './tools.js';
import { tailLogs } from './logger.js';
import { opLevel, LEVEL_NAMES } from './levels.js';

export const api = Router();

const startedAt = new Date().toISOString();
const rateMap = new Map(); // keyId -> [timestamps]
const apiStats = { requests: 0, rejected: 0, errors: 0 };

function fail(res, status, code, message, data) {
  apiStats.rejected++;
  return res.status(status).json({ error: { code, message, ...(data ? { data } : {}) } });
}

// ---- Bearer प्रमाणीकरण + दर-सीमा ----
export function bearerAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(h);
  if (!m) return fail(res, 401, 'UNAUTHORIZED', 'Authorization: Bearer <API key> आवश्यक है');
  const rec = verifyKey(m[1].trim());
  if (!rec) return fail(res, 401, 'UNAUTHORIZED', 'API key अमान्य या निरस्त है');
  const now = Date.now();
  const arr = (rateMap.get(rec.id) || []).filter((t) => now - t < 60_000);
  if (arr.length >= config.ratePerMin) {
    logEvent('rate_limited', { keyId: rec.id, path: req.path });
    return fail(res, 429, 'RATE_LIMITED', `दर-सीमा पार — प्रति मिनट अधिकतम ${config.ratePerMin} अनुरोध`);
  }
  arr.push(now); rateMap.set(rec.id, arr);
  req.key = rec;
  next();
}

// ---- सामान्य हेल्पर ----
function parseBody(schema, body) {
  const r = schema.safeParse(body ?? {});
  if (!r.success) {
    throw new ApiError(400, 'VALIDATION', 'इनपुट अमान्य', { issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  }
  return r.data;
}

function route(handler) {
  return async (req, res) => {
    apiStats.requests++;
    try {
      const data = await handler(req);
      if (!res.headersSent && data !== undefined) res.json({ ok: true, data });
    } catch (e) {
      apiStats.errors++;
      if (e instanceof ApiError) return fail(res, e.status, e.code, e.message, e.data);
      logEvent('api_error', { path: req.path, message: e.message });
      return fail(res, 500, 'INTERNAL_ERROR', 'आंतरिक त्रुटि');
    }
  };
}

const ctx = (req) => ({ keyId: req.key.id, via: 'api', keyLevel: req.key.level });

const xy = z.number().int().min(0).max(20000);

// ---- स्वास्थ्य (बिना कुंजी — कोई संवेदनशील जानकारी नहीं) ----
api.get('/v1/health', (req, res) => {
  apiStats.requests++;
  res.json({ ok: true, service: 'mab', version: config.version, uptimeSec: Math.round(process.uptime()), deviceConnected: bridge.connected });
});

// ---- शेष सब कुंजी-सुरक्षित ----
api.use(bearerAuth);

api.get('/v1/status', route(async (req) => {
  flushUsage();
  const s = await statusOf();
  return { ...s, server: { ...s.server, startedAt }, keys: { active: s.keys.active, thisKeyId: req.key.id } };
}));

api.get('/v1/screen', route(async (req) => {
  const maxNodes = Math.min(Number(req.query.maxNodes) || config.maxNodes, config.maxNodes);
  return handleAction('screen', { maxNodes }, ctx(req));
}));

api.post('/v1/screenshot', route(async (req) => {
  const b = parseBody(z.object({ maxWidth: z.number().int().min(120).max(1440).optional(), quality: z.number().int().min(10).max(90).optional() }), req.body);
  return handleAction('screenshot', b, ctx(req));
}));

api.post('/v1/tap', route(async (req) => {
  const b = parseBody(z.object({ x: xy, y: xy }), req.body);
  return handleAction('tap', b, ctx(req));
}));

api.post('/v1/swipe', route(async (req) => {
  const b = parseBody(z.object({
    x1: xy, y1: xy, x2: xy, y2: xy,
    durationMs: z.number().int().min(100).max(3000).optional(),
  }), req.body);
  return handleAction('swipe', b, ctx(req));
}));

api.post('/v1/long-press', route(async (req) => {
  const b = parseBody(z.object({
    x: xy, y: xy,
    durationMs: z.number().int().min(400).max(10000).optional(),
  }), req.body);
  return handleAction('long-press', b, ctx(req));
}));

api.post('/v1/type', route(async (req) => {
  const b = parseBody(z.object({ text: z.string().min(1).max(config.maxTextLen) }), req.body);
  return handleAction('type', b, ctx(req));
}));

api.post('/v1/scroll', route(async (req) => {
  const b = parseBody(z.object({ direction: z.enum(['up', 'down', 'left', 'right']) }), req.body);
  return handleAction('scroll', b, ctx(req));
}));

api.post('/v1/open-app', route(async (req) => {
  const b = parseBody(z.object({ app: z.string().regex(/^[A-Za-z][A-Za-z0-9._]+$/, 'Android package name जैसे com.example.app या "settings"').max(120) }), req.body);
  return handleAction('open-app', b, ctx(req));
}));

api.post('/v1/back', route(async (req) => handleAction('back', {}, ctx(req))));
api.post('/v1/home', route(async (req) => handleAction('home', {}, ctx(req))));

// बैटरी: फोन की बैटरी स्तर + चार्जिंग-स्थिति (APK v1.1+ battery op)
api.get('/v1/battery', route(async (req) => handleAction('battery', {}, ctx(req))));

// v1.2 advanced ops — double-tap / drag / find / scroll-to-text / wait-for-text / app-info / force-stop
api.post('/v1/double-tap', route(async (req) => {
  const b = parseBody(z.object({ x: xy, y: xy }), req.body);
  return handleAction('double-tap', b, ctx(req));
}));
api.post('/v1/drag', route(async (req) => {
  const b = parseBody(z.object({
    x1: xy, y1: xy, x2: xy, y2: xy,
    durationMs: z.number().int().min(500).max(5000).optional(),
  }), req.body);
  return handleAction('drag', b, ctx(req));
}));
api.post('/v1/find', route(async (req) => {
  const b = parseBody(z.object({
    text: z.string().max(80).optional(),
    desc: z.string().max(80).optional(),
    id: z.string().max(80).optional(),
    maxResults: z.number().int().min(1).max(50).optional(),
  }), req.body);
  return handleAction('find', b, ctx(req));
}));
api.post('/v1/scroll-to-text', route(async (req) => {
  const b = parseBody(z.object({
    direction: z.enum(['up', 'down', 'left', 'right']),
    text: z.string().max(80).optional(),
    desc: z.string().max(80).optional(),
    maxScrolls: z.number().int().min(1).max(20).optional(),
  }), req.body);
  return handleAction('scroll-to-text', b, ctx(req));
}));
api.post('/v1/wait-for-text', route(async (req) => {
  const b = parseBody(z.object({
    text: z.string().max(80).optional(),
    desc: z.string().max(80).optional(),
    timeoutMs: z.number().int().min(500).max(30000).optional(),
    pollMs: z.number().int().min(100).max(2000).optional(),
  }), req.body);
  return handleAction('wait-for-text', b, ctx(req));
}));
api.post('/v1/app-info', route(async (req) => {
  const b = parseBody(z.object({ app: z.string().max(120) }), req.body);
  return handleAction('app-info', b, ctx(req));
}));
api.post('/v1/force-stop', route(async (req) => {
  const b = parseBody(z.object({ app: z.string().max(120) }), req.body);
  return handleAction('force-stop', b, ctx(req));
}));
api.post('/v1/install-apk', route(async (req) => {
  const b = parseBody(z.object({
    url: z.string().max(800).optional(),
    path: z.string().max(400).optional(),
  }), req.body);
  return handleAction('install-apk', b, ctx(req));
}));

// v1.4 native device-control ops — बिना Termux/root
api.post('/v1/volume', route(async (req) => {
  const b = parseBody(z.object({
    action: z.enum(['get', 'set', 'up', 'down']).optional(),
    stream: z.enum(['music', 'ring', 'alarm', 'call', 'system', 'notification']).optional(),
    level: z.number().int().min(0).max(100).optional(),
    showUi: z.boolean().optional(),
  }), req.body);
  return handleAction('volume', b, ctx(req));
}));
api.post('/v1/lock', route(async (req) => handleAction('lock', {}, ctx(req))));
api.post('/v1/brightness', route(async (req) => {
  const b = parseBody(z.object({
    action: z.enum(['get', 'set']).optional(),
    level: z.number().int().min(0).max(100).optional(),
  }), req.body);
  return handleAction('brightness', b, ctx(req));
}));
api.post('/v1/files-list', route(async (req) => {
  const b = parseBody(z.object({
    kind: z.enum(['images', 'video', 'audio', 'docs']).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }), req.body);
  return handleAction('files-list', b, ctx(req));
}));

// stop: चल रहे कार्य को रोको; { panic: true } से आपातकालीन पूर्ण रोक (ऐप में Resume से खुलेगी)
api.post('/v1/stop', route(async (req) => {
  const b = parseBody(z.object({ panic: z.boolean().optional() }), req.body);
  const stopped = bridge.stopTask('api-stop', { via: 'api', keyId: req.key.id });
  if (b.panic) { bridge.panic = true; logEvent('panic_on', { source: 'api', keyId: req.key.id }); }
  return { stopped: !!stopped, panic: bridge.panic };
}));

api.post('/v1/confirm', route(async (req) => {
  const b = parseBody(z.object({ confId: z.string().min(8).max(64) }), req.body);
  if (b.confId.startsWith('tconf_')) return toolsConfirm(b.confId, ctx(req));
  return confirmAction(b.confId, ctx(req));
}));

// एडवांस: स्क्रीन में टेक्स्ट/आइडी ढूँढकर उसके केंद्र पर टैप ("देखकर टैप")
api.post('/v1/find-tap', route(async (req) => {
  const b = parseBody(z.object({
    text: z.string().min(1).max(80).optional(),
    desc: z.string().min(1).max(80).optional(),
    id: z.string().min(1).max(80).optional(),
    index: z.number().int().min(0).max(20).optional(),
  }), req.body);
  return handleFindTap(b, ctx(req));
}));

// एडवांस: किसी ऐप के foreground आने तक प्रतीक्षा
api.post('/v1/wait-foreground', route(async (req) => {
  const b = parseBody(z.object({ app: z.string().max(120), timeoutMs: z.number().int().min(500).max(15000).optional() }), req.body);
  return handleWaitForeground(b, ctx(req));
}));

// एडवांस: एक ही कॉल में क्रमबद्ध क्रियाएँ
api.post('/v1/multi-action', route(async (req) => {
  const b = parseBody(z.object({
    steps: z.array(z.object({
      op: z.string().min(1).max(30),
      args: z.record(z.string(), z.any()).optional(),
    })).min(1).max(10),
    continueOnError: z.boolean().optional(),
  }), req.body);
  return handleMultiAction(b, ctx(req));
}));

// admin: खुद की API key स्वयं revoke — चैट/लॉग में लीक हुई key को तुरंत बंद करने हेतु।
// केवल वही key बंद होती है जिससे कॉल आया; दूसरी keys अप्रभावित।
api.post('/v1/admin/revoke-self', route(async (req) => {
  const id = req.key.id;
  const ok = revokeKey(id);
  logEvent('key_revoked', { keyId: id, via: 'revoke-self' });
  return { ok: !!ok, revoked: id, note: 'यह key अब अमान्य है; बाकी keys अप्रभावित' };
}));

// =========================================================================
// MAB API v2 (spec §7) — नए-शैली के मार्ग; पुराने /v1/* अपरिवर्तित (back-compat)
// =========================================================================

// ---- डिवाइस ----
api.get('/v1/device/info', route(async (req) => {
  const s = await statusOf();
  return {
    connected: s.device.connected, info: s.device.info,
    lastSeenAt: s.device.lastSeenAt, lastForeground: s.device.lastForeground,
    server: s.server, allowedOps: ALLOWED_OPS,
  };
}));

// ---- स्क्रीन (aliases) ----
api.get('/v1/screen/context', route(async (req) =>
  handleAction('screen', { maxNodes: Math.min(Number(req.query.maxNodes) || config.maxNodes, config.maxNodes) }, ctx(req))));

api.post('/v1/screen/capture', route(async (req) => {
  const b = parseBody(z.object({ maxWidth: z.number().int().min(120).max(1440).optional(), quality: z.number().int().min(10).max(90).optional() }), req.body);
  return handleAction('screenshot', b, ctx(req));
}));

// ---- UI (देखकर, निर्देशांक-सहित) ----
api.post('/v1/ui/find', route(async (req) => {
  const b = parseBody(z.object({
    text: z.string().min(1).max(80).optional(),
    desc: z.string().min(1).max(80).optional(),
    id: z.string().min(1).max(80).optional(),
    limit: z.number().int().min(1).max(30).optional(),
  }), req.body);
  return handleFind(b, ctx(req));
}));

api.post('/v1/ui/tap', route(async (req) => {
  const b = parseBody(z.object({ x: xy, y: xy }), req.body);
  return handleAction('tap', b, ctx(req));
}));

api.post('/v1/ui/swipe', route(async (req) => {
  const b = parseBody(z.object({ x1: xy, y1: xy, x2: xy, y2: xy, durationMs: z.number().int().min(100).max(3000).optional() }), req.body);
  return handleAction('swipe', b, ctx(req));
}));

api.post('/v1/ui/type', route(async (req) => {
  const b = parseBody(z.object({ text: z.string().min(1).max(config.maxTextLen) }), req.body);
  return handleAction('type', b, ctx(req));
}));

api.post('/v1/ui/scroll', route(async (req) => {
  const b = parseBody(z.object({ direction: z.enum(['up', 'down', 'left', 'right']) }), req.body);
  return handleAction('scroll', b, ctx(req));
}));

// ---- ऐप / नेविगेशन ----
api.post('/v1/app/launch', route(async (req) => {
  const b = parseBody(z.object({ app: z.string().regex(/^[A-Za-z][A-Za-z0-9._]+$/).max(120) }), req.body);
  return handleAction('open-app', b, ctx(req));
}));

api.post('/v1/navigation/back', route(async (req) => handleAction('back', {}, ctx(req))));
api.post('/v1/navigation/home', route(async (req) => handleAction('home', {}, ctx(req))));

// ---- कार्य (workflow) ----
api.post('/v1/task/create', route(async (req) => {
  const b = parseBody(z.object({
    name: z.string().min(1).max(80).optional(),
    goal: z.string().max(500).optional(),
    idempotencyKey: z.string().min(4).max(120).optional(),
    steps: z.array(z.object({
      op: z.string().min(1).max(30),
      args: z.record(z.string(), z.any()).optional(),
      expectForeground: z.string().max(120).optional(),
      retries: z.number().int().min(0).max(5).optional(),
    })).min(1).max(50),
  }), req.body);
  return createTask({ ...b, owner: req.key.id });
}));

api.get('/v1/task/list', route(async (req) =>
  listTasks({ status: req.query.status || undefined, limit: Number(req.query.limit) || 30 })));

api.get('/v1/task/status', route(async (req) => {
  if (!req.query.id) throw new ApiError(400, 'VALIDATION', 'id आवश्यक है');
  return { task: getTask(String(req.query.id)) };
}));

api.post('/v1/task/pause', route(async (req) => {
  const b = parseBody(z.object({ taskId: z.string().min(4).max(64) }), req.body);
  return controlTask(b.taskId, 'pause');
}));

api.post('/v1/task/resume', route(async (req) => {
  const b = parseBody(z.object({ taskId: z.string().min(4).max(64), confirmConfId: z.string().min(8).max(64).optional() }), req.body);
  return controlTask(b.taskId, 'resume', { confirmConfId: b.confirmConfId });
}));

api.post('/v1/task/cancel', route(async (req) => {
  const b = parseBody(z.object({ taskId: z.string().min(4).max(64) }), req.body);
  return controlTask(b.taskId, 'cancel');
}));

// ---- स्मृति ----
api.get('/v1/memory/search', route(async (req) =>
  memorySearch({ q: String(req.query.q || ''), type: req.query.type || undefined, limit: Number(req.query.limit) || 20 })));

api.get('/v1/memory/list', route(async (req) => memoryList(req.query.type || undefined)));

api.post('/v1/memory/write', route(async (req) => {
  const b = parseBody(z.object({
    type: z.enum(MEMORY_TYPES),
    key: z.string().min(1).max(120),
    value: z.union([z.string().max(4000), z.record(z.string(), z.any()), z.array(z.any())]),
    tags: z.array(z.string().max(40)).max(8).optional(),
    ttlDays: z.number().int().min(1).max(365).optional(),
  }), req.body);
  try { return memoryUpsert({ ...b, owner: req.key.id }); }
  catch (e) { throw new ApiError(400, 'VALIDATION', e.message); }
}));

api.post('/v1/memory/forget', route(async (req) => {
  const b = parseBody(z.object({
    id: z.string().max(64).optional(),
    type: z.enum(MEMORY_TYPES).optional(),
    key: z.string().max(120).optional(),
  }), req.body);
  if (!b.id && !(b.type && b.key)) throw new ApiError(400, 'VALIDATION', 'id या (type+key) में से एक चाहिए');
  try { return memoryForget(b); }
  catch (e) { throw new ApiError(400, 'VALIDATION', e.message); }
}));

api.get('/v1/memory/stats', route(async () => memoryStats()));

// ---- आपातकाल (हमेशा पूर्ण-रोक) ----
api.post('/v1/emergency/stop', route(async (req) => {
  bridge.stopTask('emergency', ctx(req));
  bridge.panic = true;
  logEvent('panic_on', { source: 'emergency-api', keyId: req.key.id });
  return { panic: true, message: 'आपातकालीन रोक सक्रिय — फोन-ऐप में Resume से खुलेगी' };
}));

// ---- ऑडिट (नवीनतम घटनाएँ) ----
api.get('/v1/audit/tail', route(async (req) => ({
  events: tailLogs(Number(req.query.limit) || 50),
})));

// ---- अभियंता-स्थिति (v2 summary) ----
api.get('/v1/engine/summary', route(async () => ({
  tasks: taskStats(), memory: memoryStats(),
  levels: Object.fromEntries(Object.entries(LEVEL_NAMES)),
})));

// ================= PHONE-SANDBOX v2.1 (agent-tools on device) =================
const toolRoute = (fn) => async (req, res, next) => {
  try { const r = await fn(req); res.json({ ok: true, data: r }); }
  catch (e) {
    if (e instanceof ToolError) res.status(e.status).json({ error: { code: e.code, message: e.message, ...(e.data || {}) } });
    else next(e);
  }
};
api.get('/v1/tool/list', toolRoute(() => TOOL_SPECS));
api.post('/v1/tool/exec', toolRoute((req) => {
  const b = parseBody(z.object({ cmd: z.string().min(1).max(8000), cwd: z.string().max(200).optional(), timeoutMs: z.number().int().optional() }), req.body);
  return runTool('phone_exec', b, ctx(req));
}));
api.post('/v1/tool/fs', toolRoute((req) => {
  const b = parseBody(z.object({ op: z.string().min(2).max(10), path: z.string().min(1).max(400), to: z.string().max(400).optional(), content: z.any().optional(), recursive: z.boolean().optional() }), req.body);
  return runTool('phone_fs', b, ctx(req));
}));
api.post('/v1/tool/proc', toolRoute((req) => {
  const b = parseBody(z.object({ op: z.string().min(2).max(8), cmd: z.string().max(8000).optional(), cwd: z.string().max(200).optional(), id: z.string().max(20).optional(), pid: z.number().int().optional(), tail: z.number().int().optional() }), req.body);
  return runTool('phone_proc', b, ctx(req));
}));
api.post('/v1/tool/net', toolRoute((req) => {
  const b = parseBody(z.object({ op: z.string().min(2).max(6), url: z.string().url().max(1000), headers: z.record(z.string()).optional(), body: z.any().optional() }), req.body);
  return runTool('phone_net', b, ctx(req));
}));
api.post('/v1/tool/confirm', toolRoute((req) => {
  const b = parseBody(z.object({ confId: z.string().min(8).max(64) }), req.body);
  return toolsConfirm(b.confId, ctx(req));
}));
api.get('/v1/tool/read', toolRoute((req) => {
  const b = parseBody(z.object({ path: z.string().min(1).max(400) }).partial(), req.query || {});
  return runTool('phone_read', { path: (req.query && (req.query.path || req.query.p)) || '' }, ctx(req));
}));
