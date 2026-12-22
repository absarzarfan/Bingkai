'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, net } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const media = require('./core/media');
const { OptimizerPool } = require('./core/pool');
const { outputName, LEVELS } = require('./core/optimizer');
const { Store } = require('./core/store');
const { WatchManager } = require('./core/watcher');
const archive = require('./core/archive');
const pdftools = require('./core/pdftools');
const editexport = require('./core/editexport');
const { PdfThumb } = require('./core/pdfthumb');
const { checkForUpdate, RELEASES_URL } = require('./core/update');

let win = null;
let store = null;
let pool = null;
let watchers = null;
const fileUrl = (p) => pathToFileURL(p).href;
const send = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };

function fileFromArgv(argv) {
  return argv.slice(1).find((a) => !a.startsWith('-') && media.kindOf(a) && fs.existsSync(a)) || null;
}
let initialFile = fileFromArgv(process.argv);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const f = fileFromArgv(argv);
    if (win && win.isVisible()) {
      if (win.isMinimized()) win.restore();
      win.focus();
      if (f) win.webContents.send('open-file', f);
    } else if (f) {
      initialFile = f; // jendela masih memuat (splash tampil): diambil lewat app:initialFile
    }
  });
}

async function describe(p) {
  const st = await fs.promises.stat(p);
  return { path: p, name: path.basename(p), ext: media.extOf(p), kind: media.kindOf(p), size: st.size, mtime: st.mtimeMs, dir: path.dirname(p) };
}

// ---------- Server lokal untuk memutar video yang tidak didukung Chromium (mode kompatibilitas) ----------
const streamToken = crypto.randomBytes(16).toString('hex');
let streamPort = 0;
function startStreamServer() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const file = u.searchParams.get('p');
    if (u.searchParams.get('t') !== streamToken || !file || !media.kindOf(file) || !fs.existsSync(file)) {
      res.writeHead(403); res.end(); return;
    }
    const ss = Math.max(0, parseFloat(u.searchParams.get('ss')) || 0);
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
    const proc = spawn(media.ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-ss', String(ss), '-i', file,
      '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22', '-pix_fmt', 'yuv420p',
      '-vf', "scale='min(1920,iw)':-2", '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'], { windowsHide: true });
    proc.stdout.pipe(res);
    proc.stderr.resume();
    proc.on('error', () => res.end());
    const stop = () => { try { proc.kill(); } catch (_) {} };
    req.on('close', stop);
    res.on('close', stop);
  });
  server.listen(0, '127.0.0.1', () => { streamPort = server.address().port; });
}

// ---------- Optimasi (foto lewat worker pool, video lewat FFmpeg) ----------
const videoJobs = new Map(); // key -> { proc, cancelled }

async function runOptimize({ key, input, preset, outDir, onProgress }) {
  const dir = outDir || path.dirname(input);
  await fs.promises.mkdir(dir, { recursive: true });
  const kind = media.kindOf(input);
  const sizeIn = (await fs.promises.stat(input)).size;
  try {
    if (kind === 'image') {
      const output = outputName(dir, input, preset.suffix ?? '_mini', 'jpg');
      const r = await pool.run(key, { input, output, options: { ...preset.photo } });
      return { ok: true, ...r };
    }
    const v = preset.video || {};
    const output = outputName(dir, input, preset.suffix ?? '_mini', 'mp4');
    const state = { proc: null, cancelled: false };
    videoJobs.set(key, state);
    try {
      await media.convertVideo(input, output, 'mp4', { quality: v.quality || 'balanced', height: v.height || 0, codec: v.codec || 'h265' }, {
        onProgress,
        register: (proc) => { state.proc = proc; if (state.cancelled) { proc.killedByUser = true; proc.kill(); } },
      });
    } catch (e) {
      await fs.promises.rm(output, { force: true });
      throw e;
    } finally { videoJobs.delete(key); }
    const sizeOut = (await fs.promises.stat(output)).size;
    if (sizeOut >= sizeIn * 0.95) { // tidak ada penghematan berarti
      await fs.promises.rm(output, { force: true });
      return { ok: true, skipped: true, reason: 'sudah efisien', output: input, sizeIn, sizeOut: sizeIn, ratio: 1, saving: 0 };
    }
    return { ok: true, output, sizeIn, sizeOut, ratio: sizeIn / sizeOut, saving: Math.round((1 - sizeOut / sizeIn) * 100) };
  } catch (err) {
    return { ok: false, cancelled: !!err.cancelled, error: String(err.message || err), sizeIn };
  }
}

