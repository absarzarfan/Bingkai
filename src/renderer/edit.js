(() => {
  'use strict';
  // Edit Foto: pangkas, putar/luruskan, gambar, dan penyesuaian warna. Non-destruktif: hanya `state` kecil (lihat core/editgeom.js)
  // yang berubah; pratinjau digambar pada resolusi layar, ekspor resolusi penuh dirender di main process (core/editexport.js).
  const B = window.Bingkai;
  const { api, $, t, setIcon, toast, store, h, setFill } = B;
  const G = window.EditGeom, S = window.EditSvg;
  const { History } = window.EditHistory;

  const canvas = $('editCanvas'), stage = $('editStage'), ctx = canvas.getContext('2d');
  const layer = document.createElement('canvas'), lctx = layer.getContext('2d'); // lapisan gambar (penghapus memakai destination-out)
  const textBox = $('editText');

  const TOOLS = [['pen', 'pen'], ['hl', 'highlighter'], ['erase', 'eraser'], ['arrow', 'arrow'], ['rect', 'square'], ['ellipse', 'circle'], ['text', 'type']];
  const COLORS = [['red', '#ff3b30'], ['orange', '#ff9500'], ['yellow', '#ffd60a'], ['green', '#34c759'], ['blue', '#0a84ff'], ['purple', '#af52de'], ['white', '#ffffff'], ['black', '#000000']];
  const PAD = 24;           // margin kanvas (px css)
  const HANDLE = 12;        // toleransi sentuh handle crop (px css)

  const E = {
    file: null, info: null, W: 0, H: 0, img: null,
    hist: null, state: null, savedState: null,
    tab: 'crop', tool: store.get('edit.tool', 'pen'), color: store.get('edit.color', '#ff3b30'), size: store.get('edit.size', 6),
    compare: false, drag: null, live: null, text: null, token: 0, busy: false,
    cw: 0, ch: 0, dpr: 1, view: null, raf: 0,
    save: { mode: 'copy', format: 'jpg', quality: store.get('edit.quality', 90), strip: store.get('edit.strip', false) },
    lastResult: null, returnFocus: null,
  };
  const isLive = () => E.state !== E.hist.current;

  // ================= Membuka foto =================
  async function pickAndOpen() {
    const paths = await api.invoke('dialog:openFiles', { multi: false, filter: 'photos' });
    if (paths.length) openPaths(paths);
  }
  async function openPaths(paths) {
    const files = await api.invoke('paths:expand', paths, B.info.imageIn);
    if (!files.length) { toast(t('edit.onlyPhoto')); return; }
    openFile(files[0].path);
  }
  const hasUnsaved = () => !!E.hist && E.hist.current !== E.savedState && G.isEdited(E.hist.current);

  async function openFile(file, opts = {}) {
    if (!opts.force && hasUnsaved() && !window.confirm(t('edit.discard'))) return;
    const token = ++E.token;
    B.showView('edit');
    showLoader(t('edit.loading'));
    try {
      const info = await api.invoke('edit:open', file);
      const img = new Image();
      img.src = info.url;
      await img.decode();
      if (token !== E.token) return;
      commitText(false);
      Object.assign(E, { file, info, W: info.width, H: info.height, img, drag: null, live: null, compare: false });
      E.hist = new History(G.defaultState());
      E.state = E.hist.current;
      E.savedState = E.state;
      $('editEmpty').hidden = true; $('editMain').hidden = false;
      $('editKind').textContent = info.ext;
      $('editName').textContent = info.name;
      setTab(opts.keepTab ? E.tab : 'crop');
      layout();
      syncControls();
      render();
      canvas.focus({ preventScroll: true });
    } catch (err) {
      if (token === E.token) toast(`${t('edit.openFailed')}${err && err.message ? ` (${String(err.message).split('\n')[0]})` : ''}`);
    } finally {
      if (token === E.token) hideLoader();
    }
  }
  const showLoader = (msg) => { $('editLoaderText').textContent = msg; $('editLoader').hidden = false; };
  const hideLoader = () => { $('editLoader').hidden = true; };

  // ================= State, riwayat =================
  function commit(next) {
    if (!E.hist || next === E.hist.current) return;
    commitText(false);
    E.hist.push(next);
    E.state = next;
    syncControls(); render();
  }
  function setLive(next) { E.state = next; syncControls(true); render(); }
  function endLive() { if (E.hist && isLive()) { const s = E.state; E.state = E.hist.current; commit(s); } }
  function undo() { if (!E.hist || !E.hist.canUndo) return; commitText(false); E.state = E.hist.undo(); syncControls(); render(); }
  function redo() { if (!E.hist || !E.hist.canRedo) return; E.state = E.hist.redo(); syncControls(); render(); }
  const resetAll = () => { if (E.hist && G.isEdited(E.hist.current)) commit(G.defaultState()); };
  const withObject = (obj) => ({ ...E.hist.current, objects: [...E.hist.current.objects, obj] });

  // ================= Geometri tampilan =================
  function layout() {
    const r = stage.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(r.width)), hh = Math.max(1, Math.round(r.height));
    if (w === E.cw && hh === E.ch && dpr === E.dpr && canvas.width) return;
    E.cw = w; E.ch = hh; E.dpr = dpr;
    canvas.width = layer.width = Math.round(w * dpr);
    canvas.height = layer.height = Math.round(hh * dpr);
  }
  // Mode "bingkai" (tab Pangkas) menampilkan seluruh foto + kotak crop; mode "hasil" menampilkan hasil pangkas apa adanya.
  function computeView() {
    const st = E.compare ? G.defaultState() : E.state;
    const { W, H } = E;
    const { W1, H1 } = G.frameDims(st.d, W, H);
    const crop = G.resolveCrop(st, W, H);
    const mode = E.tab === 'crop' && !E.compare ? 'frame' : 'result';
    const F = G.frameMatrix(st, W, H);
    const V = G.fitView(mode === 'frame' ? { x: 0, y: 0, w: W1, h: H1 } : crop, E.cw, E.ch, PAD);
    return { st, mode, W1, H1, crop, F, V, T: G.mul(V, F), scale: V[0] };
  }
  const toFrame = (v, p) => G.screenToSource(v.V, p);
  const toSource = (v, p) => G.screenToSource(v.T, p);
  function pointer(e) { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

  // ================= Menggambar =================
  const pathCache = new WeakMap();
  function shapesOf(o) {
    let c = pathCache.get(o);
    if (!c) { c = S.shapes(o).map((sh) => ({ sh, p: new Path2D(sh.d) })); if (!o._live) pathCache.set(o, c); }
    return c;
  }
  function drawObject(c, o) {
    if (o.t === 'text') {
      const L = S.textLayout(o);
      c.save();
      c.transform(L.m[0], L.m[1], L.m[2], L.m[3], L.x, L.y);
      c.font = L.font; c.fillStyle = L.color; c.textBaseline = 'alphabetic'; c.globalAlpha = 1;
      for (const ln of L.lines) c.fillText(ln.text, 0, ln.y);
      c.restore();
      return;
    }
    const erase = o.t === 'erase';
    c.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    for (const { sh, p } of shapesOf(o)) {
      c.lineWidth = sh.width; c.lineCap = sh.cap; c.lineJoin = sh.join;
      c.strokeStyle = erase ? '#000' : sh.color; c.fillStyle = sh.color;
      c.globalAlpha = sh.alpha;
      if (sh.fill) c.fill(p);
      if (sh.stroke) c.stroke(p);
    }
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
  }

  function render() {
    if (E.raf) return;
    E.raf = requestAnimationFrame(() => { E.raf = 0; paint(); });
  }
  function paint() {
    if (!E.img || $('editMain').hidden) return;
    layout();
    const v = computeView();
    E.view = v;
    const { st, mode, crop, V, T } = v;
    const d = E.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Foto (dengan penyesuaian warna; sama dengan rumus ekspor)
    ctx.save();
    ctx.setTransform(d, 0, 0, d, 0, 0);
    if (mode === 'result') { const a = G.apply(V, [crop.x, crop.y]), b = G.apply(V, [crop.x + crop.w, crop.y + crop.h]); ctx.beginPath(); ctx.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]); ctx.clip(); }
    ctx.transform(T[0], T[1], T[2], T[3], T[4], T[5]);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.filter = G.cssFilter(st.adjust);
    ctx.drawImage(E.img, 0, 0, E.W, E.H);
    ctx.filter = 'none';
    ctx.restore();

    // Lapisan gambar
    const objs = E.live ? [...st.objects, E.live] : st.objects;
    if (objs.length) {
      lctx.setTransform(1, 0, 0, 1, 0, 0);
      lctx.clearRect(0, 0, layer.width, layer.height);
      lctx.setTransform(d * T[0], d * T[1], d * T[2], d * T[3], d * T[4], d * T[5]);
      for (const o of objs) drawObject(lctx, o);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (mode === 'result') { const a = G.apply(V, [crop.x, crop.y]), b = G.apply(V, [crop.x + crop.w, crop.y + crop.h]); ctx.beginPath(); ctx.rect(a[0] * d, a[1] * d, (b[0] - a[0]) * d, (b[1] - a[1]) * d); ctx.clip(); }
      ctx.drawImage(layer, 0, 0);
      ctx.restore();
    }

    if (mode === 'frame') paintCropOverlay(v);
    updateDims(v);
  }

  function cropScreenRect(v) {
    const a = G.apply(v.V, [v.crop.x, v.crop.y]), b = G.apply(v.V, [v.crop.x + v.crop.w, v.crop.y + v.crop.h]);
    return { x0: a[0], y0: a[1], x1: b[0], y1: b[1] };
  }
  function paintCropOverlay(v) {
    const r = cropScreenRect(v), d = E.dpr;
    ctx.save();
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.fillStyle = 'rgba(0,0,0,.58)';
    ctx.beginPath(); ctx.rect(0, 0, E.cw, E.ch); ctx.rect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0); ctx.fill('evenodd');
    // grid aturan sepertiga
    ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i <= 2; i++) {
      const x = r.x0 + ((r.x1 - r.x0) * i) / 3, y = r.y0 + ((r.y1 - r.y0) * i) / 3;
      ctx.moveTo(x, r.y0); ctx.lineTo(x, r.y1); ctx.moveTo(r.x0, y); ctx.lineTo(r.x1, y);
    }
    ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
    ctx.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
    // handle: sudut berbentuk L tebal, sisi berupa batang pendek
    const mx = (r.x0 + r.x1) / 2, my = (r.y0 + r.y1) / 2, L = Math.min(18, (r.x1 - r.x0) / 3, (r.y1 - r.y0) / 3);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 3.5; ctx.lineCap = 'square';
    ctx.beginPath();
    ctx.moveTo(r.x0, r.y0 + L); ctx.lineTo(r.x0, r.y0); ctx.lineTo(r.x0 + L, r.y0);
    ctx.moveTo(r.x1 - L, r.y0); ctx.lineTo(r.x1, r.y0); ctx.lineTo(r.x1, r.y0 + L);
    ctx.moveTo(r.x1, r.y1 - L); ctx.lineTo(r.x1, r.y1); ctx.lineTo(r.x1 - L, r.y1);
    ctx.moveTo(r.x0 + L, r.y1); ctx.lineTo(r.x0, r.y1); ctx.lineTo(r.x0, r.y1 - L);
    const e = Math.min(10, L / 1.6);
    ctx.moveTo(mx - e, r.y0); ctx.lineTo(mx + e, r.y0); ctx.moveTo(mx - e, r.y1); ctx.lineTo(mx + e, r.y1);
    ctx.moveTo(r.x0, my - e); ctx.lineTo(r.x0, my + e); ctx.moveTo(r.x1, my - e); ctx.lineTo(r.x1, my + e);
    ctx.stroke();
    ctx.restore();
  }
  function updateDims(v) {
    const plan = G.exportPlan(E.state, E.W, E.H);
    const edited = plan.outW !== E.W || plan.outH !== E.H;
    const txt = edited ? `${E.W} × ${E.H} → ${plan.outW} × ${plan.outH} px` : `${E.W} × ${E.H} px`;
    if ($('editDims').textContent !== txt) $('editDims').textContent = txt;
  }

  // ================= Crop: hit test & kursor =================
  function hitCrop(p, v) {
    const r = cropScreenRect(v);
    const m = Math.max(5, Math.min(HANDLE, (r.x1 - r.x0) / 3, (r.y1 - r.y0) / 3));
    if (p[0] < r.x0 - m || p[0] > r.x1 + m || p[1] < r.y0 - m || p[1] > r.y1 + m) return null;
    const n = Math.abs(p[1] - r.y0) <= m, s = Math.abs(p[1] - r.y1) <= m, w = Math.abs(p[0] - r.x0) <= m, e = Math.abs(p[0] - r.x1) <= m;
    const hnd = (n ? 'n' : s ? 's' : '') + (w ? 'w' : e ? 'e' : '');
    if (hnd) return hnd;
    return p[0] > r.x0 && p[0] < r.x1 && p[1] > r.y0 && p[1] < r.y1 ? 'move' : null;
  }
  const CURSORS = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', move: 'move' };
  function setCursor(c) { if (canvas.style.cursor !== c) canvas.style.cursor = c; }

  // ================= Pointer =================
  const scaleUnit = () => G.strokeScale(E.W, E.H);
  const strokeWidth = (tool) => E.size * scaleUnit() * (tool === 'hl' || tool === 'erase' ? 3 : 1);

  canvas.addEventListener('pointerdown', (e) => {
    if (!E.img || E.compare || e.button !== 0) return;
    if (E.text) commitText(true);
    const v = E.view || computeView();
    const p = pointer(e);
    if (E.tab === 'crop') {
      const hnd = hitCrop(p, v);
      if (!hnd) return;
      const st = E.state;
      const start = G.resolveCrop(st, E.W, E.H);
      E.drag = { type: 'crop', handle: hnd, start, p0: toFrame(v, p), v, base: st };
    } else if (E.tab === 'draw') {
      const src = toSource(v, p);
      const tool = E.tool;
      if (tool === 'text') { openTextAt(src, p, v); e.preventDefault(); return; }
      let obj;
      if (tool === 'pen' || tool === 'hl' || tool === 'erase') obj = { t: tool, color: E.color, w: strokeWidth(tool), pts: [src[0], src[1]], _live: true };
      else obj = { t: tool, color: E.color, w: strokeWidth(tool), x1: src[0], y1: src[1], x2: src[0], y2: src[1], _live: true };
      E.live = obj;
      E.drag = { type: 'draw', obj, v, p0: p };
    } else return;
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
    render();
  });
  canvas.addEventListener('pointermove', (e) => {
    const v = E.view || computeView();
    const p = pointer(e);
    const dr = E.drag;
    if (!dr) {
      if (!E.img) return;
      if (E.tab === 'crop' && !E.compare) { const hnd = hitCrop(p, v); setCursor(hnd ? CURSORS[hnd] : 'default'); }
      else setCursor(E.tab === 'draw' && !E.compare ? (E.tool === 'text' ? 'text' : 'crosshair') : 'default');
      return;
    }
    if (dr.type === 'crop') {
      const st = dr.base;
      const { W1, H1 } = G.frameDims(st.d, E.W, E.H);
      const r = G.dragCrop(dr.start, dr.handle, dr.p0, toFrame(dr.v, p), { W1, H1, theta: st.theta, ratio: st.ratio ? st.ratio.r : null });
      setLive({ ...G.cloneState(st), crop: r });
    } else if (dr.type === 'draw') {
      const o = dr.obj, src = toSource(dr.v, p);
      if (o.pts) {
        const n = o.pts.length, minD = 1.2 / dr.v.scale;
        if (Math.hypot(src[0] - o.pts[n - 2], src[1] - o.pts[n - 1]) >= minD) o.pts.push(src[0], src[1]);
      } else {
        let x = src[0], y = src[1];
        if (e.shiftKey) {
          const dx = x - o.x1, dy = y - o.y1;
          if (o.t === 'arrow') { const len = Math.hypot(dx, dy), a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4); x = o.x1 + Math.cos(a) * len; y = o.y1 + Math.sin(a) * len; }
          else { const m = Math.max(Math.abs(dx), Math.abs(dy)); x = o.x1 + Math.sign(dx || 1) * m; y = o.y1 + Math.sign(dy || 1) * m; }
        }
        o.x2 = x; o.y2 = y;
      }
      render();
    }
  });
  function endDrag(e) {
    const dr = E.drag;
    if (!dr) return;
    E.drag = null;
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) { /* sudah dilepas */ }
    if (dr.type === 'crop') endLive();
    else if (dr.type === 'draw') {
      const o = dr.obj;
      E.live = null;
      const tiny = !o.pts && Math.hypot(o.x2 - o.x1, o.y2 - o.y1) * dr.v.scale < 3;
      if (!tiny && e.type !== 'pointercancel') { delete o._live; commit(withObject(o)); } else render();
    }
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  // Keyboard pada kanvas (tab Pangkas): panah menggeser crop, Shift+panah mengubah ukuran.
  canvas.addEventListener('keydown', (e) => {
    if (E.tab !== 'crop' || !E.img || !/^Arrow/.test(e.key)) return;
    e.preventDefault();
    const st = E.hist.current, { W1, H1 } = G.frameDims(st.d, E.W, E.H);
    const step = Math.max(1, Math.min(W1, H1) * (e.ctrlKey ? 0.05 : 0.01));
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    const r = G.dragCrop(G.resolveCrop(st, E.W, E.H), e.shiftKey ? 'se' : 'move', [0, 0], [dx, dy], { W1, H1, theta: st.theta, ratio: st.ratio ? st.ratio.r : null });
    commit({ ...G.cloneState(st), crop: r });
  });

  // ================= Teks =================
  function openTextAt(src, p, v) {
    const size = E.size * scaleUnit() * 4;
    const cssSize = Math.max(11, size * v.scale);
    // Teks dibuat tegak pada tampilan sekarang: m = kebalikan transformasi foto -> tampilan.
    const inv = G.invert(v.F) || G.IDENTITY;
    E.text = { x: src[0], y: src[1], size, m: inv.slice(0, 4).map((n) => Math.round(n * 1e6) / 1e6) };
    textBox.value = '';
    textBox.hidden = false;
    textBox.style.left = `${p[0]}px`; textBox.style.top = `${p[1]}px`;
    textBox.style.fontSize = `${cssSize}px`;
    textBox.style.color = E.color;
    textBox.style.minWidth = `${Math.max(60, cssSize * 3)}px`;
    autoGrow();
    setTimeout(() => textBox.focus(), 0);
  }
  function autoGrow() {
    textBox.style.height = 'auto';
    textBox.style.height = `${textBox.scrollHeight}px`;
    textBox.style.width = '0px';
    textBox.style.width = `${Math.max(textBox.scrollWidth + 4, parseFloat(textBox.style.minWidth) || 60)}px`;
  }
  function commitText(save) {
    if (!E.text) return;
    const tx = E.text;
    E.text = null;
    const value = textBox.value.replace(/\s+$/, '');
    textBox.hidden = true; textBox.value = '';
    if (save && value.trim()) commit(withObject({ t: 'text', color: E.color, size: tx.size, x: tx.x, y: tx.y, text: value, m: tx.m }));
  }
  textBox.addEventListener('input', autoGrow);
  textBox.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitText(true); canvas.focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); commitText(false); canvas.focus(); }
  });
  textBox.addEventListener('blur', () => commitText(true));

  // ================= Panel: tab =================
  const TABS = ['crop', 'adjust', 'draw'];
  function setTab(name) {
    commitText(true);
    E.tab = name;
    TABS.forEach((n) => {
      const on = n === name, tab = $(`tab${n[0].toUpperCase()}${n.slice(1)}`), pane = $(`pane${n[0].toUpperCase()}${n.slice(1)}`);
      tab.setAttribute('aria-selected', String(on)); tab.tabIndex = on ? 0 : -1; pane.hidden = !on;
    });
    updateHint();
    setCursor('default');
    render();
  }
  $('editTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab); });
  $('editTabs').addEventListener('keydown', (e) => {
    const i = TABS.indexOf(E.tab);
    const n = e.key === 'ArrowRight' ? (i + 1) % 3 : e.key === 'ArrowLeft' ? (i + 2) % 3 : e.key === 'Home' ? 0 : e.key === 'End' ? 2 : -1;
    if (n < 0) return;
    e.preventDefault(); setTab(TABS[n]); $(`tab${TABS[n][0].toUpperCase()}${TABS[n].slice(1)}`).focus();
  });

  // ================= Panel: Pangkas =================
  let ratioChips = null;
  function buildRatios() {
    ratioChips = B.chips($('cropRatios'), G.RATIO_KEYS, 'free', (key) => { if (E.hist) commit(G.setRatio(E.hist.current, E.W, E.H, key)); },
      (k) => (k === 'free' ? t('edit.ratio.free') : k === 'orig' ? t('edit.ratio.orig') : k));
  }
  $('cropSwap').addEventListener('click', () => { if (E.hist && E.hist.current.ratio) commit(G.swapRatio(E.hist.current, E.W, E.H)); });
  $('rotL').addEventListener('click', () => E.hist && commit(G.rotateState(E.hist.current, E.W, E.H, -1)));
  $('rotR').addEventListener('click', () => E.hist && commit(G.rotateState(E.hist.current, E.W, E.H, 1)));
  $('flipH').addEventListener('click', () => E.hist && commit(G.flipState(E.hist.current, E.W, E.H, 'h')));
  $('flipV').addEventListener('click', () => E.hist && commit(G.flipState(E.hist.current, E.W, E.H, 'v')));

  const straighten = $('straighten');
  straighten.addEventListener('input', () => { if (E.hist) setLive(G.setTheta(E.hist.current, E.W, E.H, +straighten.value)); });
  straighten.addEventListener('change', endLive);
  straighten.addEventListener('dblclick', () => { if (E.hist) commit(G.setTheta(E.hist.current, E.W, E.H, 0)); });

  // ================= Panel: Warna =================
  const ADJ = [['adjB', 'b'], ['adjC', 'c'], ['adjS', 's']];
  for (const [id, key] of ADJ) {
    const el = $(id);
    el.addEventListener('input', () => { if (E.hist) { const base = E.hist.current; setLive({ ...G.cloneState(base), adjust: { ...base.adjust, [key]: +el.value } }); } });
    el.addEventListener('change', endLive);
    el.addEventListener('dblclick', () => { if (E.hist) { const base = E.hist.current; commit({ ...G.cloneState(base), adjust: { ...base.adjust, [key]: 0 } }); } });
  }
  $('adjReset').addEventListener('click', () => { if (E.hist && !G.isIdentityAdjust(E.hist.current.adjust)) commit({ ...G.cloneState(E.hist.current), adjust: { b: 0, c: 0, s: 0 } }); });

  // ================= Panel: Gambar =================
  const toolBtns = {};
  function buildTools() {
    const box = $('drawTools');
    box.textContent = '';
    for (const [key, ic] of TOOLS) {
      const b = h('button', { class: 'edit-tool-btn', type: 'button', role: 'radio', 'aria-checked': String(key === E.tool) });
      setIcon(b, ic);
      b.append(h('span', { text: t(`edit.tool.${key}`) }));
      b.addEventListener('click', () => { commitText(true); E.tool = key; store.set('edit.tool', key); syncTools(); updateHint(); });
      b.addEventListener('keydown', (e) => { // panah memindahkan pilihan (radiogroup)
        const i = TOOLS.findIndex((x) => x[0] === E.tool), step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        const nk = TOOLS[(i + step + TOOLS.length) % TOOLS.length][0];
        E.tool = nk; store.set('edit.tool', nk); syncTools(); updateHint(); toolBtns[nk].focus();
      });
      toolBtns[key] = b; box.appendChild(b);
    }
    syncTools();
  }
  function syncTools() { for (const [k, b] of Object.entries(toolBtns)) { b.setAttribute('aria-checked', String(k === E.tool)); b.tabIndex = k === E.tool ? 0 : -1; } }
  const swatches = {};
  let customColor = null;
  function buildColors() {
    const box = $('drawColors');
    box.textContent = '';
    for (const [key, hex] of COLORS) {
      const b = h('button', { class: 'swatch', type: 'button', role: 'radio', 'aria-label': t(`edit.c.${key}`), title: t(`edit.c.${key}`), 'aria-checked': 'false' });
      b.style.background = hex;
      b.addEventListener('click', () => pickColor(hex));
      swatches[hex] = b; box.appendChild(b);
    }
    customColor = h('input', { type: 'color', class: 'swatch-custom', 'aria-label': t('edit.c.custom'), title: t('edit.c.custom'), value: E.color });
    customColor.addEventListener('input', () => pickColor(customColor.value, true));
    box.appendChild(customColor);
    syncColors();
  }
  function pickColor(hex, fromInput) {
    E.color = hex; store.set('edit.color', hex);
    if (!fromInput && customColor) customColor.value = hex;
    if (E.text) textBox.style.color = hex;
    syncColors();
  }
  function syncColors() { for (const [hex, b] of Object.entries(swatches)) b.setAttribute('aria-checked', String(hex === E.color.toLowerCase())); }
  const drawSize = $('drawSize');
  drawSize.value = E.size;
  drawSize.addEventListener('input', () => { E.size = +drawSize.value; store.set('edit.size', E.size); $('drawSizeOut').textContent = String(E.size); setFill(drawSize); });
  function updateHint() {
    const k = E.tool === 'text' ? 'text' : E.tool === 'pen' ? 'pen' : E.tool === 'hl' ? 'hl' : E.tool === 'erase' ? 'erase' : 'shape';
    $('drawHint').textContent = t(`edit.hint.${k}`);
  }

  // ================= Toolbar =================
  $('editUndo').addEventListener('click', undo);
  $('editRedo').addEventListener('click', redo);
  $('editReset').addEventListener('click', resetAll);
  $('editOpen').addEventListener('click', pickAndOpen);
  $('editOpen2').addEventListener('click', pickAndOpen);
  // Bandingkan: tahan tombol (pointer atau Space/Enter) untuk melihat foto asli.
  const cmp = $('editCompare');
  const setCompare = (on) => { if (E.compare === on) return; commitText(true); E.compare = on; cmp.classList.toggle('is-on', on); render(); };
  cmp.addEventListener('pointerdown', (e) => { if (e.button === 0) { cmp.setPointerCapture(e.pointerId); setCompare(true); } });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => cmp.addEventListener(ev, () => setCompare(false)));
  cmp.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setCompare(true); } });
  cmp.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') setCompare(false); });
  cmp.addEventListener('blur', () => setCompare(false));

  function syncControls(liveOnly) {
    const st = E.state;
    if (!st) return;
    const thetaEl = straighten;
    if (+thetaEl.value !== st.theta) thetaEl.value = st.theta;
    $('straightenOut').textContent = `${st.theta > 0 ? '+' : ''}${st.theta.toFixed(1)}°`;
    setFill(thetaEl);
    for (const [id, key] of ADJ) {
      const el = $(id), val = st.adjust[key] || 0;
      if (+el.value !== val) el.value = val;
      $(`${id}Out`).textContent = `${val > 0 ? '+' : ''}${val}`;
      setFill(el);
    }
    if (ratioChips) ratioChips.sync(st.ratio ? st.ratio.key : 'free');
    $('cropSwap').disabled = !st.ratio;
    if (liveOnly) return;
    $('editUndo').disabled = !E.hist.canUndo;
    $('editRedo').disabled = !E.hist.canRedo;
    $('editReset').disabled = !G.isEdited(st);
    $('adjReset').disabled = G.isIdentityAdjust(st.adjust);
    $('editDirty').hidden = !hasUnsaved();
  }

  // ================= Simpan =================
  const modal = $('editSaveModal');
  const FORMAT_LABEL = { jpg: 'JPG', png: 'PNG', webp: 'WebP' };
  let modeChips = null, formatChips = null;
  function stem(name) { return name.replace(/\.[^.]*$/, ''); }
  function renderSaveForm() {
    const info = E.info;
    const overwrite = E.save.mode === 'overwrite';
    if (overwrite) E.save.format = info.defaultFormat;
    modeChips.sync(E.save.mode); formatChips.sync(E.save.format);
    modeChips.buttons.forEach((b) => { if (b.dataset.value === 'overwrite') { b.disabled = !info.canOverwrite; b.title = info.canOverwrite ? '' : t('edit.mode.overwriteNA'); } });
    formatChips.buttons.forEach((b) => { b.disabled = overwrite && b.dataset.value !== info.defaultFormat; });
    $('saveModeHint').textContent = !info.canOverwrite ? t('edit.mode.overwriteNA') : t(overwrite ? 'edit.mode.overwriteHint' : 'edit.mode.copyHint');
    $('saveQualityRow').hidden = E.save.format === 'png';
    $('saveQuality').value = E.save.quality; $('saveQualityOut').textContent = String(E.save.quality); setFill($('saveQuality'));
    $('saveStrip').checked = E.save.strip;
    const heic = /^(heic|heif)$/.test(info.ext);
    $('saveMetaHint').textContent = E.save.strip ? t('edit.meta.strip') : heic ? t('edit.meta.heic') : t('edit.meta.keep');
    $('saveName').textContent = overwrite ? info.name : t('edit.saveName', { name: `${stem(info.name)}-edit.${E.save.format}` });
  }
  function buildSaveControls() {
    modeChips = B.chips($('saveMode'), ['copy', 'overwrite'], E.save.mode, (m) => { E.save.mode = m; renderSaveForm(); }, (m) => t(`edit.mode.${m}`));
    formatChips = B.chips($('saveFormat'), ['jpg', 'png', 'webp'], E.save.format, (f) => { E.save.format = f; renderSaveForm(); }, (f) => FORMAT_LABEL[f]);
    modeChips.buttons = [...$('saveMode').children]; formatChips.buttons = [...$('saveFormat').children];
  }
  $('saveQuality').addEventListener('input', () => { E.save.quality = +$('saveQuality').value; store.set('edit.quality', E.save.quality); $('saveQualityOut').textContent = String(E.save.quality); setFill($('saveQuality')); });
  $('saveStrip').addEventListener('change', () => { E.save.strip = $('saveStrip').checked; store.set('edit.strip', E.save.strip); renderSaveForm(); });

  function openSave() {
    if (!E.hist || E.busy) return;
    commitText(true);
    E.returnFocus = document.activeElement;
    E.save.mode = 'copy';
    E.save.format = E.info.defaultFormat;
    $('saveForm').hidden = false; $('saveDone').hidden = true; $('saveError').hidden = true;
    $('saveGo').hidden = false; $('saveCancel').textContent = t('edit.cancel');
    renderSaveForm();
    modal.hidden = false;
    $('saveGo').focus();
  }
  function closeSave() {
    if (E.busy) return;
    modal.hidden = true;
    if (E.returnFocus && E.returnFocus.focus) E.returnFocus.focus();
  }
  $('editSave').addEventListener('click', openSave);
  $('saveCancel').addEventListener('click', closeSave);
  modal.addEventListener('pointerdown', (e) => { if (e.target === modal) closeSave(); });
  modal.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeSave(); return; }
    if (e.key !== 'Tab') return;
    const f = [...modal.querySelectorAll('button, input, [tabindex]')].filter((x) => !x.disabled && !x.hidden && x.offsetParent !== null && x.tabIndex >= 0);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  $('saveGo').addEventListener('click', async () => {
    if (E.busy) return;
    E.busy = true;
    $('saveGo').disabled = true; $('saveCancel').disabled = true; $('saveError').hidden = true;
    showLoader(t('edit.saving'));
    const file = E.file, state = E.state;
    let res;
    try {
      res = await api.invoke('edit:export', {
        file, state, format: E.save.format, quality: E.save.quality, strip: E.save.strip, mode: E.save.mode,
        labels: { title: t('edit.overwriteTitle'), message: t('edit.overwriteMessage'), yes: t('edit.overwriteYes'), no: t('edit.overwriteNo') },
      });
    } catch (err) { res = { ok: false, error: String(err && err.message || err) }; }
    E.busy = false; hideLoader();
    $('saveGo').disabled = false; $('saveCancel').disabled = false;
    if (res.cancelled) return;
    if (!res.ok) { $('saveError').textContent = t('edit.saveFailed', { err: res.error }); $('saveError').hidden = false; return; }
    E.lastResult = res;
    $('saveForm').hidden = true; $('saveDone').hidden = false; $('saveGo').hidden = true;
    $('saveCancel').textContent = t('edit.close');
    $('saveDoneText').textContent = t('edit.saved', { name: res.name });
    $('saveOpenResult').focus();
    toast(t('edit.saved', { name: res.name }));
    if (res.overwritten) await openFile(file, { force: true, keepTab: true }); // file asli sudah berubah: mulai ulang dari hasilnya
    else { E.savedState = state; syncControls(); }
  });
  $('saveOpenResult').addEventListener('click', () => { if (E.lastResult) { modal.hidden = true; B.views.viewer.open([E.lastResult.output]); } });
  $('saveReveal').addEventListener('click', () => { if (E.lastResult) api.invoke('shell:showItem', E.lastResult.output); });

  // ================= Keyboard global =================
  window.addEventListener('keydown', (e) => {
    if (B.current() !== 'edit') return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'o') { e.preventDefault(); pickAndOpen(); return; }
    if (!E.hist || !modal.hidden) return;
    const typing = e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLInputElement && /^(text|number)$/.test(e.target.type));
    if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); openSave(); return; }
    if (typing) return;
    if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    else if ((e.ctrlKey || e.metaKey) && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
  });

  // ================= Registrasi =================
  B.registerView('edit', {
    open: openPaths, onDrop: openPaths, dropText: 'drop.edit',
    onShow() { requestAnimationFrame(() => { layout(); render(); }); },
    onHide() { commitText(true); setCompare(false); },
  });
  B.edit = { open: (file) => openFile(file) };
  new ResizeObserver(() => { if (E.img) { layout(); render(); } }).observe(stage);

  buildRatios(); buildTools(); buildColors(); buildSaveControls();
  $('drawSizeOut').textContent = String(E.size); setFill(drawSize);
  setTab('crop');
  B.onLang(() => {
    buildRatios(); buildTools(); buildColors(); buildSaveControls(); updateHint();
    if (E.hist) { syncControls(); if (!modal.hidden) renderSaveForm(); }
  });
})();
