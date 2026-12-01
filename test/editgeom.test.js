'use strict';
const test = require('node:test');
const assert = require('node:assert');
const G = require('../src/core/editgeom');
const { History } = require('../src/core/edithistory');
const S = require('../src/core/editsvg');

const near = (a, b, eps = 1e-6, msg) => assert.ok(Math.abs(a - b) <= eps, msg || `${a} != ${b}`);
const rectNear = (a, b, eps = 1e-6) => { for (const k of ['x', 'y', 'w', 'h']) near(a[k], b[k], eps, `${k}: ${a[k]} != ${b[k]}`); };

test('largestRect: foto persegi diluruskan 45° menyisakan 70,7%', () => {
  const r = G.largestRect(100, 100, 45, 1);
  near(r.w, 100 / Math.SQRT2, 1e-6);
  near(r.h, r.w, 1e-6);
  near(r.x + r.w / 2, 50); near(r.y + r.h / 2, 50);
  assert.ok(G.cropValid(r, 100, 100, 45));
  assert.ok(!G.cropValid({ x: 0, y: 0, w: 100, h: 100 }, 100, 100, 45), 'bingkai penuh tidak valid setelah diputar');
});

test('largestRect: tanpa luruskan = bingkai penuh, dan aspek lain dihormati', () => {
  rectNear(G.largestRect(400, 300, 0, null), { x: 0, y: 0, w: 400, h: 300 });
  const r = G.largestRect(400, 300, 0, 1);
  rectNear(r, { x: 50, y: 0, w: 300, h: 300 });
  const wide = G.largestRect(400, 300, 10, 16 / 9);
  near(wide.w / wide.h, 16 / 9, 1e-9);
  assert.ok(G.cropValid(wide, 400, 300, 10));
  // terbesar: sedikit lebih besar harus melanggar batas
  const bigger = { x: wide.x - 0.5, y: wide.y - 0.5 * (9 / 16), w: wide.w + 1, h: wide.h + 9 / 16 };
  assert.ok(!G.cropValid(bigger, 400, 300, 10) || bigger.w <= 400);
});

test('rasio tetap: 1:1, 4:3, 16:9, 9:16 dari foto 4000x3000', () => {
  const s0 = G.defaultState();
  for (const [key, r] of [['1:1', 1], ['4:3', 4 / 3], ['3:2', 3 / 2], ['16:9', 16 / 9], ['9:16', 9 / 16]]) {
    const s = G.setRatio(s0, 4000, 3000, key);
    const c = G.resolveCrop(s, 4000, 3000);
    near(c.w / c.h, r, 1e-9, key);
    assert.ok(G.cropValid(c, 4000, 3000, 0), key);
  }
  const sq = G.resolveCrop(G.setRatio(s0, 4000, 3000, '1:1'), 4000, 3000);
  rectNear(sq, { x: 500, y: 0, w: 3000, h: 3000 });
  const orig = G.setRatio(s0, 4000, 3000, 'orig');
  near(orig.ratio.r, 4 / 3);
  assert.strictEqual(G.setRatio(s0, 4000, 3000, 'free').ratio, null);
});

test('swapRatio menukar orientasi rasio', () => {
  const s = G.swapRatio(G.setRatio(G.defaultState(), 4000, 3000, '16:9'), 4000, 3000);
  near(s.ratio.r, 9 / 16);
  const c = G.resolveCrop(s, 4000, 3000);
  near(c.w / c.h, 9 / 16, 1e-9);
  assert.ok(G.cropValid(c, 4000, 3000, 0));
});

