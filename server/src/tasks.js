import crypto from 'node:crypto';
import { JsonStore } from './store.js';
import { handleAction, handleFindTap, handleWaitForeground, ApiError } from './device.js';
import { bridge } from './bridge.js';
import { logEvent } from './logger.js';
import { opLevel } from './levels.js';

// Task + Workflow Engine (spec §3-Execution/§9)।
// - create: 1–50 steps (op/args/expectForeground/retries), idempotencyKey
// - एक समय में एक workflow (device-queue पहले से serialize है); बाकी 'queued'
// - checkpoint: हर step के बाद persist; pause/resume/cancel cooperative
// - retry: step-level retries + दोबारा-सुरक्षित (recovery) → असफलता पर 'paused' (कारण सहित)
// - CONFIRMATION_REQUIRED → 'paused' + confId; resume में confirmConfId देकर जारी
// - crash-recovery: प्रक्रिया-पुनःआरंभ पर अटके 'running' → 'paused'

const store = new JsonStore('tasks.json', { tasks: [] });

const RETRYABLE = new Set(['DEVICE_OFFLINE', 'DEVICE_TIMEOUT', 'DEVICE_BUSY', 'DEVICE_ERROR', 'TASK_STOPPED', 'DEVICE_IN_PANIC']);
const VALID_OPS = new Set([
  'screen', 'screenshot', 'tap', 'swipe', 'long-press', 'type', 'scroll',
  'open-app', 'back', 'home', 'find-tap', 'wait-foreground',
]);

let runner = null; // { taskId, cancel: bool, pause: bool }

export function listTasks({ status, limit = 30 } = {}) {
  let list = store.load().tasks;
  if (status) list = list.filter((t) => t.status === status);
  list = list.slice().sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return { total: list.length, tasks: list.slice(0, Math.min(Number(limit) || 30, 100)).map(publicTask) };
}

function publicTask(t) {
  const { steps, results, ...rest } = t;
  return {
    ...rest,
    progress: { done: results.filter((r) => r.ok).length, total: steps.length },
    currentStep: t.status === 'running' || t.status === 'paused' ? steps[t.currentIndex] : undefined,
    lastResult: results[results.length - 1],
  };
}

export function getTask(id) {
  const t = store.load().tasks.find((x) => x.id === id || x.idempotencyKey === id);
  if (!t) throw new ApiError(404, 'TASK_NOT_FOUND', 'कार्य नहीं मिला');
  return t;
}

export function createTask({ name, goal, steps, idempotencyKey, owner = null }) {
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 50) {
    throw new ApiError(400, 'VALIDATION', 'steps: 1–50 की सूची चाहिए');
  }
  for (const [i, s] of steps.entries()) {
    if (!s || typeof s.op !== 'string' || !VALID_OPS.has(s.op)) {
      throw new ApiError(400, 'VALIDATION', `steps[${i}].op अमान्य (${Object.keys(VALID_OPS).slice(0, 3)}… जैसे op चाहिए; पूरी सूची /v1/status में allowedOps)`);
    }
    if (s.args && typeof s.args !== 'object') throw new ApiError(400, 'VALIDATION', `steps[${i}].args object होना चाहिए`);
    if (s.retries !== undefined && (!Number.isInteger(s.retries) || s.retries < 0 || s.retries > 5)) {
      throw new ApiError(400, 'VALIDATION', `steps[${i}].retries: 0–5`);
    }
    if (opLevel(s.op) >= 3 && s.confirmed !== true) {
      // L3-step बनाते समय स्पष्ट इरादा — चलाते समय फिर भी पुष्टि माँगी जाएगी
    }
  }
  if (idempotencyKey) {
    const existing = store.load().tasks.find((t) => t.idempotencyKey === idempotencyKey && t.owner === owner);
    if (existing) return { task: publicTask(existing), dedup: true };
  }
  const now = new Date().toISOString();
  const task = {
    id: 't_' + crypto.randomBytes(6).toString('hex'),
    name: String(name || 'workflow').slice(0, 80),
    goal: String(goal || '').slice(0, 500),
    owner, idempotencyKey: idempotencyKey ? String(idempotencyKey).slice(0, 120) : null,
    status: 'queued', steps: steps.map((s, i) => ({
      id: 's' + (i + 1), op: s.op, args: s.args || {},
      expectForeground: s.expectForeground || null, retries: s.retries ?? 1,
    })),
    currentIndex: 0, results: [], error: null, pendingConfId: null,
    createdAt: now, updatedAt: now, startedAt: null, finishedAt: null,
  };
  store.update((d) => d.tasks.push(task));
  logEvent('task_created', { taskId: task.id, steps: task.steps.length, owner, queued: runner !== null });
  scheduleRunner();
  return { task: publicTask(task), dedup: false };
}

