'use strict';
// Kompres PDF menyeluruh tanpa dependensi eksternal:
//  1. gambar JPEG direkompres dengan optimizer perseptual;
//  2. gambar Flate (PNG-like) dijadikan JPEG bila berupa foto, atau di-deflate ulang bila grafis/bertopeng;
//  3. gambar besar diperkecil; gambar kembar digabung;
//  4. semua stream lain di-deflate ulang (level 9); objek tak terpakai, thumbnail, dan data aplikasi dibuang.
// Ghostscript (AGPL) tidak dibundel. Bila pengguna memasangnya sendiri, mesin itu bisa dipakai sebagai tambahan.
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const sharp = require('sharp');
const { PDFDocument, PDFName, PDFRawStream, PDFNumber, PDFRef, PDFDict, PDFArray, PDFStream } = require('pdf-lib');
const { optimizeImage } = require('./optimizer');

const N = (s) => PDFName.of(s);
const LEVELS = {
  high:     { q: 'best',   max: 0,    strip: false },
  balanced: { q: 'high',   max: 2400, strip: false },
  small:    { q: 'medium', max: 1500, strip: true },
};
const MIN_IMAGE_BYTES = 2048;

const num = (ctx, v) => { const o = v instanceof PDFRef ? ctx.lookup(v) : v; return o instanceof PDFNumber ? o.asNumber() : undefined; };
const look = (ctx, v) => (v instanceof PDFRef ? ctx.lookup(v) : v);

/** Jumlah kanal ruang warna sederhana: 1 (gray), 3 (rgb); 0 = tidak didukung untuk konversi JPEG. */
function channelsOf(ctx, cs) {
  cs = look(ctx, cs);
  if (cs === N('DeviceRGB') || cs === N('CalRGB')) return 3;
  if (cs === N('DeviceGray') || cs === N('CalGray')) return 1;
  if (cs instanceof PDFArray && cs.size() >= 2) {
    const kind = look(ctx, cs.get(0));
    if (kind === N('ICCBased')) {
      const prof = look(ctx, cs.get(1));
      const n = prof && prof.dict ? num(ctx, prof.dict.get(N('N'))) : 0;
      return n === 3 || n === 1 ? n : 0;
    }
    if (kind === N('CalRGB')) return 3;
    if (kind === N('CalGray')) return 1;
  }
  return 0;
}

