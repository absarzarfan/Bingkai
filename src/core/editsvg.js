'use strict';
// Objek gambar Edit Foto: bentuk (path SVG) yang dipakai bersama oleh pratinjau canvas (Path2D) dan ekspor (SVG -> sharp).
// Semua koordinat dan ukuran dalam piksel foto asli, jadi hasil ekspor resolusi penuh sama dengan pratinjau.
//   pen/hl/erase : {t, color, w, pts:[x,y,...]}      arrow/rect/ellipse : {t, color, w, x1,y1,x2,y2}
//   text         : {t:'text', color, size, x, y, text, m} (x,y = pojok kiri-atas kotak teks; m = matriks linear 2x2 [a,b,c,d]
//                  yang membuat teks tampil tegak pada tampilan saat dibuat, walau foto sudah diputar/dicerminkan)
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EditSvg = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const HL_ALPHA = 0.4;
  const FONT_FAMILY = "'Segoe UI', 'Helvetica Neue', Arial, sans-serif";
  const LINE_HEIGHT = 1.25, BASELINE = 0.92;
  const n2 = (v) => String(Math.round(v * 100) / 100);

  function penPath(pts) {
    const n = pts.length / 2;
    const P = (i) => [pts[2 * i], pts[2 * i + 1]];
    if (n === 1) return `M${n2(pts[0])} ${n2(pts[1])}l0.01 0`;
    let d = `M${n2(pts[0])} ${n2(pts[1])}`;
    if (n === 2) return `${d}L${n2(pts[2])} ${n2(pts[3])}`;
    for (let i = 1; i < n - 1; i++) { // kurva kuadratik lewat titik tengah: halus tanpa menyimpang jauh dari titik asli
      const [x, y] = P(i), [x2, y2] = P(i + 1);
      const mx = (x + x2) / 2, my = (y + y2) / 2;
      d += i === 1 ? `L${n2((pts[0] + x) / 2)} ${n2((pts[1] + y) / 2)}` : '';
      d += `Q${n2(x)} ${n2(y)} ${n2(mx)} ${n2(my)}`;
    }
    return `${d}L${n2(pts[2 * n - 2])} ${n2(pts[2 * n - 1])}`;
  }
  const rectPath = (o) => {
    const x = Math.min(o.x1, o.x2), y = Math.min(o.y1, o.y2), w = Math.abs(o.x2 - o.x1), h = Math.abs(o.y2 - o.y1);
    return `M${n2(x)} ${n2(y)}h${n2(w)}v${n2(h)}h${n2(-w)}Z`;
  };
  const ellipsePath = (o) => {
    const cx = (o.x1 + o.x2) / 2, cy = (o.y1 + o.y2) / 2, rx = Math.max(0.01, Math.abs(o.x2 - o.x1) / 2), ry = Math.max(0.01, Math.abs(o.y2 - o.y1) / 2);
    return `M${n2(cx - rx)} ${n2(cy)}A${n2(rx)} ${n2(ry)} 0 1 0 ${n2(cx + rx)} ${n2(cy)}A${n2(rx)} ${n2(ry)} 0 1 0 ${n2(cx - rx)} ${n2(cy)}Z`;
  };
  function arrowParts(o) {
    const dx = o.x2 - o.x1, dy = o.y2 - o.y1, len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const head = Math.min(len * 0.9, Math.max(o.w * 4.5, 6)), half = Math.min(head * 0.55, o.w * 2.4 + 2);
    const bx = o.x2 - ux * head, by = o.y2 - uy * head;
    return {
      line: `M${n2(o.x1)} ${n2(o.y1)}L${n2(bx)} ${n2(by)}`,
      head: `M${n2(o.x2)} ${n2(o.y2)}L${n2(bx - uy * half)} ${n2(by + ux * half)}L${n2(bx + uy * half)} ${n2(by - ux * half)}Z`,
    };
  }

  // Daftar bentuk {d, fill, stroke, width, alpha} untuk satu objek (selain teks).
  function shapes(o) {
    const base = { color: o.color, width: o.w, alpha: 1, cap: 'round', join: 'round' };
    switch (o.t) {
      case 'pen': return [{ ...base, d: penPath(o.pts), stroke: true }];
      case 'hl': return [{ ...base, d: penPath(o.pts), stroke: true, alpha: HL_ALPHA, cap: 'butt' }];
      case 'erase': return [{ ...base, d: penPath(o.pts), stroke: true }];
      case 'rect': return [{ ...base, d: rectPath(o), stroke: true }];
      case 'ellipse': return [{ ...base, d: ellipsePath(o), stroke: true }];
      case 'arrow': { const a = arrowParts(o); return [{ ...base, d: a.line, stroke: true }, { ...base, d: a.head, stroke: true, fill: true }]; }
      default: return [];
    }
  }
  // Koordinat baris relatif terhadap jangkar (x,y); matriks m (jangkar sebagai titik asal) mengubahnya ke koordinat foto.
  function textLayout(o) {
    const lh = o.size * LINE_HEIGHT;
    return {
      font: `${n2(o.size)}px ${FONT_FAMILY}`, color: o.color, x: o.x, y: o.y, m: o.m || [1, 0, 0, 1],
      lines: String(o.text).split('\n').map((text, i) => ({ text, y: o.size * BASELINE + i * lh })),
    };
  }

  // Titik-titik pembatas (dan margin) satu objek, untuk menentukan area overlay yang perlu dirender.
  function bounds(o) {
    switch (o.t) {
      case 'pen': case 'hl': case 'erase': { const pts = []; for (let i = 0; i < o.pts.length; i += 2) pts.push([o.pts[i], o.pts[i + 1]]); return { pts, pad: o.w / 2 + 2 }; }
      case 'arrow': return { pts: [[o.x1, o.y1], [o.x2, o.y2]], pad: o.w * 3 + 4 };
      case 'rect': case 'ellipse': return { pts: [[o.x1, o.y1], [o.x2, o.y2]], pad: o.w + 2 };
      case 'text': {
        const lines = String(o.text).split('\n');
        const w = Math.max(...lines.map((l) => l.length)) * o.size * 1.05, h = lines.length * o.size * LINE_HEIGHT + o.size * 0.4;
        const m = o.m || [1, 0, 0, 1];
        const pts = [[0, 0], [w, 0], [0, h], [w, h]].map(([u, v]) => [o.x + m[0] * u + m[2] * v, o.y + m[1] * u + m[3] * v]);
        return { pts, pad: o.size * 0.3 + 2 };
      }
      default: return { pts: [], pad: 0 };
    }
  }
  // Kotak (koordinat hasil, bilangan bulat) yang memuat semua objek setelah ditransformasi `m`; null bila di luar hasil.
  function region(objects, m, outW, outH) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const o of objects) {
      const b = bounds(o);
      for (const p of b.pts) {
        const x = m[0] * p[0] + m[2] * p[1] + m[4], y = m[1] * p[0] + m[3] * p[1] + m[5];
        x0 = Math.min(x0, x - b.pad); y0 = Math.min(y0, y - b.pad); x1 = Math.max(x1, x + b.pad); y1 = Math.max(y1, y + b.pad);
      }
    }
    if (!isFinite(x0)) return null;
    const left = Math.max(0, Math.floor(x0)), top = Math.max(0, Math.floor(y0));
    const right = Math.min(outW, Math.ceil(x1)), bottom = Math.min(outH, Math.ceil(y1));
    if (right <= left || bottom <= top) return null;
    return { left, top, width: right - left, height: bottom - top };
  }

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  function shapeSvg(sh) {
    const fill = sh.fill ? `fill="${sh.color}"` : 'fill="none"';
    const stroke = sh.stroke ? `stroke="${sh.color}" stroke-width="${n2(sh.width)}" stroke-linecap="${sh.cap}" stroke-linejoin="${sh.join}"` : '';
    const op = sh.alpha < 1 ? ` stroke-opacity="${sh.alpha}"` : '';
    return `<path d="${sh.d}" ${fill} ${stroke}${op}/>`;
  }
  function objectSvg(o) {
    if (o.t === 'text') {
      const L = textLayout(o);
      const tsp = L.lines.map((l) => `<tspan x="0" y="${n2(l.y)}">${esc(l.text) || ' '}</tspan>`).join('');
      const mm = [L.m[0], L.m[1], L.m[2], L.m[3], L.x, L.y].map((v) => +v.toFixed(6)).join(' ');
      return `<g transform="matrix(${mm})"><text font-family="${esc(FONT_FAMILY)}" font-size="${n2(o.size)}" fill="${o.color}" xml:space="preserve">${tsp}</text></g>`;
    }
    return shapes(o).map(shapeSvg).join('');
  }

  // SVG overlay untuk area `reg` pada hasil. `m` = matriks foto asli -> hasil. Penghapus memotong objek yang digambar sebelumnya.
  function overlaySvg(objects, m, reg, srcBounds) {
    const [bx0, by0, bx1, by1] = srcBounds;
    const defs = [];
    let content = '';
    for (const o of objects) {
      if (o.t === 'erase') {
        const id = `e${defs.length}`;
        const sh = shapes(o)[0];
        defs.push(`<mask id="${id}" maskUnits="userSpaceOnUse" x="${bx0}" y="${by0}" width="${bx1 - bx0}" height="${by1 - by0}"><rect x="${bx0}" y="${by0}" width="${bx1 - bx0}" height="${by1 - by0}" fill="#fff"/><path d="${sh.d}" fill="none" stroke="#000" stroke-width="${n2(sh.width)}" stroke-linecap="round" stroke-linejoin="round"/></mask>`);
        content = `<g mask="url(#${id})">${content}</g>`;
      } else content += objectSvg(o);
    }
    const mm = [m[0], m[1], m[2], m[3], m[4] - reg.left, m[5] - reg.top].map((v) => +v.toFixed(6)).join(' ');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${reg.width}" height="${reg.height}" viewBox="0 0 ${reg.width} ${reg.height}"><defs>${defs.join('')}</defs><g transform="matrix(${mm})">${content}</g></svg>`;
  }

  return { HL_ALPHA, FONT_FAMILY, LINE_HEIGHT, BASELINE, penPath, rectPath, ellipsePath, arrowParts, shapes, textLayout, bounds, region, overlaySvg, esc };
});
