// सुरक्षा-स्तर (spec §10): L1 सामान्य-सुरक्षित, L2 महत्त्वपूर्ण-बदलाव, L3 संवेदनशील।
// कुंजी का level = वह अधिकतम स्तर जिसकी क्रिया वह कुंजी बिना-अतिरिक्त-बाधा चला सकती है।
// L3 क्रियाएँ हमेशा CONFIRMATION_REQUIRED से गुज़रती हैं (चाहे कुंजी level-3 ही क्यों न हो)।
// संवेदनशील-ऐप गेट (config.SENSITIVE_RULES) इससे स्वतंत्र रूप से ऊपर चलते हैं।

export const OP_LEVELS = {
  // L1 — पढ़ना/नेविगेशन (स्वतः अनुमत)
  screen: 1, screenshot: 1, scroll: 1, back: 1, home: 1,
  'wait-foreground': 1, 'find-tap': 1, 'multi-action': 1,
  'screen-context': 1, 'device-info': 1, 'battery': 1, 'apps-list': 1,
  'files-list': 1, 'notifications': 1, 'clipboard-read': 1,
  // v1.2 — read-only खोज/प्रतीक्षा (स्वतः अनुमत)
  'find': 1, 'scroll-to-text': 1, 'wait-for-text': 1, 'app-info': 1,
  // L2 — स्क्रीन पर बदलाव (सामान्य ऐप पर स्वतः; संवेदनशील ऐप पर गेट)
  tap: 2, 'long-press': 2, swipe: 2, type: 2, 'open-app': 2,
  'clipboard-write': 2, 'double-tap': 2, drag: 2,
  // v1.4 native device-control (L2 — ऑडियो/स्क्रीन-लॉक/ब्राइटनेस बदलाव)
  'volume': 2, 'lock': 2, 'brightness': 2,
  // L3 — संवेदनशील (हमेशा पुष्टि)
  'force-stop': 3, 'install-apk': 3,
  // (वर्तमान में कोई स्थायी L3-op नहीं — संवेदनशीलता foreground-prefix से तय होती है;
  //  भविष्य के op जैसे 'file-delete', 'settings-write' यहाँ L3 पर आएँगे)
};

export const LEVEL_NAMES = { 1: 'L1-सामान्य', 2: 'L2-महत्त्वपूर्ण', 3: 'L3-संवेदनशील' };

export function opLevel(op) {
  return OP_LEVELS[op] ?? 2; // अज्ञात op = L2 (सुरक्षित डिफ़ॉल्ट)
}

// कुंजी का स्तर-जाँच: अपर्याप्त स्तर → ApiError-shaped throw नहीं, boolean + कारण
export function levelCheck(keyLevel, op) {
  const need = opLevel(op);
  const have = Number(keyLevel) || 3;
  if (need > have) {
    return { ok: false, need, have, message: `क्रिया ${LEVEL_NAMES[need]} स्तर की है, पर कुंजी केवल ${LEVEL_NAMES[have]} तकअनुमत है` };
  }
  return { ok: true, need, have };
}