export function controlTask(id, action, { confirmConfId } = {}) {
  const t = getTask(id);
  if (action === 'pause') {
    if (!['running', 'queued'].includes(t.status)) throw new ApiError(409, 'TASK_STATE', `स्थिति ${t.status} में pause संभव नहीं`);
    if (runner?.taskId === t.id) runner.pause = true;
    else patch(t, { status: 'paused' });
    return publicTask(getTask(t.id));
  }
  if (action === 'resume') {
    if (!['paused', 'failed'].includes(t.status)) throw new ApiError(409, 'TASK_STATE', `स्थिति ${t.status} में resume संभव नहीं`);
    patch(t, {
      status: 'queued', error: null,
      ...(confirmConfId ? { resumeConfId: String(confirmConfId) } : {}),
    });
    logEvent('task_resumed', { taskId: t.id, withConfirm: !!confirmConfId });
    scheduleRunner();
    return publicTask(getTask(t.id));
  }
  if (action === 'cancel') {
    if (['done', 'canceled'].includes(t.status)) throw new ApiError(409, 'TASK_STATE', `पहले से ${t.status}`);
    if (runner?.taskId === t.id) runner.cancel = true;
    patch(t, { status: 'canceled', finishedAt: new Date().toISOString() });
    logEvent('task_canceled', { taskId: t.id });
    return publicTask(getTask(t.id));
  }
  throw new ApiError(400, 'VALIDATION', 'action: pause|resume|cancel');
}

function patch(t, fields) {
  store.update((d) => {
    const i = d.tasks.findIndex((x) => x.id === t.id);
    if (i >= 0) Object.assign(d.tasks[i], fields, { updatedAt: new Date().toISOString() });
  });
  return getTask(t.id);
}

// ---- runner (एक समय में एक) ----
function scheduleRunner() {
  if (runner) return;
  const d = store.load();
  const next = d.tasks.find((t) => t.status === 'queued');
  if (!next) return;
  runner = { taskId: next.id, pause: false, cancel: false };
  runTask(next.id).finally(() => { runner = null; setImmediate(() => scheduleRunner()); });
}

