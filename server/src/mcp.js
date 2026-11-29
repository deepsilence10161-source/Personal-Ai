import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { config } from './config.js';
import { bridge } from './bridge.js';
import { handleAction, confirmAction, handleFindTap, handleWaitForeground, handleFind, ApiError } from './device.js';
import { runTool, toolsConfirm, TOOL_SPECS } from './tools.js';
import { logEvent } from './logger.js';
import { statusOf } from './status.js';
import { createTask, getTask, listTasks, controlTask } from './tasks.js';
import { memoryUpsert, memorySearch, memoryList, memoryForget, memoryStats, MEMORY_TYPES } from './memory.js';

// MCP सर्वर — Model Context Protocol, Streamable HTTP (stateless JSON mode)।
// SDK ≥1.32 में stateless transport प्रति-अनुरोध नया instance माँगता है — यही पैटर्न नीचे है।
// प्रमाणीकरण: वही Bearer API key (/mcp पर भी)। सभी टूल device.js के handleAction से जाते हैं।

const INSTRUCTIONS = [
  'Mobile Agent Bridge (MAB): उपयोगकर्ता के अपने Android फोन को नियंत्रित करने के टूल।',
  'हर क्रिया से पहले mab_screen (या mab_screenshot) देखकर तय करें; क्रिया के बाद परिणाम पढ़ें।',
  'संवेदनशील ऐप (बैंकिंग/संदेश) पर CONFIRMATION_REQUIRED मिले तो उपयोगकर्ता की स्पष्ट सहमति के बिना mab_confirm न चलाएँ।',
  'बार-बार वही आदेश दोहराएँ नहीं; असफलता पर mab_screen देखकर अगला कदम लें।',
  'केवल उपयोगकर्ता के अपने फोन पर, उसकी अनुमति से काम करें। बैंकिंग/OTP/पासवर्ड स्क्रीन की सुरक्षा बायपास न करें।',
].join(' ');

const text = (s) => ({ content: [{ type: 'text', text: typeof s === 'string' ? s : JSON.stringify(s) }] });