/** Balik prediktor PNG (Predictor 10..15) pada data yang sudah di-inflate. */
function unPng(data, cols, colors, bpc) {
  const bpp = Math.max(1, (colors * bpc) >> 3), row = Math.ceil((cols * colors * bpc) / 8);
  const rows = Math.floor(data.length / (row + 1));
  const out = Buffer.alloc(rows * row);
  for (let y = 0; y < rows; y++) {
    const ft = data[y * (row + 1)], src = y * (row + 1) + 1, dst = y * row, up = dst - row;
    for (let x = 0; x < row; x++) {
      const a = x >= bpp ? out[dst + x - bpp] : 0, b = y ? out[up + x] : 0, c = y && x >= bpp ? out[up + x - bpp] : 0;
      let p = 0;
      if (ft === 1) p = a; else if (ft === 2) p = b; else if (ft === 3) p = (a + b) >> 1;
      else if (ft === 4) { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[dst + x] = (data[src + x] + p) & 255;
    }
  }
  return out;
}

/** Piksel mentah gambar 8-bit dari stream yang sudah dibuka, atau null bila bentuknya tidak didukung. */
function rawPixels(ctx, u, w, h, ch) {
  let data = u.data;
  if (u.parms) {
    const pred = num(ctx, u.parms.get(N('Predictor'))) || 1;
    if (pred >= 10) data = unPng(data, num(ctx, u.parms.get(N('Columns'))) || w, num(ctx, u.parms.get(N('Colors'))) || ch, num(ctx, u.parms.get(N('BitsPerComponent'))) || 8);
    else if (pred !== 1) return null; // prediktor TIFF: jarang, lewati
  }
  return data.length >= w * h * ch ? data.subarray(0, w * h * ch) : null;
}

/** Foto (banyak warna, gradasi halus) lebih kecil sebagai JPEG; grafis/teks lebih baik tetap lossless. */
function looksPhotographic(px, w, h, ch) {
  const seen = new Set();
  const step = Math.max(1, Math.floor((w * h) / 20000));
  for (let i = 0; i < w * h; i += step) {
    const j = i * ch;
    seen.add(ch === 1 ? px[j] : (px[j] << 16) | (px[j + 1] << 8) | px[j + 2]);
    if (seen.size > (ch === 1 ? 96 : 2000)) return true;
  }
  return false;
}

const tmpFile = (tag) => path.join(os.tmpdir(), `bingkai-pdf-${process.pid}-${crypto.randomBytes(5).toString('hex')}.${tag}`);

function ascii85(buf) {
  const out = []; let tuple = 0, count = 0;
  for (let i = 0; i < buf.length; i++) {
    const c = buf[i];
    if (c === 0x7e) break; // ~>
    if (c <= 32) continue;
    if (c === 0x7a && count === 0) { out.push(0, 0, 0, 0); continue; }
    if (c < 33 || c > 117) throw new Error('ASCII85');
    tuple = tuple * 85 + (c - 33);
    if (++count === 5) { out.push((tuple >>> 24) & 255, (tuple >>> 16) & 255, (tuple >>> 8) & 255, tuple & 255); tuple = 0; count = 0; }
  }
  if (count) {
    for (let i = count; i < 5; i++) tuple = tuple * 85 + 84;
    const bytes = [(tuple >>> 24) & 255, (tuple >>> 16) & 255, (tuple >>> 8) & 255];
    out.push(...bytes.slice(0, count - 1));
  }
  return Buffer.from(out);
}
const asciiHex = (buf) => { const t = buf.toString('latin1').replace(/>[\s\S]*$/, '').replace(/\s+/g, ''); return Buffer.from(t.length % 2 ? `${t}0` : t, 'hex'); };

/**
 * Buka rantai filter stream. Mengembalikan { data, tail, parms, plain }:
 * tail '' = data mentah; 'DCTDecode' = data adalah JPEG; null = filter tidak didukung.
 * parms = DecodeParms milik filter Flate (bila ada); plain = stream hanya ber-filter tunggal (atau tanpa filter).
 */
function unwrap(ctx, obj) {
  const d = obj.dict;
  let f = look(ctx, d.get(N('Filter'))), p = look(ctx, d.get(N('DecodeParms')));
  const names = f instanceof PDFArray ? f.asArray().map((x) => look(ctx, x)) : f ? [f] : [];
  const parmsList = p instanceof PDFArray ? p.asArray().map((x) => look(ctx, x)) : [p];
  let data = Buffer.from(obj.contents), parms;
  for (let i = 0; i < names.length; i++) {
    const name = names[i] instanceof PDFName ? names[i].decodeText() : '?';
    if (name === 'ASCII85Decode') data = ascii85(data);
    else if (name === 'ASCIIHexDecode') data = asciiHex(data);
    else if (name === 'FlateDecode') { data = zlib.inflateSync(data); parms = parmsList[i] instanceof PDFDict ? parmsList[i] : undefined; }
    else if (name === 'DCTDecode' && i === names.length - 1) return { data, tail: 'DCTDecode', plain: names.length === 1 };
    else return { tail: null };
  }
  return { data, tail: '', parms, plain: names.length <= 1 };
}

async function recompressImage(ctx, obj, cfg) {
  const d = obj.dict;
  const w = num(ctx, d.get(N('Width'))), h = num(ctx, d.get(N('Height')));
  const bpc = num(ctx, d.get(N('BitsPerComponent')));
  if (!w || !h || look(ctx, d.get(N('ImageMask'))) === ctx.obj(true)) return 'skip';
  if (obj.contents.length < MIN_IMAGE_BYTES || bpc !== 8 || d.get(N('Decode'))) return 'skip';
  const ch = channelsOf(ctx, d.get(N('ColorSpace')));
  const sm = look(ctx, d.get(N('SMask')));
  if (sm && sm.dict && sm.dict.get(N('Matte'))) return 'skip'; // alpha pra-kali: warna harus tetap persis
  if (!ch) return 'skip';
  let u;
  try { u = unwrap(ctx, obj); } catch (_) { return 'skip'; }
  if (u.tail === null) return 'skip';
  const isJpeg = u.tail === 'DCTDecode';

  const src = tmpFile(isJpeg ? 'jpg' : 'png'), dst = tmpFile('jpg');
  try {
    if (isJpeg) {
      const meta = await sharp(u.data).metadata();
      if (meta.channels !== ch) return 'skip'; // mis. CMYK/Adobe transform
      await fs.promises.writeFile(src, u.data);
    } else {
      const px = rawPixels(ctx, u, w, h, ch);
      if (!px || !looksPhotographic(px, w, h, ch)) return 'skip';
      await sharp(px, { raw: { width: w, height: h, channels: ch } }).png({ compressionLevel: 1 }).toFile(src);
    }
    const r = await optimizeImage(src, dst, {
      level: cfg.q, metadata: 'remove', skipCompressed: isJpeg && u.plain, progressive: 'never',
      resize: cfg.max ? { mode: 'max', value: cfg.max } : { mode: 'none' },
    });
    const buf = await fs.promises.readFile(dst);
    const info = await sharp(buf).metadata();
    if (info.format !== 'jpeg' || info.channels !== ch || buf.length >= obj.contents.length * 0.95) return 'skip';
    obj.contents = buf;
    d.set(N('Filter'), N('DCTDecode'));
    d.delete(N('DecodeParms'));
    d.set(N('Length'), PDFNumber.of(buf.length));
    d.set(N('Width'), PDFNumber.of(info.width));
    d.set(N('Height'), PDFNumber.of(info.height));
    return { resized: info.width !== w, converted: !isJpeg };
  } catch (_) { return 'skip'; } finally {
    await fs.promises.rm(src, { force: true }); await fs.promises.rm(dst, { force: true });
  }
}

/** Deflate ulang stream (level 9), buang pembungkus ASCII85/Hex, atau kompres stream yang belum terkompresi. Lossless. */
function redeflate(ctx, obj) {
  const d = obj.dict;
  try {
    const u = unwrap(ctx, obj);
    if (u.tail === null) return false;
    let packed;
    if (u.tail === 'DCTDecode') { if (u.plain) return false; packed = u.data; } // JPEG terbungkus ASCII85: lepas bungkusnya
    else packed = zlib.deflateSync(u.data, { level: 9 });
    if (packed.length >= obj.contents.length) return false;
    obj.contents = packed;
    d.set(N('Filter'), N(u.tail || 'FlateDecode'));
    if (u.parms) d.set(N('DecodeParms'), u.parms); else d.delete(N('DecodeParms'));
    d.set(N('Length'), PDFNumber.of(packed.length));
    return true;
  } catch (_) { return false; }
}

/** Kunjungi semua nilai di dalam objek (dict/array/stream), memanggil fn(container, key, value) untuk tiap PDFRef. */
function eachRef(obj, fn) {
  if (obj instanceof PDFStream) obj = obj.dict;
  if (obj instanceof PDFDict) {
    for (const [k, v] of obj.entries()) { if (v instanceof PDFRef) fn(obj, k, v); else if (v instanceof PDFDict || v instanceof PDFArray) eachRef(v, fn); }
  } else if (obj instanceof PDFArray) {
    for (let i = 0; i < obj.size(); i++) { const v = obj.get(i); if (v instanceof PDFRef) fn(obj, i, v); else if (v instanceof PDFDict || v instanceof PDFArray) eachRef(v, fn); }
  }
}

/** Gabungkan stream gambar yang isinya identik. */
function dedupe(ctx) {
  const first = new Map(), remap = new Map();
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.get(N('Subtype')) !== N('Image')) continue;
    const key = crypto.createHash('sha1').update(obj.dict.toString()).update(obj.contents).digest('hex');
    if (first.has(key)) remap.set(ref, first.get(key)); else first.set(key, ref);
  }
  if (!remap.size) return 0;
  const fix = (c, k, v) => { const to = remap.get(v); if (to) c.set(k, to); };
  for (const [, obj] of ctx.enumerateIndirectObjects()) eachRef(obj, fix);
  for (const ref of remap.keys()) ctx.delete(ref);
  return remap.size;
}

