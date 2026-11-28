#!/usr/bin/env node
// MAB API कुंजी / ऐप-टोकन प्रबंधन (CLI) — Termux में चलाएँ।
// कुंजी plaintext में केवल एक बार दिखती है; डिस्क पर केवल SHA-256 हैश रहता है।

import { createKey, listKeys, revokeKey, ensureAppToken, regenerateAppToken } from '../src/key-store.js';
import { ensureDataDir } from '../src/key-store.js';

function usage() {
  console.log(`उपयोग:
  node bin/mab-key.js create <name> [--level N]  नई एजेंट कुंजी (N=1–3 सुरक्षा-स्तर, डिफ़ॉल्ट 3)
  node bin/mab-key.js list                     कुंजियाँ सूची (हैश नहीं दिखता)
  node bin/mab-key.js revoke <keyId>           कुंजी निरस्त करें
  node bin/mab-key.js app-token                ऐप (WebSocket) टोकन दिखाएँ — बनाएँ यदि नहीं है
  node bin/mab-key.js app-token --regenerate   ऐप टोकन बदलें (पुराना तुरंत बंद)`);
  process.exit(2);
}

ensureDataDir();
const [cmd, arg, flag] = process.argv.slice(2);

if (cmd === 'create') {
  if (!arg) usage();
  // वैकल्पिक: --level N (1–3) — सुरक्षा-स्तर वाली कुंजी (multi-agent/scoped हेतु)
  const lvlIdx = process.argv.indexOf('--level');
  const level = lvlIdx > 0 ? Number(process.argv[lvlIdx + 1]) : 3;
  const { id, secret, record } = createKey(arg, level);
  console.log('KEY_ID=' + id);
  console.log('SECRET=' + secret);
  console.log('NAME=' + record.name);
  console.log('LEVEL=' + record.level);
  console.log('CREATED_AT=' + record.createdAt);
  console.log('# ⚠️ यह कुंजी अब और कभी नहीं दिखेगी — अभी सुरक्षित रखें। URL/स्क्रीनशॉट/लॉग में न डालें।');
} else if (cmd === 'list') {
  for (const k of listKeys()) {
    console.log(`${k.id}  ${k.active ? 'ACTIVE' : 'REVOKED'}  name=${k.name}  level=${k.level ?? 3}  created=${k.createdAt}  uses=${k.uses ?? 0}${k.revokedAt ? '  revokedAt=' + k.revokedAt : ''}`);
  }
} else if (cmd === 'revoke') {
  if (!arg) usage();
  const ok = revokeKey(arg);
  console.log(ok ? `निरस्त: ${arg}` : `नहीं मिला: ${arg}`);
  process.exit(ok ? 0 : 1);
} else if (cmd === 'app-token') {
  const t = flag === '--regenerate' ? regenerateAppToken() : ensureAppToken();
  console.log('APP_TOKEN=' + t);
  console.log('# इसे फोन-ऐप के App Token फाइल्ड में डालें। यह केवल 127.0.0.1 WebSocket के लिए है।');
} else usage();