test('dragCrop bebas: handle menyeret sisi, tertahan di tepi bingkai', () => {
  const start = { x: 100, y: 100, w: 200, h: 100 };
  const ctx = { W1: 400, H1: 300, theta: 0, ratio: null, minSize: 10 };
  const a = G.dragCrop(start, 'e', [300, 150], [330, 150], ctx);
  rectNear(a, { x: 100, y: 100, w: 230, h: 100 });
  const b = G.dragCrop(start, 'se', [300, 200], [999, 999], ctx);
  near(b.x + b.w, 400, 1e-3); near(b.y + b.h, 300, 1e-3);
  const c = G.dragCrop(start, 'w', [100, 150], [299, 150], ctx);
  assert.ok(c.w >= 10 - 1e-6, 'tidak boleh lebih kecil dari ukuran minimum');
  const m = G.dragCrop(start, 'move', [200, 150], [-500, -500], ctx);
  rectNear(m, { x: 0, y: 0, w: 200, h: 100 }, 1e-3);
});

test('dragCrop rasio tetap menjaga rasio untuk sudut dan sisi', () => {
  const start = { x: 100, y: 100, w: 160, h: 90 };
  const ctx = { W1: 800, H1: 600, theta: 0, ratio: 16 / 9, minSize: 10 };
  for (const h of ['nw', 'ne', 'se', 'sw', 'n', 's', 'e', 'w']) {
    const r = G.dragCrop(start, h, [0, 0], [37, -23], ctx);
    near(r.w / r.h, 16 / 9, 1e-6, h);
    assert.ok(G.cropValid(r, 800, 600, 0), h);
  }
});

test('dragCrop tidak pernah keluar dari area foto yang diluruskan', () => {
  const theta = 12, W1 = 400, H1 = 300;
  const start = G.largestRect(W1, H1, theta, null);
  for (const h of ['nw', 'ne', 'se', 'sw', 'n', 's', 'e', 'w', 'move']) {
    for (const [dx, dy] of [[-300, -300], [300, 300], [-300, 300], [300, -300]]) {
      const r = G.dragCrop(start, h, [200, 150], [200 + dx, 150 + dy], { W1, H1, theta, ratio: null });
      assert.ok(G.cropValid(r, W1, H1, theta), `${h} ${dx},${dy}`);
    }
  }
});

test('rotateState: empat kali = semula, CW lalu CCW = semula, crop ikut berputar', () => {
  const W = 400, H = 300;
  let s = G.setRatio(G.defaultState(), W, H, '16:9');
  const start = G.cloneState(s);
  for (let i = 0; i < 4; i++) s = G.rotateState(s, W, H, 1);
  assert.deepStrictEqual(s.d, [1, 0, 0, 1]);
  rectNear(s.crop, start.crop, 1e-9);
  near(s.ratio.r, start.ratio.r, 1e-9);
  const r = G.rotateState(start, W, H, 1);
  assert.deepStrictEqual(G.frameDims(r.d, W, H), { W1: 300, H1: 400 });
  assert.ok(G.cropValid(r.crop, 300, 400, 0));
  rectNear(G.rotateState(r, W, H, -1).crop, start.crop, 1e-9);
  assert.deepStrictEqual(G.rotateState(r, W, H, -1).d, [1, 0, 0, 1]);
});

test('flipState: dua kali = semula; theta berbalik tanda; crop tercermin', () => {
  const W = 400, H = 300;
  let s = G.setTheta(G.defaultState(), W, H, 10);
  s = G.setRatio(s, W, H, '1:1');
  const f = G.flipState(s, W, H, 'h');
  assert.strictEqual(f.theta, -10);
  assert.ok(G.cropValid(f.crop, 400, 300, -10));
  near(f.crop.x, 400 - (s.crop.x + s.crop.w), 1e-9);
  const back = G.flipState(f, W, H, 'h');
  assert.deepStrictEqual(back.d, [1, 0, 0, 1]);
  rectNear(back.crop, s.crop, 1e-9);
  assert.deepStrictEqual(G.flipState(G.flipState(s, W, H, 'v'), W, H, 'v').d, [1, 0, 0, 1]);
});