/** Hapus objek yang tidak terjangkau dari trailer. */
function sweep(ctx) {
  const live = new Set(), stack = [];
  const push = (r) => { if (r instanceof PDFRef && !live.has(r)) { live.add(r); stack.push(r); } };
  const t = ctx.trailerInfo;
  [t.Root, t.Info, t.Encrypt].forEach(push);
  while (stack.length) { const o = ctx.lookup(stack.pop()); if (o) eachRef(o, (_c, _k, v) => push(v)); }
  let n = 0;
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!live.has(ref)) { ctx.delete(ref); n++; }
  return n;
}

function stripExtras(doc, all) {
  const ctx = doc.context;
  for (const [, obj] of ctx.enumerateIndirectObjects()) {
    const d = obj instanceof PDFStream ? obj.dict : obj;
    if (!(d instanceof PDFDict)) continue;
    d.delete(N('Thumb')); d.delete(N('PieceInfo'));
    if (all && d.get(N('Type')) !== N('Catalog')) d.delete(N('Metadata'));
  }
  if (all) doc.catalog.delete(N('Metadata'));
}

// ---------- Ghostscript opsional (dipasang sendiri oleh pengguna) ----------
let gsPath;
function findGhostscript() {
  if (gsPath !== undefined) return gsPath;
  gsPath = null;
  for (const name of process.platform === 'win32' ? ['gswin64c', 'gswin32c', 'gs'] : ['gs']) {
    try { const r = spawnSync(name, ['--version'], { timeout: 5000, windowsHide: true }); if (r.status === 0) { gsPath = name; break; } } catch (_) { /* tidak ada */ }
  }
  if (!gsPath && process.platform === 'win32') {
    for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
      try {
        const base = path.join(root, 'gs');
        for (const v of fs.readdirSync(base).sort().reverse()) {
          for (const exe of ['gswin64c.exe', 'gswin32c.exe']) { const p = path.join(base, v, 'bin', exe); if (fs.existsSync(p)) { gsPath = p; break; } }
          if (gsPath) break;
        }
      } catch (_) { /* tidak ada */ }
      if (gsPath) break;
    }
  }
  return gsPath;
}
function runGhostscript(input, output, level) {
  const preset = { high: '/printer', balanced: '/ebook', small: '/screen' }[level] || '/ebook';
  return new Promise((resolve) => {
    const p = spawn(findGhostscript(), ['-sDEVICE=pdfwrite', '-dCompatibilityLevel=1.6', `-dPDFSETTINGS=${preset}`, '-dNOPAUSE', '-dBATCH', '-dQUIET', '-dSAFER', `-sOutputFile=${output}`, input], { windowsHide: true });
    const timer = setTimeout(() => p.kill(), 10 * 60 * 1000);
    p.on('error', () => { clearTimeout(timer); resolve(false); });
    p.on('close', (code) => { clearTimeout(timer); resolve(code === 0 && fs.existsSync(output)); });
  });
}

