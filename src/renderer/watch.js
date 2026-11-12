'use strict';
// Halaman Otomasi: aturan watch folder + log aktivitas.
(() => {
  const B = window.Bingkai;
  const { api, $, t, h, fmtSize, toast, setIcon } = B;
  let rules = [];
  let presets = [];
  const log = [];

  async function load() {
    [rules, presets] = await Promise.all([api.invoke('watch:list'), api.invoke('presets:list')]);
    render();
  }

  function render() {
    $('watchEmpty').hidden = rules.length > 0;
    const box = $('watchRules');
    box.textContent = '';
    rules.forEach((r) => box.appendChild(card(r)));
    $('watchDot').hidden = !rules.some((r) => r.enabled && r.running);
    $('watchLogEmpty').hidden = log.length > 0;
  }

  function check(labelKey, value, onChange) {
    const i = h('input', { type: 'checkbox' });
    i.checked = !!value;
    i.addEventListener('change', () => onChange(i.checked));
    return h('label', { class: 'check' }, i, h('span', { text: t(labelKey) }));
  }

  async function save(r, patch) {
    const updated = await api.invoke('watch:save', { ...r, ...patch });
    rules = rules.map((x) => (x.id === updated.id ? updated : x));
    render();
  }

  function card(r) {
    const sel = h('select', {}, presets.map((p) => h('option', { value: p.id, text: p.name })));
    sel.value = presets.some((p) => p.id === r.presetId) ? r.presetId : presets[0].id;
    sel.addEventListener('change', () => save(r, { presetId: sel.value }));
    const sw = h('label', { class: 'switch', title: r.enabled ? t('watch.on') : t('watch.off') }, h('input', { type: 'checkbox', 'aria-label': t('watch.on') }), h('i'));
    sw.firstElementChild.checked = !!r.enabled;
    sw.firstElementChild.addEventListener('change', (e) => save(r, { enabled: e.target.checked }));
    const del = h('button', { class: 'icon-btn', type: 'button', title: t('watch.remove'), 'aria-label': t('watch.remove'), onclick: async () => { await api.invoke('watch:remove', r.id); rules = rules.filter((x) => x.id !== r.id); render(); } });
    setIcon(del, 'trash');
    const open = h('button', { class: 'icon-btn', type: 'button', title: t('watch.openOut'), 'aria-label': t('watch.openOut'), onclick: () => api.invoke('shell:openPath', r.outDir) });
    setIcon(open, 'folder');
    return h('div', { class: 'rule' },
      h('div', { class: 'rule-main' },
        h('div', { class: 'path', text: r.folder, title: r.folder }),
        h('div', { class: 'sub' }, h('span', { class: r.enabled && r.running ? 'live' : '', text: r.enabled && r.running ? t('watch.watching') : t('watch.stopped') }), h('span', { text: `· ${t('watch.out')}: ${r.outDir}` }))),
      h('div', { class: 'ctl' }, open, del, sw),
      h('div', { class: 'cfg' },
        h('div', { class: 'inline' }, h('span', { class: 'muted', text: t('watch.preset') }), sel),
        check('watch.video', r.includeVideo, (v) => save(r, { includeVideo: v })),
        check('watch.sub', r.recursive, (v) => save(r, { recursive: v })),
        check('watch.existing', r.processExisting, (v) => save(r, { processExisting: v }))));
  }

  // ----- Log aktivitas -----
  const rows = new Map(); // file -> row
  function onEvent(e) {
    if (e.status === 'watch-error') { toast(e.error); return; }
    const key = `${e.ruleId}|${e.file}`;
    let r = rows.get(key);
    if (!r) {
      r = B.row({ icon: /\.(mp4|mkv|mov|webm|avi|m4v|wmv|flv|ts|3gp|mpg|mpeg)$/i.test(e.file) ? 'film' : 'image', title: e.file.split(/[\\/]/).pop(), tip: e.file });
      rows.set(key, r);
      $('watchLog').prepend(r.el);
      log.push(key);
      while (log.length > 60) { const k = log.shift(); const old = rows.get(k); if (old) old.el.remove(); rows.delete(k); }
      B.thumbFor(e.file, r);
    }
    const meta = [];
    if (e.status === 'done') {
      meta.push(`${fmtSize(e.sizeIn)} → ${fmtSize(e.sizeOut)}`);
      if (!e.skipped) meta.push(h('span', { class: 'good', text: t('opt.saved', { pct: e.saving }) }));
    } else meta.push(new Date().toLocaleTimeString());
    const status = e.status === 'done' && e.skipped ? 'skipped' : e.status === 'queued' ? 'waiting' : e.status;
    r.set({ meta, status, error: e.error, label: status === 'skipped' ? t('opt.skipReason', { reason: e.reason || '' }) : e.status === 'queued' ? t('status.queued') : undefined,
      actions: e.status === 'done' && e.output ? [{ icon: 'folder', tip: t('common.show'), onClick: () => api.invoke('shell:showItem', e.output) }] : [] });
    $('watchLogEmpty').hidden = true;
  }
  api.on('watch:event', onEvent);

  B.onInit(async () => {
    $('btnWatchAdd').addEventListener('click', async () => {
      const folder = await api.invoke('dialog:pickFolder');
      if (!folder) return;
      const saved = await api.invoke('watch:save', { folder, presetId: 'builtin-backup', enabled: true, includeVideo: false, recursive: false, processExisting: false });
      rules.push(saved); render();
    });
    await load();
  });
  B.onLang(render);
  B.registerView('watch', { onShow: load, onDrop: async (paths) => {
    const s = await api.invoke('paths:stat', paths);
    for (const f of s.filter((x) => x.isDir)) {
      if (rules.some((r) => r.folder === f.path)) continue;
      rules.push(await api.invoke('watch:save', { folder: f.path, presetId: 'builtin-backup', enabled: true, includeVideo: false, recursive: false, processExisting: false }));
    }
    render();
  }, dropText: 'drop.convert' });
})();
