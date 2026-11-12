'use strict';
// PDF toolkit (sisi main process) berbasis pdf-lib. Terinspirasi daftar tool openpdf (MIT):
// merge, split, jpg->pdf, compress. Render PDF->gambar dilakukan di renderer dengan pdf.js.
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { PDFDocument, PDFName, PDFRawStream, PDFNumber, degrees } = require('pdf-lib');
const { optimizeImage, outputName } = require('./optimizer');

const load = async (file) => PDFDocument.load(await fs.promises.readFile(file), { ignoreEncryption: false, updateMetadata: false });
const baseOf = (f) => path.basename(f, path.extname(f));
function uniq(dir, name, ext) {
  let out = path.join(dir, `${name}.${ext}`);
  for (let i = 1; fs.existsSync(out); i++) out = path.join(dir, `${name} (${i}).${ext}`);
  return out;
}
const save = async (doc, out) => { await fs.promises.writeFile(out, await doc.save({ useObjectStreams: true })); return out; };

/** "1-3,5,8-" -> daftar indeks halaman (0-based), unik dan berurutan sesuai input. */
function parseRanges(spec, count) {
  const out = [];
  const seen = new Set();
  for (const part of String(spec || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = /^(\d*)\s*-\s*(\d*)$/.exec(part);
    let a, b;
    if (m) { a = m[1] ? +m[1] : 1; b = m[2] ? +m[2] : count; }
    else if (/^\d+$/.test(part)) { a = b = +part; }
    else throw new Error(`Rentang halaman tidak valid: "${part}"`);
    if (a < 1 || b > count || a > b) throw new Error(`Rentang di luar jumlah halaman (1-${count}): "${part}"`);
    for (let i = a; i <= b; i++) if (!seen.has(i)) { seen.add(i); out.push(i - 1); }
  }
  if (!out.length) throw new Error('Rentang halaman kosong');
  return out;
}

async function merge(files, { outDir }) {
  const out = await PDFDocument.create();
  for (const f of files) {
    const src = await load(f);
    (await out.copyPages(src, src.getPageIndices())).forEach((p) => out.addPage(p));
  }
  return { outputs: [await save(out, uniq(outDir, 'gabungan', 'pdf'))], pages: out.getPageCount() };
}

async function split(file, { outDir, mode = 'each', ranges = '' }) {
  const src = await load(file);
  const n = src.getPageCount();
  const groups = mode === 'ranges'
    ? String(ranges).split(';').map((s) => s.trim()).filter(Boolean).map((r) => parseRanges(r, n))
    : src.getPageIndices().map((i) => [i]);
  if (!groups.length) throw new Error('Tentukan rentang halaman');
  const outputs = [];
  const pad = String(groups.length).length;
  let k = 0;
  for (const g of groups) {
    const doc = await PDFDocument.create();
    (await doc.copyPages(src, g)).forEach((p) => doc.addPage(p));
    outputs.push(await save(doc, uniq(outDir, `${baseOf(file)}_${String(++k).padStart(pad, '0')}`, 'pdf')));
  }
  return { outputs, pages: n };
}

async function pagesOp(file, { outDir, op, ranges, angle = 90 }) {
  const doc = await load(file);
  const n = doc.getPageCount();
  const idx = parseRanges(ranges || `1-${n}`, n);
  if (op === 'rotate') {
    for (const i of idx) { const p = doc.getPage(i); p.setRotation(degrees((p.getRotation().angle + angle + 360) % 360)); }
  } else if (op === 'delete') {
    if (idx.length >= n) throw new Error('Tidak boleh menghapus semua halaman');
    [...idx].sort((a, b) => b - a).forEach((i) => doc.removePage(i));
  } else if (op === 'extract') {
    const out = await PDFDocument.create();
    (await out.copyPages(doc, idx)).forEach((p) => out.addPage(p));
    return { outputs: [await save(out, uniq(outDir, `${baseOf(file)}_halaman`, 'pdf'))], pages: idx.length };
  }
  return { outputs: [await save(doc, uniq(outDir, `${baseOf(file)}_${op === 'rotate' ? 'putar' : 'edit'}`, 'pdf'))], pages: doc.getPageCount() };
}

const PAGE = { a4: [595.28, 841.89], letter: [612, 792] };
async function imagesToPdf(files, { outDir, pageSize = 'fit', margin = 0, quality = 85 }) {
  const doc = await PDFDocument.create();
  for (const f of files) {
    // Semua gambar (termasuk HEIC) dinormalkan ke JPEG supaya ukuran PDF kecil dan EXIF orientasi benar.
    const tmp = path.join(require('os').tmpdir(), `bingkai-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`);
    try {
      await optimizeImage(f, tmp, { level: 'best', metadata: 'remove', skipCompressed: false });
      let buf = await fs.promises.readFile(tmp);
      if (quality < 100) buf = await sharp(buf).jpeg({ quality, mozjpeg: true }).toBuffer();
      const img = await doc.embedJpg(buf);
      let [w, h] = pageSize === 'fit' ? [img.width, img.height] : PAGE[pageSize].slice();
      if (pageSize !== 'fit' && img.width > img.height) [w, h] = [h, w];
      const page = doc.addPage([w, h]);
      const s = Math.min((w - 2 * margin) / img.width, (h - 2 * margin) / img.height);
      const dw = img.width * s, dh = img.height * s;
      page.drawImage(img, { x: (w - dw) / 2, y: (h - dh) / 2, width: dw, height: dh });
    } finally { await fs.promises.rm(tmp, { force: true }); }
  }
  return { outputs: [await save(doc, uniq(outDir, 'gambar', 'pdf'))], pages: doc.getPageCount() };
}

// Kompres PDF: rekompres gambar JPEG (DCTDecode) di dalamnya + object streams.
const LEVELS = { high: { q: 'best', max: 0 }, balanced: { q: 'high', max: 2400 }, small: { q: 'medium', max: 1600 } };
async function compressPdf(file, { outDir, level = 'balanced' }) {
  const cfg = LEVELS[level] || LEVELS.balanced;
  const sizeIn = (await fs.promises.stat(file)).size;
  const doc = await load(file);
  let touched = 0;
  const tmpIn = (i) => path.join(require('os').tmpdir(), `bingkai-pdf-${process.pid}-${i}.jpg`);
  let i = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const d = obj.dict;
    if (d.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
    if (d.get(PDFName.of('Filter')) !== PDFName.of('DCTDecode')) continue;
    if (d.get(PDFName.of('SMask')) || d.get(PDFName.of('Mask'))) continue; // lewati gambar bertopeng
    const cs = d.get(PDFName.of('ColorSpace'));
    if (cs && cs !== PDFName.of('DeviceRGB') && cs !== PDFName.of('DeviceGray')) continue;
    if (d.get(PDFName.of('Decode'))) continue;
    const src = tmpIn(i), dst = tmpIn(`${i}o`);
    i++;
    try {
      await fs.promises.writeFile(src, Buffer.from(obj.contents));
      const r = await optimizeImage(src, dst, {
        level: cfg.q, metadata: 'remove', skipCompressed: true,
        resize: cfg.max ? { mode: 'max', value: cfg.max } : { mode: 'none' },
      });
      if (r.skipped || r.sizeOut >= obj.contents.length * 0.95) continue;
      const buf = await fs.promises.readFile(dst);
      const info = await sharp(buf).metadata();
      if (info.channels !== (cs === PDFName.of('DeviceGray') ? 1 : 3)) { // ruang warna berubah: lewati
        if (!(cs === PDFName.of('DeviceGray') && info.channels === 1)) continue;
      }
      obj.contents = buf;
      d.set(PDFName.of('Length'), PDFNumber.of(buf.length));
      d.set(PDFName.of('Width'), PDFNumber.of(info.width));
      d.set(PDFName.of('Height'), PDFNumber.of(info.height));
      touched++;
    } catch (_) { /* gambar yang gagal diproses dibiarkan apa adanya */ } finally {
      await fs.promises.rm(src, { force: true }); await fs.promises.rm(dst, { force: true });
    }
  }
  const bytes = await doc.save({ useObjectStreams: true });
  const out = uniq(outDir, `${baseOf(file)}_mini`, 'pdf');
  if (bytes.length >= sizeIn) { await fs.promises.copyFile(file, out); return { outputs: [out], sizeIn, sizeOut: sizeIn, images: 0, skipped: true }; }
  await fs.promises.writeFile(out, bytes);
  return { outputs: [out], sizeIn, sizeOut: bytes.length, images: touched };
}

async function info(file) {
  const doc = await load(file);
  return { pages: doc.getPageCount() };
}

module.exports = { merge, split, pagesOp, imagesToPdf, compressPdf, info, parseRanges };