async function runTask(taskId) {
  let t = getTask(taskId);
  patch(t, { status: 'running', startedAt: t.startedAt || new Date().toISOString(), error: null });
  t = getTask(taskId);
  const ctx = { keyId: t.owner || 'task', via: 'workflow' };
  logEvent('task_started', { taskId: t.id, from: t.currentIndex });

  while (t.currentIndex < t.steps.length) {
    if (runner?.taskId !== t.id) return; // cancel-ने runner छोड़ दिया
    if (runner?.cancel) return;
    if (runner?.pause) { finalize(t, 'paused', null); return; }

    const step = t.steps[t.currentIndex];
    const attemptLimit = 1 + (step.retries ?? 1);
    let stepResult = null;
    let lastErr = null;

    for (let attempt = 1; attempt <= attemptLimit; attempt++) {
      try {
        const ctxStep = { ...ctx };
        if (t.resumeConfId && attempt === 1) { ctxStep.confirmedConfId = t.resumeConfId; }
        const data = await execStep(step, ctxStep);
        if (step.expectForeground && data?.foreground && data.foreground !== step.expectForeground) {
          throw Object.assign(new Error(`expectForeground मेल नहीं खाया: ${data.foreground} ≠ ${step.expectForeground}`), { code: 'VERIFY_FAILED' });
        }
        stepResult = { stepId: step.id, op: step.op, ok: true, attempt, ms: Date.now(), data: summarize(data) };
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
        const code = e.code || 'ERROR';
        if (code === 'CONFIRMATION_REQUIRED') {
          patch(t, { status: 'paused', pendingConfId: e.data?.confId, error: { code, message: e.message, confId: e.data?.confId } });
          logEvent('task_paused_confirmation', { taskId: t.id, step: step.id });
          return;
        }
        if (!RETRYABLE.has(code) && code !== 'VERIFY_FAILED') break; // validation जैसी त्रुटि: retry नहीं
        if (attempt < attemptLimit) await new Promise((r) => setTimeout(r, 400 * attempt));
      }
    }

    if (lastErr) {
      const code = lastErr.code || 'ERROR';
      const recoverable = RETRYABLE.has(code) || code === 'VERIFY_FAILED';
      stepResult = { stepId: step.id, op: step.ok ? undefined : step.op, ok: false, attempt: attemptLimit, error: { code, message: lastErr.message } };
      t.results.push(stepResult); persistResults(t);
      if (recoverable) {
        finalize(t, 'paused', { code, message: lastErr.message, step: step.id });
        logEvent('task_paused_error', { taskId: t.id, step: step.id, code });
      } else {
        finalize(t, 'failed', { code, message: lastErr.message, step: step.id });
        logEvent('task_failed', { taskId: t.id, step: step.id, code });
      }
      return;
    }

    t.results.push(stepResult); persistResults(t);
    t.currentIndex++;
    patch(t, { currentIndex: t.currentIndex, resumeConfId: null, pendingConfId: null });
    t = getTask(t.id);
  }
  finalize(t, 'done', null);
  logEvent('task_done', { taskId: t.id, steps: t.steps.length });
}

async function execStep(step, ctx) {
  if (step.op === 'find-tap') return handleFindTap(step.args, ctx);
  if (step.op === 'wait-foreground') return handleWaitForeground(step.args, ctx);
  return handleAction(step.op, step.args, ctx);
}

function summarize(data) {
  if (!data || typeof data !== 'object') return data;
  const { base64, ...rest } = data; // छवि-बेस64 को परिणाम में न रखें (आकार)
  if (base64) rest.imageOmitted = true;
  if (Array.isArray(rest.nodes)) { rest.nodeCount = rest.nodes.length; delete rest.nodes; }
  return rest;
}

function persistResults(t) {
  store.update((d) => {
    const i = d.tasks.findIndex((x) => x.id === t.id);
    if (i >= 0) { d.tasks[i].results = t.results; d.tasks[i].updatedAt = new Date().toISOString(); }
  });
}

function finalize(t, status, error) {
  patch(t, {
    status, error,
    resumeConfId: null,
    ...(status === 'done' || status === 'failed' || status === 'canceled' ? { finishedAt: new Date().toISOString() } : {}),
  });
}

// प्रक्रिया-पुनःआरंभ: अटके running को paused में बदलो (crash-recovery)
export function recoverTasks() {
  const d = store.load();
  let n = 0;
  for (const t of d.tasks) {
    if (t.status === 'running') { t.status = 'paused'; t.error = { code: 'INTERRUPTED', message: 'सर्वर-पुनःआरंभ से रुका; resume करें' }; t.updatedAt = new Date().toISOString(); n++; }
    if (t.status === 'queued' && t.id !== runner?.taskId) { /* queue में रहने दो — scheduleRunner उठाएगा */ }
  }
  if (n) store.save(d);
  if (n) logEvent('tasks_recovered', { count: n });
  scheduleRunner();
  return n;
}

export function taskStats() {
  const recs = store.load().tasks;
  const byStatus = {};
  for (const t of recs) byStatus[t.status] = (byStatus[t.status] || 0) + 1;
  return { total: recs.length, byStatus, running: runner ? runner.taskId : null };
}
