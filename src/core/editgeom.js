'use strict';
// Geometri murni untuk Edit Foto. Berjalan di Node (test, ekspor) dan di renderer (window.EditGeom).
//
// Model non-destruktif: seluruh hasil edit adalah `state` kecil di atas foto asli (sudah diputar sesuai EXIF).
//   state = { d, theta, crop, ratio, adjust, objects }
//   - d      : matriks dihedral 2x2 [a,b,c,d] (x' = a*x + c*y, y' = b*x + d*y) = hasil putar 90° + flip
//   - theta  : sudut luruskan (derajat, searah jarum jam), -45..45
//   - crop   : {x,y,w,h} pada "bingkai" (foto setelah d, ukuran W1 x H1) atau null = otomatis (terbesar yang muat)
//   - ratio  : null (bebas) atau {key, r} dengan r = lebar/tinggi
//   - adjust : {b,c,s} kecerahan, kontras, saturasi, masing-masing -100..100
//   - objects: objek gambar dalam koordinat foto asli (lihat editsvg.js)
// Urutan operasi (satu-satunya sumber kebenaran, dipakai pratinjau dan ekspor):
//   foto asli -> d (putar/flip) -> theta (luruskan, di sekitar pusat) -> crop -> hasil.
//   Penyesuaian warna hanya mengenai foto; objek gambar diletakkan di atas foto setelah itu.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EditGeom = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const EPS = 1e-6;
  const rad = (d) => (d * Math.PI) / 180;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ---------- Matriks afin [a,b,c,d,e,f]: x' = a*x + c*y + e, y' = b*x + d*y + f ----------
  const IDENTITY = [1, 0, 0, 1, 0, 0];
  function mul(m, n) { // m setelah n
    return [
      m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
      m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
      m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
    ];
  }
  const apply = (m, p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
  function invert(m) {
    const det = m[0] * m[3] - m[1] * m[2];
    if (Math.abs(det) < 1e-12) return null;
    const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
    return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
  }
  const translate = (x, y) => [1, 0, 0, 1, x, y];

  // ---------- Dihedral ----------
  const R90 = [0, 1, -1, 0];   // putar 90° searah jarum jam (sumbu y ke bawah)
  const FH = [-1, 0, 0, 1];    // cermin kiri-kanan
  const FV = [1, 0, 0, -1];    // cermin atas-bawah
  const lin = (m, n) => [ // m setelah n (bagian linear saja)
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  ];
  const rnd = (m) => m.map((v) => Math.round(v) + 0); // +0 membuang -0
  const rotLin = (deg) => [Math.cos(rad(deg)), Math.sin(rad(deg)), -Math.sin(rad(deg)), Math.cos(rad(deg))];
  const det2 = (m) => m[0] * m[3] - m[1] * m[2];
  const swapsAxes = (d) => d[0] === 0;

  function frameDims(d, W, H) { return swapsAxes(d) ? { W1: H, H1: W } : { W1: W, H1: H }; }

  function defaultState() {
    return { d: [1, 0, 0, 1], theta: 0, crop: null, ratio: null, adjust: { b: 0, c: 0, s: 0 }, objects: [] };
  }
  // Objek gambar tidak pernah diubah setelah dibuat, jadi daftarnya boleh dibagi antar state (hemat memori riwayat).
  const cloneState = (s) => ({
    d: s.d.slice(), theta: s.theta, crop: s.crop ? { ...s.crop } : null, ratio: s.ratio ? { ...s.ratio } : null,
    adjust: { ...s.adjust }, objects: s.objects,
  });
  function isIdentityGeometry(s) { return s.d.join() === '1,0,0,1' && !s.theta && !s.crop && !s.ratio; }
  const isIdentityAdjust = (a) => !a || (!a.b && !a.c && !a.s);
  function isEdited(s) { return !isIdentityGeometry(s) || !isIdentityAdjust(s.adjust) || (s.objects && s.objects.length > 0); }

  // ---------- Luruskan: wilayah valid & crop ----------
  // Titik (koordinat bingkai) ada di dalam foto yang sudah diluruskan?
  function insideRotated(p, W1, H1, theta, tol) {
    const t = rad(theta), c = Math.cos(t), s = Math.sin(t);
    const x = p[0] - W1 / 2, y = p[1] - H1 / 2;
    const u = x * c + y * s, v = -x * s + y * c; // putar balik sebesar theta
    return Math.abs(u) <= W1 / 2 + tol && Math.abs(v) <= H1 / 2 + tol;
  }
  // Crop harus berada di dalam bingkai DAN di dalam foto yang diluruskan (tanpa sudut kosong).
  function cropValid(r, W1, H1, theta, tol = 1e-4) {
    if (!(r.w > 0 && r.h > 0)) return false;
    if (r.x < -tol || r.y < -tol || r.x + r.w > W1 + tol || r.y + r.h > H1 + tol) return false;
    return [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]].every((p) => insideRotated(p, W1, H1, theta, tol));
  }
  // Persegi terbesar berasio r (lebar/tinggi) yang muat, berpusat di pusat bingkai.
  function largestRect(W1, H1, theta, r) {
    const asp = r || W1 / H1;
    const c = Math.abs(Math.cos(rad(theta))), s = Math.abs(Math.sin(rad(theta)));
    const t = Math.min(W1 / (asp * c + s), H1 / (asp * s + c), W1 / asp, H1);
    return { x: (W1 - t * asp) / 2, y: (H1 - t) / 2, w: t * asp, h: t };
  }
  // Persegi berasio r dengan tinggi <= maxH yang berpusat di (cx,cy) dan valid; bila pusat tak cocok, geser ke pusat bingkai.
  function fitAround(cx, cy, r, maxH, W1, H1, theta) {
    const at = (px, py, h) => ({ x: px - (h * r) / 2, y: py - h / 2, w: h * r, h });
    for (const [px, py] of [[cx, cy], [(cx + W1 / 2) / 2, (cy + H1 / 2) / 2], [W1 / 2, H1 / 2]]) {
      if (!cropValid(at(px, py, 1e-3), W1, H1, theta)) continue;
      if (cropValid(at(px, py, maxH), W1, H1, theta)) return at(px, py, maxH);
      let lo = 1e-3, hi = maxH;
      for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (cropValid(at(px, py, mid), W1, H1, theta)) lo = mid; else hi = mid; }
      return at(px, py, lo);
    }
    return largestRect(W1, H1, theta, r);
  }

  // ---------- Crop: rasio & seret handle ----------
  const RATIO_KEYS = ['free', 'orig', '1:1', '4:3', '3:2', '16:9', '9:16'];
  function ratioValue(key, W1, H1) {
    if (key === 'free') return null;
    if (key === 'orig') return W1 / H1;
    const m = /^(\d+):(\d+)$/.exec(key);
    return m ? +m[1] / +m[2] : null;
  }
  function resolveCrop(state, W, H) {
    const { W1, H1 } = frameDims(state.d, W, H);
    if (state.crop) return { ...state.crop };
    return largestRect(W1, H1, state.theta, state.ratio ? state.ratio.r : null);
  }

  function lerpRect(a, b, t) {
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t };
  }
  // Dari `start` (valid) ke `target`: bila target tidak valid, ambil titik valid terjauh di antaranya.
  function makeValid(start, target, W1, H1, theta, minSize) {
    const ok = (r) => r.w >= minSize - EPS && r.h >= minSize - EPS && cropValid(r, W1, H1, theta);
    if (ok(target)) return target;
    let lo = 0, hi = 1;
    for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (ok(lerpRect(start, target, mid))) lo = mid; else hi = mid; }
    return lerpRect(start, target, lo);
  }

  // handle: 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'; p0,p1 = titik awal & sekarang (koordinat bingkai).
  function dragCrop(start, handle, p0, p1, ctx) {
    const { W1, H1, theta, ratio } = ctx;
    const minSize = ctx.minSize || Math.max(8, Math.min(W1, H1) * 0.02);
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
    if (handle === 'move') {
      let cur = makeValid(start, { ...start, x: start.x + dx }, W1, H1, theta, minSize);
      cur = makeValid(cur, { ...cur, y: start.y + dy }, W1, H1, theta, minSize);
      return cur;
    }
    let x0 = start.x, y0 = start.y, x1 = start.x + start.w, y1 = start.y + start.h;
    const west = handle.includes('w'), east = handle.includes('e'), north = handle.includes('n'), south = handle.includes('s');
    if (west) x0 += dx;
    if (east) x1 += dx;
    if (north) y0 += dy;
    if (south) y1 += dy;
    if (x1 - x0 < minSize) { if (west) x0 = x1 - minSize; else x1 = x0 + minSize; }
    if (y1 - y0 < minSize) { if (north) y0 = y1 - minSize; else y1 = y0 + minSize; }
    if (ratio) {
      const hasX = west || east, hasY = north || south;
      let w = x1 - x0, h = y1 - y0;
      if (hasX && hasY) {
        if (w / ratio > h) h = w / ratio; else w = h * ratio;
        const ax = west ? start.x + start.w : start.x, ay = north ? start.y + start.h : start.y;
        x0 = west ? ax - w : ax; x1 = west ? ax : ax + w;
        y0 = north ? ay - h : ay; y1 = north ? ay : ay + h;
      } else if (hasX) {
        h = w / ratio;
        const cy = start.y + start.h / 2;
        y0 = cy - h / 2; y1 = cy + h / 2;
      } else {
        w = h * ratio;
        const cx = start.x + start.w / 2;
        x0 = cx - w / 2; x1 = cx + w / 2;
      }
    }
    if (ratio) return makeValid(start, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, W1, H1, theta, minSize);
    // Bebas: tiap sumbu dibatasi sendiri-sendiri, supaya menyeret miring ke luar tetap menempel di tepi pada sumbu yang sudah mentok.
    const cur = makeValid(start, { x: x0, y: start.y, w: x1 - x0, h: start.h }, W1, H1, theta, minSize);
    return makeValid(cur, { x: cur.x, y: y0, w: cur.w, h: y1 - y0 }, W1, H1, theta, minSize);
  }

  // ---------- Operasi pada state (selalu mengembalikan state baru) ----------
  function rotateState(state, W, H, dir) { // dir: +1 searah jarum jam, -1 berlawanan; yang diputar = tampilan
    const { W1, H1 } = frameDims(state.d, W, H);
    const s = cloneState(state);
    s.d = rnd(lin(dir > 0 ? R90 : lin(R90, lin(R90, R90)), state.d));
    if (state.crop) {
      const c = state.crop;
      s.crop = dir > 0 ? { x: H1 - (c.y + c.h), y: c.x, w: c.h, h: c.w } : { x: c.y, y: W1 - (c.x + c.w), w: c.h, h: c.w };
    }
    if (s.ratio) s.ratio = { key: s.ratio.key, r: 1 / s.ratio.r };
    return s;
  }
  function flipState(state, W, H, axis) { // 'h' = cermin kiri-kanan pada tampilan, 'v' = atas-bawah
    const { W1, H1 } = frameDims(state.d, W, H);
    const s = cloneState(state);
    s.d = rnd(lin(axis === 'h' ? FH : FV, state.d));
    s.theta = state.theta ? -state.theta : 0;
    if (state.crop) {
      const c = state.crop;
      s.crop = axis === 'h' ? { x: W1 - (c.x + c.w), y: c.y, w: c.w, h: c.h } : { x: c.x, y: H1 - (c.y + c.h), w: c.w, h: c.h };
    }
    return s;
  }
  function setTheta(state, W, H, theta) {
    const s = cloneState(state);
    s.theta = clamp(Math.round(theta * 10) / 10, -45, 45);
    if (s.crop) {
      const { W1, H1 } = frameDims(s.d, W, H);
      if (!cropValid(s.crop, W1, H1, s.theta)) {
        const c = s.crop;
        s.crop = fitAround(c.x + c.w / 2, c.y + c.h / 2, c.w / c.h, c.h, W1, H1, s.theta);
      }
    }
    return s;
  }
  function setRatio(state, W, H, key) {
    const { W1, H1 } = frameDims(state.d, W, H);
    const s = cloneState(state);
    const r = ratioValue(key, W1, H1);
    const cur = resolveCrop(state, W, H);
    if (!r) { s.ratio = null; s.crop = cur; return s; }
    s.ratio = { key, r };
    s.crop = fitAround(cur.x + cur.w / 2, cur.y + cur.h / 2, r, Math.min(H1, W1 / r), W1, H1, s.theta);
    return s;
  }
  function swapRatio(state, W, H) {
    if (!state.ratio) return state;
    const { W1, H1 } = frameDims(state.d, W, H);
    const s = cloneState(state);
    const cur = resolveCrop(state, W, H);
    s.ratio = { key: state.ratio.key, r: 1 / state.ratio.r };
    s.crop = fitAround(cur.x + cur.w / 2, cur.y + cur.h / 2, s.ratio.r, Math.min(H1, W1 / s.ratio.r), W1, H1, s.theta);
    return s;
  }

  // ---------- Matriks: foto asli -> bingkai -> hasil ----------
  function frameMatrix(state, W, H) {
    const { W1, H1 } = frameDims(state.d, W, H);
    const L = lin(rotLin(state.theta || 0), state.d);
    const cx = W / 2, cy = H / 2;
    return [L[0], L[1], L[2], L[3], W1 / 2 - (L[0] * cx + L[2] * cy), H1 / 2 - (L[1] * cx + L[3] * cy)];
  }
  const outMatrix = (state, W, H, crop) => mul(translate(-crop.x, -crop.y), frameMatrix(state, W, H));

  // Memuat rect `view` (koordinat bingkai) ke area css cw x ch dengan margin pad. Hasil: matriks bingkai -> css.
  function fitView(view, cw, ch, pad) {
    const s = Math.max(1e-6, Math.min((cw - 2 * pad) / view.w, (ch - 2 * pad) / view.h));
    return [s, 0, 0, s, (cw - view.w * s) / 2 - view.x * s, (ch - view.h * s) / 2 - view.y * s];
  }
  const screenToSource = (T, pt) => { const inv = invert(T); return inv ? apply(inv, pt) : [0, 0]; };

  // ---------- Penyesuaian warna: satu rumus untuk pratinjau (CSS) dan ekspor (sharp) ----------
  // Urutan sharp: recomb (saturasi) lalu linear (kecerahan x kontras), maka CSS memakai urutan yang sama.
  function adjustParams(a) {
    const kb = 1 + (a.b || 0) / 100, kc = 1 + (a.c || 0) / 100, s = 1 + (a.s || 0) / 100;
    return {
      gain: kb * kc, offset: 128 * (1 - kc), kb, kc, s,
      matrix: [
        [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
        [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
        [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
      ],
    };
  }
  function cssFilter(a) {
    if (isIdentityAdjust(a)) return 'none';
    const p = adjustParams(a);
    return `saturate(${p.s.toFixed(4)}) brightness(${p.kb.toFixed(4)}) contrast(${p.kc.toFixed(4)})`;
  }

  // ---------- Rencana ekspor untuk sharp ----------
  // sharp menjalankan flop lebih dulu, lalu rotate, lalu extract. Tampilan = Rθ·R90^k·(Fh?) pada foto, jadi:
  // flop (bila d berdeterminan -1) -> rotate(θ + 90k) -> extract(crop di kotak pembatas hasil putar).
  function roundCrop(c, W1, H1) {
    const x = clamp(Math.round(c.x), 0, W1 - 1), y = clamp(Math.round(c.y), 0, H1 - 1);
    return { x, y, w: clamp(Math.round(c.w), 1, W1 - x), h: clamp(Math.round(c.h), 1, H1 - y) };
  }
  function exportPlan(state, W, H) {
    const d = state.d, theta = state.theta || 0;
    const { W1, H1 } = frameDims(d, W, H);
    const crop = roundCrop(resolveCrop(state, W, H), W1, H1);
    const mirrored = det2(d) < 0;
    const R = mirrored ? lin(d, FH) : d; // putaran murni: d = R·Fh
    const k = R[0] === 1 ? 0 : R[1] === 1 ? 1 : R[0] === -1 ? 2 : 3;
    const rotate = theta + 90 * k;
    const c = Math.abs(Math.cos(rad(theta))), s = Math.abs(Math.sin(rad(theta)));
    const Wb = W1 * c + H1 * s, Hb = W1 * s + H1 * c; // kotak pembatas setelah diputar
    const maxW = Math.floor(Wb + EPS), maxH = Math.floor(Hb + EPS);
    const width = Math.min(crop.w, maxW), height = Math.min(crop.h, maxH);
    const left = clamp(Math.round(crop.x + (Wb - W1) / 2), 0, Math.max(0, maxW - width));
    const top = clamp(Math.round(crop.y + (Hb - H1) / 2), 0, Math.max(0, maxH - height));
    return {
      rotate: Math.abs(rotate % 360) < EPS ? 0 : rotate,
      flop: mirrored,
      extract: { left, top, width, height },
      outW: width, outH: height,
      crop,
      matrix: outMatrix(state, W, H, crop),
    };
  }

  // ---------- Validasi state dari renderer (tidak dipercaya mentah-mentah) ----------
  const DIHEDRAL = ['1,0,0,1', '0,1,-1,0', '-1,0,0,-1', '0,-1,1,0', '-1,0,0,1', '1,0,0,-1', '0,1,1,0', '0,-1,-1,0'];
  const num = (v, name) => { if (typeof v !== 'number' || !isFinite(v)) throw new Error(`state tidak valid: ${name}`); return v; };
  const COLOR = /^#[0-9a-fA-F]{6}$/;
  function sanitizeObject(o) {
    if (!o || typeof o !== 'object') throw new Error('state tidak valid: objek');
    const color = COLOR.test(o.color) ? o.color : '#ff3b30';
    switch (o.t) {
      case 'pen': case 'hl': case 'erase': {
        if (!Array.isArray(o.pts) || o.pts.length < 2 || o.pts.length > 400000 || o.pts.length % 2) throw new Error('state tidak valid: titik');
        return { t: o.t, color, w: clamp(num(o.w, 'w'), 0.1, 4000), pts: o.pts.map((v) => num(v, 'pts')) };
      }
      case 'arrow': case 'rect': case 'ellipse':
        return { t: o.t, color, w: clamp(num(o.w, 'w'), 0.1, 4000), x1: num(o.x1, 'x1'), y1: num(o.y1, 'y1'), x2: num(o.x2, 'x2'), y2: num(o.y2, 'y2') };
      case 'text': {
        if (typeof o.text !== 'string' || !o.text.length || o.text.length > 4000) throw new Error('state tidak valid: teks');
        const m = Array.isArray(o.m) && o.m.length === 4 ? o.m.map((v) => clamp(num(v, 'm'), -2, 2)) : [1, 0, 0, 1];
        return { t: 'text', color, size: clamp(num(o.size, 'size'), 1, 8000), x: num(o.x, 'x'), y: num(o.y, 'y'), text: o.text, m };
      }
      default: throw new Error('state tidak valid: jenis objek');
    }
  }
  function sanitizeState(s) {
    if (!s || typeof s !== 'object') throw new Error('state tidak valid');
    if (!Array.isArray(s.d) || !DIHEDRAL.includes(s.d.map((v) => Math.round(v)).join())) throw new Error('state tidak valid: d');
    const out = defaultState();
    out.d = s.d.map((v) => Math.round(v) + 0);
    out.theta = clamp(num(s.theta || 0, 'theta'), -45, 45);
    if (s.crop) out.crop = { x: num(s.crop.x, 'crop'), y: num(s.crop.y, 'crop'), w: num(s.crop.w, 'crop'), h: num(s.crop.h, 'crop') };
    if (s.ratio) out.ratio = { key: String(s.ratio.key), r: num(s.ratio.r, 'ratio') };
    const a = s.adjust || {};
    out.adjust = { b: clamp(num(a.b || 0, 'b'), -100, 100), c: clamp(num(a.c || 0, 'c'), -100, 100), s: clamp(num(a.s || 0, 's'), -100, 100) };
    if (!Array.isArray(s.objects) || s.objects.length > 5000) throw new Error('state tidak valid: objects');
    out.objects = s.objects.map(sanitizeObject);
    return out;
  }

  const strokeScale = (W, H) => Math.max(W, H) / 1000; // 1 satuan ukuran pena = 0,1% sisi terpanjang

  return {
    IDENTITY, mul, apply, invert, translate, R90, FH, FV, lin, frameDims, swapsAxes, det2,
    defaultState, cloneState, isIdentityGeometry, isIdentityAdjust, isEdited,
    insideRotated, cropValid, largestRect, fitAround, RATIO_KEYS, ratioValue, resolveCrop, dragCrop, makeValid,
    rotateState, flipState, setTheta, setRatio, swapRatio,
    frameMatrix, outMatrix, fitView, screenToSource,
    adjustParams, cssFilter, roundCrop, exportPlan, sanitizeState, sanitizeObject, strokeScale,
  };
});
