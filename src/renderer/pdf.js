'use strict';
// Halaman PDF: gabung, pisah, ambil/hapus/putar halaman, gambar<->PDF, kompres. Render PDF->gambar memakai pdf.js.
(() => {
  const B = window.Bingkai;
  const { api, $, t, h, fmtSize, toast, setIcon, store } = B;

  const TOOLS = {
    merge:    { icon: 'merge',    exts: ['pdf'], multi: true, min: 2, reorder: true },
    split:    { icon: 'scissors', exts: ['pdf'], each: true },
    extract:  { icon: 'layers',   exts: ['pdf'], each: true },
    delete:   { icon: 'trash',    exts: ['pdf'], each: true },
    rotate:   { icon: 'rotateR',  exts: ['pdf'], each: true },
    images:   { icon: 'image',    exts: null,    multi: true, min: 1, reorder: true },
    toimg:    { icon: 'download', exts: ['pdf'], each: true, render: true },
    compress: { icon: 'zap',      exts: ['pdf'], each: true },
  };
  const ORDER = Object.keys(TOOLS);
  let tool = store.get('pdf.tool', 'merge');
  const files = [];
  const o = store.get('pdf.opts', {}) || {};
  Object.assign(o, { splitMode: 'each', ranges: '', angle: 90, pageSize: 'fit', margin: 0, imgFormat: 'jpg', dpi: 150, imgQ: 85, level: 'balanced', ...o });
  const persist = () => store.set('pdf.opts', o);
  let outCtl, running = false, engines = {};

  function exts() { return TOOLS[tool].exts || B.info.imageIn; }

  // ---------- Tool picker ----------
  function renderTools() {
    const g = $('pdfTools');
    g.textContent = '';
    ORDER.forEach((k) => {
      const b = h('button', { class: 'tool', type: 'button', role: 'radio', 'aria-checked': String(k === tool) },
        h('span', { html: '' }), h('span', { class: 'n', text: t(`pdf.${k}`) }), h('span', { class: 'd', text: t(`pdf.${k}Desc`) }));
      setIcon(b.firstElementChild, TOOLS[k].icon);
      b.addEventListener('click', () => selectTool(k));
      g.appendChild(b);
    });
  }
  function selectTool(k) {
    tool = k; store.set('pdf.tool', k);
    files.length = 0; $('pdfList').textContent = '';
    renderTools(); renderOptions(); renderList();
    $('pdfResult').hidden = true;
  }

  // ---------- Opsi per tool ----------
  function field(labelKey, control) { return h('div', {}, h('label', { class: 'field-label', text: t(labelKey) }), control); }
  function select(values, current, onChange, labels) {
    const s = h('select', {}, values.map((v) => h('option', { value: v, text: labels ? labels[v] : v })));
    s.value = String(current);
    s.addEventListener('change', () => { onChange(s.value); persist(); });
    return s;
  }
  function textInput(key, ph) {
    const i = h('input', { type: 'text', spellcheck: 'false', placeholder: ph });
    i.value = o[key] || '';
    i.addEventListener('input', () => { o[key] = i.value; persist(); });
    return i;
  }
  function renderOptions() {
    $('pdfToolTitle').textContent = t(`pdf.${tool}`);
    $('pdfToolDesc').textContent = t(`pdf.${tool}Desc`);
    const box = $('pdfOptions');
    box.textContent = '';
    const add = (...n) => n.forEach((x) => box.appendChild(x));
    switch (tool) {
      case 'split': {
        const seg = h('div', { class: 'chips' });
        B.chips(seg, ['each', 'ranges'], o.splitMode, (v) => { o.splitMode = v; persist(); renderOptions(); }, (v) => t(v === 'each' ? 'pdf.eachPage' : 'pdf.byRange'));
        add(field('pdf.mode', seg));
        if (o.splitMode === 'ranges') add(field('pdf.rangesSplit', textInput('ranges', '1-3;4-6;7-')));
        break;
      }
      case 'extract': case 'delete': add(field('pdf.rangesPages', textInput('ranges', '1-3,5'))); break;
      case 'rotate':
        add(field('pdf.rangesRotate', textInput('ranges', '1-3,5')),
          field('pdf.angle', select(['90', '180', '270'], o.angle, (v) => { o.angle = +v; }, { 90: '90° ↻', 180: '180°', 270: '270° ↺' })));
        break;
      case 'images':
        add(field('pdf.pageSize', select(['fit', 'a4', 'letter'], o.pageSize, (v) => { o.pageSize = v; }, { fit: t('pdf.fit'), a4: 'A4', letter: 'Letter' })),
          field('pdf.margin', select(['0', '10', '20', '36'], o.margin, (v) => { o.margin = +v; })),
          field('common.quality', select(['100', '90', '85', '70', '55'], o.imgQ, (v) => { o.imgQ = +v; })));
        break;
      case 'toimg':
        add(field('pdf.format', select(['jpg', 'png'], o.imgFormat, (v) => { o.imgFormat = v; })),
          field('pdf.dpi', select(['72', '100', '150', '200', '300'], o.dpi, (v) => { o.dpi = +v; })),
          field('common.quality', select(['100', '90', '85', '70'], o.imgQ, (v) => { o.imgQ = +v; })));
        break;
      case 'compress':
        add(field('pdf.level', select(['high', 'balanced', 'small'], o.level, (v) => { o.level = v; }, { high: t('pdf.lHigh'), balanced: t('pdf.lBalanced'), small: t('pdf.lSmall') })),
          h('p', { class: 'hint-line', text: t('pdf.compressNote') }));
        if (engines.ghostscript) {
          const cb = h('input', { type: 'checkbox' });
          cb.checked = !!o.ghostscript;
          cb.addEventListener('change', () => { o.ghostscript = cb.checked; persist(); });
          add(h('label', { class: 'check' }, cb, h('span', { text: t('pdf.gs') })), h('p', { class: 'hint-line', text: t('pdf.gsHint') }));
        }
        break;
      default: break;
    }
  }

  // ---------- Daftar file ----------
  async function addPaths(paths) {
    const found = await api.invoke('paths:expand', paths, exts());
    let n = 0;
    for (const f of found) {
      if (files.some((x) => x.path === f.path)) continue;
      if (!TOOLS[tool].multi && TOOLS[tool].each !== true && files.length) break;
      const it = { ...f, row: B.row({ icon: f.ext === 'pdf' ? 'file' : 'image', title: f.name, tip: f.path }) };
      files.push(it); $('pdfList').appendChild(it.row.el); n++;
      if (f.ext === 'pdf') api.invoke('pdf:info', f.path).then((r) => { it.pages = r.pages; it.err = r.error; renderList(); });
      else B.thumbFor(f.path, it.row);
    }
    if (!n && !found.length) toast(t('toast.noMedia'));
    renderList();
  }
  function move(it, d) {
    const i = files.indexOf(it), j = i + d;
    if (j < 0 || j >= files.length) return;
    files.splice(i, 1); files.splice(j, 0, it);
    files.forEach((f) => $('pdfList').appendChild(f.row.el));
    renderList();
  }
  function renderList() {
    const has = files.length > 0;
    $('pdfList').hidden = !has; $('pdfEmpty').hidden = has;
    $('pdfEmptyDesc').textContent = t(TOOLS[tool].exts ? 'pdf.emptyDescPdf' : 'pdf.emptyDescImg');
    files.forEach((f, i) => {
      const meta = [fmtSize(f.size)];
      if (f.pages) meta.push(`· ${t('pdf.pages', { n: f.pages })}`);
      const actions = [];
      if (TOOLS[tool].reorder) {
        actions.push({ icon: 'chevUp', tip: t('pdf.moveUp'), onClick: () => move(f, -1) }, { icon: 'chevDown', tip: t('pdf.moveDown'), onClick: () => move(f, 1) });
      }
      actions.push({ icon: 'x', tip: t('common.remove'), onClick: () => { files.splice(files.indexOf(f), 1); f.row.el.remove(); renderList(); } });
      f.row.set({ meta, status: f.err ? 'error' : f.state || 'waiting', label: f.err ? t('status.error') : f.state ? undefined : '', error: f.err, actions, percent: f.percent || 0 });
    });
    const min = TOOLS[tool].min || 1;
    $('btnPdfRun').disabled = running || files.length < 1;
    $('btnPdfClear').disabled = running || !has;
    void min;
  }

  // ---------- Render PDF -> gambar dengan pdf.js ----------
  let pdfjsPromise = null;
  function loadPdfjs() {
    if (!pdfjsPromise) {
      pdfjsPromise = import('./vendor/pdf.min.mjs').then((m) => {
        m.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', document.baseURI).href;
        return m;
      });
    }
    return pdfjsPromise;
  }
  const vendor = (p) => new URL(`./vendor/${p}`, document.baseURI).href;

  async function renderToImages(f, outDir, onPage) {
    const pdfjs = await loadPdfjs();
    const bytes = await api.invoke('pdf:read', f.path);
    const task = pdfjs.getDocument({
      data: new Uint8Array(bytes), cMapUrl: vendor('cmaps/'), cMapPacked: true,
      standardFontDataUrl: vendor('standard_fonts/'), wasmUrl: vendor('wasm/'), iccUrl: vendor('iccs/'),
    });
    const doc = await task.promise;
    const sep = outDir.includes('\\') ? '\\' : '/';
    const folder = `${outDir}${sep}${f.name.replace(/\.pdf$/i, '')}_gambar`;
    const outputs = [];
    const pad = String(doc.numPages).length;
    for (let i = 1; i <= doc.numPages; i++) {
      onPage(i, doc.numPages);
      const page = await doc.getPage(i);
      let scale = o.dpi / 72;
      const base = page.getViewport({ scale: 1 });
      scale = Math.min(scale, 16000 / Math.max(base.width, base.height));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp, canvas, background: '#ffffff' }).promise;
      const blob = await new Promise((res) => canvas.toBlob(res, o.imgFormat === 'png' ? 'image/png' : 'image/jpeg', o.imgQ / 100));
      const out = await api.invoke('pdf:saveImage', { dir: folder, name: `${String(i).padStart(pad, '0')}.${o.imgFormat}`, bytes: new Uint8Array(await blob.arrayBuffer()) });
      outputs.push(out);
      canvas.width = canvas.height = 0;
      page.cleanup();
    }
    await task.destroy();
    return { outputs, folder };
  }

  // ---------- Jalankan ----------
  function showResult(lines, folder) {
    const box = $('pdfResult');
    box.textContent = '';
    lines.forEach((l) => box.appendChild(h('span', { text: l })));
    if (folder) box.appendChild(h('button', { class: 'link', type: 'button', text: t('pdf.openFolder'), onclick: () => api.invoke('shell:openPath', folder) }));
    box.hidden = false;
  }
  const dirOf = (p) => p.replace(/[\\/][^\\/]*$/, '');

  async function run() {
    const spec = TOOLS[tool];
    if (!files.length) { toast(t('pdf.needFiles')); return; }
    if (spec.min && files.length < spec.min) { toast(t('pdf.needTwo')); return; }
    running = true; $('btnPdfRun').disabled = true; $('pdfResult').hidden = true;
    const lines = [];
    let lastFolder = null;
    try {
      const units = spec.multi ? [files] : files.map((f) => [f]);
      for (const unit of units) {
        unit.forEach((f) => { f.state = 'working'; f.percent = 0; });
        renderList();
        const outDir = outCtl.get() || dirOf(unit[0].path);
        let res;
        if (spec.render) {
          try {
            const r = await renderToImages(unit[0], outDir, (i, n) => { unit[0].row.set({ status: 'working', label: t('pdf.rendering', { i, n }), percent: (i / n) * 100, meta: [fmtSize(unit[0].size)] }); });
            res = { ok: true, outputs: r.outputs, folder: r.folder };
          } catch (e) { res = { ok: false, error: String(e.message || e) }; }
        } else {
          res = await api.invoke('pdf:run', { tool, files: unit.map((f) => f.path), outDir: outCtl.get(), options: { ...o, mode: o.splitMode, quality: o.imgQ, margin: o.margin } });
        }
        unit.forEach((f) => { f.state = res.ok ? 'done' : 'error'; f.err = res.ok ? '' : res.error; });
        if (res.ok) {
          const outs = res.outputs || [];
          lastFolder = res.folder || (outs[0] ? dirOf(outs[0]) : null);
          if (tool === 'compress') lines.push(`${unit[0].name}: ${fmtSize(res.sizeIn)} → ${fmtSize(res.sizeOut)} (${Math.max(0, Math.round((1 - res.sizeOut / res.sizeIn) * 100))}%)`);
          if (tool === 'compress' && res.stats && !res.skipped) lines.push(t('pdf.stats', { img: res.images, streams: res.stats.streams, removed: res.stats.removed + res.stats.deduped }));
          else lines.push(t('pdf.resultFiles', { n: outs.length }) + (outs.length === 1 ? `: ${outs[0].split(/[\\/]/).pop()}` : ''));
        } else lines.push(`${unit[0].name}: ${res.error}`);
        renderList();
      }
    } finally {
      running = false; renderList();
    }
    showResult(lines, lastFolder);
  }

  B.onInit(() => {
    api.invoke('pdf:engines').then((e) => { engines = e || {}; if (tool === 'compress') renderOptions(); }).catch(() => {});
    outCtl = B.outDirControl('pdf', 'pdf.outDir');
    const pick = async () => {
      const ps = await api.invoke('dialog:openFiles', { multi: true, filter: TOOLS[tool].exts ? 'pdf' : 'photos' });
      if (ps.length) addPaths(ps);
    };
    $('btnPdfAdd').addEventListener('click', pick); $('btnPdfAdd2').addEventListener('click', pick);
    $('btnPdfClear').addEventListener('click', () => { files.length = 0; $('pdfList').textContent = ''; renderList(); $('pdfResult').hidden = true; });
    $('btnPdfRun').addEventListener('click', run);
    renderTools(); renderOptions(); renderList();
  });
  B.onLang(() => { renderTools(); renderOptions(); renderList(); });
  B.registerView('pdf', { onDrop: addPaths, dropText: 'drop.convert' });
})();
