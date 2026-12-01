'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const G = require('../src/core/editgeom');
const { exportEdit, copyName } = require('../src/core/editexport');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-edit-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const W = 300, H = 200;
// Empat titik warna berbeda di sekitar pusat (tetap di dalam area valid walau diluruskan).
const DOTS = [
  { name: 'red', at: [110, 85], rgb: [255, 0, 0] },
  { name: 'green', at: [190, 85], rgb: [0, 200, 0] },
  { name: 'blue', at: [110, 125], rgb: [0, 0, 255] },
  { name: 'black', at: [190, 125], rgb: [0, 0, 0] },
];
async function makeMarkerPng(file) {
  const buf = Buffer.alloc(W * H * 3, 255);
  for (const d of DOTS) {
    for (let j = -5; j <= 5; j++) for (let i = -5; i <= 5; i++) {
      const o = ((d.at[1] + j) * W + d.at[0] + i) * 3;
      buf[o] = d.rgb[0]; buf[o + 1] = d.rgb[1]; buf[o + 2] = d.rgb[2];
    }
  }
  await sharp(buf, { raw: { width: W, height: H, channels: 3 } }).png().toFile(file);
}
// Titik berat piksel yang cocok warna `rgb` pada gambar hasil.
async function centroid(file, rgb) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const o = (y * info.width + x) * 4;
    if (data[o + 3] < 250) continue;
    const dist = Math.abs(data[o] - rgb[0]) + Math.abs(data[o + 1] - rgb[1]) + Math.abs(data[o + 2] - rgb[2]);
    if (dist < 60) { sx += x + 0.5; sy += y + 0.5; n++; }
  }
  return n ? [sx / n, sy / n, n] : null;
}
let srcFile;
test.before(async () => { srcFile = path.join(tmp, 'marker.png'); await makeMarkerPng(srcFile); });

function stateFor(ops) {
  let s = G.defaultState();
  for (const op of ops) {
    if (op === 'cw') s = G.rotateState(s, W, H, 1);
    else if (op === 'ccw') s = G.rotateState(s, W, H, -1);
    else if (op === 'fh') s = G.flipState(s, W, H, 'h');
    else if (op === 'fv') s = G.flipState(s, W, H, 'v');
    else if (typeof op === 'number') s = G.setTheta(s, W, H, op);
    else if (op.ratio) s = G.setRatio(s, W, H, op.ratio);
  }
  return s;
}

test('ekspor: posisi penanda sesuai matriks untuk semua orientasi dan sudut luruskan', async () => {
  const combos = [[], ['cw'], ['cw', 'cw'], ['ccw'], ['fh'], ['fv'], ['cw', 'fh'], ['ccw', 'fv'], ['fh', 'cw'], ['fv', 'ccw'], ['fh', 'fv']];
  for (const ops of combos) {
    for (const theta of [0, 8, -12]) {
      const s = stateFor([...ops, ...(theta ? [theta] : [])]);
      const out = path.join(tmp, `o-${ops.join('')}-${theta}.png`);
      const r = await exportEdit({ input: srcFile, output: out, state: s, format: 'png' });
      const plan = G.exportPlan(s, W, H);
      assert.deepStrictEqual([r.width, r.height], [plan.outW, plan.outH]);
      const meta = await sharp(out).metadata();
      assert.deepStrictEqual([meta.width, meta.height], [plan.outW, plan.outH], 'ukuran file = rencana');
      for (const d of DOTS) {
        const exp = G.apply(plan.matrix, d.at);
        const got = await centroid(out, d.rgb);
        assert.ok(got, `${d.name} tidak ditemukan pada ${ops.join('+') || 'asli'} θ=${theta}`);
        const err = Math.hypot(got[0] - exp[0], got[1] - exp[1]);
        assert.ok(err <= 2.2, `${d.name} meleset ${err.toFixed(2)}px pada ${ops.join('+') || 'asli'} θ=${theta} (harapan ${exp.map((v) => v.toFixed(1))}, dapat ${got.slice(0, 2).map((v) => v.toFixed(1))})`);
      }
    }
  }
});

test('ekspor: crop bebas & rasio mengikuti rencana, ukuran sesuai', async () => {
  let s = G.setRatio(G.defaultState(), W, H, '1:1');
  let out = path.join(tmp, 'sq.png');
  await exportEdit({ input: srcFile, output: out, state: s, format: 'png' });
  let m = await sharp(out).metadata();
  assert.deepStrictEqual([m.width, m.height], [200, 200]);
  s = { ...G.defaultState(), crop: { x: 90, y: 70, w: 120, h: 80 } };
  s = G.rotateState(G.flipState(s, W, H, 'h'), W, H, 1);
  out = path.join(tmp, 'crop.png');
  const r = await exportEdit({ input: srcFile, output: out, state: s, format: 'png' });
  assert.deepStrictEqual([r.width, r.height], [80, 120]);
  const plan = G.exportPlan(s, W, H);
  for (const d of DOTS) {
    const exp = G.apply(plan.matrix, d.at);
    const got = await centroid(out, d.rgb);
    if (exp[0] < 6 || exp[1] < 6 || exp[0] > r.width - 6 || exp[1] > r.height - 6) continue; // di tepi/luar crop
    assert.ok(got && Math.hypot(got[0] - exp[0], got[1] - exp[1]) <= 2.2, d.name);
  }
});

