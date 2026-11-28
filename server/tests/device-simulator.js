#!/usr/bin/env node
// डिवाइस-सिमुलेटर: फोन-ऐप के WebSocket क्लाइंट की भूमिका में सर्वर से जुड़ता है।
// उद्देश्य: sandbox/CI में सर्वर-पक्ष का पूर्ण e2e परीक्षण। यह वास्तविक फोन नहीं है।
// foreground बदलने के लिए: ../tests/foreground.txt में नया package लिखें (250ms पोल)।

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const TOKEN = (argv.includes('--app-token') ? argv[argv.indexOf('--app-token') + 1] : '');
if (!TOKEN || TOKEN.length < 16) { console.error('SIM_ERROR: --app-token आवश्यक'); process.exit(1); }

const FOREGROUND_FILE = path.join(here, 'foreground.txt');
let foreground = 'com.example.sim';
try { const v = fs.readFileSync(FOREGROUND_FILE, 'utf8').trim(); if (v) foreground = v; } catch { /* */ }
setInterval(() => {
  try {
    const v = fs.readFileSync(FOREGROUND_FILE, 'utf8').trim();
    if (v && v !== foreground) {
      foreground = v;
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ event: 'foreground', pkg: foreground }));
    }
  } catch { /* */ }
}, 150).unref();

const TINY_JPEG = fs.readFileSync(path.join(here, 'fixtures', 'tiny.jpeg')).toString('base64');

const NODES = [
  { bounds: '[54,118][1026,214]', text: 'Settings', class: 'TextView' },
  { bounds: '[54,300][1026,400]', text: 'Wi-Fi', id: 'wifi_row', class: 'TextView', clickable: true },
  { bounds: '[54,420][1026,520]', text: 'Bluetooth', id: 'bt_row', class: 'TextView', clickable: true },
  { bounds: '[0,2200][1080,2400]', id: 'navbar_home', class: 'ImageView', clickable: true },
];

const ws = new WebSocket(`ws://127.0.0.1:8917/app?token=${encodeURIComponent(TOKEN)}`);

function reply(id, data) { ws.send(JSON.stringify({ id, ok: true, data })); }
function replyErr(id, code, msg) { ws.send(JSON.stringify({ id, ok: false, error: { code, message: msg } })); }

ws.on('open', () => {
  ws.send(JSON.stringify({
    id: 'hello_1', op: 'hello',
    args: { device: { model: 'OPPO-A6x-SIM', android: '15', app: '1.0.0' }, foreground },
  }));
  console.log('SIM_READY');
});

ws.on('message', (buf) => {
  let m;
  try { m = JSON.parse(buf.toString()); } catch { return; }
  if (!m.op) return;
  switch (m.op) {
    case 'screen':
      reply(m.id, { width: 1080, height: 2400, foreground, nodes: NODES, truncated: false, simulated: true });
      break;
    case 'screenshot':
      reply(m.id, { width: 8, height: 8, format: 'jpeg', base64: TINY_JPEG, simulated: true });
      break;
    case 'open-app':
      reply(m.id, { launched: true, app: m.args.app, verified: true, foreground: m.args.app });
      break;
    case 'tap': case 'swipe': case 'long-press': case 'scroll': case 'type': case 'back': case 'home':
      reply(m.id, { done: true, op: m.op, foreground });
      break;
    default:
      replyErr(m.id, 'UNKNOWN_OP', `simulator: अज्ञात op ${m.op}`);
  }
});

ws.on('error', (e) => { console.error('SIM_WS_ERROR', e.message); process.exit(1); });
ws.on('close', () => process.exit(0));
