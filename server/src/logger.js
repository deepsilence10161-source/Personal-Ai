import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

// संवेदनशील फाइल्स की कुंजियाँ जो लॉग में कभी नहीं जाएँगी
const REDACT_KEYS = new Set(['text', 'token', 'secret', 'key', 'password', 'authorization', 'base64', 'image']);

export function redact(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = Array.isArray(obj) ? [] : {};
  for (const [k, v] of Object.entries(obj)) {
    const lk = k.toLowerCase();
    if (REDACT_KEYS.has(lk)) out[k] = '[redacted]';
    else if (v && typeof v === 'object') out[k] = redact(v);
    else out[k] = v;
  }
  return out;
}

function logFile() {
  const d = new Date().toISOString().slice(0, 7); // मासिक फाइल
  return path.join(config.dataDir, 'logs', `activity-${d}.log`);
}

export function logEvent(event, fields = {}) {
  const line = JSON.stringify({ ts: new Date().toISOString(), event, ...redact(fields) });
  try {
    const f = logFile();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, line + '\n');
    try { fs.chmodSync(f, 0o600); } catch { /* बेहतर-प्रयास */ }
  } catch { /* लॉगिंग कभी सर्वर न गिराए */ }
  console.log(line);
}

export function pruneLogs() {
  try {
    const dir = path.join(config.dataDir, 'logs');
    if (!fs.existsSync(dir)) return;
    const cutoff = Date.now() - config.logRetentionDays * 86400_000;
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
    }
  } catch { /* लॉगिंग कभी सर्वर न गिराए */ }
}

// नवीनतम लॉग-पंक्तियाँ (audit-tail हेतु) — कुंजियाँ पहले से redact
export function tailLogs(limit = 50) {
  try {
    const f = logFile();
    if (!fs.existsSync(f)) return [];
    const lines = fs.readFileSync(f, 'utf8').trim().split('\n');
    return lines.slice(-Math.min(Number(limit) || 50, 500)).map((l) => {
      try { return JSON.parse(l); } catch { return { raw: l.slice(0, 200) }; }
    });
  } catch { return []; }
}
