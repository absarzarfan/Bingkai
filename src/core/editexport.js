'use strict';
// Ekspor Edit Foto pada resolusi penuh (main process). Pratinjau di renderer hanya perkiraan; hasil akhir dirender ulang di sini
// dari foto asli: sharp untuk crop/rotate/flip/penyesuaian, lalu lapisan gambar (SVG) di-composite pada resolusi penuh.
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const media = require('./media');
const G = require('./editgeom');
const S = require('./editsvg');

const FORMATS = { jpg: 'jpg', jpeg: 'jpg', png: 'png', webp: 'webp' };
const MAX_SIDE = { jpg: 65500, png: 1e9, webp: 16383 };
const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 };

// Penyesuaian warna: saturasi (recomb) lalu kecerahan x kontras (linear); urutan ini ditetapkan oleh sharp.
function applyAdjust(p, meta, adjust) {
  const ap = G.adjustParams(adjust);
  const bands = meta.channels || (meta.hasAlpha ? 4 : 3);
  const k = meta.depth === 'ushort' ? 257 : 1; // gambar 16-bit
  const mul = (n) => Array.from({ length: n }, (_, i) => (meta.hasAlpha && i === n - 1 ? 1 : ap.gain));
  const add = (n) => Array.from({ length: n }, (_, i) => (meta.hasAlpha && i === n - 1 ? 0 : ap.offset * k));
  if (bands >= 3 && adjust.s) p = p.recomb(ap.matrix);
  return p.linear(mul(bands), add(bands));
}

async function exportEdit({ input, output, state, format, quality = 90, strip = false }) {
  const fmt = FORMATS[String(format).toLowerCase()];
  if (!fmt) throw new Error(`Format tidak didukung: ${format}`);
  const st = G.sanitizeState(state);
  const loaded = await media.loadImage(input);
  try {
    let img = loaded.img;
    let meta = await img.metadata();
    if (meta.space === 'cmyk') { // CMYK dikonversi dulu agar penyesuaian warna bermakna
      const { data, info } = await img.toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
      img = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } });
      meta = await img.metadata();
    }
    const { width: W, height: H } = media.orientedSize(meta);
    const plan = G.exportPlan(st, W, H);
    if (Math.max(plan.outW, plan.outH) > MAX_SIDE[fmt]) throw new Error(`Hasil terlalu besar untuk format ${fmt.toUpperCase()} (maks ${MAX_SIDE[fmt]} px)`);

    // 1) Geometri. sharp menjalankan flop, lalu rotate, lalu extract; extract harus dipanggil setelah rotate
    //    agar dihitung pada kotak pembatas hasil putar (diverifikasi test/editexport.test.js).
    let p = img;
    if (plan.flop) p = p.flop();
    if (plan.rotate) p = p.rotate(plan.rotate, { background: TRANSPARENT });
    p = p.extract(plan.extract);

    // 2) Penyesuaian warna hanya untuk foto.
    const adjusting = !G.isIdentityAdjust(st.adjust);
    if (adjusting) p = applyAdjust(p, meta, st.adjust);

    // 3) Lapisan gambar pada resolusi penuh, hanya untuk area yang berisi objek.
    const reg = st.objects.length ? S.region(st.objects, plan.matrix, plan.outW, plan.outH) : null;
    if (reg) {
      if (adjusting) { // sharp menjalankan composite sebelum linear/recomb: render tahap 1 dulu agar coretan tidak ikut berubah warna
        const buf = await p.keepMetadata().tiff({ compression: 'none' }).toBuffer();
        p = sharp(buf);
      }
      const svg = S.overlaySvg(st.objects, plan.matrix, reg, [-1e4, -1e4, W + 1e4, H + 1e4]);
      p = p.composite([{ input: Buffer.from(svg), left: reg.left, top: reg.top }]);
    }

    // 4) Metadata (EXIF, ICC) dipertahankan kecuali diminta dihapus. Orientasi sudah "dibakar" ke piksel, sharp mereset tag-nya.
    if (!strip) p = p.keepMetadata();
    const q = Math.max(1, Math.min(100, Math.round(quality)));
    if (fmt === 'jpg') p = p.flatten({ background: '#ffffff' }).jpeg({ quality: q, mozjpeg: true });
    else if (fmt === 'png') p = p.png({ compressionLevel: 6 });
    else p = p.webp({ quality: q, effort: 4 });

    // Tulis ke berkas sementara lalu pindahkan: hasil tidak pernah setengah jadi, dan "timpa" tetap atomik.
    const tmp = `${output}.${process.pid}-${Date.now()}.tmp`;
    try {
      await p.toFile(tmp);
      await fs.promises.rename(tmp, output);
    } catch (e) {
      await fs.promises.rm(tmp, { force: true });
      throw e;
    }
    const size = (await fs.promises.stat(output)).size;
    return { output, width: plan.outW, height: plan.outH, size };
  } finally {
    await media.removeAll(loaded.cleanup);
  }
}

// Nama hasil "nama-edit.ext"; bila sudah ada dipakai "nama-edit (1).ext" dst. (tidak pernah menimpa).
function copyName(input, format) {
  const ext = FORMATS[String(format).toLowerCase()] || 'jpg';
  return media.uniqueOutput(path.dirname(input), `${path.basename(input, path.extname(input))}-edit`, ext);
}

module.exports = { exportEdit, copyName, FORMATS };