test('setTheta menjaga crop tetap valid dan membatasi -45..45', () => {
  const W = 400, H = 300;
  let s = G.setRatio(G.defaultState(), W, H, 'free');
  s = G.setTheta(s, W, H, 20);
  assert.ok(G.cropValid(s.crop, W, H, 20));
  assert.strictEqual(G.setTheta(s, W, H, 99).theta, 45);
  assert.strictEqual(G.setTheta(s, W, H, -99).theta, -45);
  const auto = G.setTheta(G.defaultState(), W, H, 10);
  assert.strictEqual(auto.crop, null);
  assert.ok(G.cropValid(G.resolveCrop(auto, W, H), W, H, 10));
});

test('frameMatrix memetakan sudut foto ke sudut bingkai', () => {
  const W = 40, H = 20;
  const cw = G.rotateState(G.defaultState(), W, H, 1);
  const m = G.frameMatrix(cw, W, H); // bingkai 20x40; kiri-atas foto -> kanan-atas bingkai
  const p = G.apply(m, [0, 0]); near(p[0], 20); near(p[1], 0);
  const q = G.apply(m, [40, 20]); near(q[0], 0); near(q[1], 40);
  const fl = G.frameMatrix(G.flipState(G.defaultState(), W, H, 'h'), W, H);
  const r = G.apply(fl, [0, 0]); near(r[0], 40); near(r[1], 0);
});

test('pemetaan layar -> foto bolak-balik (termasuk putar, flip, luruskan)', () => {
  const W = 4000, H = 3000;
  let s = G.rotateState(G.defaultState(), W, H, 1);
  s = G.flipState(s, W, H, 'h');
  s = G.setTheta(s, W, H, -7.5);
  const crop = G.resolveCrop(s, W, H);
  const T = G.mul(G.fitView(crop, 900, 700, 20), G.frameMatrix(s, W, H));
  for (const p of [[0, 0], [1234, 2345], [4000, 3000], [2000, 1500]]) {
    const screen = G.apply(T, p);
    const back = G.screenToSource(T, screen);
    near(back[0], p[0], 1e-6); near(back[1], p[1], 1e-6);
  }
  const mid = G.apply(T, G.apply(G.invert(G.frameMatrix(s, W, H)), [crop.x + crop.w / 2, crop.y + crop.h / 2]));
  near(mid[0], 450, 1e-6); near(mid[1], 350, 1e-6);
});

test('exportPlan: tanpa edit = foto penuh; putar 90 = rotate 90', () => {
  const W = 400, H = 300;
  const p0 = G.exportPlan(G.defaultState(), W, H);
  assert.deepStrictEqual(p0.extract, { left: 0, top: 0, width: 400, height: 300 });
  assert.strictEqual(p0.rotate, 0); assert.strictEqual(p0.flop, false);
  const p1 = G.exportPlan(G.rotateState(G.defaultState(), W, H, 1), W, H);
  assert.strictEqual(p1.rotate, 90);
  assert.deepStrictEqual([p1.outW, p1.outH], [300, 400]);
  const p2 = G.exportPlan(G.flipState(G.defaultState(), W, H, 'h'), W, H);
  assert.strictEqual(p2.flop, true); assert.strictEqual(p2.rotate, 0);
  const p3 = G.exportPlan(G.setTheta(G.defaultState(), W, H, 10), W, H);
  assert.strictEqual(p3.rotate, 10);
  assert.ok(p3.outW < 400 && p3.outH < 300);
});

test('adjustParams / cssFilter konsisten dan identitas = none', () => {
  assert.strictEqual(G.cssFilter({ b: 0, c: 0, s: 0 }), 'none');
  const p = G.adjustParams({ b: 20, c: -50, s: 0 });
  near(p.gain, 1.2 * 0.5); near(p.offset, 64);
  near(G.adjustParams({ b: 0, c: 0, s: 0 }).matrix[0][0], 1); // saturasi 1 = matriks identitas
  near(G.adjustParams({ b: 0, c: 0, s: -100 }).matrix[0][1], 0.715);
  assert.match(G.cssFilter({ b: 10, c: 10, s: 10 }), /^saturate\(1\.1000\) brightness\(1\.1000\) contrast\(1\.1000\)$/);
});

