// Logika media: deteksi jenis, decode HEIC, konversi foto (sharp) dan video (FFmpeg).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Worker } = require('worker_threads');
const sharp = require('sharp');
const ffmpegPath = require('ffmpeg-static');

const IMAGE_EXT = ['heic', 'heif', 'jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'bmp', 'tif', 'tiff', 'svg', 'ico', 'jfif'];
const VIDEO_EXT = ['mp4', 'mkv', 'mov', 'webm', 'avi', 'm4v', 'wmv', 'flv', 'ts', 'mts', 'm2ts', 'mpg', 'mpeg', '3gp', 'ogv', 'hevc'];
const NATIVE_IMAGE = ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'bmp', 'svg', 'ico', 'jfif'];

const IMAGE_OUT = ['jpg', 'png', 'webp', 'avif', 'tiff', 'gif', 'bmp', 'ico'];
const VIDEO_OUT = ['mp4', 'mkv', 'mov', 'webm', 'avi', 'wmv', 'flv', 'm4v', 'ts', 'mpg', 'gif'];
const AUDIO_OUT = ['mp3', 'm4a', 'wav', 'flac', 'ogg'];

const extOf = (p) => path.extname(p).slice(1).toLowerCase();
function kindOf(p) {
  const e = extOf(p);
  if (IMAGE_EXT.includes(e)) return 'image';
  if (VIDEO_EXT.includes(e)) return 'video';
  return null;
}

