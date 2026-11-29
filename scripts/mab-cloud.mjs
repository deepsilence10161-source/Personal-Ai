#!/usr/bin/env node
// MAB v2.0 Cloud CLI — Zero-Termux Agent Helper
// Usage:
//   node scripts/mab-cloud.mjs health
//   node scripts/mab-cloud.mjs status
//   node scripts/mab-cloud.mjs op <opName> [jsonArgs]
//   node scripts/mab-cloud.mjs confirm <confId>
//   node scripts/mab-cloud.mjs screenshot [outFile.jpg]

import fs from 'node:fs';

const HUB = process.env.MAB_HUB_URL || 'https://lqfddcwwdofljmszfaqt.supabase.co/functions/v1/mab-hub';
const KEY = process.env.MAB_API_KEY || (
  fs.existsSync('/home/user/mab/.keylive')
    ? fs.readFileSync('/home/user/mab/.keylive', 'utf8').trim()
    : ''
);

const [, , cmd = 'status', arg1, arg2] = process.argv;

async function callHub(path, method = 'GET', body = undefined) {
  const headers = { Authorization: `Bearer ${KEY}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(`${HUB}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return await r.json();
}

if (cmd === 'health') {
  console.log(JSON.stringify(await (await fetch(`${HUB}/v1/health`)).json(), null, 2));
} else if (cmd === 'status') {
  console.log(JSON.stringify(await callHub('/v1/status'), null, 2));
} else if (cmd === 'confirm') {
  console.log(JSON.stringify(await callHub('/v1/confirm', 'POST', { confId: arg1 }), null, 2));
} else if (cmd === 'screenshot') {
  const out = arg1 || '/tmp/mab-screen.jpg';
  const res = await callHub('/v1/screenshot', 'POST', {});
  if (res.ok && res.data?.base64) {
    fs.writeFileSync(out, Buffer.from(res.data.base64, 'base64'));
    console.log(JSON.stringify({ ok: true, file: out, width: res.data.width, height: res.data.height, via: res.data.via }));
  } else {
    console.log(JSON.stringify(res, null, 2));
  }
} else if (cmd === 'op') {
  const parsedArgs = arg2 ? JSON.parse(arg2) : {};
  console.log(JSON.stringify(await callHub('/v1/op', 'POST', { op: arg1, args: parsedArgs }), null, 2));
} else {
  console.error('Unknown command:', cmd);
  process.exit(1);
}
