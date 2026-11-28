// MAB — Capture-Demo स्क्रिप्ट (एजेंट-साइड, R1 के लिए)
// उपयोग:  node scripts/capture-demo.mjs --base <TUNNEL_URL> --key <API_KEY> [--dry]
//   --dry  : केवल स्क्रीन-डंप (कोई टैप नहीं) — पहले देखने के लिए
// प्रवाह: ऐप foreground → btnCapture के नए bounds पढ़ो (v1.0.4 layout बदला है)
//         → टैप → systemui संवाद का पूरा डंप → "प्रारंभ"-जैसा बटन ढूँढो → टैप → स्क्रीनशॉट
// सुरक्षा: कोई token/key लॉग नहीं; --dry से पहले स्क्रीन देखकर ही टैप करें।
// अनुमति-नियम: यह स्क्रिप्ट केवल R1-स्वीकृत सत्र में चलेगी (PERMISSIONS_LOG.md)।

const argv = process.argv.slice(2);
function arg(name, def) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : (i >= 0 ? true : def);
}
const BASE = (arg('base') || '').replace(/\/+$/, '');
const KEY = arg('key') || process.env.MAB_API_KEY || '';
const DRY = !!arg('dry', false);
const BTN_ID = arg('btn-id', 'btnCapture');
const CONFIRM_TEXTS = ['प्रारंभ', 'अब', 'अनुमति दें', 'while using the app', 'अनुमति'];

if (!BASE || !KEY) {
  console.error('--base और --key आवश्यक (key कभी लॉग/चैट न करें)');
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} ${data.error?.code || ''}: ${data.error?.message || res.statusText}`);
    err.data = data;
    throw err;
  }
  return data;
}

// स्क्रीन-प्रतिक्रिया से नोड्स की समतल सूची (जो भी फ़ॉर्मेट हो)
function flatten(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (node.id || node.text || node.desc || node.bounds) out.push(node);
  for (const k of ['children', 'nodes']) if (Array.isArray(node[k])) for (const c of node[k]) flatten(c, out);
  return out;
}

function boundsCenter(b) {
  const m = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(String(b));
  return m ? { x: (Number(m[1]) + Number(m[3])) >> 1, y: (Number(m[2]) + Number(m[4])) >> 1 } : null;
}

function dumpScreen(tag, data) {
  const nodes = flatten(data);
  console.log(`\n===== ${tag}: ${nodes.length} नोड्स =====`);
  for (const n of nodes) {
    const id = n.id ? ` id=${n.id}` : '';
    const tx = n.text ? ` text="${n.text.slice(0, 40)}"` : '';
    const ds = n.desc ? ` desc="${n.desc.slice(0, 40)}"` : '';
    console.log(`  ${n.bounds || '?'}${id}${tx}${ds}`);
  }
  return nodes;
}

function findBy(nodes, pred) {
  return nodes.find(pred) || null;
}

async function main() {
  console.log('1) ऐप के foreground की प्रतीक्षा…');
  try { await call('POST', '/v1/wait-foreground', { app: 'dev.mab.bridge', timeoutMs: 8000 }); }
  catch (e) { console.warn('wait-foreground: ' + e.message); }

  console.log('2) वर्तमान स्क्रीन पढ़ो (btnCapture के नए bounds — v1.0.4 layout बदला)');
  let scr = await call('GET', '/v1/screen?maxNodes=400');
  let nodes = dumpScreen('ऐप-स्क्रीन', scr);
  const btn = findBy(nodes, (n) => n.id === BTN_ID || (n.text || '').includes('स्क्रीनशॉट'));
  if (!btn) { console.error(`${BTN_ID} नहीं मिला — --dry से डंप देखें`); process.exit(1); }
  const c = boundsCenter(btn.bounds);
  console.log(`   ${BTN_ID} केंद्र: ${c.x},${c.y}`);

  if (DRY) { console.log('\n--dry: कोई टैप नहीं। यहीं रुकना।'); return; }

  console.log('3) Capture बटन पर टैप…');
  await call('POST', '/v1/tap', c);
  await sleep(1800);

  console.log('4) संवाद का पूरा डंप (systemui)…');
  scr = await call('GET', '/v1/screen?maxNodes=500');
  nodes = dumpScreen('संवाद', scr);

  console.log('5) अनुमति-बटन ढूँढो…');
  const cand = nodes.filter((n) => CONFIRM_TEXTS.some((t) => (n.text || '').includes(t)) && boundsCenter(n.bounds));
  if (!cand.length) { console.error('अनुमति-बटन नहीं मिला — डंप देखकर स्वयं टैप-निर्णय लें'); process.exit(1); }
  const pick = cand[0];
  console.log(`   चयन: "${pick.text}" @ ${pick.bounds}`);
  await call('POST', '/v1/tap', boundsCenter(pick.bounds));
  await sleep(2000);

  console.log('6) स्क्रीनशॉट…');
  const shot = await call('POST', '/v1/screenshot', {});
  console.log('परिणाम: ' + JSON.stringify(shot).slice(0, 400));
  console.log('\n✔ डेमो-क्रम समाप्त — अगला: Panic/Resume डेमो (R2), फिर tunnel बंद + key revoke।');
}

main().catch((e) => { console.error('त्रुटि: ' + e.message); process.exit(1); });
