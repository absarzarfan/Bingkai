'use strict';
// Namespace bersama: i18n, ikon, tema, toast, navigasi view, drag & drop, dan komponen baris daftar.
(() => {
  const api = window.api;
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k, d) { try { const v = localStorage.getItem(`bingkai.${k}`); return v === null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(`bingkai.${k}`, JSON.stringify(v)); } catch (_) {} },
  };
  let lang = store.get('lang', 'id');
  const t = (key, vars) => {
    let s = (window.I18N[lang] && window.I18N[lang][key]) || window.I18N.id[key] || key;
    if (vars) for (const k of Object.keys(vars)) s = s.split(`{${k}}`).join(vars[k]);
    return s;
  };
  const icon = (name) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${window.ICONS[name] || ''}</svg>`;
  const setIcon = (el, name) => { el.innerHTML = icon(name); };

  const fmtSize = (b) => {
    if (!isFinite(b)) return '-';
    if (b < 1024) return `${b} B`;
    const u = ['KB', 'MB', 'GB', 'TB'];
    let i = -1;
    do { b /= 1024; i++; } while (b >= 1024 && i < u.length - 1);
    return `${b.toFixed(b < 10 ? 1 : 0)} ${u[i]}`;
  };
  const fmtTime = (s) => {
    if (!isFinite(s) || s < 0) s = 0;
    s = Math.floor(s);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
  };
  const setFill = (input) => {
    const pct = ((input.value - input.min) / (input.max - input.min)) * 100;
    input.style.setProperty('--fill', `${pct}%`);
  };
  function toast(msg) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    $('toasts').appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  const B = {
    api, $, t, icon, setIcon, fmtSize, fmtTime, setFill, toast, store,
    info: null, views: {}, langHooks: [], initHooks: [],
    get lang() { return lang; },
    current: () => B._view,
    _view: 'viewer',
    onLang(fn) { B.langHooks.push(fn); },
    onInit(fn) { B.initHooks.push(fn); },
    registerView(name, def) { B.views[name] = def || {}; },
    showView(name) {
      const prev = B.views[B._view];
      if (prev && prev.onHide && B._view !== name) prev.onHide();
      B._view = name;
      document.querySelectorAll('.view').forEach((v) => v.classList.toggle('is-active', v.id === `view-${name}`));
      document.querySelectorAll('.rail-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.view === name));
      const v = B.views[name];
      if (v && v.onShow) v.onShow();
    },
    applyI18n() {
      document.documentElement.lang = lang;
      document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
      document.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
      document.querySelectorAll('[data-tip]').forEach((el) => { const s = t(el.dataset.tip); el.title = s; el.setAttribute('aria-label', s); });
      document.querySelectorAll('[data-lang]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.lang === lang)));
      B.langHooks.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
    },
    applyTheme(theme) {
      document.documentElement.dataset.theme = theme;
      document.querySelectorAll('[data-theme-opt]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.themeOpt === theme)));
      store.set('theme', theme);
    },

    // Pembuat elemen kecil.
    h(tag, attrs, ...kids) {
      const el = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs || {})) {
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
      }
      kids.flat().forEach((c) => c != null && el.append(c.nodeType ? c : document.createTextNode(c)));
      return el;
    },

    // Chip radio: container diisi tombol; onPick(value) dipanggil saat dipilih.
    chips(container, values, current, onPick, labelFn) {
      container.textContent = '';
      const btns = values.map((v) => {
        const b = B.h('button', { class: 'chip-btn', role: 'radio', type: 'button', text: labelFn ? labelFn(v) : v });
        b.dataset.value = v;
        b.addEventListener('click', () => { sync(v); onPick(v); });
        container.appendChild(b);
        return b;
      });
      function sync(val) { btns.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === String(val)))); }
      sync(current);
      return { sync };
    },

    // Baris daftar file dengan status, progres, dan aksi.
    row({ icon: ic = 'image', title, tip }) {
      const thumb = B.h('div', { class: 'thumb' });
      setIcon(thumb, ic);
      const name = B.h('div', { class: 'item-name', text: title, title: tip || title });
      const meta = B.h('div', { class: 'item-meta' });
      const err = B.h('div', { class: 'item-err', hidden: true });
      const fill = B.h('i');
      const bar = B.h('div', { class: 'bar', hidden: true }, fill);
      const status = B.h('span', { class: 'status' });
      const acts = B.h('span', { class: 'acts' });
      const el = B.h('li', { class: 'item' }, thumb, B.h('div', { class: 'item-body' }, name, meta, err, bar), B.h('div', { class: 'item-side' }, status, acts));
      const r = {
        el,
        setThumb(url) { const im = B.h('img', { alt: '', src: url }); thumb.textContent = ''; thumb.appendChild(im); },
        set(s) {
          if (s.title != null) name.textContent = s.title;
          if (s.meta != null) { meta.textContent = ''; [].concat(s.meta).forEach((m) => meta.append(m.nodeType ? m : document.createTextNode(m))); }
          const st = s.status || 'waiting';
          err.hidden = !s.error; err.textContent = s.error || '';
          bar.hidden = st !== 'working'; fill.style.width = `${s.percent || 0}%`;
          status.className = `status ${st}`;
          status.textContent = '';
          if (st === 'done') status.insertAdjacentHTML('beforeend', icon('check'));
          if (st === 'error') status.insertAdjacentHTML('beforeend', icon('alert'));
          status.append(document.createTextNode(s.label != null ? s.label : t(`status.${st}`)));
          if (s.actions) {
            acts.textContent = '';
            s.actions.forEach((a) => {
              const b = B.h('button', { class: 'icon-btn', type: 'button', title: a.tip, 'aria-label': a.tip, onclick: a.onClick });
              setIcon(b, a.icon); acts.appendChild(b);
            });
          }
        },
      };
      return r;
    },
    thumbFor(path, rowObj) {
      api.invoke('thumb:get', path).then((url) => { if (url) rowObj.setThumb(url); });
    },

    // Folder keluaran yang disimpan per modul.
    outDirControl(prefix, keyName, onChange) {
      const pathEl = $(`${prefix}OutPath`), resetBtn = $(`${prefix}OutReset`);
      let dir = store.get(keyName, null);
      const render = () => { pathEl.textContent = dir || t('common.sameFolder'); pathEl.title = dir || ''; resetBtn.hidden = !dir; };
      $(`${prefix}OutPick`).addEventListener('click', async () => {
        const d = await api.invoke('dialog:pickFolder');
        if (d) { dir = d; store.set(keyName, d); render(); onChange && onChange(dir); }
      });
      resetBtn.addEventListener('click', () => { dir = null; store.set(keyName, null); render(); onChange && onChange(dir); });
      B.onLang(render); render();
      return { get: () => dir };
    },
  };
  window.Bingkai = B;

  // ----- Drag & drop global: diteruskan ke view aktif -----
  let depth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  window.addEventListener('dragenter', (e) => {
    const v = B.views[B._view];
    if (!hasFiles(e) || !v || !v.onDrop) return;
    e.preventDefault(); depth++;
    $('dropText').textContent = t(v.dropText || 'drop.view');
    $('dropOverlay').hidden = false;
  });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('dropOverlay').hidden = true; } });
  window.addEventListener('drop', (e) => {
    e.preventDefault(); depth = 0; $('dropOverlay').hidden = true;
    const v = B.views[B._view];
    if (!v || !v.onDrop) return;
    const paths = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
    if (paths.length) v.onDrop(paths);
  });

  // ----- Inisialisasi -----
  document.addEventListener('DOMContentLoaded', async () => {
    document.querySelectorAll('[data-icon]').forEach((el) => setIcon(el, el.dataset.icon));
    document.querySelectorAll('.rail-btn').forEach((b) => b.addEventListener('click', () => B.showView(b.dataset.view)));
    document.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => { lang = b.dataset.lang; store.set('lang', lang); B.applyI18n(); }));
    document.querySelectorAll('[data-theme-opt]').forEach((b) => b.addEventListener('click', () => B.applyTheme(b.dataset.themeOpt)));
    B.applyTheme(store.get('theme', 'dark'));
    B.info = await api.invoke('app:info');
    for (const fn of B.initHooks) { try { await fn(); } catch (e) { console.error(e); } }
    B.applyI18n();
    B.showView('viewer');
    const first = await api.invoke('app:initialFile');
    if (first && B.views.viewer.open) B.views.viewer.open([first]);
  });
  api.on('open-file', (file) => { B.showView('viewer'); if (B.views.viewer.open) B.views.viewer.open([file]); });
})();

// ---------- Polish: sorotan mengikuti kursor + animasi angka ringkasan ----------
(() => {
  const SEL = '.item, .tool, .opt-block, .set-card, .rule, .btn-secondary, .btn-ghost, .chip-btn, .rail-btn, .icon-btn, .drop-card, .queue-empty, .summary > div';
  let raf = 0, last = null;
  document.addEventListener('pointermove', (e) => {
    last = e;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      let el = last.target instanceof Element ? last.target.closest(SEL) : null;
      while (el) { // elemen bersarang (mis. tombol di dalam kartu) ikut diperbarui
        const r = el.getBoundingClientRect();
        el.style.setProperty('--mx', `${last.clientX - r.left}px`);
        el.style.setProperty('--my', `${last.clientY - r.top}px`);
        el = el.parentElement ? el.parentElement.closest(SEL) : null;
      }
    });
  }, { passive: true });
  // Angka ringkasan "berdetak" saat nilainya berubah.
  const mo = new MutationObserver((list) => {
    for (const m of list) {
      const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (!el || !el.matches || !el.matches('.summary strong')) continue;
      el.classList.remove('tick'); void el.offsetWidth; el.classList.add('tick');
    }
  });
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.summary strong').forEach((el) => mo.observe(el, { childList: true, characterData: true, subtree: true }));
  });
})();
