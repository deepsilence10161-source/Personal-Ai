import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { logEvent } from './logger.js';

// कुंजियाँ केवल SHA-256 हैश के रूप में डिस्क पर — कभी plaintext नहीं।
// फाइल chmod 600; Termux पर यह ऐप-निजी डेटा डायरेक्टरी के अंदर रहती है।

const FILE = () => path.join(config.dataDir, 'keys.json');
let db = null;
let lastMtime = 0;
let dirty = false;

function load(force = false) {
  if (db && !force) {
    try {
      const m = fs.statSync(FILE()).mtimeMs;
      if (m === lastMtime) return db; // CLI द्वारा बदली गई फाइल का पता लगाओ
      lastMtime = m;
    } catch { return db; }
  }
  try {
    db = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
    lastMtime = fs.statSync(FILE()).mtimeMs;
  } catch {
    db = { appToken: null, appTokenCreatedAt: null, keys: [] };
  }
  if (!db.keys) db.keys = [];
  return db;
}

function save() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const tmp = FILE() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  try { fs.chmodSync(tmp, 0o600); } catch { /* बेहतर-प्रयास */ }
  fs.renameSync(tmp, FILE());
  try { fs.chmodSync(FILE(), 0o600); } catch { /* बेहतर-प्रयास */ }
  lastMtime = fs.statSync(FILE()).mtimeMs;
  dirty = false;
}

function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }

export function ensureDataDir() { fs.mkdirSync(config.dataDir, { recursive: true }); }

// ऐप टोकन: WebSocket /app कनेक्शन के लिए (256-bit)
export function ensureAppToken() {
  const d = load();
  if (!d.appToken) {
    d.appToken = crypto.randomBytes(32).toString('base64url');
    d.appTokenCreatedAt = new Date().toISOString();
    save();
    logEvent('app_token_created', {});
  }
  return d.appToken;
}

export function regenerateAppToken() {
  const d = load(true);
  d.appToken = crypto.randomBytes(32).toString('base64url');
  d.appTokenCreatedAt = new Date().toISOString();
  save();
  logEvent('app_token_regenerated', {});
  return d.appToken;
}

// API कुंजी: 256-bit यादृच्छिक (32 बाइट), केवल एक बार दिखती है।
// level: 1–3 (सुरक्षा-स्तर, levels.js) — डिफ़ॉल्ट 3 (पूर्ण)।
export function createKey(name, level = 3) {
  const d = load(true);
  const id = 'k_' + crypto.randomBytes(4).toString('hex');
  const secret = 'sk_live_' + crypto.randomBytes(32).toString('base64url'); // 256-bit
  const lvl = Math.max(1, Math.min(3, Number(level) || 3));
  const rec = {
    id, name: String(name || 'agent').slice(0, 40), hash: sha256(secret), level: lvl,
    createdAt: new Date().toISOString(), active: true, uses: 0, lastUsedAt: null,
  };
  d.keys.push(rec);
  save();
  logEvent('key_created', { keyId: id, name: rec.name });
  return { id, secret, record: { ...rec, hash: undefined } };
}

export function listKeys() {
  return load().keys.map(({ hash, ...r }) => r);
}

export function revokeKey(id) {
  const d = load(true);
  const k = d.keys.find((k) => k.id === id);
  if (!k) return false;
  k.active = false;
  k.revokedAt = new Date().toISOString();
  save();
  logEvent('key_revoked', { keyId: id });
  return true;
}

export function activeKeyCount() {
  return load().keys.filter((k) => k.active).length;
}

// Bearer सत्यापन के लिए — सफल होने पर रिकॉर्ड, अन्यथा null
export function verifyKey(secret) {
  if (!secret || typeof secret !== 'string' || secret.length < 16) return null;
  const h = sha256(secret);
  const d = load();
  const k = d.keys.find((k) => k.hash === h && k.active);
  if (!k) return null;
  k.lastUsedAt = new Date().toISOString();
  k.uses = (k.uses || 0) + 1;
  dirty = true;
  return k;
}

// उपयोग-गणना थोड़ी देर में डिस्क पर (हर अनुरोध पर लिखने से बचने के लिए)
export function flushUsage() { if (db && dirty) save(); }
