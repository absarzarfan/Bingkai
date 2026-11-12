'use strict';
// Halaman Optimasi: foto (JPEG perceptual) dan video, preset, ringkasan hemat, ekspor CSV, bandingkan.
(() => {
  const B = window.Bingkai;
  const { api, $, t, h, fmtSize, setFill, toast, store, setIcon } = B;
  const items = [];
  let presets = [];
  let running = false, stop = false, seq = 0;
  let outCtl = null;
  const inflight = new Set();

  const ctl = {
    level: 'best', rsMode: 'none', rsValue: 0, meta: 'keep', prog: 'auto', skip: true, suffix: '_mini',
    codec: 'h265', vq: 'balanced', vh: 0, preset: 'builtin-backup',
  };
  const saved = store.get('opt.ctl', null);
  if (saved) Object.assign(ctl, saved);
  const persist = () => store.set('opt.ctl', ctl);

  const readPreset = () => ({
    photo: {
      level: ctl.level, resize: { mode: ctl.rsMode, value: +ctl.rsValue || 0 },
      metadata: ctl.meta, progressive: ctl.prog, skipCompressed: ctl.skip,
    },
    video: { codec: ctl.codec, quality: ctl.vq, height: +ctl.vh || 0 },
    suffix: ctl.suffix,
  });

  function writeControls() {
    levelChips.sync(ctl.level);
    $('optRsMode').value = ctl.rsMode; $('optRsValue').value = ctl.rsValue || '';
    $('optRsValue').disabled = ctl.rsMode === 'none';
    $('optMeta').value = ctl.meta; $('optProg').value = ctl.prog; $('optSkip').checked = ctl.skip;
    $('optSuffix').value = ctl.suffix; $('optVidCodec').value = ctl.codec; $('optVidQuality').value = ctl.vq; $('optVidHeight').value = String(ctl.vh || 0);
    $('optPreset').value = ctl.preset;
    $('optLevelDesc').textContent = t(`opt.${ctl.level}Desc`);
    const p = presets.find((x) => x.id === ctl.preset);
    $('btnPresetDel').disabled = !p || !!p.builtin;
    renderAll();
  }

  function applyPreset(p) {
    ctl.preset = p.id;
    ctl.level = p.photo.level; ctl.rsMode = p.photo.resize.mode; ctl.rsValue = p.photo.resize.value;
    ctl.meta = p.photo.metadata; ctl.prog = p.photo.progressive; ctl.skip = !!p.photo.skipCompressed;
    ctl.codec = p.video.codec; ctl.vq = p.video.quality; ctl.vh = p.video.height; ctl.suffix = p.suffix ?? '_mini';
    persist(); writeControls();
  }

  async function loadPresets(selectId) {
    presets = await api.invoke('presets:list');
    const sel = $('optPreset');
    sel.textContent = '';
    presets.forEach((p) => sel.appendChild(h('option', { value: p.id, text: p.name })));
    if (selectId) ctl.preset = selectId;
    if (!presets.some((p) => p.id === ctl.preset)) ctl.preset = presets[0].id;
    sel.value = ctl.preset;
  }

  // Dialog kecil untuk meminta nama (prompt() tidak tersedia di Electron).
  function askName(title) {
    return new Promise((resolve) => {
      const input = h('input', { type: 'text', maxlength: '40', spellcheck: 'false', 'data-i18n-ph': 'opt.presetName' });
      input.placeholder = t('opt.presetName');
      const ok = h('button', { class: 'btn btn-primary', type: 'button', text: 'OK' });
      const cancel = h('button', { class: 'btn btn-secondary', type: 'button', text: t('opt.close') });
      const box = h('div', { class: 'modal-box' }, h('h2', { text: title }), input, h('div', { class: 'modal-actions' }, cancel, ok));
      const wrap = h('div', { class: 'modal' }, box);
      const done = (v) => { wrap.remove(); resolve(v); };
      ok.addEventListener('click', () => done(input.value.trim() || null));
      cancel.addEventListener('click', () => done(null));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(input.value.trim() || null); if (e.key === 'Escape') done(null); });
      document.body.appendChild(wrap);
      input.focus();
    });
  }

  // ---------- Daftar ----------
  const kindIcon = (k) => (k === 'image' ? 'image' : 'film');
  function addFiles(files) {
    let n = 0;
    for (const f of files) {
      if (!f.kind || items.some((x) => x.path === f.path && x.status !== 'done')) continue;
      const it = { id: `opt${++seq}`, path: f.path, name: f.name, ext: f.ext, kind: f.kind, size: f.size, status: 'waiting', percent: 0 };
      it.row = B.row({ icon: kindIcon(f.kind), title: f.name, tip: f.path });
      it.row.el.addEventListener('click', () => openCompare(it));
      items.push(it); $('optQueue').appendChild(it.row.el); B.thumbFor(f.path, it.row);
      n++;
    }
    if (n) renderAll();
    return n;
  }

  function metaFor(it) {
    const bits = [h('b', { text: it.ext.toUpperCase() }), '→', h('span', { class: 'to', text: it.kind === 'image' ? 'JPG' : 'MP4' })];
    if (it.status === 'done' || it.status === 'skipped') {
      bits.push(`· ${fmtSize(it.size)} → ${fmtSize(it.sizeOut)}`);
      if (it.status === 'done') bits.push(h('span', { class: 'good', text: t('opt.saved', { pct: it.saving }) + (it.res && it.res.quality ? ` · Q${it.res.quality}` : '') }));
    } else bits.push(`· ${fmtSize(it.size)}`);
    return bits;
  }

  function render(it) {
    const clickable = it.status === 'done' && it.kind === 'image' && it.output && it.output !== it.path;
    it.row.el.classList.toggle('is-click', clickable);
    const actions = [];
    if (it.status === 'working') actions.push({ icon: 'x', tip: t('common.stop'), onClick: (e) => { e.stopPropagation(); api.invoke('optimize:cancel', it.id); } });
    else if (it.status === 'done' || it.status === 'skipped') {
      actions.push({ icon: 'folder', tip: t('common.show'), onClick: (e) => { e.stopPropagation(); api.invoke('shell:showItem', it.output); } });
      actions.push({ icon: 'x', tip: t('common.remove'), onClick: (e) => { e.stopPropagation(); remove(it); } });
    } else if (!running) actions.push({ icon: 'x', tip: t('common.remove'), onClick: (e) => { e.stopPropagation(); remove(it); } });
    const label = it.status === 'working' ? `${t('status.working')} ${Math.round(it.percent)}%` : it.status === 'skipped' ? t('opt.skipReason', { reason: it.reason }) : undefined;
    it.row.set({ meta: metaFor(it), status: it.status === 'skipped' ? 'skipped' : it.status, percent: it.percent, error: it.error, label, actions });
  }

  function remove(it) { items.splice(items.indexOf(it), 1); it.row.el.remove(); renderAll(); }
  const pending = () => items.filter((i) => i.status === 'waiting' || i.status === 'error' || i.status === 'cancelled');

  function renderAll() {
    items.forEach(render);
    const has = items.length > 0;
    $('optQueue').hidden = !has; $('optEmpty').hidden = has; $('optSummary').hidden = !has;
    $('optImgCount').textContent = items.filter((i) => i.kind === 'image').length;
    $('optVidCount').textContent = items.filter((i) => i.kind === 'video').length;
    const p = pending().length;
    $('optBadge').hidden = !p; $('optBadge').textContent = p;
    const btn = $('btnOptRun');
    btn.classList.toggle('is-stop', running);
    btn.disabled = !running && !p;
    setIcon(btn.firstElementChild, running ? 'x' : 'play');
    $('btnOptRunText').textContent = running ? t('common.stop') : p ? t('opt.run', { n: p }) : t('opt.runNone');
    $('btnOptClear').disabled = running || !has;
    const done = items.filter((i) => i.status === 'done' || i.status === 'skipped');
    $('btnOptCsv').disabled = !done.length;
    const before = done.reduce((s, i) => s + i.size, 0), after = done.reduce((s, i) => s + i.sizeOut, 0);
    $('sumFiles').textContent = String(items.length);
    $('sumBefore').textContent = fmtSize(before);
    $('sumAfter').textContent = done.length ? fmtSize(after) : '-';
    $('sumSaved').textContent = before ? `${Math.max(0, Math.round((1 - after / before) * 100))}%` : '-';
  }

  function overall(list) {
    const doneN = list.filter((b) => !['waiting', 'working'].includes(b.status)).length;
    const cur = list.filter((b) => b.status === 'working');
    const frac = cur.reduce((s, b) => s + (b.percent || 0) / 100, 0);
    $('optOverallBar').style.width = `${((doneN + frac) / list.length) * 100}%`;
    $('optOverallText').textContent = t('opt.progress', { done: doneN, total: list.length });
  }

  async function runOne(it, preset, batch) {
    it.status = 'working'; it.percent = 0; it.error = ''; inflight.add(it);
    render(it);
    const res = await api.invoke('optimize:start', { id: it.id, input: it.path, preset, outDir: outCtl.get() });
    inflight.delete(it);
    if (res.ok) {
      it.res = res; it.output = res.output; it.sizeOut = res.sizeOut; it.saving = res.saving || 0; it.reason = res.reason;
      it.status = res.skipped ? 'skipped' : 'done'; it.percent = 100;
    } else if (res.cancelled) it.status = 'cancelled';
    else { it.status = 'error'; it.error = res.error; }
    render(it); renderAll(); overall(batch);
  }

  async function run() {
    if (running) { stop = true; [...inflight].forEach((i) => api.invoke('optimize:cancel', i.id)); return; }
    const batch = pending();
    if (!batch.length) return;
    running = true; stop = false;
    batch.forEach((b) => { b.status = 'waiting'; b.percent = 0; b.error = ''; });
    $('optOverall').hidden = false; renderAll(); overall(batch);
    const preset = readPreset();
    const photos = batch.filter((b) => b.kind === 'image'), videos = batch.filter((b) => b.kind === 'video');
    // Foto diproses paralel (worker pool), video satu per satu karena FFmpeg sudah memakai banyak core.
    const queue = [...photos];
    const lanes = Array.from({ length: 3 }, async () => { while (queue.length && !stop) await runOne(queue.shift(), preset, batch); });
    await Promise.all(lanes);
    for (const v of videos) { if (stop) break; await runOne(v, preset, batch); }
    running = false;
    renderAll();
    setTimeout(() => { if (!running) $('optOverall').hidden = true; }, 2500);
    const ok = batch.filter((b) => b.status === 'done' || b.status === 'skipped');
    if (ok.length) {
      const before = ok.reduce((s, i) => s + i.size, 0), after = ok.reduce((s, i) => s + i.sizeOut, 0);
      toast(t('opt.finished', { ok: ok.length, pct: Math.max(0, Math.round((1 - after / before) * 100)), before: fmtSize(before), after: fmtSize(after) }));
    }
  }
  B.api.on('optimize:progress', ({ id, percent }) => {
    const it = items.find((i) => i.id === id);
    if (!it || it.status !== 'working') return;
    it.percent = percent; render(it);
  });

  // ---------- CSV (kolom mengikuti log CSV JPEGmini: filein, fileout, sizein, sizeout, err) ----------
  async function exportCsv() {
    const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const rows = ['filein,fileout,sizein,sizeout,ratio,saving_percent,status,err'];
    for (const i of items.filter((x) => x.status === 'done' || x.status === 'skipped' || x.status === 'error')) {
      rows.push([q(i.path), q(i.output || ''), i.size, i.sizeOut ?? '', i.sizeOut ? (i.size / i.sizeOut).toFixed(2) : '', i.saving ?? '', i.status, q(i.error || '')].join(','));
    }
    const p = await api.invoke('dialog:saveCsv', { name: 'laporan-bingkai.csv', text: rows.join('\r\n') });
    if (p) toast(p);
  }

  // ---------- Bandingkan sebelum / sesudah ----------
  async function openCompare(it) {
    if (it.status !== 'done' || it.kind !== 'image' || !it.output || it.output === it.path) return;
    const [a, b] = await Promise.all([api.invoke('viewer:prepare', it.path), api.invoke('viewer:prepare', it.output)]);
    $('cmpBefore').src = a.url; $('cmpAfter').src = b.url;
    $('cmpTitle').textContent = it.name;
    $('cmpInfo').textContent = `${fmtSize(it.size)} → ${fmtSize(it.sizeOut)} (${t('opt.saved', { pct: it.saving })})`;
    $('cmpRange').value = 50; setCmp(50);
    $('cmpOverlay').hidden = false;
  }
  function setCmp(v) { $('cmpClip').style.clipPath = `inset(0 ${100 - v}% 0 0)`; $('cmpHandle').style.left = `${v}%`; }
  $('cmpRange').addEventListener('input', () => setCmp(+$('cmpRange').value));
  $('cmpClose').addEventListener('click', () => { $('cmpOverlay').hidden = true; });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('cmpOverlay').hidden) $('cmpOverlay').hidden = true; });

  // ---------- Pengikatan ----------
  let levelChips;
  const bind = (id, key, num) => $(id).addEventListener('change', () => { ctl[key] = num ? +$(id).value : $(id).value; persist(); if (key === 'rsMode') $('optRsValue').disabled = ctl.rsMode === 'none'; });
  B.onInit(async () => {
    levelChips = B.chips($('optLevel'), B.info.levels, ctl.level, (v) => { ctl.level = v; $('optLevelDesc').textContent = t(`opt.${v}Desc`); persist(); }, (v) => t(`opt.${v}`));
    outCtl = B.outDirControl('opt', 'opt.outDir');
    await loadPresets();
    bind('optRsMode', 'rsMode'); bind('optMeta', 'meta'); bind('optProg', 'prog'); bind('optVidCodec', 'codec'); bind('optVidQuality', 'vq'); bind('optVidHeight', 'vh', true);
    $('optRsValue').addEventListener('change', () => { ctl.rsValue = +$('optRsValue').value || 0; persist(); });
    $('optSkip').addEventListener('change', () => { ctl.skip = $('optSkip').checked; persist(); });
    $('optSuffix').addEventListener('change', () => { ctl.suffix = $('optSuffix').value.replace(/[\\/:*?"<>|]/g, ''); $('optSuffix').value = ctl.suffix; persist(); });
    $('optPreset').addEventListener('change', () => applyPreset(presets.find((p) => p.id === $('optPreset').value)));
    $('btnPresetSave').addEventListener('click', async () => {
      const name = await askName(t('opt.savePreset'));
      if (!name) return;
      const p = await api.invoke('presets:save', { name, ...readPreset() });
      await loadPresets(p.id); ctl.preset = p.id; persist(); writeControls();
    });
    $('btnPresetDel').addEventListener('click', async () => {
      const p = presets.find((x) => x.id === ctl.preset);
      if (!p || p.builtin) return;
      await api.invoke('presets:delete', p.id); await loadPresets(presets[0].id); applyPreset(presets[0]);
    });
    const pick = async () => { const ps = await api.invoke('dialog:openFiles', { multi: true, filter: 'media' }); if (ps.length) addFiles(await api.invoke('paths:expand', ps)); };
    $('btnOptAdd').addEventListener('click', pick); $('btnOptAdd2').addEventListener('click', pick);
    $('btnOptClear').addEventListener('click', () => { items.length = 0; $('optQueue').textContent = ''; renderAll(); });
    $('btnOptRun').addEventListener('click', run);
    $('btnOptCsv').addEventListener('click', exportCsv);
    writeControls();
  });
  B.onLang(() => { if ($('optLevelDesc')) { $('optLevelDesc').textContent = t(`opt.${ctl.level}Desc`); levelChips && B.info && B.chips && relabel(); } renderAll(); });
  function relabel() { document.querySelectorAll('#optLevel .chip-btn').forEach((b) => { b.textContent = t(`opt.${b.dataset.value}`); }); }

  B.registerView('optimize', {
    onDrop: async (paths) => { const f = await api.invoke('paths:expand', paths); if (!f.length) toast(t('toast.noMedia')); else { const n = addFiles(f); if (n) toast(t('toast.added', { n })); } },
    dropText: 'drop.convert',
  });
  B.optimize = { add: (files) => addFiles(files) };
})();
