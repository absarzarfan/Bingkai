'use strict';
// Halaman Arsip: kompres / ekstrak LZ4 (.lz4, .tar.lz4).
(() => {
  const B = window.Bingkai;
  const { api, $, t, h, fmtSize, toast, setIcon, store } = B;
  const BLOCKS = { 4: '64 KB', 5: '256 KB', 6: '1 MB', 7: '4 MB' };
  let mode = store.get('arc.mode', 'compress');
  const st = { level: store.get('arc.level', 1), block: store.get('arc.block', 7), checksum: store.get('arc.checksum', true) };
  const entries = [];
  let running = false, current = null, seq = 0, outCtl, modeChips;

  const label = (v) => t(v === 'compress' ? 'arc.compress' : 'arc.extract');

  function add(list) {
    for (const f of list) {
      if (entries.some((e) => e.path === f.path)) continue;
      if (mode === 'extract' && !/\.lz4$/i.test(f.name)) continue;
      const e = { id: `arc${++seq}`, ...f, status: 'waiting', percent: 0 };
      e.row = B.row({ icon: f.isDir ? 'folder' : 'archive', title: f.name, tip: f.path });
      entries.push(e); $('arcList').appendChild(e.row.el);
    }
    render();
  }

  function render() {
    const has = entries.length > 0;
    $('arcList').hidden = !has; $('arcEmpty').hidden = has;
    $('arcEmptyDesc').textContent = t(mode === 'compress' ? 'arc.emptyDescC' : 'arc.emptyDescX');
    $('arcCompressOpts').hidden = mode !== 'compress';
    $('btnArcAddFolder').hidden = mode !== 'compress';
    entries.forEach((e) => {
      const meta = [e.isDir ? '📁' : fmtSize(e.size)].filter(Boolean);
      if (e.isDir) meta.splice(0, 1, t('arc.addFolder'));
      if (e.result) {
        const r = e.result;
        if (mode === 'compress') meta.push(`→ ${r.output.split(/[\\/]/).pop()} · ${fmtSize(r.sizeIn)} → ${fmtSize(r.sizeOut)} · ${t('arc.ratio', { r: `${r.ratio.toFixed(2)}x` })} · ${t('arc.speed', { mbps: r.mbps.toFixed(0) })}`);
        else meta.push(`· ${fmtSize(r.bytes)} · ${t('arc.speed', { mbps: r.mbps.toFixed(0) })} · ${t('arc.extracted', { p: r.output })}`);
      }
      const actions = [];
      if (e.status === 'working') actions.push({ icon: 'x', tip: t('common.stop'), onClick: () => api.invoke('archive:cancel', e.id) });
      else if (e.status === 'done' && e.result) actions.push({ icon: 'folder', tip: t('common.show'), onClick: () => api.invoke('shell:showItem', e.result.output) });
      if (e.status !== 'working' && !running) actions.push({ icon: 'trash', tip: t('common.remove'), onClick: () => { entries.splice(entries.indexOf(e), 1); e.row.el.remove(); render(); } });
      const lab = e.status === 'working' ? `${t('status.working')} ${Math.round(e.percent)}%` : undefined;
      e.row.set({ meta, status: e.status, percent: e.percent, error: e.error, label: lab, actions });
    });
    const pend = entries.filter((e) => e.status !== 'done').length;
    const btn = $('btnArcRun');
    btn.disabled = !running && !pend;
    btn.classList.toggle('is-stop', running);
    setIcon(btn.firstElementChild, running ? 'x' : 'play');
    $('btnArcRunText').textContent = running ? t('common.stop') : t('arc.run');
    $('btnArcClear').disabled = running || !has;
  }

  async function run() {
    if (running) { if (current) api.invoke('archive:cancel', current.id); running = 'stopping'; return; }
    const todo = entries.filter((e) => e.status !== 'done');
    if (!todo.length) return;
    running = true;
    const opts = { level: +st.level, blockSizeId: +st.block, checksum: st.checksum };
    // Compress: file tunggal -> .lz4 masing-masing; folder -> .tar.lz4 masing-masing. Beberapa file terpisah juga dikemas satu per satu.
    $('arcOverall').hidden = false;
    let done = 0;
    for (const e of todo) {
      if (running === 'stopping') break;
      current = e; e.status = 'working'; e.percent = 0; e.error = ''; e.result = null; render();
      const res = await api.invoke('archive:run', { id: e.id, mode, paths: [e.path], outDir: outCtl.get(), options: opts });
      if (res.ok) { e.status = 'done'; e.percent = 100; e.result = res; }
      else if (res.cancelled) e.status = 'cancelled';
      else { e.status = 'error'; e.error = res.error; }
      done++;
      $('arcOverallBar').style.width = `${(done / todo.length) * 100}%`;
      $('arcOverallText').textContent = t('opt.progress', { done, total: todo.length });
      render();
    }
    running = false; current = null; render();
    setTimeout(() => { if (!running) $('arcOverall').hidden = true; }, 2500);
  }
  api.on('archive:progress', ({ id, percent }) => {
    const e = entries.find((x) => x.id === id);
    if (e && e.status === 'working') { e.percent = percent; render(); }
  });

  function setMode(m) {
    mode = m; store.set('arc.mode', m);
    entries.length = 0; $('arcList').textContent = '';
    render();
  }

  B.onInit(() => {
    modeChips = B.chips($('arcMode'), ['compress', 'extract'], mode, setMode, label);
    B.chips($('arcLevel'), ['1', '9', '12'], String(st.level), (v) => { st.level = +v; store.set('arc.level', st.level); }, (v) => t(`arc.lvl${v}`));
    B.chips($('arcBlock'), ['4', '5', '6', '7'], String(st.block), (v) => { st.block = +v; store.set('arc.block', st.block); }, (v) => BLOCKS[v]);
    $('arcChecksum').checked = st.checksum;
    $('arcChecksum').addEventListener('change', () => { st.checksum = $('arcChecksum').checked; store.set('arc.checksum', st.checksum); });
    outCtl = B.outDirControl('arc', 'arc.outDir');
    const pickFiles = async () => {
      const ps = await api.invoke('dialog:openFiles', { multi: true, filter: mode === 'extract' ? 'lz4' : 'any' });
      if (ps.length) add(await api.invoke('paths:stat', ps));
    };
    const pickFolder = async () => { const d = await api.invoke('dialog:pickFolder'); if (d) add(await api.invoke('paths:stat', [d])); };
    $('btnArcAdd').addEventListener('click', pickFiles); $('btnArcAdd2').addEventListener('click', pickFiles);
    $('btnArcAddFolder').addEventListener('click', pickFolder);
    $('btnArcClear').addEventListener('click', () => { entries.length = 0; $('arcList').textContent = ''; render(); });
    $('btnArcRun').addEventListener('click', run);
    render();
  });
  B.onLang(() => {
    document.querySelectorAll('#arcMode .chip-btn').forEach((b) => { b.textContent = label(b.dataset.value); });
    document.querySelectorAll('#arcLevel .chip-btn').forEach((b) => { b.textContent = t(`arc.lvl${b.dataset.value}`); });
    render();
  });
  B.registerView('archive', {
    onDrop: async (paths) => { const s = await api.invoke('paths:stat', paths); add(s); },
    dropText: 'drop.convert',
  });
  void h; void toast;
})();
