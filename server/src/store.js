import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

// atomic JSON store — tmp+rename, chmod 600 (key-store की ही पैटर्न)।
// एक Store = एक फाइल (tasks.json, memory.json…)। हर लिखाई पूरी फाइल अटॉमिक रूप से।
// छोटे डेटा-सेट (≤ कुछ हज़ार रिकॉर्ड) के लिए पर्याप्त; Termux-स्थानीय, zero-dependency।

export class JsonStore {
  constructor(fileName, defaults = {}) {
    this.file = path.join(config.dataDir, fileName);
    this.defaults = defaults;
    this.cache = null;
    this.lastMtime = 0;
  }

  load() {
    if (this.cache) {
      try {
        const m = fs.statSync(this.file).mtimeMs;
        if (m === this.lastMtime) return this.cache;
      } catch { return this.cache; }
    }
    try {
      this.cache = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.lastMtime = fs.statSync(this.file).mtimeMs;
    } catch {
      this.cache = structuredClone(this.defaults);
    }
    return this.cache;
  }

  save(data) {
    if (data !== undefined) this.cache = data;
    if (!this.cache) this.cache = structuredClone(this.defaults);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.cache, null, 2));
    try { fs.chmodSync(tmp, 0o600); } catch { /* बेहतर-प्रयास */ }
    fs.renameSync(tmp, this.file);
    try { fs.chmodSync(this.file, 0o600); } catch { /* बेहतर-प्रयास */ }
    this.lastMtime = fs.statSync(this.file).mtimeMs;
  }

  // छोटा अपडेट: fn(data) बदलाव करे, फिर save
  update(fn) {
    const d = this.load();
    const r = fn(d);
    this.save(d);
    return r;
  }
}
