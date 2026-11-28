import crypto from 'node:crypto';
import { JsonStore } from './store.js';
import { logEvent } from './logger.js';

// Memory Engine (spec §6) — स्थायी स्थानीय स्मृति।
// प्रकार: preference | task-history | workflow | error | app-knowledge |
//         device-config | active-state | knowledge
// नियम: संवेदनशील-कुंजियों (password/otp/token/secret…) वाले रिकॉर्ड जान-बूझकर नहीं लिखे जाते;
//        हर रिकॉर्ड में redact-सुरक्षित मान; आकार/आयु-प्रबंधन (prune) स्वतः।

export const MEMORY_TYPES = [
  'preference', 'task-history', 'workflow', 'error',
  'app-knowledge', 'device-config', 'active-state', 'knowledge',
];

const SECRET_KEY_RE = /pass|otp|token|secret|api[-_]?key|bearer|credential/i;
const MAX_RECORDS = 500;
const MAX_VALUE_LEN = 4000;
const DEFAULT_TTL_DAYS = { 'active-state': 14, error: 30, 'task-history': 60 };

const store = new JsonStore('memory.json', { records: [] });

function redactValue(v) {
  if (v == null) return v;
  if (typeof v === 'string') return v.length > MAX_VALUE_LEN ? v.slice(0, MAX_VALUE_LEN) + '…' : v;
  try { return JSON.parse(JSON.stringify(v)); } catch { return String(v); }
}

function pruneList(list) {
  const now = Date.now();
  const kept = list.filter((r) => {
    if (r.expiresAt && Date.parse(r.expiresAt) < now) return false;
    const ttlDays = DEFAULT_TTL_DAYS[r.type];
    if (ttlDays && now - Date.parse(r.createdAt) > ttlDays * 86400_000) return false;
    return true;
  });
  // आकार-सीमा: सबसे पुराने हटाओ (active-state/knowledge को थोड़ी प्राथमिकता)
  if (kept.length > MAX_RECORDS) {
    kept.sort((a, b) => (a.type === 'active-state' ? -1 : 0) - (b.type === 'active-state' ? -1 : 0) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    kept.length = MAX_RECORDS;
  }
  return kept;
}

export function memoryUpsert({ type, key, value, tags = [], ttlDays, owner = null }) {
  if (!MEMORY_TYPES.includes(type)) throw new Error(`अमान्य memory प्रकार: ${type}`);
  if (!key || typeof key !== 'string' || key.length > 120) throw new Error('key: 1–120 अक्षर चाहिए');
  if (SECRET_KEY_RE.test(key)) throw new Error('संवेदनशील कुंजी-नाम वाला रिकॉर्ड नहीं लिखा जाएगा (नियम §6)');
  const now = new Date().toISOString();
  return store.update((d) => {
    const i = d.records.findIndex((r) => r.type === type && r.key === key);
    const rec = {
      id: i >= 0 ? d.records[i].id : 'm_' + crypto.randomBytes(5).toString('hex'),
      type, key: key.slice(0, 120), value: redactValue(value),
      tags: Array.isArray(tags) ? tags.map(String).slice(0, 8) : [],
      owner, createdAt: i >= 0 ? d.records[i].createdAt : now, updatedAt: now,
      ...(ttlDays ? { expiresAt: new Date(Date.now() + ttlDays * 86400_000).toISOString() } : {}),
    };
    if (i >= 0) d.records[i] = rec; else d.records.push(rec);
    d.records = pruneList(d.records);
    return rec;
  });
}

export function memorySearch({ q = '', type, limit = 20 } = {}) {
  const list = store.load().records;
  const needle = String(q).toLowerCase().trim();
  let hits = list.filter((r) => (!type || r.type === type));
  if (needle) {
    hits = hits.filter((r) =>
      r.key.toLowerCase().includes(needle) ||
      (typeof r.value === 'string' ? r.value : JSON.stringify(r.value)).toLowerCase().includes(needle) ||
      r.tags.some((t) => t.toLowerCase().includes(needle)));
  }
  // रैंक: टैग-मैच > कुंजी-मैच > नवीनता
  hits.sort((a, b) => {
    const sc = (r) => (needle && r.tags.some((t) => t.toLowerCase().includes(needle)) ? 2 : 0) +
      (needle && r.key.toLowerCase().includes(needle) ? 1 : 0);
    return sc(b) - sc(a) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  });
  return { total: hits.length, records: hits.slice(0, Math.min(Number(limit) || 20, 50)) };
}

export function memoryList(type) {
  const recs = store.load().records.filter((r) => !type || r.type === type);
  return { total: recs.length, records: recs.slice(-50).reverse() };
}

export function memoryForget({ id, type, key }) {
  return store.update((d) => {
    const before = d.records.length;
    d.records = d.records.filter((r) =>
      !(id && r.id === id) && !(type && r.type === type && r.key === key));
    const removed = before - d.records.length;
    if (removed) logEvent('memory_forgotten', { id, type, key, removed });
    return { removed };
  });
}

export function memoryStats() {
  const recs = store.load().records;
  const byType = {};
  for (const r of recs) byType[r.type] = (byType[r.type] || 0) + 1;
  return { total: recs.length, byType };
}
