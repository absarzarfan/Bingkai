'use strict';
(() => {
  const TEXT = { id: 'Memuat...', en: 'Loading...' };
  let lang = 'id';
  try { const v = JSON.parse(localStorage.getItem('bingkai.lang')); if (v === 'en' || v === 'id') lang = v; } catch (_) {}
  document.documentElement.lang = lang;
  document.getElementById('status').textContent = TEXT[lang];
  const version = new URLSearchParams(location.search).get('v');
  if (version) document.getElementById('version').textContent = `v${version}`;
})();
