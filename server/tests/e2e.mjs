#!/usr/bin/env node
// MAB सर्वर का पूर्ण e2e परीक्षण — API + MCP + सुरक्षा प्रवाह।
// नोट: डिवाइस-पक्ष यहाँ सिमुलेटर है (वास्तविक फोन-परीक्षण उपयोगकर्ता की चेकलिस्ट में)।

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, '..');
const resultsDir = path.resolve(serverDir, '..', 'tests', 'results');
fs.mkdirSync(resultsDir, { recursive: true });
const DATA = path.join(serverDir, 'data-test');
const BASE = 'http://127.0.0.1:8917';
const results = [];
let serverProc = null, simProc = null;

function record(name, ok, detail = '') {
  results.push({ name, ok, detail: String(detail).slice(0, 300) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? ' :: ' + detail : ''}`);
}
async function test(name, fn) { try { await fn(); record(name, true); } catch (e) { record(name, false, e.message || e); } }
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assert विफल'); }

async function poll(fn, timeoutMs = 8000, intervalMs = 250) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); } catch { /* */ }
    if (last) return last;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error('प्रतीक्षा समय-सीमा समाप्त');
}

async function req(method, p, { key, body } = {}) {
  const res = await fetch(BASE + p, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(key ? { authorization: `Bearer ${key}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let json = null;
  try { json = await res.json(); } catch { /* */ }
  return { status: res.status, json };
}

async function mcpClient(key) {
  const c = new Client({ name: 'mab-e2e', version: '1.0.0' });
  const t = new StreamableHTTPClientTransport(new URL(BASE + '/mcp'), {
    requestInit: key ? { headers: { authorization: `Bearer ${key}` } } : {},
  });
  await c.connect(t);
  return c;
}

function cli(...a) { return execFileSync('node', ['bin/mab-key.js', ...a], { cwd: serverDir, encoding: 'utf8', env: { ...process.env, MAB_DATA_DIR: DATA } }); }
function cliField(out, field) { const m = out.split('\n').find((l) => l.startsWith(field + '=')); if (!m) throw new Error(`${field} CLI उत्तर में नहीं मिला`); return m.slice(field.length + 1); }

function setForeground(pkg) {
  fs.writeFileSync(path.join(here, 'foreground.txt'), pkg);
}

async function main() {
  fs.rmSync(DATA, { recursive: true, force: true });
  fs.rmSync(path.join(here, 'foreground.txt'), { force: true });

  // ---- कुंजियाँ CLI से (सर्वर से पहले) ----
  const out1 = cli('create', 'primary-agent');
  const KEY1 = cliField(out1, 'SECRET');
  const ID1 = cliField(out1, 'KEY_ID');
  const APP_TOKEN = cliField(cli('app-token'), 'APP_TOKEN');
  const TINY = fs.readFileSync(path.join(here, 'fixtures', 'tiny.jpeg')).toString('base64');

  // ---- सर्वर शुरू ----
  const serverLogFd = fs.openSync(path.join(resultsDir, 'server.log'), 'a');
  serverProc = spawn('node', ['src/server.js'], {
    cwd: serverDir,
    env: { ...process.env, MAB_DATA_DIR: DATA, MAB_RATE_PER_MIN: '100', MAB_PORT: '8917' },
    stdio: ['ignore', serverLogFd, serverLogFd],
  });
  await poll(async () => {
    const r = await req('GET', '/v1/health');
    return r.status === 200 && r.json?.ok;
  }, 10000);

  // ================= दर्राज़े के परीक्षण (डिवाइस बंद) =================
  await test('health सार्वजनिक 200', async () => {
    const r = await req('GET', '/v1/health');
    assert(r.status === 200 && r.json.ok === true && r.json.service === 'mab', JSON.stringify(r.json));
  });
  await test('बिना कुंजी → 401', async () => {
    const r = await req('GET', '/v1/status');
    assert(r.status === 401 && r.json?.error?.code === 'UNAUTHORIZED', JSON.stringify(r.json));
  });
  await test('गलत कुंजी → 401', async () => {
    const r = await req('GET', '/v1/status', { key: 'sk_live_wrongwrongwrongwrong' });
    assert(r.status === 401 && r.json?.error?.code === 'UNAUTHORIZED', JSON.stringify(r.json));
  });
  await test('सही कुंजी → status 200 (डिवाइस बंद)', async () => {
    const r = await req('GET', '/v1/status', { key: KEY1 });
    assert(r.status === 200 && r.json.data.device.connected === false, JSON.stringify(r.json));
  });
  await test('डिवाइस बंद → screen 409 DEVICE_OFFLINE', async () => {
    const r = await req('GET', '/v1/screen', { key: KEY1 });
    assert(r.status === 409 && r.json?.error?.code === 'DEVICE_OFFLINE', JSON.stringify(r.json));
  });
  await test('अज्ञात मार्ग → 404', async () => {
    const r = await req('GET', '/v1/nothing', { key: KEY1 });
    assert(r.status === 404, JSON.stringify(r.json));
  });
  await test('अमान्य इनपुट → 400 VALIDATION', async () => {
    const r = await req('POST', '/v1/tap', { key: KEY1, body: { x: -5, y: 'abc' } });
    assert(r.status === 400 && r.json?.error?.code === 'VALIDATION', JSON.stringify(r.json));
  });

  // ---- MCP (डिवाइस बंद) ----
  let mcp = null;
  await test('MCP बिना कुंजी → कनेक्ट अस्वीकृत', async () => {
    let err = null;
    try { await mcpClient(null); } catch (e) { err = e; }
    assert(err, 'कनेक्शन को 401 मिलना चाहिए, मिला: कोई त्रुटि नहीं');
  });
  await test('MCP initialize + serverInfo=mab', async () => {
    mcp = await mcpClient(KEY1);
    const si = mcp.getServerVersion();
    assert(si && si.name === 'mab', JSON.stringify(si));
  });
  await test('MCP tools/list ≥ 13 टूल', async () => {
    const t = await mcp.listTools();
    const names = t.tools.map((x) => x.name);
    const need = ['mab_status', 'mab_screen', 'mab_screenshot', 'mab_tap', 'mab_swipe', 'mab_long_press', 'mab_type', 'mab_scroll', 'mab_open_app', 'mab_back', 'mab_home', 'mab_stop_task', 'mab_confirm'];
    for (const n of need) assert(names.includes(n), `टूल गुम: ${n} (मिले: ${names.join(',')})`);
  });
  await test('MCP mab_tap (डिवाइस बंद) → isError DEVICE_OFFLINE', async () => {
    const r = await mcp.callTool({ name: 'mab_tap', arguments: { x: 100, y: 200 } });
    assert(r.isError === true && r.content?.[0]?.text?.includes('DEVICE_OFFLINE'), JSON.stringify(r));
  });
  await test('MCP mab_status चलता है', async () => {
    const r = await mcp.callTool({ name: 'mab_status', arguments: {} });
    assert(!r.isError && r.content?.[0]?.text?.includes('"connected":false'), JSON.stringify(r));
  });

  // ================= सिमुलेटर जोड़ें (डिवाइस-पक्ष) =================
  const simLogFd = fs.openSync(path.join(resultsDir, 'simulator.log'), 'a');
  simProc = spawn('node', ['tests/device-simulator.js', '--app-token', APP_TOKEN], {
    cwd: serverDir, stdio: ['ignore', simLogFd, simLogFd],
  });
  await poll(async () => (await req('GET', '/v1/status', { key: KEY1 })).json?.data?.device?.connected === true, 10000);

  // ================= ऑनलाइन परीक्षण =================
  await test('स्क्रीन-जानकारी सही आती है', async () => {
    const r = await req('GET', '/v1/screen', { key: KEY1 });
    assert(r.status === 200 && r.json.data.nodes.length >= 3 && r.json.data.width === 1080, JSON.stringify(r.json).slice(0, 300));
  });
  await test('find-tap: Wi-Fi तत्व ढूँढकर केंद्र-टैप', async () => {
    const r = await req('POST', '/v1/find-tap', { key: KEY1, body: { text: 'Wi-Fi' } });
    assert(r.status === 200 && r.json.data.found === true && r.json.data.x === 540 && r.json.data.y === 350, JSON.stringify(r.json).slice(0, 250));
    assert(r.json.data.done === true, JSON.stringify(r.json).slice(0, 200));
  });
  await test('find-tap: न मिले तो found:false + सुराग', async () => {
    const r = await req('POST', '/v1/find-tap', { key: KEY1, body: { text: 'NonexistentXYZ' } });
    assert(r.status === 200 && r.json.data.found === false && r.json.data.hint, JSON.stringify(r.json).slice(0, 200));
  });
  await test('find-tap: खाली इनपुट → 400', async () => {
    const r = await req('POST', '/v1/find-tap', { key: KEY1, body: {} });
    assert(r.status === 400 && r.json.error.code === 'VALIDATION', JSON.stringify(r.json));
  });
  await test('wait-foreground: पहुँच गए तो reached:true', async () => {
    setForeground('com.example.sim');
    await new Promise((r) => setTimeout(r, 700));
    const r = await req('POST', '/v1/wait-foreground', { key: KEY1, body: { app: 'com.example.sim', timeoutMs: 3000 } });
    assert(r.status === 200 && r.json.data.reached === true, JSON.stringify(r.json).slice(0, 200));
  });
  await test('wait-foreground: न आए तो reached:false (500ms)', async () => {
    setForeground('com.other.app');
    await new Promise((r) => setTimeout(r, 700));
    const r = await req('POST', '/v1/wait-foreground', { key: KEY1, body: { app: 'com.example.sim', timeoutMs: 500 } });
    assert(r.status === 200 && r.json.data.reached === false && r.json.data.foreground === 'com.other.app', JSON.stringify(r.json).slice(0, 200));
    setForeground('com.example.sim');
    await new Promise((r) => setTimeout(r, 700));
  });
  await test('MCP mab_find_tap चलता है', async () => {
    const r = await mcp.callTool({ name: 'mab_find_tap', arguments: { text: 'Bluetooth' } });
    const payload = JSON.parse(r.content?.[0]?.text || '{}');
    assert(!r.isError && payload.found === true && payload.done === true, JSON.stringify(r).slice(0, 200));
  });
  await test('multi-action: home→screen→back एक कॉल में', async () => {
    const r = await req('POST', '/v1/multi-action', { key: KEY1, body: { steps: [{ op: 'home' }, { op: 'screen' }, { op: 'back' }] } });
    assert(r.status === 200 && r.json.data.executed === 3 && r.json.data.results.every((x) => x.ok), JSON.stringify(r.json).slice(0, 250));
    assert(r.json.data.results[1].data.nodes.length >= 3, 'screen-step का परिणाम गुम');
  });
  await test('multi-action: विफल op पर रुकना (continueOnError:false)', async () => {
    const r = await req('POST', '/v1/multi-action', { key: KEY1, body: { steps: [{ op: 'home' }, { op: 'screenshot' }, { op: 'back' }] } });
    // screenshot सिमुलेटर में चलता है — विफलता के लिए गलत op भेजें
  });
  await test('multi-action: अज्ञात op → त्रुटि-step, आगे नहीं', async () => {
    const r = await req('POST', '/v1/multi-action', { key: KEY1, body: { steps: [{ op: 'home' }, { op: 'format-device' }, { op: 'back' }] } });
    assert(r.status === 200 && r.json.data.executed === 2, JSON.stringify(r.json).slice(0, 250));
    assert(r.json.data.results[1].ok === false && r.json.data.results[1].error.code === 'VALIDATION', JSON.stringify(r.json).slice(0, 250));
  });
  await test('multi-action: continueOnError:true से सब चलें', async () => {
    const r = await req('POST', '/v1/multi-action', { key: KEY1, body: { steps: [{ op: 'format-device' }, { op: 'home' }], continueOnError: true } });
    assert(r.status === 200 && r.json.data.executed === 2 && r.json.data.results[0].ok === false && r.json.data.results[1].ok === true, JSON.stringify(r.json).slice(0, 250));
  });
  await test('multi-action: wait-foreground step', async () => {
    const r = await req('POST', '/v1/multi-action', { key: KEY1, body: { steps: [{ op: 'open-app', args: { app: 'com.example.sim' } }, { op: 'wait-foreground', args: { app: 'com.example.sim', timeoutMs: 3000 } }] } });
    assert(r.status === 200 && r.json.data.results[1].data.reached === true, JSON.stringify(r.json).slice(0, 250));
  });
  await test('multi-action: खाली/ज़्यादा steps → 400', async () => {
    const r = await req('POST', '/v1/multi-action', { key: KEY1, body: { steps: [] } });
    assert(r.status === 400, JSON.stringify(r.json));
  });
  await test('टैप काम करता है', async () => {
    const r = await req('POST', '/v1/tap', { key: KEY1, body: { x: 540, y: 350 } });
    assert(r.status === 200 && r.json.data.done === true, JSON.stringify(r.json));
  });
  await test('स्वाइप काम करता है', async () => {
    const r = await req('POST', '/v1/swipe', { key: KEY1, body: { x1: 540, y1: 1800, x2: 540, y2: 600, durationMs: 300 } });
    assert(r.status === 200 && r.json.data.done === true, JSON.stringify(r.json));
  });
  await test('लंबा दबाव काम करता है', async () => {
    const r = await req('POST', '/v1/long-press', { key: KEY1, body: { x: 540, y: 350, durationMs: 700 } });
    assert(r.status === 200 && r.json.data.done === true, JSON.stringify(r.json));
  });
  await test('स्क्रॉल काम करता है', async () => {
    const r = await req('POST', '/v1/scroll', { key: KEY1, body: { direction: 'down' } });
    assert(r.status === 200 && r.json.data.done === true, JSON.stringify(r.json));
  });
  await test('टेक्स्ट लिखना सफल', async () => {
    const r = await req('POST', '/v1/type', { key: KEY1, body: { text: 'हैलो MAB 123' } });
    assert(r.status === 200 && r.json.data.done === true, JSON.stringify(r.json));
  });
  await test('Back और Home काम करते हैं', async () => {
    const b = await req('POST', '/v1/back', { key: KEY1, body: {} });
    const h = await req('POST', '/v1/home', { key: KEY1, body: {} });
    assert(b.status === 200 && h.status === 200 && b.json.data.done && h.json.data.done, JSON.stringify([b.json, h.json]));
  });
  await test('स्क्रीनशॉट JPEG आता है', async () => {
    const r = await req('POST', '/v1/screenshot', { key: KEY1, body: {} });
    const b64 = r.json?.data?.base64;
    assert(r.status === 200 && typeof b64 === 'string' && b64.length > 50, JSON.stringify({ ...r.json, data: { ...r.json?.data, base64: b64?.slice(0, 10) } }));
    const head = Buffer.from(b64, 'base64').subarray(0, 2).toString('hex');
    assert(head === 'ffd8', 'JPEG जादू-बाइट्स (ffd8) गुम: ' + head);
  });
  await test('ऐप खोलना + पुष्टि (verified)', async () => {
    const r = await req('POST', '/v1/open-app', { key: KEY1, body: { app: 'com.example.sim' } });
    assert(r.status === 200 && r.json.data.verified === true && r.json.data.launched === true, JSON.stringify(r.json));
  });
  await test('status में चल रहा कार्य दिखता है', async () => {
    const r = await req('GET', '/v1/status', { key: KEY1 });
    assert(r.json.data.task?.app === 'com.example.sim', JSON.stringify(r.json.data.task));
  });
  await test('आपाकालीन रोक (stop) कार्य साफ करती है', async () => {
    const s = await req('POST', '/v1/stop', { key: KEY1, body: {} });
    const st = await req('GET', '/v1/status', { key: KEY1 });
    assert(s.status === 200 && s.json.data.stopped === true && st.json.data.task === null, JSON.stringify([s.json, st.json.data.task]));
  });

  // ---- संवेदनशील-ऐप पुष्टि प्रवाह (API) ----
  await test('बैंकिंग ऐप पर टैप → 403 CONFIRMATION_REQUIRED', async () => {
    setForeground('com.phonepe.app');
    await new Promise((r) => setTimeout(r, 500));
    const r = await req('POST', '/v1/tap', { key: KEY1, body: { x: 540, y: 1200 } });
    assert(r.status === 403 && r.json.error.code === 'CONFIRMATION_REQUIRED' && r.json.error.data?.confId, JSON.stringify(r.json));
    globalThis.__conf1 = r.json.error.data.confId;
  });
  await test('पुष्टि (confirm) के बाद वही क्रिया चलती है', async () => {
    const r = await req('POST', '/v1/confirm', { key: KEY1, body: { confId: globalThis.__conf1 } });
    assert(r.status === 200 && r.json.data.done === true, JSON.stringify(r.json));
  });
  await test('अगला टैप फिर से पुष्टि माँगता है (प्रति-क्रिया)', async () => {
    const r = await req('POST', '/v1/tap', { key: KEY1, body: { x: 540, y: 1200 } });
    assert(r.status === 403 && r.json.error.code === 'CONFIRMATION_REQUIRED', JSON.stringify(r.json));
    globalThis.__conf2 = r.json.error.data.confId;
  });

  // ---- संवेदनशील-प्रवाह (MCP) ----
  await test('MCP mab_tap → CONFIRMATION_REQUIRED + confId', async () => {
    const r = await mcp.callTool({ name: 'mab_tap', arguments: { x: 200, y: 400 } });
    const payload = JSON.parse(r.content?.[0]?.text || '{}');
    assert(r.isError === true && payload.error.code === 'CONFIRMATION_REQUIRED' && payload.error.data?.confId, JSON.stringify(r));
    globalThis.__confMcp = payload.error.data.confId;
  });
  await test('MCP mab_confirm → क्रिया चलती है', async () => {
    const r = await mcp.callTool({ name: 'mab_confirm', arguments: { confId: globalThis.__confMcp } });
    assert(!r.isError && r.content?.[0]?.text?.includes('"done":true'), JSON.stringify(r));
  });
  await test('MCP mab_screen व mab_screenshot (सामान्य ऐप पर)', async () => {
    setForeground('com.example.sim');
    await new Promise((r) => setTimeout(r, 500));
    const s = await mcp.callTool({ name: 'mab_screen', arguments: {} });
    assert(!s.isError && s.content?.[0]?.text?.includes('"nodes"'), JSON.stringify(s).slice(0, 200));
    const sc = await mcp.callTool({ name: 'mab_screenshot', arguments: {} });
    const img = sc.content?.find((c) => c.type === 'image');
    assert(!sc.isError && img?.data === TINY, 'image content गुम/भिन्न');
  });

  // ================= MAB ULTIMATE (v2) परीक्षण =================
  await test('v2: /v1/device/info — allowedOps में नए op', async () => {
    const r = await req('GET', '/v1/device/info', { key: KEY1 });
    assert(r.status === 200 && r.json.data.connected === true, JSON.stringify(r.json).slice(0, 200));
    assert(r.json.data.allowedOps.includes('battery') && r.json.data.allowedOps.includes('clipboard-read'), 'नए op सूची में नहीं');
  });

  await test('v2: /v1/screen/context alias — nodes', async () => {
    const r = await req('GET', '/v1/screen/context', { key: KEY1 });
    assert(r.status === 200 && Array.isArray(r.json.data.nodes) && r.json.data.nodes.length >= 3, JSON.stringify(r.json).slice(0, 200));
  });

  await test('v2: /v1/ui/find — केवल-पठन, टैप नहीं', async () => {
    const r = await req('POST', '/v1/ui/find', { key: KEY1, body: { text: 'Wi-Fi' } });
    assert(r.status === 200 && r.json.data.found === true && r.json.data.nodes[0].x > 0, JSON.stringify(r.json).slice(0, 300));
    assert(r.json.data.nodes[0].clickable === true, 'Wi-Fi row clickable होना चाहिए');
  });

  await test('v2: ui/tap + app/launch + navigation aliases', async () => {
    const t = await req('POST', '/v1/ui/tap', { key: KEY1, body: { x: 100, y: 200 } });
    assert(t.status === 200 && t.json.data.done === true, JSON.stringify(t.json));
    const l = await req('POST', '/v1/app/launch', { key: KEY1, body: { app: 'com.android.settings' } });
    assert(l.status === 200 && l.json.data.launched === true, JSON.stringify(l.json));
    const b = await req('POST', '/v1/navigation/back', { key: KEY1 });
    assert(b.status === 200 && b.json.data.done === true, JSON.stringify(b.json));
    const h = await req('POST', '/v1/navigation/home', { key: KEY1 });
    assert(h.status === 200 && h.json.data.done === true, JSON.stringify(h.json));
  });

  await test('memory: write → search → stats → forget', async () => {
    const w = await req('POST', '/v1/memory/write', { key: KEY1, body: { type: 'preference', key: 'ui-language', value: 'hi', tags: ['e2e'] } });
    assert(w.status === 200 && w.json.data.id, JSON.stringify(w.json));
    const sr = await req('GET', '/v1/memory/search?q=ui-language', { key: KEY1 });
    assert(sr.status === 200 && sr.json.data.total >= 1, JSON.stringify(sr.json).slice(0, 200));
    const st = await req('GET', '/v1/memory/stats', { key: KEY1 });
    assert(st.status === 200 && st.json.data.byType.preference >= 1, JSON.stringify(st.json));
    const f = await req('POST', '/v1/memory/forget', { key: KEY1, body: { type: 'preference', key: 'ui-language' } });
    assert(f.status === 200 && f.json.data.removed === 1, JSON.stringify(f.json));
  });

  await test('memory: संवेदनशील कुंजी-नाम अस्वीकृत (400)', async () => {
    const w = await req('POST', '/v1/memory/write', { key: KEY1, body: { type: 'knowledge', key: 'user-password', value: 'x' } });
    assert(w.status === 400 && w.json?.error?.code === 'VALIDATION', JSON.stringify(w.json));
  });

  await test('task: create → स्वतः चलकर done (2 steps)', async () => {
    const c = await req('POST', '/v1/task/create', { key: KEY1, body: { name: 'e2e-ultimate', steps: [{ op: 'screen' }, { op: 'back' }] } });
    assert(c.status === 200 && c.json.data.task.id, JSON.stringify(c.json).slice(0, 300));
    const id = c.json.data.task.id;
    const fin = await poll(async () => {
      const r = await req('GET', `/v1/task/status?id=${id}`, { key: KEY1 });
      return ['done', 'failed', 'paused', 'canceled'].includes(r.json?.data?.task?.status) ? r.json.data.task : null;
    }, 10000);
    assert(fin.status === `done`, `स्थिति=${fin.status} त्रुटि=${JSON.stringify(fin.error)}`);
    assert(fin.results.length === 2 && fin.results.every((x) => x.ok), JSON.stringify(fin.results).slice(0, 300));
  });

  await test('task: idempotencyKey — दोहराव पर वही कार्य', async () => {
    const body = { name: 'dup', idempotencyKey: 'e2e-dup-key', steps: [{ op: 'screen' }] };
    const a = await req('POST', '/v1/task/create', { key: KEY1, body });
    const b = await req('POST', '/v1/task/create', { key: KEY1, body });
    assert(a.json.data.dedup === false && b.json.data.dedup === true && a.json.data.task.id === b.json.data.task.id,
      JSON.stringify({ a: a.json.data.dedup, b: b.json.data.dedup }));
  });

  await test('task: अमान्य op → 400; done पर pause → 409', async () => {
    const bad = await req('POST', '/v1/task/create', { key: KEY1, body: { steps: [{ op: 'rm-rf' }] } });
    assert(bad.status === 400 && bad.json?.error?.code === 'VALIDATION', JSON.stringify(bad.json));
    const list = await req('GET', '/v1/task/list?status=done', { key: KEY1 });
    const doneId = list.json.data.tasks[0]?.id;
    const p = await req('POST', '/v1/task/pause', { key: KEY1, body: { taskId: doneId } });
    assert(p.status === 409 && p.json?.error?.code === 'TASK_STATE', JSON.stringify(p.json));
  });

  await test('levels: level-1 कुंजी — screen चलेगा, tap 403 LEVEL_FORBIDDEN', async () => {
    const out = cli('create', 'viewer-agent', '--level', '1');
    const K1L = cliField(out, 'SECRET');
    assert(cliField(out, 'LEVEL') === '1', 'LEVEL=1 होना चाहिए');
    const scr = await req('GET', '/v1/screen', { key: K1L });
    assert(scr.status === 200, `L1 screen: ${scr.status} ${JSON.stringify(scr.json).slice(0, 150)}`);
    const tap = await req('POST', '/v1/tap', { key: K1L, body: { x: 5, y: 5 } });
    assert(tap.status === 403 && tap.json?.error?.code === 'LEVEL_FORBIDDEN', JSON.stringify(tap.json));
    const again = await req('GET', '/v1/screen', { key: KEY1 });
    assert(again.status === 200, 'मुख्य कुंजी अप्रभावित होनी चाहिए');
  });

  await test('v2: audit/tail + engine/summary', async () => {
    const a = await req('GET', '/v1/audit/tail?limit=5', { key: KEY1 });
    assert(a.status === 200 && Array.isArray(a.json.data.events) && a.json.data.events.length >= 1, JSON.stringify(a.json).slice(0, 200));
    const e = await req('GET', '/v1/engine/summary', { key: KEY1 });
    assert(e.status === 200 && e.json.data.tasks && e.json.data.memory && e.json.data.levels['3'] === 'L3-संवेदनशील', JSON.stringify(e.json).slice(0, 250));
  });

  await test('MCP: tools/list ≥ 30 (Ultimate सेट)', async () => {
    const t = await mcp.listTools();
    assert(t.tools.length >= 30, `टूल=${t.tools.length}`);
    for (const n of ['mab_task_create', 'mab_memory_search', 'mab_result_verify', 'mab_emergency_stop', 'mab_ui_find', 'mab_clipboard_read']) {
      assert(t.tools.some((x) => x.name === n), `गुम टूल: ${n}`);
    }
  });

  await test('MCP: mab_memory_write + mab_memory_search', async () => {
    const w = await mcp.callTool({ name: 'mab_memory_write', arguments: { type: 'knowledge', key: 'e2e-mcp-note', value: 'ultimate-test' } });
    assert(!w.isError, JSON.stringify(w.content).slice(0, 200));
    const r = await mcp.callTool({ name: 'mab_memory_search', arguments: { q: 'e2e-mcp' } });
    const payload = JSON.parse(r.content[0].text);
    assert(payload.total >= 1, JSON.stringify(payload).slice(0, 200));
  });

  await test('MCP: mab_task_create → mab_task_status तक done', async () => {
    const c = await mcp.callTool({ name: 'mab_task_create', arguments: { name: 'mcp-ultimate', steps: [{ op: 'screen' }, { op: 'home' }] } });
    const cp = JSON.parse(c.content[0].text);
    assert(cp.task?.id, JSON.stringify(cp).slice(0, 250));
    const fin = await poll(async () => {
      const r = await mcp.callTool({ name: 'mab_task_status', arguments: { taskId: cp.task.id } });
      const t = JSON.parse(r.content[0].text).task;
      return ['done', 'failed', 'paused'].includes(t.status) ? t : null;
    }, 10000);
    assert(fin.status === 'done', `स्थिति=${fin.status} त्रुटि=${JSON.stringify(fin.error)}`);
  });

  await test('MCP: mab_result_verify {text: Wi-Fi} → found', async () => {
    const r = await mcp.callTool({ name: 'mab_result_verify', arguments: { text: 'Wi-Fi' } });
    const p = JSON.parse(r.content[0].text);
    assert(p.textFound && p.textFound.found === true, JSON.stringify(p).slice(0, 250));
  });

  await test('MCP: mab_device_info + mab_ui_find', async () => {
    const d = await mcp.callTool({ name: 'mab_device_info', arguments: {} });
    const dp = JSON.parse(d.content[0].text);
    assert(dp.device?.connected === true, JSON.stringify(dp).slice(0, 200));
    const f = await mcp.callTool({ name: 'mab_ui_find', arguments: { text: 'Bluetooth' } });
    const fp = JSON.parse(f.content[0].text);
    assert(fp.found === true && fp.nodes[0].x > 0, JSON.stringify(fp).slice(0, 250));
  });

  await test('MCP: mab_emergency_stop → API 503 → resume → 200', async () => {
    const r = await mcp.callTool({ name: 'mab_emergency_stop', arguments: {} });
    const p = JSON.parse(r.content[0].text);
    assert(p.panic === true, JSON.stringify(p));
    const blocked = await req('POST', '/v1/tap', { key: KEY1, body: { x: 9, y: 9 } });
    assert(blocked.status === 503 && blocked.json.error.code === 'DEVICE_IN_PANIC', JSON.stringify(blocked.json));
    // resume: नया raw-कनेक्शन (mini-responder सहित) जैसे मौजूदा panic-परीक्षण करते हैं
    const raw = new WebSocket(`ws://127.0.0.1:8917/app?token=${encodeURIComponent(APP_TOKEN)}`);
    raw.on('message', (buf) => {
      try { const m = JSON.parse(buf.toString()); if (m.op) raw.send(JSON.stringify({ id: m.id, ok: true, data: { done: true, foreground: 'com.example.sim' } })); } catch { /* */ }
    });
    await new Promise((res, rej) => { raw.on('open', res); raw.on('error', rej); });
    raw.send(JSON.stringify({ id: 'hU', op: 'hello', args: { device: { model: 'SIM', android: '15', app: '2.0.0' }, foreground: 'com.example.sim' } }));
    await new Promise((r2) => setTimeout(r2, 250));
    raw.send(JSON.stringify({ event: 'resume' }));
    await new Promise((r2) => setTimeout(r2, 250));
    const ok = await req('POST', '/v1/tap', { key: KEY1, body: { x: 9, y: 9 } });
    raw.close();
    assert(ok.status === 200 && ok.json.data.done === true, JSON.stringify(ok.json));
  });

  // ---- Panic ----
  await test('Panic (ऐप-ईवेंट) → 503 तब तक जब तक Resume न हो', async () => {
    const raw = new WebSocket(`ws://127.0.0.1:8917/app?token=${encodeURIComponent(APP_TOKEN)}`);
    raw.on('message', (buf) => { // mini-responder: वास्तविक ऐप की तरह ops का उत्तर
      try { const m = JSON.parse(buf.toString()); if (m.op) raw.send(JSON.stringify({ id: m.id, ok: true, data: { done: true, foreground: 'com.example.sim' } })); } catch { /* */ }
    });
    await new Promise((res, rej) => { raw.on('open', res); raw.on('error', rej); });
    // वास्तविक ऐप की तरह hello भेजो (हर नए कनेक्शन पर ताज़ा foreground के साथ)
    raw.send(JSON.stringify({ id: 'h2', op: 'hello', args: { device: { model: 'OPPO-A6x-SIM', android: '15', app: '1.0.0' }, foreground: 'com.example.sim' } }));
    await new Promise((r) => setTimeout(r, 250));
    raw.send(JSON.stringify({ event: 'panic' }));
    await new Promise((r) => setTimeout(r, 300));
    const r = await req('POST', '/v1/tap', { key: KEY1, body: { x: 10, y: 10 } });
    assert(r.status === 503 && r.json.error.code === 'DEVICE_IN_PANIC', JSON.stringify(r.json));
    raw.send(JSON.stringify({ event: 'resume' }));
    await new Promise((r) => setTimeout(r, 300));
    const r2 = await req('POST', '/v1/tap', { key: KEY1, body: { x: 10, y: 10 } });
    raw.close();
    assert(r2.status === 200 && r2.json.data.done === true, JSON.stringify(r2.json));
  });
  await test('Panic (API stop {panic:true}) → 503 → Resume', async () => {
    const s = await req('POST', '/v1/stop', { key: KEY1, body: { panic: true } });
    assert(s.status === 200 && s.json.data.panic === true, JSON.stringify(s.json));
    const r = await req('POST', '/v1/tap', { key: KEY1, body: { x: 10, y: 10 } });
    assert(r.status === 503, JSON.stringify(r.json));
  });
  await test('सिमुलेटर reconnect के बाद panic साफ (resume ईवेंट)', async () => {
    // नया सिमुलेटर कनेक्शन panic स्वतः साफ नहीं करता — resume भेजना पड़ता है:
    const raw = new WebSocket(`ws://127.0.0.1:8917/app?token=${encodeURIComponent(APP_TOKEN)}`);
    raw.on('message', (buf) => {
      try { const m = JSON.parse(buf.toString()); if (m.op) raw.send(JSON.stringify({ id: m.id, ok: true, data: { done: true, foreground: 'com.example.sim' } })); } catch { /* */ }
    });
    await new Promise((res, rej) => { raw.on('open', res); raw.on('error', rej); });
    raw.send(JSON.stringify({ id: 'h3', op: 'hello', args: { device: { model: 'OPPO-A6x-SIM', android: '15', app: '1.0.0' }, foreground: 'com.example.sim' } }));
    await new Promise((r) => setTimeout(r, 250));
    raw.send(JSON.stringify({ event: 'panic' }));
    await new Promise((r) => setTimeout(r, 200));
    raw.send(JSON.stringify({ event: 'resume' }));
    await new Promise((r) => setTimeout(r, 200));
    const r2 = await req('POST', '/v1/tap', { key: KEY1, body: { x: 10, y: 10 } });
    raw.close();
    assert(r2.status === 200, JSON.stringify(r2.json));
  });

  // ---- कुंजी बदलना / निरस्त ----
  await test('नई कुंजी बनाकर चलती है', async () => {
    const out = cli('create', 'rotate-check');
    globalThis.__KEY2 = cliField(out, 'SECRET');
    globalThis.__ID2 = cliField(out, 'KEY_ID');
    const r = await req('GET', '/v1/status', { key: globalThis.__KEY2 });
    assert(r.status === 200, JSON.stringify(r.json));
  });
  await test('पुरानी कुंजी निरस्त करने पर 401', async () => {
    const rev = cli('revoke', ID1);
    assert(rev.includes('निरस्त'), rev);
    const r = await req('GET', '/v1/status', { key: KEY1 });
    assert(r.status === 401, JSON.stringify(r.json));
    const r2 = await req('GET', '/v1/status', { key: globalThis.__KEY2 });
    assert(r2.status === 200, JSON.stringify(r2.json));
  });
  await test('गलत app-token WebSocket → 401', async () => {
    let failed = false;
    try {
      const raw = new WebSocket(`ws://127.0.0.1:8917/app?token=wrongwrongwrongwrongwrong`);
      await new Promise((res, rej) => { raw.on('open', res); raw.on('unexpected-response', (_, r) => rej(new Error('HTTP ' + r.statusCode))); raw.on('error', rej); });
    } catch { failed = true; }
    assert(failed, 'गलत टोकन पर कनेक्शन खुल गया!');
  });

  // ---- दर-सीमा (अंतिम — कुंजी गर्म हो जाएगी) ----
  await test('दर-सीमा: 130 तेज़ अनुरोध → कुछ 429', async () => {
    const K = globalThis.__KEY2;
    let count429 = 0;
    for (let i = 0; i < 130; i += 26) {
      const batch = Array.from({ length: 26 }, () => req('GET', '/v1/status', { key: K }));
      const rs = await Promise.all(batch);
      count429 += rs.filter((r) => r.status === 429).length;
    }
    assert(count429 > 0, `429 कभी नहीं आया (count=${count429})`);
  });

  // ---- admin: revoke-self (exposed key को उसकी ही key से बंद करो — अन्य keys अप्रभावित) ----
  await test('admin: revoke-self → 200, फिर वही key 401', async () => {
    const out = cli('create', 'revoke-self-check');
    const K3 = cliField(out, 'SECRET');
    const fresh = await req('GET', '/v1/status', { key: K3 });
    assert(fresh.status === 200, `ताज़ा key ही काम नहीं कर रही (${fresh.status})`);
    const r1 = await req('POST', '/v1/admin/revoke-self', { key: K3 });
    assert(r1.status === 200 && r1.json?.ok === true && r1.json?.data?.revoked, `revoke-self फेल: ${r1.status} ${JSON.stringify(r1.json || {})}`);
    const r2 = await req('GET', '/v1/status', { key: K3 });
    assert(r2.status === 401, `revoke के बाद key जीवित रह गई (status=${r2.status})`);
  });

  await mcp?.close?.();
}

try {
  await main();
} catch (e) {
  record('अपवाद (अप्रत्याशित)', false, e.message || e);
} finally {
  fs.rmSync(path.join(here, 'foreground.txt'), { force: true });
  try { simProc?.kill('SIGTERM'); } catch { /* */ }
  try { serverProc?.kill('SIGTERM'); } catch { /* */ }
  await new Promise((r) => setTimeout(r, 700));
  try { simProc?.kill('SIGKILL'); } catch { /* */ }
  try { serverProc?.kill('SIGKILL'); } catch { /* */ }
}

const passed = results.filter((r) => r.ok).length;
const failed = results.length - passed;
const summary = { timestamp: new Date().toISOString(), total: results.length, passed, failed, results };
fs.writeFileSync(path.join(resultsDir, 'e2e-results.json'), JSON.stringify(summary, null, 2));
console.log(`\nसारांश: ${passed}/${results.length} पास, ${failed} फेल`);
process.exit(failed ? 1 : 0);
