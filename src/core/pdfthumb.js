'use strict';
// Thumbnail PDF di Explorer: salin DLL native ke lokasi tetap per-user lalu daftarkan lewat regsvr32.
// DLL (native/pdfthumb) mendaftar sendiri ke HKCU, tanpa admin. Lihat docs/PDF-THUMBNAIL.md.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const CLSID = '{B7769F3F-0A1A-4344-83CB-52CDD642D914}';
const DLL_PREFIX = 'pdfthumb-';
const REGSVR_TIMEOUT_MS = 30000;

// Kode keluar regsvr32 (mode /s). Dokumentasi Microsoft.
const REGSVR_CODES = {
  1: 'argumen regsvr32 salah',
  2: 'OleInitialize gagal',
  3: 'DLL tidak bisa dimuat (file hilang, bukan x64, atau diblokir)',
  4: 'DLL tidak mengekspor DllInstall',
  5: 'registrasi ditolak DLL (DllInstall gagal)',
};
const describeRegsvrCode = (code) => REGSVR_CODES[code] || `kode keluar tak dikenal: ${code}`;

// regsvr32 64-bit. Proses 32-bit di Windows 64-bit harus lewat Sysnative agar DLL x64 bisa dimuat.
function regsvr32Path(env = process.env, arch = process.arch) {
  const win = env.SystemRoot || env.windir || 'C:\\Windows';
  const wow = arch === 'ia32' && env.PROCESSOR_ARCHITEW6432;
  return path.join(win, wow ? 'Sysnative' : 'System32', 'regsvr32.exe');
}

// Folder tetap di luar folder instalasi, supaya pembaruan aplikasi tidak menimpa DLL yang sedang dimuat Explorer.
function installDir(env = process.env) {
  const base = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'Bingkai', 'pdfthumb');
}
const versionedName = (version) => `${DLL_PREFIX}${String(version).replace(/[^0-9A-Za-z.-]/g, '_')}.dll`;

// Jalankan regsvr32 dan TUNGGU sampai selesai. regsvr32 program GUI, jadi andalkan event close dan exit code,
// bukan kembalinya pemanggilan. Hasilnya { code, timedOut }.
function runRegsvr32(args, { spawnFn = spawn, exe = regsvr32Path(), timeoutMs = REGSVR_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawnFn(exe, args, { windowsHide: true, stdio: 'ignore' }); } catch (e) { reject(e); return; }
    let done = false;
    const finish = (v) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
    const timer = setTimeout(() => { try { child.kill(); } catch (_) { /* sudah selesai */ } finish({ code: null, timedOut: true }); }, timeoutMs);
    child.on('error', (e) => { if (!done) { done = true; clearTimeout(timer); reject(e); } });
    child.on('close', (code) => finish({ code, timedOut: false }));
  });
}

// Baca nilai default di HKCU lewat reg.exe. Mengembalikan string atau null.
function regQueryDefault(key, { spawnFn = spawn } = {}) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try { child = spawnFn('reg.exe', ['query', key, '/ve'], { windowsHide: true }); } catch (_) { resolve(null); return; }
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code === 0 ? parseRegDefault(out) : null));
  });
}
function parseRegDefault(out) {
  const m = /\(Default\)\s+REG_SZ\s+(.*)/i.exec(out) || /\(Default\)\s+REG_SZ\s*$/im.exec(out);
  return m && m[1] ? m[1].trim() : null;
}

class PdfThumb {
  // sourceDll: DLL bawaan aplikasi (resources/pdfthumb.dll). version: versi aplikasi.
  constructor({ sourceDll, version, dir = installDir(), run = runRegsvr32, query = regQueryDefault, fsx = fs, platform = process.platform } = {}) {
    Object.assign(this, { sourceDll, version, dir, run, query, fsx, platform });
  }
  get supported() { return this.platform === 'win32' && os.arch() !== 'ia32'; }
  get available() { return !!this.sourceDll && this.fsx.existsSync(this.sourceDll); }
  get target() { return path.join(this.dir, versionedName(this.version)); }

  // Path DLL yang sedang terdaftar atas nama pengguna, atau null.
  async registeredPath() {
    if (!this.supported) return null;
    const p = await this.query(`HKCU\\Software\\Classes\\CLSID\\${CLSID}\\InprocServer32`);
    return p || null;
  }
  async status() {
    const reg = await this.registeredPath();
    return { supported: this.supported, available: this.available, enabled: !!reg, registeredPath: reg };
  }

  async _regsvr(unregister, dll) {
    const args = ['/s', '/n', '/i:user'];
    if (unregister) args.unshift('/u');
    args.push(dll);
    const r = await this.run(args);
    if (r.timedOut) throw new Error('regsvr32 tidak selesai dalam batas waktu');
    if (r.code !== 0) throw new Error(`regsvr32 gagal (${describeRegsvrCode(r.code)})`);
  }

  async enable() {
    if (!this.supported) throw new Error('Hanya untuk Windows 64-bit');
    if (!this.available) throw new Error('pdfthumb.dll tidak ada di paket aplikasi ini');
    const old = await this.registeredPath();
    this.fsx.mkdirSync(this.dir, { recursive: true });
    const target = this.target;
    // Pertahankan salinan lama bila file sama sedang terkunci Explorer: tidak perlu ditimpa.
    let copied = false;
    try { this.fsx.copyFileSync(this.sourceDll, target); copied = true; } catch (e) {
      if (!this.fsx.existsSync(target)) throw new Error(`Gagal menyalin DLL: ${e.message}`);
    }
    // Daftarkan DLL baru (menimpa registrasi lama; DLL menyimpan cadangan handler asli), lalu lepas yang lama.
    try { await this._regsvr(false, target); } catch (e) {
      if (copied && !(old && path.resolve(old).toLowerCase() === path.resolve(target).toLowerCase())) this._dropStale(target);
      throw e;
    }
    if (old && path.resolve(old).toLowerCase() !== path.resolve(target).toLowerCase()) this._dropStale(old);
    this._pruneStale(target);
    return { copied, path: target };
  }

  async disable() {
    if (!this.supported) throw new Error('Hanya untuk Windows 64-bit');
    const reg = await this.registeredPath();
    if (!reg) return { removed: false };
    if (!this.fsx.existsSync(reg)) {
      // DLL sudah hilang sehingga regsvr32 tidak bisa memuatnya: pakai salinan bawaan untuk membersihkan registry.
      if (!this.available) throw new Error('DLL terdaftar hilang dan salinan bawaan tidak ada, registry tidak bisa dibersihkan otomatis');
      await this._regsvr(true, this.sourceDll);
    } else {
      await this._regsvr(true, reg);
    }
    this._dropStale(reg);
    this._pruneStale(null);
    return { removed: true };
  }

  _dropStale(file) {
    try { this.fsx.unlinkSync(file); } catch (_) { /* masih dimuat Explorer: dibiarkan, dibersihkan pada kesempatan berikutnya */ }
  }
  _pruneStale(keep) {
    let names = [];
    try { names = this.fsx.readdirSync(this.dir); } catch (_) { return; }
    for (const n of names) {
      if (!n.startsWith(DLL_PREFIX) || !n.endsWith('.dll')) continue;
      const full = path.join(this.dir, n);
      if (keep && path.resolve(full).toLowerCase() === path.resolve(keep).toLowerCase()) continue;
      this._dropStale(full);
    }
  }
}

module.exports = { PdfThumb, CLSID, runRegsvr32, regsvr32Path, installDir, versionedName, describeRegsvrCode, parseRegDefault };
