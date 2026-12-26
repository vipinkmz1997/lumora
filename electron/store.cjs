// Tiny JSON file store with atomic, debounced writes.
const fs = require('fs');
const path = require('path');

class JsonStore {
  constructor(file, defaults) {
    this.file = file;
    this.data = defaults;
    this.timer = null;
    try {
      const raw = fs.readFileSync(file, 'utf8');
      this.data = Object.assign({}, defaults, JSON.parse(raw));
    } catch (_) {
      // Try the backup written before the last save.
      try {
        const raw = fs.readFileSync(file + '.bak', 'utf8');
        this.data = Object.assign({}, defaults, JSON.parse(raw));
      } catch (__) {}
    }
  }
  get() {
    return this.data;
  }
  set(data) {
    this.data = data;
    this.save();
  }
  save(delay = 400) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), delay);
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      if (fs.existsSync(this.file)) {
        try { fs.copyFileSync(this.file, this.file + '.bak'); } catch (_) {}
      }
      fs.renameSync(tmp, this.file);
    } catch (e) {
      console.error('[store] write failed', this.file, e);
    }
  }
}

module.exports = { JsonStore };