test('ekspor: penyesuaian warna sesuai rumus yang sama dengan pratinjau', async () => {
  const solid = path.join(tmp, 'solid.png');
  await sharp({ create: { width: 20, height: 20, channels: 3, background: { r: 200, g: 100, b: 50 } } }).png().toFile(solid);
  const clamp = (v) => Math.max(0, Math.min(255, v));
  for (const adj of [{ b: 0, c: 0, s: -100 }, { b: 20, c: 0, s: 0 }, { b: 0, c: 30, s: 0 }, { b: -10, c: 20, s: -40 }, { b: 15, c: -25, s: 60 }]) {
    const out = path.join(tmp, 'adj.png');
    await exportEdit({ input: solid, output: out, state: { ...G.defaultState(), adjust: adj }, format: 'png' });
    const { data } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
    const p = G.adjustParams(adj);
    const x = [200, 100, 50];
    const sat = p.matrix.map((row) => clamp(row[0] * x[0] + row[1] * x[1] + row[2] * x[2]));
    const exp = sat.map((v) => clamp(p.gain * v + p.offset));
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(data[i] - exp[i]) <= 2, `${JSON.stringify(adj)} kanal ${i}: ${data[i]} vs ${exp[i].toFixed(1)}`);
  }
});

test('ekspor: objek gambar di resolusi penuh, tidak ikut terkena penyesuaian warna', async () => {
  const gray = path.join(tmp, 'gray.png');
  await sharp({ create: { width: 200, height: 100, channels: 3, background: { r: 128, g: 128, b: 128 } } }).png().toFile(gray);
  const objects = [{ t: 'pen', color: '#ff0000', w: 20, pts: [50, 50] }];
  for (const withAdjust of [false, true]) {
    const s = { ...G.defaultState(), objects, adjust: withAdjust ? { b: -50, c: 0, s: 0 } : { b: 0, c: 0, s: 0 } };
    const out = path.join(tmp, `ov-${withAdjust}.png`);
    await exportEdit({ input: gray, output: out, state: s, format: 'png' });
    const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
    const px = (x, y) => [...data.slice((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
    assert.deepStrictEqual(px(50, 50), [255, 0, 0], 'pusat coretan merah murni');
    const base = withAdjust ? 64 : 128;
    assert.ok(px(150, 50).every((v) => Math.abs(v - base) <= 1), `latar ${px(150, 50)} (harapan ${base})`);
  }
});

test('ekspor: objek mengikuti putar/flip/crop, ukuran garis tetap dalam piksel foto asli', async () => {
  const white = path.join(tmp, 'white.png');
  await sharp({ create: { width: W, height: H, channels: 3, background: '#ffffff' } }).png().toFile(white);
  const objects = [{ t: 'pen', color: '#0000ff', w: 16, pts: [40, 30] }];
  for (const ops of [[], ['cw'], ['fh'], ['ccw', 'fv'], ['cw', 8]]) {
    const s = { ...stateFor(ops), objects };
    const out = path.join(tmp, 'ovg.png');
    await exportEdit({ input: white, output: out, state: s, format: 'png' });
    const plan = G.exportPlan(s, W, H);
    const exp = G.apply(plan.matrix, [40, 30]);
    const inside = exp[0] > 8 && exp[1] > 8 && exp[0] < plan.outW - 8 && exp[1] < plan.outH - 8;
    const got = await centroid(out, [0, 0, 255]);
    if (!inside) { continue; }
    assert.ok(got, `titik biru ada (${ops})`);
    assert.ok(Math.hypot(got[0] - exp[0], got[1] - exp[1]) <= 1.5, `posisi ${ops}`);
    assert.ok(got[2] > 150 && got[2] < 260, `diameter 16 px ~ 200 piksel, dapat ${got[2]}`);
  }
});

test('ekspor: penghapus hanya menghapus coretan sebelumnya, bukan foto', async () => {
  const white = path.join(tmp, 'white2.png');
  await sharp({ create: { width: 200, height: 100, channels: 3, background: '#ffffff' } }).png().toFile(white);
  const s = {
    ...G.defaultState(),
    objects: [
      { t: 'pen', color: '#ff0000', w: 20, pts: [20, 50, 180, 50] },
      { t: 'erase', color: '#000000', w: 30, pts: [100, 20, 100, 80] },
      { t: 'pen', color: '#00aa00', w: 10, pts: [100, 20, 100, 80] },
    ],
  };
  const out = path.join(tmp, 'erase.png');
  await exportEdit({ input: white, output: out, state: s, format: 'png' });
  const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
  const px = (x, y) => [...data.slice((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
  assert.deepStrictEqual(px(50, 50), [255, 0, 0], 'coretan merah di luar penghapus tetap ada');
  assert.deepStrictEqual(px(88, 50), [255, 255, 255], 'bagian yang dihapus kembali ke foto (putih), bukan transparan/hitam');
  assert.deepStrictEqual(px(100, 50), [0, 170, 0], 'coretan sesudah penghapus tidak ikut terhapus');
});

test('ekspor: teks dirender', async () => {
  const white = path.join(tmp, 'white3.png');
  await sharp({ create: { width: 300, height: 120, channels: 3, background: '#ffffff' } }).png().toFile(white);
  const s = { ...G.defaultState(), objects: [{ t: 'text', color: '#ff0000', size: 40, x: 10, y: 10, text: 'Halo\nBingkai' }] };
  const out = path.join(tmp, 'text.png');
  await exportEdit({ input: white, output: out, state: s, format: 'png' });
  const got = await centroid(out, [255, 0, 0]);
  assert.ok(got && got[2] > 300, 'ada banyak piksel merah dari teks');
  assert.ok(got[1] > 10 && got[1] < 110);
});

test('ekspor: teks yang dibuat pada tampilan terputar/tercermin tetap tegak (mendatar, tidak mirror)', async () => {
  const white = path.join(tmp, 'white4.png');
  await sharp({ create: { width: 400, height: 300, channels: 3, background: '#ffffff' } }).png().toFile(white);
  const bbox = async (file) => {
    const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
    let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
      const o = (y * info.width + x) * info.channels;
      if (data[o] > 200 && data[o + 1] < 80 && data[o + 2] < 80) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    }
    return { w: x1 - x0 + 1, h: y1 - y0 + 1, x0, y0 };
  };
  for (const ops of [['cw'], ['ccw'], ['fh'], ['cw', 'fv'], ['cw', 6]]) {
    const s = stateFor(ops);
    const plan = G.exportPlan(s, 400, 300);
    const m = G.invert(G.frameMatrix(s, 400, 300)).slice(0, 4);   // kebalikan transformasi foto -> tampilan
    const anchor = G.apply(G.invert(plan.matrix), [plan.outW * 0.2, plan.outH * 0.4]); // titik pada hasil -> koordinat foto asli
    const st = { ...s, objects: [{ t: 'text', color: '#ff0000', size: 40, x: anchor[0], y: anchor[1], text: 'Halo', m }] };
    const out = path.join(tmp, 'txt-' + ops.join('') + '.png');
    await exportEdit({ input: white, output: out, state: st, format: 'png' });
    const b = await bbox(out);
    assert.ok(b.w > b.h * 1.3, 'teks mendatar (w=' + b.w + ', h=' + b.h + ') pada ' + ops.join('+'));
    assert.ok(Math.abs(b.x0 - plan.outW * 0.2) < 14, 'mulai di titik klik (x0=' + b.x0 + ' vs ' + plan.outW * 0.2 + ') pada ' + ops.join('+'));
  }
});

test('ekspor: EXIF diterapkan (orientasi 6), metadata dipertahankan atau dihapus', async () => {
  const raw = Buffer.alloc(60 * 30 * 3, 200);
  const jpg = path.join(tmp, 'exif.jpg');
  await sharp(raw, { raw: { width: 60, height: 30, channels: 3 } }).jpeg({ quality: 95 })
    .withMetadata({ orientation: 6, exif: { IFD0: { Copyright: 'Bingkai Test' } } }).toFile(jpg);
  assert.strictEqual((await sharp(jpg).metadata()).orientation, 6);

  const keep = path.join(tmp, 'keep.jpg');
  const r = await exportEdit({ input: jpg, output: keep, state: G.defaultState(), format: 'jpg', quality: 90 });
  assert.deepStrictEqual([r.width, r.height], [30, 60], 'orientasi EXIF dihormati');
  const mk = await sharp(keep).metadata();
  assert.deepStrictEqual([mk.width, mk.height], [30, 60]);
  assert.ok(mk.exif, 'EXIF dipertahankan');
  assert.ok(!mk.orientation || mk.orientation === 1, 'orientasi tidak diputar dua kali');
  assert.ok(mk.exif.toString('latin1').includes('Bingkai Test'));

  const strip = path.join(tmp, 'strip.jpg');
  await exportEdit({ input: jpg, output: strip, state: G.defaultState(), format: 'jpg', strip: true });
  const ms = await sharp(strip).metadata();
  assert.ok(!ms.exif, 'EXIF dihapus');
  assert.deepStrictEqual([ms.width, ms.height], [30, 60]);

  // metadata juga tetap ada saat ada penyesuaian + objek (jalur dua tahap)
  const both = path.join(tmp, 'both.jpg');
  await exportEdit({ input: jpg, output: both, format: 'jpg', state: { ...G.defaultState(), adjust: { b: 10, c: 0, s: 0 }, objects: [{ t: 'pen', color: '#ff0000', w: 4, pts: [10, 10] }] } });
  assert.ok((await sharp(both).metadata()).exif, 'EXIF bertahan di jalur dua tahap');
});

test('ekspor: format JPG/PNG/WebP, kualitas JPG berpengaruh, PNG transparan terjaga', async () => {
  const buf = Buffer.alloc(200 * 200 * 3);
  for (let i = 0; i < buf.length; i++) buf[i] = (i * 7 + ((i / 3) | 0) * 13 + Math.random() * 30) & 255;
  const src = path.join(tmp, 'noise.png');
  await sharp(buf, { raw: { width: 200, height: 200, channels: 3 } }).png().toFile(src);
  const sizes = {};
  for (const [fmt, ext, q] of [['jpg', 'jpg', 95], ['jpg', 'jpg', 30], ['png', 'png', 90], ['webp', 'webp', 80]]) {
    const out = path.join(tmp, `fmt-${fmt}-${q}.${ext}`);
    await exportEdit({ input: src, output: out, state: G.defaultState(), format: fmt, quality: q });
    const m = await sharp(out).metadata();
    assert.strictEqual(m.format, fmt === 'jpg' ? 'jpeg' : fmt);
    sizes[`${fmt}${q}`] = fs.statSync(out).size;
  }
  assert.ok(sizes.jpg95 > sizes.jpg30, 'kualitas lebih tinggi = file lebih besar');

  const alpha = path.join(tmp, 'alpha.png');
  await sharp({ create: { width: 20, height: 20, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } } }).png().toFile(alpha);
  const out = path.join(tmp, 'alpha-out.png');
  await exportEdit({ input: alpha, output: out, state: { ...G.defaultState(), adjust: { b: 0, c: 0, s: -30 } }, format: 'png' });
  const m = await sharp(out).metadata();
  assert.ok(m.hasAlpha, 'alpha terjaga');
  const { data } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
  assert.ok(Math.abs(data[3] - 128) <= 2, 'penyesuaian warna tidak mengubah alpha');
  await assert.rejects(() => exportEdit({ input: src, output: path.join(tmp, 'x.bmp'), state: G.defaultState(), format: 'bmp' }), /Format tidak didukung/);
  await assert.rejects(() => exportEdit({ input: src, output: path.join(tmp, 'x.png'), state: { d: [9, 9, 9, 9] }, format: 'png' }), /state tidak valid/);
});

test('copyName: nama-edit.ext dan tidak pernah menimpa file yang sudah ada', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'cn-'));
  const input = path.join(dir, 'liburan.heic');
  fs.writeFileSync(input, 'x');
  const first = copyName(input, 'jpg');
  assert.strictEqual(path.basename(first), 'liburan-edit.jpg');
  fs.writeFileSync(first, 'x');
  assert.strictEqual(path.basename(copyName(input, 'jpg')), 'liburan-edit (1).jpg');
  assert.strictEqual(path.basename(copyName(input, 'png')), 'liburan-edit.png');
});

test('ekspor: foto besar (24 MP) selesai tanpa error dan menghasilkan ukuran benar', async () => {
  const big = path.join(tmp, 'big.jpg');
  await sharp({ create: { width: 6000, height: 4000, channels: 3, background: '#336699' } }).jpeg({ quality: 70 }).toFile(big);
  const s = G.setRatio(G.setTheta(G.rotateState(G.defaultState(), 6000, 4000, 1), 6000, 4000, 3), 6000, 4000, '16:9');
  const out = path.join(tmp, 'big-out.jpg');
  const t0 = Date.now();
  const r = await exportEdit({ input: big, output: out, state: { ...s, adjust: { b: 5, c: 5, s: 5 }, objects: [{ t: 'pen', color: '#ffffff', w: 60, pts: [3000, 2000, 3500, 2200] }] }, format: 'jpg' });
  const plan = G.exportPlan(s, 6000, 4000);
  assert.deepStrictEqual([r.width, r.height], [plan.outW, plan.outH]);
  assert.ok(r.width / r.height > 1.77 && r.width / r.height < 1.79, '16:9');
  assert.ok(Date.now() - t0 < 60000);
});