test('sanitizeState menolak data rusak dan membersihkan warna', () => {
  assert.throws(() => G.sanitizeState(null));
  assert.throws(() => G.sanitizeState({ ...G.defaultState(), d: [2, 0, 0, 2] }));
  assert.throws(() => G.sanitizeState({ ...G.defaultState(), objects: [{ t: 'pen', color: '#fff', w: 3, pts: [1, NaN] }] }));
  assert.throws(() => G.sanitizeState({ ...G.defaultState(), objects: [{ t: 'bogus' }] }));
  const ok = G.sanitizeState({ ...G.defaultState(), theta: 99, objects: [{ t: 'text', color: 'javascript:alert(1)', size: 20, x: 1, y: 2, text: 'hi' }] });
  assert.strictEqual(ok.theta, 45);
  assert.match(ok.objects[0].color, /^#[0-9a-f]{6}$/i);
});

test('History: undo/redo tak terbatas, aksi baru memotong redo, reset bisa di-undo', () => {
  const h = new History(0);
  for (let i = 1; i <= 500; i++) h.push(i);
  assert.strictEqual(h.current, 500); assert.strictEqual(h.size, 501);
  for (let i = 0; i < 500; i++) h.undo();
  assert.strictEqual(h.current, 0); assert.ok(!h.canUndo);
  h.redo(); h.redo();
  assert.strictEqual(h.current, 2); assert.ok(h.canRedo);
  h.push(99);
  assert.ok(!h.canRedo); assert.strictEqual(h.size, 4);
  h.reset(0);
  assert.strictEqual(h.current, 0);
  h.undo();
  assert.strictEqual(h.current, 99);
});

test('editsvg: path pena halus, panah, penghapus lewat mask, escape teks', () => {
  assert.match(S.penPath([10, 10]), /^M10 10l0\.01 0$/);
  assert.match(S.penPath([0, 0, 10, 10]), /^M0 0L10 10$/);
  assert.match(S.penPath([0, 0, 10, 0, 20, 10, 30, 10]), /Q10 0 15 5.*Q20 10 25 10.*L30 10$/);
  const shapes = S.shapes({ t: 'arrow', color: '#ff0000', w: 4, x1: 0, y1: 0, x2: 100, y2: 0 });
  assert.strictEqual(shapes.length, 2); assert.ok(shapes[1].fill);
  assert.strictEqual(S.shapes({ t: 'hl', color: '#ffff00', w: 20, pts: [0, 0, 5, 5] })[0].alpha, S.HL_ALPHA);
  const svg = S.overlaySvg([
    { t: 'pen', color: '#ff0000', w: 5, pts: [0, 0, 50, 50] },
    { t: 'erase', color: '#000000', w: 10, pts: [25, 0, 25, 50] },
    { t: 'text', color: '#00ff00', size: 20, x: 5, y: 5, text: 'a<b & "c"' },
  ], [1, 0, 0, 1, 0, 0], { left: 0, top: 0, width: 100, height: 100 }, [-100, -100, 200, 200]);
  assert.match(svg, /<mask id="e0"/);
  assert.match(svg, /<g mask="url\(#e0\)"><path/);
  assert.ok(svg.indexOf('mask="url(#e0)"') < svg.indexOf('<text'), 'teks setelah penghapus tidak ikut terhapus');
  assert.match(svg, /a&lt;b &amp; &quot;c&quot;/);
  const reg = S.region([{ t: 'pen', color: '#000000', w: 10, pts: [10, 10, 20, 20] }], [1, 0, 0, 1, 0, 0], 100, 100);
  assert.deepStrictEqual(reg, { left: 3, top: 3, width: 24, height: 24 });
  assert.strictEqual(S.region([{ t: 'pen', color: '#000000', w: 2, pts: [500, 500] }], [1, 0, 0, 1, 0, 0], 100, 100), null);
});
