import { WebSocketServer } from 'ws';
import crypto from 'node:crypto';
import { config, ALLOWED_OPS } from './config.js';
import { ensureAppToken } from './key-store.js';
import { logEvent } from './logger.js';

// एक ही ऐप-कनेक्शन ब्रिज। नया कनेक्शन पुराने को बदलता है (phone restart / reconnect)।
// ऐप प्रोटोकॉल (JSON):
//   server→app: { id, op, args }
//   app→server: { id, ok, data?, error?: { code, message } }
//   app→server: { event: 'hello'|'panic'|'resume', ... } / hello: { id, op:'hello', args:{ device } }

let seq = 0;

class Bridge {
  constructor() {
    this.socket = null;
    this.deviceInfo = null;
    this.lastSeenAt = null;
    this.lastForeground = null;
    this.queue = [];
    this.draining = false;
    this.pending = new Map(); // id -> { resolve, reject, timer }
    this.panic = false;
    this.task = null; // { app, startedAt, startedBy, idleTimer }
    this.confirmations = new Map(); // confId -> { action, args, keyId, via, createdAt, expiresAt }
    this.stats = { wsConnects: 0, ops: 0, opsFailed: 0 };
  }

  get connected() { return !!this.socket && this.socket.readyState === 1; }

  attach(httpServer) {
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
    httpServer.on('upgrade', (req, socket, head) => {
      let url;
      try { url = new URL(req.url, 'http://localhost'); } catch { socket.destroy(); return; }
      if (url.pathname !== '/app') {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); socket.destroy(); return;
      }
      const token = url.searchParams.get('token') || '';
      if (token.length < 16 || token !== ensureAppToken()) {
        logEvent('ws_auth_failed', { ip: req.socket.remoteAddress });
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); socket.destroy(); return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit('connection', ws, req));
    });
    this.wss.on('connection', (ws) => {
      if (this.socket) { try { this.socket.close(4001, 'replaced-by-new-connection'); } catch { /* */ } }
      this.socket = ws;
      this.stats.wsConnects++;
      this.lastSeenAt = new Date().toISOString();
      logEvent('device_connected', { ip: ws._socket?.remoteAddress });
      ws.on('message', (buf) => this._onMessage(buf));
      ws.on('close', () => {
        if (this.socket !== ws) return;
        this.socket = null;
        this.deviceInfo = null;
        this._failAllPending('DEVICE_OFFLINE', 'फोन-ऐप (bridge) का कनेक्शन टूट गया');
        logEvent('device_disconnected', {});
      });
      ws.on('error', () => { try { ws.close(); } catch { /* */ } });
    });
  }

  _onMessage(buf) {
    let msg;
    try { msg = JSON.parse(buf.toString('utf8')); } catch { return; }
    if (msg.event === 'panic') {
      this.panic = true;
      logEvent('panic_on', { source: 'device' });
      this._failAllPending('DEVICE_IN_PANIC', 'Panic Stop सक्रिय है — ऐप में Resume दबाएँ');
      return;
    }
    if (msg.event === 'resume') { this.panic = false; logEvent('panic_off', { source: 'device' }); return; }
    if (msg.event === 'foreground') {
      if (msg.pkg && msg.pkg !== this.lastForeground) {
        this.lastForeground = String(msg.pkg);
        this.lastSeenAt = new Date().toISOString();
        logEvent('foreground_changed', { pkg: this.lastForeground });
      }
      return;
    }
    if (msg.op === 'hello') {
      this.deviceInfo = (msg.args && msg.args.device) ? msg.args.device : null;
      if (msg.args && msg.args.foreground) this.lastForeground = String(msg.args.foreground);
      this.lastSeenAt = new Date().toISOString();
      this._reply(msg.id, { serverVersion: config.version, confirmTtlMs: config.confirmTtlMs, allowedOps: ALLOWED_OPS });
      return;
    }
    if (msg.data && msg.data.foreground) this.lastForeground = String(msg.data.foreground);
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    clearTimeout(p.timer);
    this.draining = false;
    if (msg.ok) p.resolve(msg.data ?? {});
    else {
      this.stats.opsFailed++;
      p.reject(Object.assign(new Error(msg.error?.message || 'डिवाइस त्रुटि'), { code: msg.error?.code || 'DEVICE_ERROR' }));
    }
    if (this.queue.length) setImmediate(() => this._drain());
  }

  _reply(id, data) { if (this.connected) this.socket.send(JSON.stringify({ id, ok: true, data })); }

  _failAllPending(code, message) {
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(Object.assign(new Error(message), { code })); }
    this.pending.clear();
    this.draining = false;
    if (this.queue.length) {
      const q = this.queue.splice(0);
      for (const j of q) j.reject(Object.assign(new Error(message), { code }));
    }
  }

  // सीरियलाइज़्ड डिवाइस-कॉल: एक समय में एक op, बाकी कतार में (क्रम बना रहता है)
  callDevice(op, args = {}, timeoutMs = config.deviceOpTimeoutMs) {
    return new Promise((resolve, reject) => {
      if (this.panic) return reject(Object.assign(new Error('Panic Stop सक्रिय है — ऐप में Resume दबाएँ'), { code: 'DEVICE_IN_PANIC' }));
      if (!this.connected) return reject(Object.assign(new Error('फोन-ऐप (bridge) जुड़ा नहीं है'), { code: 'DEVICE_OFFLINE' }));
      if (this.queue.length >= config.queueMax) return reject(Object.assign(new Error('आदेश-कतार भरी है, थोड़ी देर बाद पुनः प्रयास करें'), { code: 'DEVICE_BUSY' }));
      this.queue.push({ op, args, timeoutMs, resolve, reject });
      setImmediate(() => this._drain());
    });
  }

  _drain() {
    if (this.draining) return;
    const job = this.queue.shift();
    if (!job) return;
    if (!this.connected) {
      this.queue.unshift(job);
      this._failAllPending('DEVICE_OFFLINE', 'फोन-ऐप (bridge) जुड़ा नहीं है');
      return;
    }
    this.draining = true;
    const id = 'c' + (++seq) + '_' + Date.now().toString(36);
    const timer = setTimeout(() => {
      this.pending.delete(id);
      this.stats.opsFailed++;
      this.draining = false;
      job.reject(Object.assign(new Error(`डिवाइस ने ${(job.timeoutMs / 1000).toFixed(1)}s में उत्तर नहीं दिया`), { code: 'DEVICE_TIMEOUT' }));
      if (this.queue.length) setImmediate(() => this._drain());
    }, job.timeoutMs);
    this.pending.set(id, { resolve: job.resolve, reject: job.reject, timer });
    this.stats.ops++;
    try { this.socket.send(JSON.stringify({ id, op: job.op, args: job.args })); }
    catch (e) {
      clearTimeout(timer); this.pending.delete(id); this.draining = false;
      job.reject(Object.assign(new Error('डिवाइस को भेजना विफल'), { code: 'DEVICE_OFFLINE' }));
      if (this.queue.length) setImmediate(() => this._drain());
    }
  }

  // ---- कार्य (task) प्रबंधन ----
  startTask(app, ctx) {
    if (this.task?.idleTimer) clearTimeout(this.task.idleTimer);
    this.task = {
      app, startedAt: new Date().toISOString(),
      startedBy: `${ctx.via}:${ctx.keyId}`, idleTimer: null,
    };
    this.task.idleTimer = setTimeout(() => {
      logEvent('task_idle_expired', { app: this.task?.app });
      this.task = null;
    }, config.taskIdleMs);
    this.task.idleTimer.unref?.();
    logEvent('task_started', { app, via: ctx.via, keyId: ctx.keyId });
  }

  stopTask(reason, ctx) {
    const t = this.task;
    if (t?.idleTimer) clearTimeout(t.idleTimer);
    this.task = null;
    this._failAllPending('TASK_STOPPED', 'कार्य रोका गया (stop)');
    logEvent('task_stopped', { reason, via: ctx?.via, keyId: ctx?.keyId, hadTask: !!t });
    return t;
  }

  // ---- पुष्टि (confirmation) प्रबंधन ----
  addConfirmation(action, args, ctx) {
    const confId = 'conf_' + crypto.randomBytes(8).toString('hex');
    this.confirmations.set(confId, { action, args, keyId: ctx.keyId, via: ctx.via, createdAt: Date.now(), expiresAt: Date.now() + config.confirmTtlMs });
    logEvent('confirmation_required', { confId, action, keyId: ctx.keyId, via: ctx.via });
    return confId;
  }

  // पुष्टि को consume किए बिना देखें (confirm एंडपॉइंट के लिए) — consume handleAction करता है
  peekConfirmation(confId) {
    const c = this.confirmations.get(confId);
    if (!c) return null;
    if (c.expiresAt < Date.now()) { this.confirmations.delete(confId); return null; }
    return c;
  }

  takeConfirmation(confId) {
    const c = this.confirmations.get(confId);
    if (!c) return null;
    this.confirmations.delete(confId);
    if (c.expiresAt < Date.now()) return null;
    return c;
  }

  pruneConfirmations() {
    const now = Date.now();
    for (const [id, c] of this.confirmations) if (c.expiresAt < now) this.confirmations.delete(id);
  }
}

export const bridge = new Bridge();
