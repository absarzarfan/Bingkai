'use strict';
// Penyimpanan pengaturan sederhana (JSON) untuk preset dan aturan watch folder.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BUILTIN_PRESETS = [
  { id: 'builtin-backup', name: 'Backup (resolusi penuh, Best)', builtin: true,
    photo: { level: 'best', resize: { mode: 'none', value: 0 }, metadata: 'keep', progressive: 'auto', skipCompressed: true },
    video: { codec: 'h265', quality: 'high', height: 0 }, suffix: '_mini' },
  { id: 'builtin-web', name: 'Galeri web (2048 px, High)', builtin: true,
    photo: { level: 'high', resize: { mode: 'max', value: 2048 }, metadata: 'remove', progressive: 'always', skipCompressed: false },
    video: { codec: 'h264', quality: 'balanced', height: 1080 }, suffix: '_web' },
  { id: 'builtin-social', name: 'Media sosial (1080 px, Medium)', builtin: true,
    photo: { level: 'medium', resize: { mode: 'max', value: 1080 }, metadata: 'remove', progressive: 'always', skipCompressed: false },
    video: { codec: 'h264', quality: 'small', height: 720 }, suffix: '_social' },
];

class Store {
  constructor(file) {
    this.file = file;
    this.data = { presets: [], rules: [] };
    try { this.data = { presets: [], rules: [], ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (_) { /* file belum ada */ }
  }
  _flush() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.data, null, 2));
      fs.renameSync(this.file + '.tmp', this.file);
    } catch (_) { /* gagal menyimpan tidak boleh menjatuhkan aplikasi */ }
  }
  presets() { return [...BUILTIN_PRESETS, ...this.data.presets]; }
  preset(id) { return this.presets().find((p) => p.id === id) || BUILTIN_PRESETS[0]; }
  savePreset(p) {
    const clean = { ...p, builtin: false, id: p.id && !String(p.id).startsWith('builtin') ? p.id : `p-${crypto.randomBytes(4).toString('hex')}` };
    const i = this.data.presets.findIndex((x) => x.id === clean.id);
    if (i >= 0) this.data.presets[i] = clean; else this.data.presets.push(clean);
    this._flush();
    return clean;
  }
  deletePreset(id) { this.data.presets = this.data.presets.filter((p) => p.id !== id); this._flush(); }
  rules() { return this.data.rules; }
  saveRule(r) {
    const clean = { ...r, id: r.id || `r-${crypto.randomBytes(4).toString('hex')}` };
    const i = this.data.rules.findIndex((x) => x.id === clean.id);
    if (i >= 0) this.data.rules[i] = clean; else this.data.rules.push(clean);
    this._flush();
    return clean;
  }
  deleteRule(id) { this.data.rules = this.data.rules.filter((r) => r.id !== id); this._flush(); }
}

module.exports = { Store, BUILTIN_PRESETS };