// ---------- Splash ----------
const SPLASH_MIN_MS = 900;
let splash = null;
let splashShownAt = 0;

function createSplash() {
  splash = new BrowserWindow({
    width: 440, height: 300, frame: false, resizable: false, movable: true, maximizable: false, minimizable: false, fullscreenable: false,
    center: true, skipTaskbar: true, show: false, alwaysOnTop: true, backgroundColor: '#1F1F1F',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  splash.setMenu(null);
  splash.once('ready-to-show', () => { if (splash && !splash.isDestroyed()) { splashShownAt = Date.now(); splash.show(); } });
  splash.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  splash.webContents.on('will-navigate', (e) => e.preventDefault());
  splash.on('closed', () => { splash = null; });
  splash.loadFile(path.join(__dirname, 'renderer', 'splash.html'), { query: { v: app.getVersion() } }).catch(() => {});
}

function closeSplash() {
  if (splash && !splash.isDestroyed()) splash.destroy();
  splash = null;
}

// Tampilkan jendela utama, tutup splash setelah tampil minimal SPLASH_MIN_MS.
let revealed = false;
function revealMainWindow() {
  if (revealed) return;
  revealed = true;
  const wait = splashShownAt ? Math.max(0, SPLASH_MIN_MS - (Date.now() - splashShownAt)) : 0;
  setTimeout(() => {
    if (win && !win.isDestroyed()) { win.show(); win.focus(); }
    closeSplash();
  }, wait);
}

// ---------- Jendela ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 940, minHeight: 620,
    backgroundColor: '#1F1F1F', show: false, autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', revealMainWindow);
  // Jaring pengaman: bila muat gagal atau ready-to-show tak kunjung datang, splash tidak boleh tersangkut.
  win.webContents.once('did-fail-load', revealMainWindow);
  setTimeout(revealMainWindow, 15000).unref();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('closed', () => { win = null; });
}

app.whenReady().then(() => {
  if (!gotLock) return; // instance kedua langsung keluar, tanpa splash
  createSplash();
  Menu.setApplicationMenu(null);
  media.setCacheDir(path.join(app.getPath('temp'), 'bingkai-cache'));
  store = new Store(path.join(app.getPath('userData'), 'bingkai-settings.json'));
  pool = new OptimizerPool();
  watchers = new WatchManager({
    emit: (e) => send('watch:event', e),
    process: async (file, rule) => {
      const r = await runOptimize({ key: `watch:${file}`, input: file, preset: store.preset(rule.presetId), outDir: watchers.outDirOf(rule) });
      return r;
    },
  });
  startStreamServer();
  registerIpc();
  createWindow();
  store.rules().filter((r) => r.enabled).forEach((r) => watchers.start(r));
});
app.on('window-all-closed', () => { if (watchers) watchers.closeAll(); if (pool) pool.close(); app.quit(); });

// ---------- IPC ----------
const jobs = new Map();       // konversi: id -> { proc, cancelled }
const abortables = new Map(); // arsip / pdf: id -> AbortController
let thumbChain = Promise.resolve();

const FILTERS = {
  media: [{ name: 'Media', extensions: [...media.IMAGE_EXT, ...media.VIDEO_EXT] }, { name: 'Foto', extensions: media.IMAGE_EXT }, { name: 'Video', extensions: media.VIDEO_EXT }],
  photos: [{ name: 'Foto', extensions: media.IMAGE_EXT }],
  pdf: [{ name: 'PDF', extensions: ['pdf'] }],
  lz4: [{ name: 'LZ4', extensions: ['lz4'] }],
  any: [{ name: 'Semua file', extensions: ['*'] }],
};
const NAMES_OK = (name) => name && name === path.basename(name) && !/[\\/:*?"<>|]/.test(name);

function registerIpc() {
  ipcMain.handle('app:initialFile', () => { const f = initialFile; initialFile = null; return f; });
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(), streamPort, streamToken,
    imageIn: media.IMAGE_EXT, videoIn: media.VIDEO_EXT,
    imageOut: media.IMAGE_OUT, videoOut: media.VIDEO_OUT, audioOut: media.AUDIO_OUT,
    levels: Object.keys(LEVELS),
  }));

  // Hanya atas klik tombol di Pengaturan; tidak ada pemeriksaan otomatis. URL Releases tetap, bukan dari renderer/API.
  ipcMain.handle('update:check', () => checkForUpdate({ current: app.getVersion(), fetchFn: (url, opts) => net.fetch(url, opts) }));
  ipcMain.handle('update:openReleases', () => shell.openExternal(RELEASES_URL));

  ipcMain.handle('dialog:openFiles', async (_e, { multi = false, filter = 'media' } = {}) => {
    const r = await dialog.showOpenDialog(win, { properties: multi ? ['openFile', 'multiSelections'] : ['openFile'], filters: FILTERS[filter] || FILTERS.media });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle('dialog:openMixed', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'openDirectory', 'multiSelections'] });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle('dialog:pickFolder', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('dialog:saveCsv', async (_e, { name, text }) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: name || 'laporan-bingkai.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, '﻿' + text, 'utf8');
    return r.filePath;
  });

  // Menerima file/folder. `exts` opsional: daftar ekstensi; tanpa itu dipakai ekstensi media.
  ipcMain.handle('paths:expand', async (_e, paths, exts) => {
    const want = Array.isArray(exts) && exts.length ? new Set(exts) : null;
    const ok = (f) => (want ? want.has(media.extOf(f)) : !!media.kindOf(f));
    const out = [];
    for (const p of paths || []) {
      try {
        const st = await fs.promises.stat(p);
        if (st.isDirectory()) {
          for (const n of await fs.promises.readdir(p)) {
            const f = path.join(p, n);
            if (ok(f)) { try { out.push(await describe(f)); } catch (_) {} }
          }
        } else if (ok(p)) out.push(await describe(p));
      } catch (_) { /* lewati file yang tidak bisa dibaca */ }
    }
    return out;
  });
  ipcMain.handle('paths:stat', async (_e, paths) => {
    const out = [];
    for (const p of paths || []) {
      try { const st = await fs.promises.stat(p); out.push({ path: p, name: path.basename(p), dir: path.dirname(p), isDir: st.isDirectory(), size: st.size }); } catch (_) {}
    }
    return out;
  });

  ipcMain.handle('folder:siblings', async (_e, file) => {
    const dir = path.dirname(file);
    const names = (await fs.promises.readdir(dir)).filter((n) => media.kindOf(n));
    names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    return names.map((n) => path.join(dir, n));
  });

  ipcMain.handle('viewer:prepare', async (_e, file) => {
    const info = await describe(file);
    if (info.kind === 'image') {
      const shown = await media.prepareImage(file);
      // ?m= (waktu ubah) mencegah Chromium menampilkan gambar lama setelah file ditimpa oleh Edit Foto
      return { ...info, url: `${fileUrl(shown)}?m=${Math.round(info.mtime)}`, decoded: shown !== file };
    }
    return { ...info, url: fileUrl(file) };
  });
  // ----- Edit Foto -----
  // Pratinjau diperkecil untuk canvas; semua koordinat edit memakai ukuran foto asli (width/height).
  const isPhoto = (f) => typeof f === 'string' && path.isAbsolute(f) && media.kindOf(f) === 'image' && fs.existsSync(f);
  ipcMain.handle('edit:open', async (_e, file) => {
    if (!isPhoto(file)) throw new Error('Bukan file foto yang bisa dibuka');
    const info = await describe(file);
    const pv = await media.prepareEditPreview(file);
    const family = editexport.FORMATS[info.ext];
    return {
      ...info, url: fileUrl(pv.path), width: pv.width, height: pv.height, previewWidth: pv.previewWidth, previewHeight: pv.previewHeight,
      alpha: pv.alpha, canOverwrite: !!family, defaultFormat: family || 'jpg',
    };
  });
  // Penulisan file hanya lewat sini. Default: salinan "nama-edit.ext" yang tidak menimpa apa pun; "timpa" butuh konfirmasi dari main process.
  ipcMain.handle('edit:export', async (_e, req) => {
    try {
      const { file, state, format, quality, strip, mode, labels = {} } = req || {};
      if (!isPhoto(file)) throw new Error('File asal tidak ditemukan');
      const fmt = editexport.FORMATS[String(format).toLowerCase()];
      if (!fmt) throw new Error('Format keluaran tidak didukung');
      let output;
      if (mode === 'overwrite') {
        if (editexport.FORMATS[media.extOf(file)] !== fmt) throw new Error('Menimpa file asli hanya bisa dengan format yang sama (JPG, PNG, atau WebP)');
        const r = await dialog.showMessageBox(win, {
          type: 'warning', buttons: [String(labels.yes || 'Overwrite'), String(labels.no || 'Cancel')], defaultId: 1, cancelId: 1, noLink: true,
          title: String(labels.title || 'Bingkai'), message: String(labels.message || 'Overwrite the original file?'), detail: file,
        });
        if (r.response !== 0) return { ok: false, cancelled: true };
        output = file;
      } else {
        output = editexport.copyName(file, fmt);
      }
      const res = await editexport.exportEdit({ input: file, output, state, format: fmt, quality: +quality || 90, strip: !!strip });
      return { ok: true, ...res, name: path.basename(output), overwritten: mode === 'overwrite' };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });
  ipcMain.handle('media:probe', (_e, file) => media.probe(file));
  ipcMain.handle('thumb:get', (_e, file) => {
    const run = thumbChain.then(() => media.makeThumb(file)).then(fileUrl, () => null);
    thumbChain = run;
    return run;
  });

  // ----- Konversi -----
  ipcMain.handle('convert:start', async (e, job) => {
    const { id, input, format, options = {} } = job;
    const state = { proc: null, cancelled: false };
    jobs.set(id, state);
    const progress = (percent) => { if (!e.sender.isDestroyed()) e.sender.send('convert:progress', { id, percent }); };
    let output = null;
    try {
      const outDir = job.outDir || path.dirname(input);
      await fs.promises.mkdir(outDir, { recursive: true });
      output = media.uniqueOutput(outDir, path.basename(input, path.extname(input)), format);
      progress(1);
      if (media.kindOf(input) === 'image') {
        await media.convertImage(input, output, format, options);
        if (state.cancelled) throw Object.assign(new Error('cancelled'), { cancelled: true });
      } else {
        await media.convertVideo(input, output, format, options, {
          onProgress: progress,
          register: (proc) => { state.proc = proc; if (state.cancelled) { proc.killedByUser = true; proc.kill(); } },
        });
      }
      const st = await fs.promises.stat(output);
      return { ok: true, output, size: st.size };
    } catch (err) {
      if (output) await fs.promises.rm(output, { force: true }).catch(() => {});
      return { ok: false, cancelled: !!(err.cancelled || state.cancelled), error: String(err.message || err) };
    } finally { jobs.delete(id); }
  });
  ipcMain.handle('convert:cancel', (_e, id) => {
    const s = jobs.get(id);
    if (!s) return false;
    s.cancelled = true;
    if (s.proc) { s.proc.killedByUser = true; s.proc.kill(); }
    return true;
  });

  // ----- Optimasi -----
  ipcMain.handle('optimize:start', async (e, { id, input, preset, outDir }) => {
    const progress = (percent) => { if (!e.sender.isDestroyed()) e.sender.send('optimize:progress', { id, percent }); };
    return runOptimize({ key: id, input, preset, outDir, onProgress: progress });
  });
  ipcMain.handle('optimize:cancel', (_e, id) => {
    const v = videoJobs.get(id);
    if (v) { v.cancelled = true; if (v.proc) { v.proc.killedByUser = true; v.proc.kill(); } return true; }
    return pool.cancel(id);
  });

  // ----- Preset & watch folder -----
  ipcMain.handle('presets:list', () => store.presets());
  ipcMain.handle('presets:save', (_e, p) => store.savePreset(p));
  ipcMain.handle('presets:delete', (_e, id) => { store.deletePreset(id); return store.presets(); });
  ipcMain.handle('watch:list', () => store.rules().map((r) => ({ ...r, running: watchers.isRunning(r.id), outDir: watchers.outDirOf(r) })));
  ipcMain.handle('watch:save', (_e, rule) => {
    const saved = store.saveRule(rule);
    watchers.start(saved);
    if (!saved.enabled) watchers.stop(saved.id);
    return { ...saved, running: watchers.isRunning(saved.id), outDir: watchers.outDirOf(saved) };
  });
  ipcMain.handle('watch:remove', (_e, id) => { watchers.stop(id); store.deleteRule(id); return true; });

  // ----- Arsip LZ4 -----
  ipcMain.handle('archive:run', async (e, { id, mode, paths, outDir, options = {} }) => {
    const ctl = new AbortController();
    abortables.set(id, ctl);
    const onProgress = (percent) => { if (!e.sender.isDestroyed()) e.sender.send('archive:progress', { id, percent }); };
    try {
      const r = mode === 'compress'
        ? await archive.compress(paths, { outDir, blockSizeId: options.blockSizeId, checksum: options.checksum !== false, level: options.level, onProgress, signal: ctl.signal })
        : await archive.decompress(paths[0], { outDir, onProgress, signal: ctl.signal });
      return { ok: true, ...r };
    } catch (err) {
      return { ok: false, cancelled: !!(err.cancelled || ctl.signal.aborted), error: String(err.message || err) };
    } finally { abortables.delete(id); }
  });
  ipcMain.handle('archive:cancel', (_e, id) => { const c = abortables.get(id); if (c) c.abort(); return !!c; });

  // ----- PDF -----
  ipcMain.handle('pdf:engines', () => pdftools.engines());
  ipcMain.handle('pdf:info', async (_e, file) => { try { return await pdftools.info(file); } catch (err) { return { error: String(err.message || err) }; } });
  ipcMain.handle('pdf:run', async (_e, { tool, files, outDir, options = {} }) => {
    try {
      const dir = outDir || path.dirname(files[0]);
      await fs.promises.mkdir(dir, { recursive: true });
      const o = { ...options, outDir: dir };
      let r;
      switch (tool) {
        case 'merge': r = await pdftools.merge(files, o); break;
        case 'split': r = await pdftools.split(files[0], o); break;
        case 'extract': case 'delete': case 'rotate': r = await pdftools.pagesOp(files[0], { ...o, op: tool }); break;
        case 'images': r = await pdftools.imagesToPdf(files, o); break;
        case 'compress': r = await pdftools.compressPdf(files[0], o); break;
        default: throw new Error(`Tool tidak dikenal: ${tool}`);
      }
      return { ok: true, ...r };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  });
  // pdf.js di renderer membutuhkan byte file; hanya .pdf yang boleh dibaca lewat jalur ini.
  ipcMain.handle('pdf:read', async (_e, file) => {
    if (media.extOf(file) !== 'pdf') throw new Error('Bukan file PDF');
    return fs.promises.readFile(file);
  });
  ipcMain.handle('pdf:saveImage', async (_e, { dir, name, bytes }) => {
    if (!NAMES_OK(name)) throw new Error('Nama file tidak valid');
    await fs.promises.mkdir(dir, { recursive: true });
    let out = path.join(dir, name);
    const ext = path.extname(name), base = name.slice(0, -ext.length);
    for (let i = 1; fs.existsSync(out); i++) out = path.join(dir, `${base} (${i})${ext}`);
    await fs.promises.writeFile(out, Buffer.from(bytes));
    return out;
  });

  // Thumbnail PDF di Explorer: status dibaca dari registry (sumber kebenaran), bukan dari flag tersimpan.
  const pdfThumb = new PdfThumb({
    sourceDll: [path.join(process.resourcesPath || '', 'pdfthumb.dll'), path.join(__dirname, '..', 'build', 'pdfthumb.dll')].find((f) => fs.existsSync(f)),
    version: app.getVersion(),
  });
  let pdfThumbBusy = false;
  ipcMain.handle('pdfthumb:status', () => pdfThumb.status());
  ipcMain.handle('pdfthumb:set', async (_e, enable) => {
    if (pdfThumbBusy) return { ok: false, error: 'Sedang diproses', ...(await pdfThumb.status()) };
    pdfThumbBusy = true;
    try {
      if (enable) await pdfThumb.enable(); else await pdfThumb.disable();
      return { ok: true, ...(await pdfThumb.status()) };
    } catch (e) {
      return { ok: false, error: e.message, ...(await pdfThumb.status()) };
    } finally { pdfThumbBusy = false; }
  });
  ipcMain.handle('shell:showItem', (_e, p) => shell.showItemInFolder(p));
  ipcMain.handle('shell:openPath', (_e, p) => shell.openPath(p));
}
