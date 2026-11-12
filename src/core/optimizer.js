'use strict';
// Optimizer foto "perceptual": mencari kualitas JPEG (mozjpeg) terendah yang masih lolos target SSIM.
// Ini implementasi mandiri Bingkai, bukan algoritma JPEGmini (berpaten/proprietary).
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const LEVELS = {
  best:   { target: 0.990, label: 'Best' },   // hampir identik secara visual
  high:   { target: 0.980, label: 'High' },   // kompresi lebih tinggi, masih bagus
  medium: { target: 0.965, label: 'Medium' }, // file paling kecil
};
const Q_MIN = 30, Q_MAX = 97;
const MAX_PIXELS = 512e6;

const DEFAULTS = {
  level: 'best',
  resize: { mode: 'none', value: 0 }, // none | percent | max (sisi terpanjang) | box (lebar x tinggi)
  metadata: 'keep',                    // keep | remove
  progressive: 'auto',                 // auto | never | always
  skipCompressed: true,
  suffix: '_mini',
};

const extOf = (p) => path.extname(p).slice(1).toLowerCase();

// ---------- SSIM (luma, jendela 8x8, tanpa tumpang tindih) ----------
function toLuma(raw, w, h, ch) {
  const out = new Uint8Array(w * h);
  if (ch === 1) { out.set(raw.subarray(0, w * h)); return out; }
  for (let i = 0, j = 0; i < out.length; i++, j += ch) {
    out[i] = (raw[j] * 77 + raw[j + 1] * 150 + raw[j + 2] * 29) >> 8;
  }
  return out;
}

// Skor gabungan: rata-rata SSIM dan persentil ke-5 (area terburuk) supaya detail halus tidak hilang.
function ssimScore(a, b, w, h) {
  const C1 = 6.5025, C2 = 58.5225, N = 64;
  const hist = new Uint32Array(1001);
  let sum = 0, count = 0;
  for (let by = 0; by + 8 <= h; by += 8) {
    for (let bx = 0; bx + 8 <= w; bx += 8) {
      let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
      for (let y = 0; y < 8; y++) {
        let o = (by + y) * w + bx;
        for (let x = 0; x < 8; x++, o++) {
          const p = a[o], q = b[o];
          sa += p; sb += q; saa += p * p; sbb += q * q; sab += p * q;
        }
      }
      const ma = sa / N, mb = sb / N;
      const va = saa / N - ma * ma, vb = sbb / N - mb * mb, cov = sab / N - ma * mb;
      const s = ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
      sum += s; count++;
      hist[Math.max(0, Math.min(1000, Math.round(s * 1000)))]++;
    }
  }
  if (!count) return 1;
  const mean = sum / count;
  let acc = 0, p5 = 1;
  const limit = count * 0.05;
  for (let i = 0; i <= 1000; i++) { acc += hist[i]; if (acc >= limit) { p5 = i / 1000; break; } }
  return 0.7 * mean + 0.3 * p5;
}

// ---------- Decode ----------
async function decodeRaw(input, resize) {
  const ext = extOf(input);
  let img;
  if (ext === 'heic' || ext === 'heif') {
    const decode = require('heic-decode');
    const { width, height, data } = await decode({ buffer: await fs.promises.readFile(input) });
    img = sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), { raw: { width, height, channels: 4 } });
  } else {
    img = sharp(input, { failOn: 'none', limitInputPixels: MAX_PIXELS }).rotate();
  }
  const meta = await sharp(input, { failOn: 'none' }).metadata().catch(() => ({}));
  if (resize && resize.mode !== 'none') {
    const v = +resize.value;
    const w0 = meta.width, h0 = meta.height;
    if (resize.mode === 'percent' && v >= 1 && v < 100 && w0) {
      const swap = (meta.orientation || 1) >= 5;
      img = img.resize({ width: Math.max(32, Math.round((swap ? h0 : w0) * v / 100)) });
    } else if (resize.mode === 'max' && v >= 32) {
      img = img.resize({ width: v, height: v, fit: 'inside', withoutEnlargement: true });
    } else if (resize.mode === 'box' && v >= 32 && resize.height >= 32) {
      img = img.resize({ width: v, height: +resize.height, fit: 'inside', withoutEnlargement: true });
    }
  }
  const { data, info } = await img.removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels, meta };
}

const encodeJpeg = (raw, q, progressive, subsampling) =>
  sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: raw.channels } })
    .jpeg({ quality: q, mozjpeg: true, progressive, chromaSubsampling: subsampling })
    .toBuffer();

// Skor satu kandidat: encode lalu decode kembali dan bandingkan dengan sumber.
async function scoreAt(raw, luma, q, progressive, sub) {
  const buf = await encodeJpeg(raw, q, progressive, sub);
  const dec = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
  const score = ssimScore(luma, toLuma(dec.data, dec.info.width, dec.info.height, dec.info.channels), raw.width, raw.height);
  return { q, buf, score };
}

