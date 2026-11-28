// ============================================================
// MAB PHONE-SANDBOX v2.1 — agent को sandbox-जैसे tools
// (bash, files, processes, net) सीधे device पर — Termux से।
// Rules: L2=read-only, L3=write/exec; denylist पर tool-confirm
// (tconf_); roots allowlist; timeouts; output caps; पूरा audit।
// ============================================================
import { exec as _exec, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import fssync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { config } from './config.js';
import { logEvent } from './logger.js';

const HOME = os.homedir();
const WS_ROOT = path.join(HOME, 'mab', 'workspace');
const WRITABLE = [HOME, '/sdcard/Download/mab', '/sdcard/Documents/mab', '/sdcard/DCIM/mab'];
const READABLE = [...WRITABLE, '/sdcard', '/storage/emulated/0'];
const MAX_OUT = 200 * 1024;
const MAX_FILE = 2 * 1024 * 1024;
const DEF_TIMEOUT = 20_000, MAX_TIMEOUT = 120_000;

export class ToolError extends Error {
  constructor(status, code, message, data) { super(message); this.status = status; this.code = code; this.data = data; }
}

// ---- tool-confirm store (tconf_) ----
const pendingTools = new Map();
function addToolConfirmation(name, args, ctx) {
  bridgePrune();
  const confId = 'tconf_' + crypto.randomBytes(6).toString('hex');
  pendingTools.set(confId, { name, args, keyId: ctx.keyId, expiresAt: Date.now() + config.confirmTtlMs });
  return confId;
}
function bridgePrune() {
  const now = Date.now();
  for (const [k, v] of pendingTools) if (v.expiresAt < now) pendingTools.delete(k);
}
export function toolsConfirm(confId, ctx) {
  if (!confId || !confId.startsWith('tconf_')) throw new ToolError(400, 'VALIDATION', 'tconf_ confId आवश्यक');
  bridgePrune();
  const c = pendingTools.get(confId);
  if (!c) throw new ToolError(404, 'CONFIRM_NOT_FOUND', 'पुष्टि नहीं मिली या समय समाप्त');
  if (c.keyId !== ctx.keyId) throw new ToolError(403, 'CONFIRM_FORBIDDEN', 'यह पुष्टि दूसरी कुंजी की है');
  pendingTools.delete(confId);
  logEvent('tool_confirmation_used', { confId, tool: c.name, keyId: ctx.keyId });
  return runTool(c.name, c.args, { ...ctx, confirmedToolConf: confId });
}

// ---- guards ----
function resolveIn(p, roots) {
  if (!p || typeof p !== 'string') throw new ToolError(400, 'VALIDATION', 'path आवश्यक');
  const r = path.resolve(p.startsWith('~') ? path.join(HOME, p.slice(1)) : p);
  const ok = roots.some((root) => r === root || r.startsWith(root + path.sep));
  if (!ok) throw new ToolError(403, 'TOOL_PATH_FORBIDDEN', `यह path अनुमत-roots के बाहर है (अनुमत: ${roots.join(', ')})`, { path: r });
  return r;
}
const DENY = [
  [/rm\s+(-[a-z]*\s+)*-[a-z]*[rf]{2,}[a-z]*\s+\/(\s|$)/, 'root पर rm -rf'],
  [/(^|\s)su(\s|$)/, 'su / root-escalation'],
  [/pm\s+(uninstall|clear)/, 'pm uninstall/clear'],
  [/pkg\s+(uninstall|remove)/, 'pkg uninstall'],
  [/(reboot|shutdown|poweroff)/, 'सिस्टम पावर'],
  [/mkfs|dd\s+if=|flash|fastboot/, 'लो-लेवल डिस्क'],
  [/chmod\s+777\s+\//, 'chmod 777 /'],
  [/:\(\)\s*\{.*\}\s*;\s*:/, 'fork-bomb'],
  [/history\s+-c|rm\s+.*\.(bash_history|zsh_history)/, 'history मिटाना'],
];
function dangerOf(name, args) {
  const cmd = String(args.cmd || args.command || '');
  if ((name === 'phone_exec' || name === 'phone_proc') && args.op !== 'ps') {
    for (const [re, why] of DENY) if (re.test(cmd)) return why;
  }
  if (name === 'phone_fs' && args.op === 'rm') {
    const p = path.resolve(String(args.path || ''));
    const shallow = WRITABLE.some((root) => p === root || path.dirname(p) === root);
    if (shallow) return 'मुख्य-फ़ोल्डर का रुम'; 
  }
  if (name === 'phone_pkg' && /uninstall|remove|autoremove|clean/.test(String(args.args || args.cmd || ''))) return 'package हटाना';
  return null;
}

// ---- exec helper ----
function sh(cmd, cwd, timeoutMs, env) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    _exec(cmd, { cwd, timeout: timeoutMs, maxBuffer: 4 * MAX_OUT, env, shell: '/bin/sh' }, (err, stdout, stderr) => {
      let out = String(stdout || '') + (String(stderr || '') ? '\n[stderr]\n' + String(stderr) : '');
      if (out.length > MAX_OUT) out = out.slice(0, 120 * 1024) + '\n…[TRUNCATED]…\n' + out.slice(-60 * 1024);
      resolve({ code: err && err.code !== undefined ? err.code : (err ? 1 : 0), killed: !!(err && err.killed), out, ms: Date.now() - t0 });
    });
  });
}
function toolEnv() {
  return { PATH: process.env.PATH, HOME, TMPDIR: process.env.TMPDIR || path.join(HOME, 'tmp'), LANG: 'en_US.UTF-8', TERM: 'dumb' };
}