let cacheDir = path.join(require('os').tmpdir(), 'bingkai-cache');
function setCacheDir(dir) { cacheDir = dir; }
function ensureCache() { fs.mkdirSync(cacheDir, { recursive: true }); return cacheDir; }
async function cacheKey(file, tag) {
  const st = await fs.promises.stat(file);
  return crypto.createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}|${tag}`).digest('hex');
}
const tmpFile = (ext) => path.join(ensureCache(), `tmp-${crypto.randomBytes(6).toString('hex')}.${ext}`);

// ---------- HEIC ----------
let worker = null;
let seq = 0;
const pending = new Map();
function heicDecode(file) {
  if (!worker) {
    worker = new Worker(path.join(__dirname, 'heic-worker.js'));
    worker.on('message', (m) => {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error));
      else p.resolve({ width: m.width, height: m.height, data: Buffer.from(m.data) });
    });
    worker.on('error', (e) => {
      for (const p of pending.values()) p.reject(e);
      pending.clear();
      worker = null;
    });
  }
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, file });
  });
}

// ---------- FFmpeg ----------
function runFfmpeg(args, { onProgress, register } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, ['-hide_banner', '-y', ...args], { windowsHide: true });
    if (register) register(proc);
    let log = '';
    let duration = 0;
    proc.stderr.on('data', (d) => {
      const s = d.toString();
      log = (log + s).slice(-6000);
      if (!duration) {
        const m = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(log);
        if (m) duration = +m[1] * 3600 + +m[2] * 60 + parseFloat(m[3]);
      }
      const t = /time=(\d+):(\d+):([\d.]+)/.exec(s);
      if (t && duration && onProgress) {
        const cur = +t[1] * 3600 + +t[2] * 60 + parseFloat(t[3]);
        onProgress(Math.max(0, Math.min(99, (cur / duration) * 100)));
      }
    });
    proc.on('error', reject);
    proc.on('close', (code, signal) => {
      if (code === 0) return resolve(log);
      if (signal || proc.killedByUser) return reject(Object.assign(new Error('cancelled'), { cancelled: true }));
      const lines = log.trim().split(/\r?\n/).filter(Boolean);
      reject(new Error(lines.slice(-2).join(' | ') || `ffmpeg exit ${code}`));
    });
  });
}

function probe(file) {
  return new Promise((resolve) => {
    const proc = spawn(ffmpegPath, ['-hide_banner', '-i', file], { windowsHide: true });
    let log = '';
    proc.stderr.on('data', (d) => { log += d.toString(); });
    proc.on('error', () => resolve({}));
    proc.on('close', () => {
      const out = {};
      const d = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(log);
      if (d) out.duration = +d[1] * 3600 + +d[2] * 60 + parseFloat(d[3]);
      const v = /Stream #[^\n]*Video:\s*([^\s,(]+)[^\n]*?[ ,](\d{2,5})x(\d{2,5})/.exec(log);
      if (v) { out.videoCodec = v[1]; out.width = +v[2]; out.height = +v[3]; }
      const a = /Stream #[^\n]*Audio:\s*([^\s,(]+)/.exec(log);
      if (a) out.audioCodec = a[1];
      resolve(out);
    });
  });
}

// ---------- Foto ----------
// Mengembalikan instance sharp untuk file gambar apa pun (HEIC lewat libheif, sisanya sharp, cadangan FFmpeg).
async function loadImage(file) {
  const ext = extOf(file);
  const cleanup = [];
  if (ext === 'heic' || ext === 'heif') {
    try {
      const { width, height, data } = await heicDecode(file);
      return { img: sharp(data, { raw: { width, height, channels: 4 } }), cleanup };
    } catch (_) { /* coba jalur lain di bawah */ }
  }
  try {
    const img = sharp(file, { failOn: 'none' }).rotate();
    await img.metadata();
    return { img, cleanup };
  } catch (_) {
    const tmp = tmpFile('png');
    cleanup.push(tmp);
    await runFfmpeg(['-i', file, '-frames:v', '1', tmp]);
    return { img: sharp(tmp), cleanup };
  }
}
const removeAll = (files) => Promise.all(files.map((f) => fs.promises.rm(f, { force: true })));

async function convertImage(input, output, format, opts = {}) {
  const quality = Math.max(1, Math.min(100, opts.quality || 90));
  const { img, cleanup } = await loadImage(input);
  try {
    let p = img;
    let max = +opts.maxSize || 0;
    if (format === 'ico') max = Math.min(max || 256, 256);
    if (max) p = p.resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true });
    switch (format) {
      case 'jpg': await p.flatten({ background: '#ffffff' }).jpeg({ quality, mozjpeg: true }).toFile(output); break;
      case 'png': await p.png({ compressionLevel: 9 }).toFile(output); break;
      case 'webp': await p.webp({ quality }).toFile(output); break;
      case 'avif': await p.avif({ quality: Math.round(quality * 0.7) }).toFile(output); break;
      case 'tiff': await p.tiff({ quality, compression: 'lzw' }).toFile(output); break;
      case 'gif': await p.gif().toFile(output); break;
      case 'bmp':
      case 'ico': {
        const tmp = tmpFile('png');
        cleanup.push(tmp);
        await p.png().toFile(tmp);
        await runFfmpeg(['-i', tmp, '-frames:v', '1', output]);
        break;
      }
      default: throw new Error(`Format tidak didukung: ${format}`);
    }
  } finally {
    await removeAll(cleanup);
  }
}

// Menyiapkan gambar agar bisa ditampilkan Chromium. Format non-native di-decode ke cache.
async function prepareImage(file) {
  const ext = extOf(file);
  if (NATIVE_IMAGE.includes(ext)) return file;
  const out = path.join(ensureCache(), `${await cacheKey(file, 'view')}.jpg`);
  if (fs.existsSync(out)) return out;
  const { img, cleanup } = await loadImage(file);
  try {
    await img.flatten({ background: '#ffffff' }).jpeg({ quality: 92 }).toFile(out);
  } finally { await removeAll(cleanup); }
  return out;
}

// Ukuran foto setelah orientasi EXIF diterapkan (EXIF 5-8 menukar lebar dan tinggi).
function orientedSize(meta) {
  const swap = meta.orientation >= 5;
  return { width: swap ? meta.height : meta.width, height: swap ? meta.width : meta.height };
}

// Pratinjau untuk Edit Foto: foto sudah diputar sesuai EXIF dan diperkecil agar canvas tetap ringan (12-50 MP aman).
// Edit sendiri dihitung pada koordinat foto asli, jadi hanya `width`/`height` asli yang perlu diketahui renderer.
async function prepareEditPreview(file, maxSide = 2560) {
  const key = await cacheKey(file, `edit${maxSide}`);
  const metaFile = path.join(ensureCache(), `${key}.json`);
  try {
    const m = JSON.parse(await fs.promises.readFile(metaFile, 'utf8'));
    if (fs.existsSync(m.path)) return m;
  } catch (_) { /* belum ada di cache */ }
  const { img, cleanup } = await loadImage(file);
  try {
    const md = await img.metadata();
    const { width, height } = orientedSize(md);
    if (!width || !height) throw new Error('Ukuran foto tidak terbaca');
    const alpha = !!md.hasAlpha;
    const out = path.join(ensureCache(), `${key}.${alpha ? 'png' : 'jpg'}`);
    let p = img.resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true });
    p = alpha ? p.png({ compressionLevel: 3 }) : p.jpeg({ quality: 90 });
    const info = await p.toFile(out);
    const res = { path: out, width, height, previewWidth: info.width, previewHeight: info.height, alpha };
    await fs.promises.writeFile(metaFile, JSON.stringify(res));
    return res;
  } finally { await removeAll(cleanup); }
}

async function makeThumb(file) {
  const out = path.join(ensureCache(), `${await cacheKey(file, 'thumb')}.jpg`);
  if (fs.existsSync(out)) return out;
  if (kindOf(file) === 'video') {
    const args = (ss) => ['-ss', ss, '-i', file, '-frames:v', '1', '-vf', 'scale=160:-2', out];
    try { await runFfmpeg(args('1')); } catch (_) { await runFfmpeg(args('0')); }
    if (!fs.existsSync(out)) await runFfmpeg(args('0'));
    return out;
  }
  const { img, cleanup } = await loadImage(file);
  try {
    await img.resize({ width: 160, height: 160, fit: 'cover' }).flatten({ background: '#ffffff' }).jpeg({ quality: 78 }).toFile(out);
  } finally { await removeAll(cleanup); }
  return out;
}

// ---------- Video ----------
function videoArgs(input, output, format, opts = {}) {
  const q = ['high', 'balanced', 'small'].indexOf(opts.quality || 'balanced');
  const qi = q < 0 ? 1 : q;
  const h = +opts.height || 0;
  const scale = h ? [`scale=-2:'min(${h},ih)'`] : [];
  const vf = (extra = []) => { const f = [...scale, ...extra]; return f.length ? ['-vf', f.join(',')] : []; };
  const a = ['-i', input];

  if (AUDIO_OUT.includes(format)) {
    const codec = {
      mp3: ['-c:a', 'libmp3lame', '-q:a', ['0', '2', '5'][qi]],
      m4a: ['-c:a', 'aac', '-b:a', ['256k', '192k', '128k'][qi]],
      wav: ['-c:a', 'pcm_s16le'],
      flac: ['-c:a', 'flac'],
      ogg: ['-c:a', 'libvorbis', '-q:a', ['7', '5', '3'][qi]],
    }[format];
    return [...a, '-vn', '-map', '0:a:0', ...codec, output];
  }
  if (format === 'gif') {
    const gh = h || 480;
    return [...a, '-an', '-filter_complex',
      `fps=12,scale=-2:'min(${gh},ih)':flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`, output];
  }

  const map = ['-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn'];
  const x264 = ['-c:v', 'libx264', '-preset', 'medium', '-crf', ['18', '23', '28'][qi], '-pix_fmt', 'yuv420p'];
  const x265 = ['-c:v', 'libx265', '-preset', 'medium', '-crf', ['22', '27', '32'][qi], '-pix_fmt', 'yuv420p'];
  const aac = ['-c:a', 'aac', '-b:a', ['256k', '192k', '128k'][qi]];
  const modern = opts.codec === 'h265' ? x265 : x264;
  const tag = opts.codec === 'h265' ? ['-tag:v', 'hvc1'] : [];
  const evenScale = vf(['scale=trunc(iw/2)*2:trunc(ih/2)*2']);

  switch (format) {
    case 'mp4':
    case 'm4v':
    case 'mov':
      return [...a, ...map, ...modern, ...tag, ...evenScale, ...aac, '-movflags', '+faststart', ...(format === 'm4v' ? ['-f', 'mp4'] : []), output];
    case 'mkv': return [...a, ...map, ...modern, ...evenScale, ...aac, output];
    case 'flv': return [...a, ...map, ...x264, ...evenScale, ...aac, '-ar', '44100', output];
    case 'ts': return [...a, ...map, ...x264, ...evenScale, ...aac, '-f', 'mpegts', output];
    case 'webm':
      return [...a, ...map, '-c:v', 'libvpx-vp9', '-crf', ['24', '32', '40'][qi], '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4',
        '-pix_fmt', 'yuv420p', ...vf(), '-c:a', 'libopus', '-b:a', ['160k', '128k', '96k'][qi], output];
    case 'avi':
      return [...a, ...map, '-c:v', 'mpeg4', '-vtag', 'xvid', '-q:v', ['3', '5', '8'][qi], ...evenScale, '-c:a', 'libmp3lame', '-q:a', '3', output];
    case 'wmv':
      return [...a, ...map, '-c:v', 'wmv2', '-q:v', ['3', '5', '8'][qi], ...evenScale, '-c:a', 'wmav2', '-b:a', '192k', output];
    case 'mpg':
      return [...a, ...map, '-c:v', 'mpeg2video', '-q:v', ['3', '5', '8'][qi], ...evenScale, '-c:a', 'mp2', '-b:a', '192k', output];
    default: throw new Error(`Format tidak didukung: ${format}`);
  }
}

function convertVideo(input, output, format, opts, hooks) {
  return runFfmpeg(videoArgs(input, output, format, opts), hooks);
}

function uniqueOutput(dir, base, ext) {
  let out = path.join(dir, `${base}.${ext}`);
  for (let i = 1; fs.existsSync(out); i++) out = path.join(dir, `${base} (${i}).${ext}`);
  return out;
}

module.exports = {
  IMAGE_EXT, VIDEO_EXT, IMAGE_OUT, VIDEO_OUT, AUDIO_OUT, ffmpegPath,
  extOf, kindOf, setCacheDir, probe, prepareImage, makeThumb, loadImage, removeAll, orientedSize, prepareEditPreview,
  convertImage, convertVideo, uniqueOutput,
};
