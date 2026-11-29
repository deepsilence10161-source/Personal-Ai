import path from 'node:path';

const envNum = (k, d) => (process.env[k] !== undefined ? Number(process.env[k]) : d);

export const config = {
  version: '2.1.1',
  bindHost: process.env.MAB_BIND || '127.0.0.1',
  port: envNum('MAB_PORT', 8917),
  dataDir: process.env.MAB_DATA_DIR || path.join(process.cwd(), 'data'),
  // टाइमआउट / कतार
  deviceOpTimeoutMs: envNum('MAB_DEVICE_TIMEOUT_MS', 10000),
  screenshotTimeoutMs: envNum('MAB_SCREENSHOT_TIMEOUT_MS', 15000),
  queueWaitMs: envNum('MAB_QUEUE_WAIT_MS', 5000),
  queueMax: envNum('MAB_QUEUE_MAX', 8),
  // पुष्टि (confirmation) सत्र
  confirmTtlMs: envNum('MAB_CONFIRM_TTL_MS', 300000),
  // कार्य (task) निष्क्रियता के बाद स्वतः समाप्त
  taskIdleMs: envNum('MAB_TASK_IDLE_MS', 600000),
  // दर-सीमा: प्रति कुंजी, 60 सेकंड की खिड़की में
  ratePerMin: envNum('MAB_RATE_PER_MIN', 60),
  // स्क्रीन / स्क्रीनशॉट
  maxNodes: envNum('MAB_MAX_NODES', 140),
  screenshotMaxWidth: envNum('MAB_SCREENSHOT_MAX_WIDTH', 720),
  screenshotQuality: envNum('MAB_SCREENSHOT_QUALITY', 55),
  // लेखा (audit) लॉग
  logRetentionDays: envNum('MAB_LOG_RETENTION_DAYS', 14),
  maxTextLen: 500,
};

// अति-संवेदनशील श्रेणियाँ — best-effort package-prefix संकेत।
// नोट: यह पूर्ण सुरक्षा गारंटी नहीं है; यह स्पष्ट उपयोगकर्ता-पुष्टि लाता है।
// '*' = इस ऐप के लिए हर ऑप (स्क्रीन पढ़ना/स्क्रीनशॉट सहित) पुष्टि माँगेगा।
export const SENSITIVE_RULES = [
  {
    category: 'banking',
    reason: 'बैंकिंग/भुगतान ऐप — अपरिवर्तनीय वित्तीय क्रिया का जोखिम',
    ops: ['*'],
    prefixes: [
      'com.phonepe', 'net.one97.paytm', 'com.google.android.apps.nbu.paisa',
      'com.icicibank', 'com.csam.icici.bank', 'com.sbi', 'com.yono',
      'com.hdfcbank', 'com.htshrbk', 'com.axis.mobile', 'com.kotak',
      'com.idbibank', 'com.citibank', 'com.paypal', 'com.freecharge',
      'com.mobikwik', 'com.pockets', 'com.amazon.mShop.android.shopping.pay', 'in.amazon.mShop.pay',
      'com.unionbank', 'com.pnb', 'com.barclays', 'com.chase', 'com.bankofamerica', 'com.wellsfargo',
    ],
  },
  {
    category: 'messaging',
    reason: 'संदेश भेजना/साझा करना अपरिवर्तनीय (irreversible) हो सकता है',
    ops: ['tap', 'type', 'long-press', 'swipe', 'open-app', 'screenshot'],
    prefixes: [
      'com.whatsapp', 'org.telegram.messenger', 'com.google.android.gm',
      'com.instagram', 'com.facebook', 'com.twitter', 'com.zhiliaoapp.musically',
      'com.snapchat', 'com.linkedin.android', 'com.discord', 'com.Slack',
      'com.microsoft.teams', 'com.truecaller', 'com.bbm', 'com.signal',
      'com.tencent.mm', 'com.zoho.mail', 'com.microsoft.office.outlook',
    ],
  },
  {
    category: 'system-destructive',
    reason: 'फाइल हटाना / इंस्टॉल-अनइंस्टॉल / सिस्टम सेटिंग में बदलाव जैसी क्रियाएँ',
    ops: ['tap', 'type', 'long-press', 'swipe', 'open-app', 'screenshot'],
    prefixes: [
      'com.android.packageinstaller', 'com.google.android.packageinstaller',
      'com.android.documentsui', 'com.google.android.documentsui',
      'com.android.settings', 'com.android.systemui',
    ],
  },
];

// सर्वर से डिवाइस (ऐप) को अग्रेषित होने वाले अनुमत ops — मनमाने ops/shell नहीं।
// नोट: 'battery','apps-list','clipboard-*','notifications','files-list' — APK v1.1+ हेतु;
// v1.0.6 ऐप इन्हें "अज्ञात op" बताएगा (सुरक्षित, अपेक्षित)।
export const ALLOWED_OPS = [
  'screen', 'screenshot', 'tap', 'swipe', 'long-press', 'type',
  'scroll', 'open-app', 'back', 'home',
  'battery', 'apps-list', 'clipboard-read', 'clipboard-write',
  'notifications', 'files-list',
  // v1.2 advanced ops
  'double-tap', 'drag', 'find', 'scroll-to-text', 'wait-for-text',
  'app-info', 'force-stop', 'install-apk',
  // v1.4 native device-control ops — बिना Termux/root (AudioManager, a11y, Settings, MediaStore)
  'volume', 'lock', 'brightness',
];