// ---- proc registry ----
const procs = new Map();
function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }

// ---- specs ----
export const TOOL_SPECS = {
  phone_exec:  { level: 3, desc: 'bash/sh command (cwd, timeoutMs≤120s) — denylist पर tconf-confirm' },
  phone_fs:    { level: 3, desc: 'fs op: read|write|append|list|mkdir|mv|rm (roots: ~/mab, ~/…, /sdcard/…/mab)' },
  phone_proc:  { level: 3, desc: 'proc op: spawn|ps|kill|log (kill सिर्फ़ spawn-किए procs)' },
  phone_net:   { level: 3, desc: 'phone से http get/post (1MB cap, 20s)' },
  phone_read:  { level: 2, desc: 'read-only: file या list (L2 keys के लिए)' },
  phone_ps:    { level: 2, desc: 'ps -ef + spawn-registry (read-only)' },
};

export async function runTool(name, args = {}, ctx = {}) {
  const spec = TOOL_SPECS[name];
  if (!spec) throw new ToolError(400, 'VALIDATION', `अनजान tool: ${name} (संभव: ${Object.keys(TOOL_SPECS).join(', ')})`);
  const have = (ctx.keyLevel === undefined || ctx.keyLevel === null || ctx.keyLevel === '') ? 3 : Number(ctx.keyLevel);
  if (have < spec.level) {
    logEvent('tool_level_forbidden', { tool: name, keyId: ctx.keyId, have, need: spec.level });
    throw new ToolError(403, 'TOOL_LEVEL_FORBIDDEN', `${name} को L${spec.level} चाहिए (तुम्हारी key L${have})`);
  }
  const why = dangerOf(name, args);
  if (why && !ctx.confirmedToolConf) {
    const confId = addToolConfirmation(name, args, ctx);
    logEvent('tool_confirmation_required', { tool: name, why, keyId: ctx.keyId });
    throw new ToolError(403, 'CONFIRMATION_REQUIRED', `संवेदनशील tool-क्रिया: ${why} — पुष्टि आवश्यक`, { confId, tool: name, expiresInMs: config.confirmTtlMs, hint: '/v1/tool/confirm या phone_confirm से tconf_ भेजें' });
  }
  logEvent('tool_call', { tool: name, keyId: ctx.keyId, via: ctx.via || 'api', argsHead: JSON.stringify(args).slice(0, 200) });
  switch (name) {
    case 'phone_exec': return toolExec(args);
    case 'phone_fs':   return toolFs(args);
    case 'phone_proc': return toolProc(args);
    case 'phone_net':  return toolNet(args);
    case 'phone_read': return toolRead(args);
    case 'phone_ps':   return toolPs();
    default: throw new ToolError(400, 'VALIDATION', 'unhandled');
  }
}

