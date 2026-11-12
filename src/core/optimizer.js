'use strict';
// Optimizer foto "perceptual": mencari kualitas JPEG (mozjpeg) terendah yang masih lolos target SSIM.
// Ini implementasi mandiri Bingkai, bukan algoritma JPEGmini (berpaten/proprietary).
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

// Ambang dikalibrasi terhadap SSIMULACRA2 pada 43 gambar (Kodak 24 + 19 foto lain), ditambah margin 0.003.
// s2 = skor SSIMULACRA2 yang dituju (85 = sangat tinggi, 78 = tinggi, 70 = baik).
const LEVELS = {
  best:   { target: 0.985, s2: 85, label: 'Best' },
  high:   { target: 0.973, s2: 78, label: 'High' },
  medium: { target: 0.957, s2: 70, label: 'Medium' },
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

// Bidang kroma (Cb atau Cr) pada setengah resolusi (rata-rata 2x2), seperti cara mata dan JPEG 4:2:0 memperlakukannya.
function toChroma(raw, w, h, ch) {
  const cw = w >> 1, chh = h >> 1;
  const cb = new Uint8Array(cw * chh), cr = new Uint8Array(cw * chh);
  if (ch < 3) { cb.fill(128); cr.fill(128); return { cb, cr, w: cw, h: chh }; }
  for (let y = 0; y < chh; y++) {
    for (let x = 0; x < cw; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < 2; dy++) {
        let j = ((y * 2 + dy) * w + x * 2) * ch;
        r += raw[j] + raw[j + ch]; g += raw[j + 1] + raw[j + ch + 1]; b += raw[j + 2] + raw[j + ch + 2];
      }
      const o = y * cw + x;
      cb[o] = Math.max(0, Math.min(255, 128 + ((-43 * r - 85 * g + 128 * b) >> 10)));
      cr[o] = Math.max(0, Math.min(255, 128 + ((128 * r - 107 * g - 21 * b) >> 10)));
    }
  }
  return { cb, cr, w: cw, h: chh };
}

// SSIM per jendela 8x8: rata-rata dan persentil ke-5 (area terburuk).
function ssimStats(a, b, w, h, off = 0) {
  const C1 = 6.5025, C2 = 58.5225, N = 64;
  const hist = new Uint32Array(1001);
  let sum = 0, count = 0;
  for (let by = off; by + 8 <= h; by += 8) {
    for (let bx = off; bx + 8 <= w; bx += 8) {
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
  if (!count) return { mean: 1, p5: 1 };
  let acc = 0, p5 = 1;
  const limit = count * 0.05;
  for (let i = 0; i <= 1000; i++) { acc += hist[i]; if (acc >= limit) { p5 = i / 1000; break; } }
  return { mean: sum / count, p5 };
}

// Skor luma saja (dipertahankan untuk kompatibilitas dan pengujian).
function ssimScore(a, b, w, h) {
  const s = ssimStats(a, b, w, h);
  return 0.7 * s.mean + 0.3 * s.p5;
}

// Luma setengah resolusi (rata-rata 2x2): menangkap artefak berfrekuensi rendah (banding, blok besar).
function halve(a, w, h) {
  const hw = w >> 1, hh = h >> 1, out = new Uint8Array(hw * hh);
  for (let y = 0; y < hh; y++) {
    const r0 = y * 2 * w, r1 = r0 + w;
    for (let x = 0; x < hw; x++) out[y * hw + x] = (a[r0 + x * 2] + a[r0 + x * 2 + 1] + a[r1 + x * 2] + a[r1 + x * 2 + 1] + 2) >> 2;
  }
  return { data: out, w: hw, h: hh };
}

// Referensi yang sudah dihitung sekali per gambar sumber.
function makeRef(raw) {
  const luma = toLuma(raw.data, raw.width, raw.height, raw.channels);
  return { w: raw.width, h: raw.height, luma, half: halve(luma, raw.width, raw.height), chroma: toChroma(raw.data, raw.width, raw.height, raw.channels) };
}

// Komponen metrik. y*: jendela sejajar blok JPEG; o*: jendela digeser 4 px (melintasi batas blok, peka blocking);
// h*: luma setengah resolusi; c*: kroma. Akhiran m = rata-rata, p = persentil ke-5.
function components(ref, data, channels) {
  const luma = toLuma(data, ref.w, ref.h, channels);
  const y = ssimStats(ref.luma, luma, ref.w, ref.h);
  const o = ssimStats(ref.luma, luma, ref.w, ref.h, 4);
  const hv = halve(luma, ref.w, ref.h);
  const hs = ssimStats(ref.half.data, hv.data, hv.w, hv.h);
  const c = toChroma(data, ref.w, ref.h, channels);
  const cb = ssimStats(ref.chroma.cb, c.cb, c.w, c.h), cr = ssimStats(ref.chroma.cr, c.cr, c.w, c.h);
  return { ym: y.mean, yp: y.p5, om: o.mean, op: o.p5, hm: hs.mean, hp: hs.p5, cm: (cb.mean + cr.mean) / 2, cp: Math.min(cb.p5, cr.p5) };
}

// Bobot hasil kalibrasi (scripts/calibrate): lihat docs/CALIBRATION.md.
const W = { op: 0.25, hm: 0.5, hp: 0.125, cp: 0.125 };
function combine(c) { let s = 0; for (const k in W) s += W[k] * c[k]; return s; }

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
async function scoreAt(raw, ref, q, progressive, sub) {
  const buf = await encodeJpeg(raw, q, progressive, sub);
  const dec = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
  const score = combine(components(ref, dec.data, dec.info.channels));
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
  const fullRef = makeRef(raw);
  const target = LEVELS[level].target;
  const sub = level === 'best' ? '4:4:4' : '4:2:0';
  const tiles = sampleTiles(raw);
  const probe = tiles || raw;
  const probeRef = tiles ? makeRef(tiles) : fullRef;
  let lo = Q_MIN, hi = Q_MAX + 1, best = null, steps = 0;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const c = await scoreAt(probe, probeRef, mid, progressive, sub);
    steps++;
    if (c.score >= target) { hi = mid; best = c; } else lo = mid;
  }
  let q = best ? best.q : Q_MAX;
  // Verifikasi pada gambar penuh; naikkan kualitas bila area lain ternyata lebih sensitif.
  let full = null;
  for (let i = 0; i < 4; i++) {
    full = await scoreAt(raw, fullRef, q, progressive, sub);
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

module.exports = { LEVELS, DEFAULTS, ssimScore, ssimStats, makeRef, components, combine, toLuma, optimizeImage, outputName };