// Foto besar dicari pada beberapa potongan 512x512 (lebih cepat), lalu diverifikasi pada gambar penuh.
function sampleTiles(raw) {
  const T = 512, ch = raw.channels;
  if (raw.width < T * 2 || raw.height < T * 2 || raw.width * raw.height < 3e6) return null;
  const spots = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75], [0.5, 0.5]];
  const data = Buffer.allocUnsafe(T * T * spots.length * ch);
  spots.forEach(([fx, fy], i) => {
    const x0 = Math.min(raw.width - T, Math.max(0, Math.round((raw.width * fx - T / 2) / 16) * 16));
    const y0 = Math.min(raw.height - T, Math.max(0, Math.round((raw.height * fy - T / 2) / 16) * 16));
    for (let y = 0; y < T; y++) {
      const from = ((y0 + y) * raw.width + x0) * ch;
      raw.data.copy(data, (i * T * T + y * T) * ch, from, from + T * ch);
    }
  });
  return { data, width: T, height: T * spots.length, channels: ch };
}

// Mencari kualitas terendah yang masih >= target (pencarian biner).
async function searchQuality(raw, luma, level, progressive) {
  const target = LEVELS[level].target;
  const sub = level === 'best' ? '4:4:4' : '4:2:0';
  const tiles = sampleTiles(raw);
  const probe = tiles || raw;
  const probeLuma = tiles ? toLuma(tiles.data, tiles.width, tiles.height, tiles.channels) : luma;
  let lo = Q_MIN, hi = Q_MAX + 1, best = null, steps = 0;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const c = await scoreAt(probe, probeLuma, mid, progressive, sub);
    steps++;
    if (c.score >= target) { hi = mid; best = c; } else lo = mid;
  }
  let q = best ? best.q : Q_MAX;
  // Verifikasi pada gambar penuh; naikkan kualitas bila area lain ternyata lebih sensitif.
  let full = null;
  for (let i = 0; i < 4; i++) {
    full = await scoreAt(raw, luma, q, progressive, sub);
    steps++;
    if (full.score >= target || q >= Q_MAX) break;
    q = Math.min(Q_MAX, q + (i === 0 ? 1 : 2));
  }
  return { q: full.q, buf: full.buf, score: full.score, steps, subsampling: sub, reached: full.score >= target };
}

/**
 * Optimasi satu foto. Mengembalikan { output, sizeIn, sizeOut, ratio, saving, quality, skipped, reason }.
 * `skipped` = file asli disalin apa adanya karena tidak bisa dikecilkan lagi.
 */
async function optimizeImage(input, output, options = {}) {
  const o = { ...DEFAULTS, ...options, resize: { ...DEFAULTS.resize, ...(options.resize || {}) } };
  if (!LEVELS[o.level]) throw new Error(`Level tidak dikenal: ${o.level}`);
  const sizeIn = (await fs.promises.stat(input)).size;
  const ext = extOf(input);
  const isJpeg = ext === 'jpg' || ext === 'jpeg' || ext === 'jfif';
  const meta0 = await sharp(input, { failOn: 'none' }).metadata().catch(() => ({}));
  const resizing = o.resize.mode !== 'none';

  // Lewati file yang sudah sangat terkompresi (bit per piksel rendah), seperti opsi -shc pada JPEGmini.
  if (isJpeg && o.skipCompressed && !resizing && meta0.width) {
    const bpp = (sizeIn * 8) / (meta0.width * meta0.height);
    if (bpp < 0.9) return copyThrough(input, output, sizeIn, 'sudah terkompresi tinggi');
  }

  const raw = await decodeRaw(input, o.resize);
  const luma = toLuma(raw.data, raw.width, raw.height, raw.channels);
  const progressive = o.progressive === 'always' ? true : o.progressive === 'never' ? false : !!meta0.isProgressive;
  let res = await searchQuality(raw, luma, o.level, progressive);
  let buf = res.buf;

  if (o.metadata === 'keep' && isJpeg) {
    // Encode ulang dari sumber asli agar EXIF, ICC, dan XMP ikut terbawa.
    let img = sharp(input, { failOn: 'none', limitInputPixels: MAX_PIXELS }).rotate();
    if (resizing) img = img.resize({ width: raw.width, height: raw.height, fit: 'fill' });
    buf = await img.keepMetadata()
      .jpeg({ quality: res.q, mozjpeg: true, progressive, chromaSubsampling: res.subsampling }).toBuffer();
  }

  // Jika hasil tidak lebih kecil (dan tidak diubah ukurannya), pakai file asli.
  if (isJpeg && !resizing && buf.length >= sizeIn * 0.97) return copyThrough(input, output, sizeIn, 'tidak bisa dikecilkan lagi');

  await fs.promises.writeFile(output, buf);
  return finish(output, sizeIn, buf.length, { quality: res.q, score: res.score, width: raw.width, height: raw.height });
}

async function copyThrough(input, output, sizeIn, reason) {
  await fs.promises.copyFile(input, output);
  return finish(output, sizeIn, sizeIn, { skipped: true, reason });
}

function finish(output, sizeIn, sizeOut, extra) {
  return {
    output, sizeIn, sizeOut,
    ratio: sizeOut ? sizeIn / sizeOut : 1,
    saving: sizeIn ? Math.max(0, Math.round((1 - sizeOut / sizeIn) * 100)) : 0,
    ...extra,
  };
}

function outputName(dir, input, suffix, ext) {
  const base = path.basename(input, path.extname(input)) + (suffix || '');
  let out = path.join(dir, `${base}.${ext}`);
  for (let i = 1; fs.existsSync(out); i++) out = path.join(dir, `${base} (${i}).${ext}`);
  return out;
}

module.exports = { LEVELS, DEFAULTS, ssimScore, toLuma, optimizeImage, outputName };