async function toolExec(args) {
  const cmd = String(args.cmd || args.command || '');
  if (!cmd.trim()) throw new ToolError(400, 'VALIDATION', 'cmd आवश्यक');
  const cwd = args.cwd ? resolveIn(args.cwd, WRITABLE) : WS_ROOT;
  const timeoutMs = Math.min(Number(args.timeoutMs) || DEF_TIMEOUT, MAX_TIMEOUT);
  await fs.mkdir(WS_ROOT, { recursive: true });
  const r = await sh(cmd, cwd, timeoutMs, toolEnv());
  return { ok: r.code === 0, code: r.code, killed: r.killed, ms: r.ms, out: r.out };
}

async function toolRead(args) {
  const p = resolveIn(args.path, READABLE);
  const st = await fs.stat(p);
  if (st.isDirectory()) {
    const items = await fs.readdir(p);
    const out = [];
    for (const it of items.slice(0, 500)) {
      try { const s = await fs.stat(path.join(p, it)); out.push({ name: it, dir: s.isDirectory(), size: s.size, mtime: s.mtimeMs }); } catch { out.push({ name: it }); }
    }
    return { path: p, count: out.length, items: out };
  }
  if (st.size > 300 * 1024) {
    const fh = await fs.open(p, 'r');
    const buf = Buffer.alloc(300 * 1024);
    await fh.read(buf, 0, buf.length, 0); await fh.close();
    return { path: p, size: st.size, truncated: true, text: buf.toString('utf8') };
  }
  return { path: p, size: st.size, text: await fs.readFile(p, 'utf8') };
}

async function toolFs(args) {
  const op = String(args.op || '');
  const p = resolveIn(args.path, WRITABLE);
  await fs.mkdir(WS_ROOT, { recursive: true });
  switch (op) {
    case 'read': return toolRead({ path: p });
    case 'write': case 'append': {
      const c = typeof args.content === 'string' ? args.content : String(args.content ?? '');
      if (Buffer.byteLength(c) > MAX_FILE) throw new ToolError(413, 'TOO_BIG', 'content > 2MB');
      await fs.mkdir(path.dirname(p), { recursive: true });
      if (op === 'append') await fs.appendFile(p, c); else await fs.writeFile(p, c);
      return { ok: true, path: p, bytes: Buffer.byteLength(c) };
    }
    case 'list': return toolRead({ path: p });
    case 'mkdir': { await fs.mkdir(p, { recursive: true }); return { ok: true, path: p }; }
    case 'mv': {
      const to = resolveIn(args.to, WRITABLE);
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.rename(p, to); return { ok: true, from: p, to };
    }
    case 'rm': {
      const st = await fs.lstat(p).catch(() => null);
      if (!st) return { ok: true, path: p, gone: true };
      if (p === HOME || p === WS_ROOT) throw new ToolError(403, 'TOOL_PATH_FORBIDDEN', 'root खुद नहीं मिटाते');
      await fs.rm(p, { recursive: !!args.recursive, force: true });
      return { ok: true, path: p, removed: true };
    }
    default: throw new ToolError(400, 'VALIDATION', 'op: read|write|append|list|mkdir|mv|rm');
  }
}