/**
 * Kompres PDF. Mengembalikan { bytes | null (tidak mengecil), sizeIn, stats }.
 * options: level (high|balanced|small), ghostscript (boolean, pakai bila terpasang dan hasilnya lebih kecil)
 */
async function compress(file, { level = 'balanced', ghostscript = false } = {}) {
  const cfg = LEVELS[level] || LEVELS.balanced;
  const input = await fs.promises.readFile(file);
  const doc = await PDFDocument.load(input, { updateMetadata: false });
  const ctx = doc.context;
  const stats = { recompressed: 0, converted: 0, resized: 0, deduped: 0, streams: 0, removed: 0, engine: 'bingkai' };

  // Topeng (alpha) tidak pernah dijadikan JPEG: tepi transparan harus tetap persis.
  const masks = new Set();
  for (const [, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFStream)) continue;
    for (const k of ['SMask', 'Mask']) { const v = obj.dict.get(N(k)); if (v instanceof PDFRef) masks.add(v); }
  }
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.get(N('Subtype')) !== N('Image') || masks.has(ref)) continue;
    const r = await recompressImage(ctx, obj, cfg);
    if (r === 'skip') continue;
    if (r.converted) stats.converted++; else stats.recompressed++;
    if (r.resized) stats.resized++;
  }
  stats.deduped = dedupe(ctx);
  stripExtras(doc, cfg.strip);
  stats.removed = sweep(ctx);
  for (const [, obj] of ctx.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && redeflate(ctx, obj)) stats.streams++;
  }
  let best = Buffer.from(await doc.save({ useObjectStreams: true }));

  if (ghostscript && findGhostscript()) {
    const a = tmpFile('pdf'), b = tmpFile('pdf');
    try {
      // Ghostscript dijalankan pada hasil Bingkai (gambar sudah optimal), lalu dipilih yang terkecil.
      await fs.promises.writeFile(a, best);
      if (await runGhostscript(a, b, level)) {
        const out = await fs.promises.readFile(b);
        await PDFDocument.load(out, { updateMetadata: false }); // pastikan valid
        if (out.length < best.length * 0.97) { best = out; stats.engine = 'bingkai+ghostscript'; }
      }
    } catch (_) { /* hasil Ghostscript diabaikan */ } finally {
      await fs.promises.rm(a, { force: true }); await fs.promises.rm(b, { force: true });
    }
  }
  return { bytes: best.length < input.length ? best : null, sizeIn: input.length, stats };
}

module.exports = { compress, findGhostscript, unPng };