function createMcpServer(key) {
  const K = { keyId: key?.id || 'mcp', via: 'mcp', keyLevel: key?.level };
  const mcp = new McpServer({ name: 'mab', version: config.version }, { instructions: INSTRUCTIONS });

  const T = (name, cfg, run) => mcp.registerTool(name, cfg, async (args) => {
    try { return await run(args || {}); }
    catch (e) {
      const isApi = e instanceof ApiError;
      const code = isApi ? e.code : (e.code || 'INTERNAL_ERROR');
      logEvent('mcp_tool_error', { tool: name, code });
      const payload = { error: { code, message: e.message || 'त्रुटि', ...(e.data ? { data: e.data } : {}) } };
      return { isError: true, content: [{ type: 'text', text: JSON.stringify(payload) }] };
    }
  });

  // ---- देखना ----
  T('mab_status', {
    title: 'MAB स्थिति',
    description: 'सर्वर, डिवाइस-कनेक्शन, चल रहे कार्य और आँकड़ों की स्थिति देखें। कोई क्रिया नहीं करता।',
    inputSchema: {}, annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => text(JSON.stringify(await statusOf())));

  T('mab_screen', {
    title: 'स्क्रीन के UI तत्व पढ़ें',
    description: 'वर्तमान स्क्रीन के UI तत्व (टेक्स्ट, बॉन्ड्स, id, clickable) सूची में देता है — अगला टैप इन्हीं बॉन्ड्स से तय करें।',
    inputSchema: { maxNodes: z.number().int().min(10).max(config.maxNodes).optional() },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async (a) => text(JSON.stringify(await handleAction('screen', { maxNodes: a.maxNodes }, K))));

  T('mab_screenshot', {
    title: 'स्क्रीनशॉट लें',
    description: 'वर्तमान स्क्रीन की JPEG तस्वीर (downscale के साथ) देता है। संवेदनशील ऐप पर पुष्टि माँगी जाती है।',
    inputSchema: { maxWidth: z.number().int().min(120).max(1440).optional(), quality: z.number().int().min(10).max(90).optional() },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async (a) => {
    const d = await handleAction('screenshot', a, K);
    return {
      content: [
        { type: 'image', mimeType: 'image/jpeg', data: d.base64 },
        { type: 'text', text: JSON.stringify({ width: d.width, height: d.height, format: d.format }) },
      ],
    };
  });

  // ---- क्रियाएँ ----
  const act = (name, title, desc, schema, op, ann = {}) =>
    T(name, { title, description: desc, inputSchema: schema, annotations: { openWorldHint: false, ...ann } },
      async (a) => text(JSON.stringify(await handleAction(op, a, K))));

  act('mab_tap', 'टैप', 'स्क्रीन पर (x,y) पर टैप। x,y mab_screen के bounds से चुनें।',
    { x: z.number().int().min(0).max(20000), y: z.number().int().min(0).max(20000) }, 'tap');

  act('mab_swipe', 'स्वाइप', '(x1,y1) से (x2,y2) तक स्वाइप, durationMs 100–3000।',
    { x1: z.number().int().min(0).max(20000), y1: z.number().int().min(0).max(20000), x2: z.number().int().min(0).max(20000), y2: z.number().int().min(0).max(20000), durationMs: z.number().int().min(100).max(3000).optional() }, 'swipe');

  act('mab_long_press', 'लंबा दबाव', '(x,y) पर लंबा दबाव, durationMs 400–10000 (डिफ़ॉल्ट 600)।',
    { x: z.number().int().min(0).max(20000), y: z.number().int().min(0).max(20000), durationMs: z.number().int().min(400).max(10000).optional() }, 'long-press');

  act('mab_type', 'टेक्स्ट लिखें', 'केंद्रित/पहले संपादन-योग्य फाइल्ड में टेक्स्ट जोड़ें (1–500 अक्षर)। पासवर्ड-फाइल्ड Android स्वयं रोकता है।',
    { text: z.string().min(1).max(config.maxTextLen) }, 'type');

  act('mab_scroll', 'स्क्रॉल', 'दिशा में स्क्रॉल: up/down/left/right।',
    { direction: z.enum(['up', 'down', 'left', 'right']) }, 'scroll');

  act('mab_open_app', 'ऐप खोलें', 'Android package name से ऐप खोलें (जैसे com.android.settings)। खुलने की पुष्टि करता है (verified)।',
    { app: z.string().regex(/^[A-Za-z][A-Za-z0-9._]+$/).max(120) }, 'open-app');

  act('mab_back', 'Back', 'Back क्रिया।', {}, 'back');
  act('mab_home', 'Home', 'Home क्रिया।', {}, 'home');

  act('mab_battery', 'बैटरी स्थिति', 'फोन की बैटरी-स्तर (percent) और चार्जिंग-स्थिति (charging) पढ़ें। कोई क्रिया नहीं, केवल read-only। APK v1.1+ cần।',
    {}, 'battery', { readOnlyHint: true });

  act('mab_double_tap', 'डबल-टैप', 'स्क्रीन पर (x,y) पर दो तेज़ टैप। mab_screen के bounds से x,y चुनें।',
    { x: z.number().int().min(0).max(20000), y: z.number().int().min(0).max(20000) }, 'double-tap');

  act('mab_drag', 'ड्रैग', '(x1,y1) से (x2,y2) तक स्थिर ड्रैग (slide/slider के लिए), durationMs 500–5000।',
    { x1: z.number().int().min(0).max(20000), y1: z.number().int().min(0).max(20000), x2: z.number().int().min(0).max(20000), y2: z.number().int().min(0).max(20000), durationMs: z.number().int().min(500).max(5000).optional() }, 'drag');

  act('mab_find', 'तत्व ढूँढें', 'स्क्रीन के UI तत्व text/desc/id से ढूँढें — match के bounds + गुण returning। अगला टैप इन bounds से सुरक्षित। केवल read-only।',
    { text: z.string().max(80).optional(), desc: z.string().max(80).optional(), id: z.string().max(80).optional(), maxResults: z.number().int().min(1).max(50).optional() }, 'find', { readOnlyHint: true });

  act('mab_scroll_to_text', 'स्क्रॉल करके ढूँढें', 'दिशा में स्क्रॉल करते हुए text/desc ढूँढें — found:true + scrolls देता है। read-only खोज।',
    { direction: z.enum(['up', 'down', 'left', 'right']), text: z.string().max(80).optional(), desc: z.string().max(80).optional(), maxScrolls: z.number().int().min(1).max(20).optional() }, 'scroll-to-text', { readOnlyHint: true });

  act('mab_wait_for_text', 'टेक्स्ट प्रतीक्षा', 'स्क्रीन पर text/desc appear होने तक प्रतीक्षा (timeout तक)। found:true/false। read-only।',
    { text: z.string().max(80).optional(), desc: z.string().max(80).optional(), timeoutMs: z.number().int().min(500).max(30000).optional(), pollMs: z.number().int().min(100).max(2000).optional() }, 'wait-for-text', { readOnlyHint: true });

  act('mab_app_info', 'ऐप जानकारी', 'package के इंस्टॉल/version info पढ़ें। read-only।',
    { app: z.string().max(120) }, 'app-info', { readOnlyHint: true });

  act('mab_force_stop', 'ऐप फोर्स-स्टाप', 'package को फोर्स-स्टाप करें (L3 — पुष्टि आवश्यक)। best-effort, permission पर निर्भर।',
    { app: z.string().max(120) }, 'force-stop');

  act('mab_install_apk', 'APK इंस्टॉल', 'APK इंस्टॉल करें (L3 — पुष्टि आवश्यक)। url (download) या path। PackageInstaller session API; root की आवश्यकता नहीं। परिणाम async: status pending, kemudian InstallReceiver से installed/failed।',
    { url: z.string().max(800).optional(), path: z.string().max(400).optional() }, 'install-apk');

  // ---- v1.4 native device-control ops (बिना Termux/root) ----
  act('mab_volume', 'आवाज़ नियंत्रण', 'ऑडियो वॉल्यूम पढ़ें/बदलें (get|set|up|down) — stream: music|ring|alarm|call|system|notification। set के लिए level 0–100। बिना root।',
    { action: z.enum(['get', 'set', 'up', 'down']).optional(), stream: z.enum(['music', 'ring', 'alarm', 'call', 'system', 'notification']).optional(), level: z.number().int().min(0).max(100).optional(), showUi: z.boolean().optional() }, 'volume');

  act('mab_lock', 'स्क्रीन लॉक', 'फोन स्क्रीन तुरंत लॉक करें (accessibility GLOBAL_ACTION_LOCK_SCREEN)। बिना root।',
    {}, 'lock');

  act('mab_brightness', 'स्क्रीन चमक', 'सिस्टम स्क्रीन-ब्राइटनेस पढ़ें (get) और, अगर WRITE_SETTINGS अनुमति हो, बदलें (set, level 0–100)। अनुमति न होने पर canWrite:false लौटाता है — बिना error।',
    { action: z.enum(['get', 'set']).optional(), level: z.number().int().min(0).max(100).optional() }, 'brightness');

  // ---- एडवांस ----
  T('mab_find_tap', {
    title: 'देखकर टैप',
    description: 'स्क्रीन में तत्व ढूँढकर (text/desc/id से) उसके केंद्र पर टैप — अंधे coordinates से सुरक्षित। न मिले तो found:false और सुराग मिलेगा।',
    inputSchema: {
      text: z.string().min(1).max(80).optional().describe('दिखने वाला टेक्स्ट (आंशिक match चलेगा)'),
      desc: z.string().min(1).max(80).optional(),
      id: z.string().min(1).max(80).optional(),
      index: z.number().int().min(0).max(20).optional().describe('कई matches हों तो कौन-सा (0-आधारित)'),
    },
    annotations: { openWorldHint: false },
  }, async (a) => text(JSON.stringify(await handleFindTap(a, K))));

  T('mab_wait_foreground', {
    title: 'ऐप-खुलने की प्रतीक्षा',
    description: 'तय package के foreground आने तक प्रतीक्षा (जैसे open-app के बाद स्थिरता हेतु)। reached:true/false मिलेगा।',
    inputSchema: { app: z.string().max(120), timeoutMs: z.number().int().min(500).max(15000).optional() },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async (a) => text(JSON.stringify(await handleWaitForeground(a, K))));

  T('mab_multi_action', {
    title: 'क्रमबद्ध क्रियाएँ (एक कॉल में)',
    description: 'एक ही कॉल में 1–10 क्रियाएँ क्रम से (जैसे screen → tap → wait-foreground → screen)। कम round-trip = तेज़। continueOnError:true से विफलता पर भी आगे।',
    inputSchema: {
      steps: z.array(z.object({
        op: z.string().min(1).max(30),
        args: z.record(z.string(), z.any()).optional(),
      })).min(1).max(10),
      continueOnError: z.boolean().optional(),
    },
    annotations: { openWorldHint: false },
  }, async (a) => text(JSON.stringify(await handleMultiAction(a, K))));

  // ---- नियंत्रण ----
  T('mab_stop_task', {
    title: 'कार्य रोकें',
    description: 'चल रहे कार्य को रोकें और कतार खाली करें। { panic: true } से आपातकालीन पूर्ण रोक (फोन-ऐप में Resume से खुलेगी)।',
    inputSchema: { panic: z.boolean().optional() },
    annotations: { openWorldHint: false, destructiveHint: true },
  }, async (a) => {
    const b = a || {};
    const stopped = bridge.stopTask('mcp-stop', { via: 'mcp', keyId: K.keyId });
    if (b.panic) { bridge.panic = true; logEvent('panic_on', { source: 'mcp', keyId: K.keyId }); }
    return text(JSON.stringify({ stopped: !!stopped, panic: bridge.panic }));
  });

  T('mab_confirm', {
    title: 'संवेदनशील क्रिया की पुष्टि',
    description: 'CONFIRMATION_REQUIRED उत्तर के confId को स्वीकृत करके वही क्रिया चलाएँ। उपयोगकर्ता की स्पष्ट सहमति के बिना उपयोग न करें।',
    inputSchema: { confId: z.string().min(8).max(64) },
    annotations: { openWorldHint: false, destructiveHint: true },
  }, async (a) => text(JSON.stringify(a.confId.startsWith('tconf_') ? await toolsConfirm(a.confId, K) : await confirmAction(a.confId, K))));


  // ================= PHONE-SANDBOX v2.1 tools =================
  T('phone_tools', {
    title: 'Phone-सैंडबॉक्स tools सूची',
    description: 'Device पर उपलब्ध sandbox-tools + rules (read-only)।',
    inputSchema: {}, annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => text(JSON.stringify(TOOL_SPECS)));

  T('phone_exec', {
    title: 'Phone bash',
    description: 'Device (Termux) में shell-command चलाओ — cwd ~/mab/workspace, timeout≤120s, output≤200KB। Denylist-क्रियाएँ tconf-confirm माँगेंगी।',
    inputSchema: { cmd: z.string().min(1).max(8000), cwd: z.string().max(200).optional(), timeoutMs: z.number().int().optional() },
    annotations: { openWorldHint: false, destructiveHint: true },
  }, async (a) => text(JSON.stringify(await runTool('phone_exec', a || {}, K))));

  T('phone_fs', {
    title: 'Phone files',
    description: 'read|write|append|list|mkdir|mv|rm — roots: ~/mab/**, ~/** (user), /sdcard/Download|Documents|DCIM/mab/**।',
    inputSchema: { op: z.enum(['read','write','append','list','mkdir','mv','rm']), path: z.string().min(1).max(400), to: z.string().max(400).optional(), content: z.string().max(2000000).optional(), recursive: z.boolean().optional() },
    annotations: { openWorldHint: false, destructiveHint: true },
  }, async (a) => text(JSON.stringify(await runTool('phone_fs', a || {}, K))));

  T('phone_proc', {
    title: 'Phone processes',
    description: 'spawn|ps|log|kill — kill सिर्फ़ spawn-किए procs पर; spawn बैकग्राउंड + log-file।',
    inputSchema: { op: z.enum(['spawn','ps','log','kill']), cmd: z.string().max(8000).optional(), cwd: z.string().max(200).optional(), id: z.string().max(20).optional(), pid: z.number().int().optional(), tail: z.number().int().optional() },
    annotations: { openWorldHint: false, destructiveHint: true },
  }, async (a) => text(JSON.stringify(await runTool('phone_proc', a || {}, K))));

  T('phone_net', {
    title: 'Phone net',
    description: 'फोन के नेटवर्क से http get/post (उसका IP, उसके headers)।',
    inputSchema: { op: z.enum(['get','post']), url: z.string().url().max(1000), headers: z.record(z.string()).optional(), body: z.any().optional() },
    annotations: { openWorldHint: false },
  }, async (a) => text(JSON.stringify(await runTool('phone_net', a || {}, K))));

  T('phone_confirm', {
    title: 'Tool-क्रिया की पुष्टि (tconf_)',
    description: 'phone_* tools के CONFIRMATION_REQUIRED (tconf_…) को स्वीकृत करें।',
    inputSchema: { confId: z.string().min(8).max(64) },
    annotations: { destructiveHint: true, openWorldHint: false },
  }, async (a) => text(JSON.stringify(await toolsConfirm(a.confId, K))));

  // ================= MAB ULTIMATE: नए टूल (spec §8) =================
  // ---- डिवाइस-जानकारी ----
  T('mab_device_info', {
    title: 'डिवाइस जानकारी',
    description: 'कनेक्शन, ऐप-संस्करण, foreground, सर्वर-स्थिति और अनुमत-ops सूची। कोई क्रिया नहीं।',
    inputSchema: {}, annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => text(JSON.stringify(await statusOf())));

  T('mab_app_inspect', {
    title: 'ऐप-निरीक्षण',
    description: 'इंस्टॉल-ऐप सूची (apps-list) या वर्तमान foreground के बारे में। नोट: apps-list के लिए APK v1.1+ चाहिए।',
    inputSchema: { foregroundOnly: z.boolean().optional() },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async (a) => text(JSON.stringify(
    a?.foregroundOnly
      ? { foreground: (await statusOf()).device.lastForeground }
      : await handleAction('apps-list', {}, K))));

  // ---- क्लिपबोर्ड / सूचनाएँ / फाइलें (APK v1.1+; v1.0.6 पर विनम्र त्रुटि) ----
  T('mab_clipboard_read', {
    title: 'क्लिपबोर्ड पढ़ें', description: 'क्लिपबोरड की वर्तमान सामग्री (Android 10+ पर background-सीमा लागू)।',
    inputSchema: {}, annotations: { readOnlyHint: true, openWorldHint: true },
  }, async () => text(JSON.stringify(await handleAction('clipboard-read', {}, K))));

  T('mab_clipboard_write', {
    title: 'क्लिपबोर्ड लिखें', description: 'क्लिपबोर्ड में टेक्स्ट रखें (L2 क्रिया)।',
    inputSchema: { text: z.string().min(1).max(4000) }, annotations: { openWorldHint: true },
  }, async (a) => text(JSON.stringify(await handleAction('clipboard-write', { text: a.text }, K))));

  T('mab_notifications', {
    title: 'सूचनाएँ देखें', description: 'हाल की सूचनाएँ (NotificationListener चाहिए — ऐप में अनुमति)।',
    inputSchema: { limit: z.number().int().min(1).max(50).optional() }, annotations: { readOnlyHint: true, openWorldHint: true },
  }, async (a) => text(JSON.stringify(await handleAction('notifications', { limit: a?.limit }, K))));

  T('mab_files_list', {
    title: 'फाइल-सूची (सीमित)',
    description: 'अनुमत स्थानों की फाइल-सूची (MediaStore: images/video/audio/docs)। कोई हटाना/लिखना नहीं।',
    inputSchema: { kind: z.enum(['images', 'video', 'audio', 'docs']).optional(), limit: z.number().int().min(1).max(100).optional() },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async (a) => text(JSON.stringify(await handleAction('files-list', { kind: a?.kind, limit: a?.limit }, K))));

  // ---- केवल-खोज (बिना टैप) ----
  T('mab_ui_find', {
    title: 'तत्व खोजें (केवल-पठन)',
    description: 'स्क्रीन में text/desc/id से तत्व खोजकर निर्देशांक देता है — टैप नहीं करता।',
    inputSchema: {
      text: z.string().min(1).max(80).optional(), desc: z.string().min(1).max(80).optional(),
      id: z.string().min(1).max(80).optional(), limit: z.number().int().min(1).max(30).optional(),
    }, annotations: { readOnlyHint: true, openWorldHint: false },
  }, async (a) => text(JSON.stringify(await handleFind(a || {}, K))));

  // ---- कार्य (tasks/workflow) ----
  T('mab_task_create', {
    title: 'कार्य बनाएँ (workflow)',
    description: '1–50 steps का कार्य बनाएँ और चलाएँ (checkpoint/retry/pause-resume सहित)। idempotencyKey से दोहराव-सुरक्षा।',
    inputSchema: {
      name: z.string().min(1).max(80).optional(), goal: z.string().max(500).optional(),
      idempotencyKey: z.string().min(4).max(120).optional(),
      steps: z.array(z.object({
        op: z.string().min(1).max(30), args: z.record(z.string(), z.any()).optional(),
        expectForeground: z.string().max(120).optional(), retries: z.number().int().min(0).max(5).optional(),
      })).min(1).max(50),
    }, annotations: { openWorldHint: false },
  }, async (a) => text(JSON.stringify(createTask({ ...a, owner: K.keyId }))));

  T('mab_task_status', {
    title: 'कार्य-स्थिति', description: 'taskId से प्रगति, वर्तमान-चरण, अंतिम-परिणाम और त्रुटि देखें।',
    inputSchema: { taskId: z.string().min(4).max(64) }, annotations: { readOnlyHint: true, openWorldHint: false },
  }, async (a) => text(JSON.stringify({ task: getTask(a.taskId) })));

  T('mab_task_list', {
    title: 'कार्य-सूची', description: 'सभी/फ़िल्टर किए कार्यों की सूची (status से)।',
    inputSchema: { status: z.enum(['queued', 'running', 'paused', 'failed', 'done', 'canceled']).optional(), limit: z.number().int().min(1).max(100).optional() },
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async (a) => text(JSON.stringify(listTasks(a || {}))));

  const ctl = (act, title, desc, extra = {}) => T(`mab_task_${act}`, {
    title, description: desc,
    inputSchema: { taskId: z.string().min(4).max(64), ...extra },
    annotations: { openWorldHint: false, ...(act === 'cancel' ? { destructiveHint: true } : {}) },
  }, async (a) => text(JSON.stringify(controlTask(a.taskId, act, { confirmConfId: a.confirmConfId }))));

  ctl('pause', 'कार्य रोकें (checkpoint)', 'चल रहे कार्य को अगले चेकपॉइंट पर रोकें; बाद में resume।');
  ctl('resume', 'कार्य जारी रखें', 'रुका/विफल कार्य जारी रखें। CONFIRMATION_REQUIRED रुका हो तो confirmConfId दें।',
    { confirmConfId: z.string().min(8).max(64).optional() });
  ctl('cancel', 'कार्य रद्द करें', 'कार्य स्थायी रूप से रद्द करें।');

  // ---- स्मृति ----
  T('mab_memory_search', {
    title: 'स्मृति खोजें', description: 'प्राथमिकताएँ/कार्य-इतिहास/त्रुटियाँ/ऐप-ज्ञान में खोज (प्रकार-फ़िल्टर सहित)।',
    inputSchema: {
      q: z.string().max(120).optional(), type: z.enum(MEMORY_TYPES).optional(),
      limit: z.number().int().min(1).max(50).optional(),
    }, annotations: { readOnlyHint: true, openWorldHint: false },
  }, async (a) => text(JSON.stringify(memorySearch(a || {}))));

  T('mab_memory_write', {
    title: 'स्मृति लिखें', description: 'प्रकार+कुंजी+मान सहेजें (संवेदनशील कुंजी-नाम अस्वीकार)।',
    inputSchema: {
      type: z.enum(MEMORY_TYPES), key: z.string().min(1).max(120),
      value: z.union([z.string().max(4000), z.record(z.string(), z.any()), z.array(z.any())]),
      tags: z.array(z.string().max(40)).max(8).optional(), ttlDays: z.number().int().min(1).max(365).optional(),
    }, annotations: { openWorldHint: false },
  }, async (a) => text(JSON.stringify(memoryUpsert({ ...a, owner: K.keyId }))));

  T('mab_memory_forget', {
    title: 'स्मृति मिटाएँ', description: 'id या (type+key) से रिकॉर्ड हटाएँ।',
    inputSchema: {
      id: z.string().max(64).optional(), type: z.enum(MEMORY_TYPES).optional(), key: z.string().max(120).optional(),
    }, annotations: { openWorldHint: false, destructiveHint: true },
  }, async (a) => text(JSON.stringify(memoryForget(a || {}))));

  T('mab_memory_stats', {
    title: 'स्मृति-आँकड़े', description: 'कुल रिकॉर्ड और प्रकार-वार गणना।',
    inputSchema: {}, annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => text(JSON.stringify(memoryStats())));

  // ---- परिणाम-सत्यापन (Verification Engine, spec §3.5) ----
  T('mab_result_verify', {
    title: 'परिणाम सत्यापित करें',
    description: 'तीन तरीके: taskId (कार्य-अवस्था+अंतिम-चरण), app (foreground-मिलान), text (वर्तमान-स्क्रीन में उपस्थिति)। सिर्फ आदेश भेजना सफलता न मानें।',
    inputSchema: {
      taskId: z.string().min(4).max(64).optional(), app: z.string().max(120).optional(),
      text: z.string().min(1).max(80).optional(),
    }, annotations: { readOnlyHint: true, openWorldHint: false },
  }, async (a) => {
    const out = {};
    if (a?.taskId) {
      const t = getTask(a.taskId);
      out.task = { id: t.id, status: t.status, progress: { done: t.results.filter((r) => r.ok).length, total: t.steps.length }, error: t.error, lastResult: t.results[t.results.length - 1] };
    }
    const st = await statusOf();
    if (a?.app) out.foregroundMatch = { expected: a.app, actual: st.device.lastForeground, ok: st.device.lastForeground === a.app };
    if (a?.text) {
      const scr = await handleAction('screen', {}, K);
      const hit = (scr.nodes || []).find((n) => (n.text || '').includes(a.text) || (n.desc || '').includes(a.text));
      out.textFound = { text: a.text, found: !!hit, bounds: hit?.bounds };
    }
    if (!a?.taskId && !a?.app && !a?.text) throw new ApiError(400, 'VALIDATION', 'taskId, app या text में से एक दें');
    return text(out);
  });

  // ---- आपातकाल ----
  T('mab_emergency_stop', {
    title: 'आपातकालीन रोक (Panic)',
    description: 'सभी क्रियाएँ तुरंत रोकें — चालू कार्य भी। फोन-ऐप में Resume से खुलेगी।',
    inputSchema: {}, annotations: { openWorldHint: false, destructiveHint: true },
  }, async () => {
    bridge.stopTask('mcp-emergency', { via: 'mcp', keyId: K.keyId });
    bridge.panic = true;
    logEvent('panic_on', { source: 'mcp-emergency', keyId: K.keyId });
    return text(JSON.stringify({ panic: true }));
  });


  return mcp;
}

export async function buildMcpHandler() {
  // प्रति-अनुरोध: नया McpServer + stateless transport (SDK आवश्यकता)
  return async (req, res) => {
    const mcp = createMcpServer(req.key);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    try {
      await mcp.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      logEvent('mcp_error', { message: e.message });
      if (!res.headersSent) res.status(500).json({ error: { code: 'MCP_ERROR', message: 'MCP त्रुटि' } });
      else { try { res.end(); } catch { /* */ } }
    } finally {
      try { await mcp.close(); } catch { /* */ }
    }
  };
}