async function toolProc(args) {
  const op = String(args.op || 'ps');
  if (op === 'spawn') {
    const cmd = String(args.cmd || '');
    if (!cmd.trim()) throw new ToolError(400, 'VALIDATION', 'cmd आवश्यक');
    const cwd = args.cwd ? resolveIn(args.cwd, WRITABLE) : WS_ROOT;
    const id = 'p_' + crypto.randomBytes(3).toString('hex');
    const logf = path.join(WS_ROOT, '.procs', id + '.log');
    await fs.mkdir(path.dirname(logf), { recursive: true });
    const out = fssync.openSync(logf, 'a');
    const child = spawn('/bin/sh', ['-c', cmd], { cwd, env: toolEnv(), detached: true, stdio: ['ignore', out, out] });
    child.unref();
    procs.set(id, { pid: child.pid, cmd, logf, startedAt: new Date().toISOString(), cwd });
    fssync.closeSync(out);
    return { ok: true, id, pid: child.pid, log: logf, hint: 'phone_proc op=log id=' + id };
  }
  if (op === 'ps') return toolPs();
  if (op === 'log') {
    const pr = procs.get(String(args.id || ''));
    if (!pr) throw new ToolError(404, 'PROC_NOT_FOUND', 'यह id spawn-registry में नहीं (सिर्फ़ spawn-किए procs)');
    const tail = Math.min(Number(args.tail) || 100, 1000);
    const buf = await fs.readFile(pr.logf, 'utf8').catch(() => '');
    const lines = buf.split('\n');
    return { id: args.id, pid: pr.pid, cmd: pr.cmd, alive: alive(pr.pid), tail: lines.slice(-tail).join('\n') };
  }
  if (op === 'kill') {
    const pr = procs.get(String(args.id || ''));
    const pid = pr ? pr.pid : Number(args.pid);
    const entry = [...procs.values()].find((x) => x.pid === pid);
    if (!pr && !entry) throw new ToolError(403, 'PROC_FOREIGN', 'kill सिर्फ़ phone_proc से spawn-किए procs पर (सिस्टम-proc नहीं)');
    try { process.kill(pid, 'SIGTERM'); } catch {}
    setTimeout(() => { try { process.kill(pid, 'SIGKILL'); } catch {} }, 3000).unref?.();
    procs.delete(pr ? String(args.id) : (entry && Object.keys(procs).find?.(k => procs.get(k)?.pid === pid) || String(args.id)));
    return { ok: true, pid, sigterm: true };
  }
  throw new ToolError(400, 'VALIDATION', 'op: spawn|ps|kill|log');
}

async function toolPs() {
  const r = await sh('ps -ef 2>/dev/null | head -80', WS_ROOT, 10_000, toolEnv());
  const mine = [];
  for (const [id, pr] of procs) mine.push({ id, pid: pr.pid, cmd: pr.cmd, alive: alive(pr.pid), startedAt: pr.startedAt });
  return { procs: mine, systemHead: r.out.slice(0, 8 * 1024) };
}

async function toolNet(args) {
  const op = String(args.op || 'get');
  const url = String(args.url || '');
  if (!/^https?:\/\//.test(url)) throw new ToolError(400, 'VALIDATION', 'url http(s) होना चाहिए');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20_000);
  try {
    const res = await fetch(url, {
      method: op === 'post' ? 'POST' : 'GET',
      headers: { ...(args.headers || {}), ...(op === 'post' && args.body ? { 'content-type': 'application/json' } : {}) },
      body: op === 'post' ? (typeof args.body === 'string' ? args.body : JSON.stringify(args.body)) : undefined,
      signal: ctl.signal,
    });
    const text = await res.text();
    return { status: res.status, ok: res.ok, headers: Object.fromEntries([...res.headers].slice(0, 20)), text: text.length > 1024 * 1024 ? text.slice(0, 1024 * 1024) + '…[TRUNC]' : text };
  } catch (e) {
    throw new ToolError(504, 'NET_FAIL', 'phone-net fail: ' + (e?.message || String(e)));
  } finally { clearTimeout(t); }
}

// sandbox-bootstrap: workspace dir बनाओ (import पर)
fssync.mkdirSync(WS_ROOT, { recursive: true });
