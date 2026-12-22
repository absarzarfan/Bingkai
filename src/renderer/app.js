(() => {
  'use strict';
  // Viewer foto/video dan konverter. Util bersama ada di common.js (window.Bingkai).
  const { api, $, t, icon, setIcon, fmtSize, fmtTime, setFill, toast, store } = window.Bingkai;
  const showView = (n) => window.Bingkai.showView(n);
  let view = 'viewer';

  // ================= VIEWER =================
  const img = $('vImage'), video = $('vVideo'), stage = $('stage');
  const viewer = { list: [], index: -1, info: null, token: 0, scale: 1, tx: 0, ty: 0, rot: 0, fit: true, probe: null };
  const V = { native: true, offset: 0, duration: 0, seeking: false };
  let appInfo = { streamPort: 0, streamToken: '' };

  async function openPaths(paths) {
    const files = await api.invoke('paths:expand', paths);
    if (!files.length) { toast(t('toast.noMedia')); return; }
    showView('viewer');
    if (files.length === 1) {
      const list = await api.invoke('folder:siblings', files[0].path);
      viewer.list = list.length ? list : [files[0].path];
      viewer.index = Math.max(0, viewer.list.indexOf(files[0].path));
    } else {
      viewer.list = files.map((f) => f.path);
      viewer.index = 0;
    }
    showCurrent();
  }
  async function pickAndOpen() {
    const paths = await api.invoke('dialog:openFiles', { multi: false, filter: 'media' });
    if (paths.length) openPaths(paths);
  }

  function stopVideo() {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }

  async function showCurrent() {
    const file = viewer.list[viewer.index];
    if (!file) return;
    const token = ++viewer.token;
    $('viewerEmpty').hidden = true;
    $('viewerStage').hidden = false;
    stopVideo();
    img.hidden = true; video.hidden = true; $('vError').hidden = true; $('player').hidden = true;
    $('vLoaderText').textContent = t('viewer.decoding');
    $('vLoader').hidden = false;
    $('vName').textContent = file.split(/[\\/]/).pop();
    $('vIndex').textContent = `${viewer.index + 1} / ${viewer.list.length}`;
    $('btnPrev').disabled = viewer.index <= 0;
    $('btnNext').disabled = viewer.index >= viewer.list.length - 1;
    viewer.probe = null;
    try {
      const info = await api.invoke('viewer:prepare', file);
      if (token !== viewer.token) return;
      viewer.info = info;
      $('vKind').textContent = info.ext;
      $('imageTools').hidden = info.kind !== 'image';
      $('btnEditThis').hidden = info.kind !== 'image';
      if (info.kind === 'image') {
        viewer.rot = 0; viewer.fit = true;
        img.onload = () => {
          if (token !== viewer.token) return;
          $('vLoader').hidden = true; img.hidden = false;
          layoutImage(); renderInfo();
        };
        img.onerror = () => { if (token === viewer.token) showError(); };
        img.src = info.url;
      } else {
        V.native = true; V.offset = 0; V.duration = 0;
        $('pCompat').hidden = true;
        video.hidden = false; $('player').hidden = false;
        video.src = info.url;
        video.play().catch(() => {});
        api.invoke('media:probe', file).then((p) => {
          if (token !== viewer.token) return;
          viewer.probe = p || {};
          if (!V.duration && p && p.duration) V.duration = p.duration;
          checkBlankVideo(); renderInfo(); updatePlayer();
        });
      }
      renderInfo();
    } catch (err) {
      if (token === viewer.token) showError(err);
    }
  }
  function showError(err) {
    $('vLoader').hidden = true; img.hidden = true; video.hidden = true; $('player').hidden = true;
    $('vError').textContent = t('viewer.failed') + (err && err.message ? ` (${err.message})` : '');
    $('vError').hidden = false;
  }
  function step(d) {
    const n = viewer.index + d;
    if (n < 0 || n >= viewer.list.length) return;
    viewer.index = n;
    showCurrent();
  }

  // --- Zoom / geser / putar foto ---
  function fitScale() {
    const r = stage.getBoundingClientRect();
    const swap = viewer.rot % 180 !== 0;
    const w = swap ? img.naturalHeight : img.naturalWidth, h = swap ? img.naturalWidth : img.naturalHeight;
    if (!w || !h) return 1;
    return Math.min((r.width - 32) / w, (r.height - 32) / h, 1);
  }
  function applyTransform(smooth) {
    img.classList.toggle('smooth', !!smooth);
    img.style.transform = `translate(calc(-50% + ${viewer.tx}px), calc(-50% + ${viewer.ty}px)) rotate(${viewer.rot}deg) scale(${viewer.scale})`;
    $('btnZoomReset').textContent = `${Math.round(viewer.scale * 100)}%`;
  }
  function layoutImage() {
    if (img.hidden || !viewer.fit) return;
    viewer.scale = fitScale(); viewer.tx = 0; viewer.ty = 0;
    applyTransform(false);
  }
  function zoomTo(scale, cx = 0, cy = 0, smooth = true) {
    scale = Math.max(0.05, Math.min(16, scale));
    const k = scale / viewer.scale;
    viewer.tx = cx - (cx - viewer.tx) * k;
    viewer.ty = cy - (cy - viewer.ty) * k;
    viewer.scale = scale; viewer.fit = false;
    applyTransform(smooth);
  }
  function resetFit() { viewer.fit = true; viewer.scale = fitScale(); viewer.tx = 0; viewer.ty = 0; applyTransform(true); }
  function rotate(d) { viewer.rot = (viewer.rot + d + 360) % 360; viewer.fit = true; viewer.scale = fitScale(); viewer.tx = 0; viewer.ty = 0; applyTransform(false); }

  stage.addEventListener('wheel', (e) => {
    if (img.hidden) return;
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    zoomTo(viewer.scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2, false);
  }, { passive: false });
  let drag = null;
  img.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, y: e.clientY, tx: viewer.tx, ty: viewer.ty };
    img.setPointerCapture(e.pointerId); img.classList.add('is-drag');
  });
  img.addEventListener('pointermove', (e) => {
    if (!drag) return;
    viewer.tx = drag.tx + e.clientX - drag.x; viewer.ty = drag.ty + e.clientY - drag.y; viewer.fit = false;
    applyTransform(false);
  });
  const endDrag = () => { drag = null; img.classList.remove('is-drag'); };
  img.addEventListener('pointerup', endDrag);
  img.addEventListener('pointercancel', endDrag);
  img.addEventListener('dblclick', () => (viewer.fit ? zoomTo(1) : resetFit()));
  new ResizeObserver(layoutImage).observe(stage);

  // --- Pemutar video ---
  const streamUrl = (file, ss) => `http://127.0.0.1:${appInfo.streamPort}/?t=${appInfo.streamToken}&ss=${ss}&p=${encodeURIComponent(file)}`;
  function fallbackVideo(at) {
    if (!viewer.info) return;
    V.native = false; V.offset = Math.max(0, at || 0);
    $('pCompat').hidden = false;
    video.src = streamUrl(viewer.info.path, V.offset);
    video.play().catch(() => {});
  }
  // Sebagian file (mis. HEVC tanpa dukungan hardware) hanya keluar suara: pindah ke mode kompatibilitas.
  function checkBlankVideo() {
    if (V.native && !video.hidden && video.readyState >= 1 && video.videoWidth === 0 && viewer.probe && viewer.probe.videoCodec) fallbackVideo(video.currentTime);
  }
  const totalDur = () => (V.native && isFinite(video.duration) && video.duration > 0 ? video.duration : V.duration || 0);
  const curTime = () => (V.native ? 0 : V.offset) + (video.currentTime || 0);
  function updatePlayer() {
    const d = totalDur(), c = Math.min(curTime(), d || Infinity);
    $('pDur').textContent = fmtTime(d);
    if (!V.seeking) {
      $('pCur').textContent = fmtTime(c);
      $('pSeek').value = d ? Math.round((c / d) * 1000) : 0;
      setFill($('pSeek'));
    }
    setIcon($('pPlay'), video.paused ? 'play' : 'pause');
    setIcon($('pMute'), video.muted || video.volume === 0 ? 'mute' : 'volume');
  }
  video.addEventListener('error', () => {
    if (video.hidden || !video.getAttribute('src')) return;
    if (V.native) fallbackVideo(0); else showError();
  });
  video.addEventListener('loadedmetadata', () => { $('vLoader').hidden = true; checkBlankVideo(); updatePlayer(); renderInfo(); });
  ['timeupdate', 'play', 'pause', 'volumechange', 'durationchange'].forEach((ev) => video.addEventListener(ev, updatePlayer));
  video.addEventListener('waiting', () => { $('vLoaderText').textContent = ''; $('vLoader').hidden = false; });
  ['playing', 'canplay'].forEach((ev) => video.addEventListener(ev, () => { $('vLoader').hidden = true; }));
  const togglePlay = () => (video.paused ? video.play().catch(() => {}) : video.pause());
  video.addEventListener('click', togglePlay);
  $('pPlay').addEventListener('click', togglePlay);
  $('pSeek').addEventListener('input', () => {
    V.seeking = true; setFill($('pSeek'));
    $('pCur').textContent = fmtTime(($('pSeek').value / 1000) * totalDur());
  });
  $('pSeek').addEventListener('change', () => {
    const at = ($('pSeek').value / 1000) * totalDur();
    V.seeking = false;
    if (V.native) video.currentTime = at; else fallbackVideo(at);
  });
  $('pVol').addEventListener('input', () => { video.volume = $('pVol').value / 100; video.muted = false; setFill($('pVol')); });
  $('pMute').addEventListener('click', () => { video.muted = !video.muted; });
  const toggleFull = () => (document.fullscreenElement ? document.exitFullscreen() : $('viewerStage').requestFullscreen());
  $('pFull').addEventListener('click', toggleFull);
  video.addEventListener('dblclick', toggleFull);

  // --- Info ---
  function renderInfo() {
    const i = viewer.info;
    if (!i) return;
    const rows = [[t('info.name'), i.name], [t('info.type'), `${t(i.kind === 'image' ? 'viewer.photo' : 'viewer.video')} · ${i.ext.toUpperCase()}`]];
    if (i.kind === 'image' && img.naturalWidth) rows.push([t('info.dimensions'), `${img.naturalWidth} × ${img.naturalHeight} px`]);
    if (i.kind === 'video') {
      const p = viewer.probe || {};
      const w = p.width || video.videoWidth, h = p.height || video.videoHeight;
      if (w && h) rows.push([t('info.dimensions'), `${w} × ${h} px`]);
      if (totalDur()) rows.push([t('info.duration'), fmtTime(totalDur())]);
      if (p.videoCodec) rows.push([t('info.codec'), [p.videoCodec, p.audioCodec].filter(Boolean).join(' / ').toUpperCase()]);
    }
    rows.push([t('info.size'), fmtSize(i.size)], [t('info.modified'), new Date(i.mtime).toLocaleString(window.Bingkai.lang === 'id' ? 'id-ID' : 'en-GB')], [t('info.location'), i.dir]);
    const dl = $('infoList');
    dl.textContent = '';
    for (const [k, v] of rows) {
      const d = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = k; dd.textContent = v; d.append(dt, dd); dl.appendChild(d);
    }
  }
  function toggleInfo() {
    const p = $('infoPanel');
    p.hidden = !p.hidden;
    $('btnInfo').classList.toggle('is-on', !p.hidden);
    store.set('info', !p.hidden);
  }

  $('btnOpen').addEventListener('click', pickAndOpen);
  $('btnOpen2').addEventListener('click', pickAndOpen);
  $('btnPrev').addEventListener('click', () => step(-1));
  $('btnNext').addEventListener('click', () => step(1));
  $('btnZoomIn').addEventListener('click', () => zoomTo(viewer.scale * 1.25));
  $('btnZoomOut').addEventListener('click', () => zoomTo(viewer.scale / 1.25));
  $('btnZoomReset').addEventListener('click', resetFit);
  $('btnRotL').addEventListener('click', () => rotate(-90));
  $('btnRotR').addEventListener('click', () => rotate(90));
  $('btnInfo').addEventListener('click', toggleInfo);
  $('btnReveal').addEventListener('click', () => viewer.info && api.invoke('shell:showItem', viewer.info.path));
  $('btnEditThis').addEventListener('click', () => { if (viewer.info && viewer.info.kind === 'image') window.Bingkai.edit.open(viewer.info.path); });
  $('btnToOptimize').addEventListener('click', () => { if (viewer.info) { window.Bingkai.optimize.add([viewer.info]); showView('optimize'); } });
  $('btnToConvert').addEventListener('click', () => { if (viewer.info) { addToQueue([viewer.info]); showView('convert'); } });

  // ================= CONVERTER =================
  const queue = [];
  let running = false, stopRequested = false, currentId = null, idSeq = 0, batchRef = null;
  const opts = {
    imgFormat: store.get('imgFormat', 'jpg'), vidFormat: store.get('vidFormat', 'mp4'),
    imgQuality: store.get('imgQuality', 90), imgSize: store.get('imgSize', 0),
    vidQuality: store.get('vidQuality', 'balanced'), vidHeight: store.get('vidHeight', 0),
    vidCodec: store.get('vidCodec', 'h264'), outDir: store.get('outDir', null),
  };
  const targetOf = (it) => (it.kind === 'image' ? opts.imgFormat : opts.vidFormat);
  const isPending = (it) => it.status === 'waiting' || it.status === 'error' || it.status === 'cancelled';

  function addToQueue(files) {
    let n = 0;
    for (const f of files) {
      if (!f.kind || queue.some((q) => q.path === f.path && q.status !== 'done')) continue;
      const it = { id: `job${++idSeq}`, path: f.path, name: f.name, ext: f.ext, kind: f.kind, size: f.size, status: 'waiting', percent: 0 };
      queue.push(it); n++;
      buildItem(it);
      api.invoke('thumb:get', f.path).then((url) => {
        if (!url || !it.el) return;
        const im = document.createElement('img');
        im.alt = ''; im.src = url;
        it.thumb.textContent = ''; it.thumb.appendChild(im);
      });
    }
    if (n) refreshQueue();
    return n;
  }
  function buildItem(it) {
    const li = document.createElement('li');
    li.className = 'item';
    const thumb = document.createElement('div'); thumb.className = 'thumb'; setIcon(thumb, it.kind === 'image' ? 'image' : 'film');
    const body = document.createElement('div'); body.className = 'item-body';
    const name = document.createElement('div'); name.className = 'item-name'; name.textContent = it.name; name.title = it.path;
    const meta = document.createElement('div'); meta.className = 'item-meta';
    const err = document.createElement('div'); err.className = 'item-err'; err.hidden = true;
    const bar = document.createElement('div'); bar.className = 'bar'; bar.hidden = true;
    const fill = document.createElement('i'); bar.appendChild(fill);
    body.append(name, meta, err, bar);
    const side = document.createElement('div'); side.className = 'item-side';
    const status = document.createElement('span'); status.className = 'status';
    const act = document.createElement('button'); act.className = 'icon-btn';
    act.addEventListener('click', () => {
      if (it.status === 'working') api.invoke('convert:cancel', it.id);
      else if (it.status === 'done') api.invoke('shell:showItem', it.output);
      else { queue.splice(queue.indexOf(it), 1); li.remove(); refreshQueue(); }
    });
    const rm = document.createElement('button'); rm.className = 'icon-btn'; setIcon(rm, 'x'); rm.hidden = true;
    rm.addEventListener('click', () => { queue.splice(queue.indexOf(it), 1); li.remove(); refreshQueue(); });
    side.append(status, act, rm);
    li.append(thumb, body, side);
    Object.assign(it, { el: li, thumb, meta, err, bar, fill, statusEl: status, act, rm });
    $('queue').appendChild(li);
  }
  function renderItem(it) {
    it.meta.textContent = '';
    const from = document.createElement('b'); from.textContent = it.ext.toUpperCase();
    const arrow = document.createTextNode('→');
    const to = document.createElement('span'); to.className = 'to'; to.textContent = (it.doneFormat || targetOf(it)).toUpperCase();
    const size = document.createElement('span');
    size.textContent = `· ${fmtSize(it.size)}${it.status === 'done' && it.outSize ? ` → ${fmtSize(it.outSize)}` : ''}`;
    it.meta.append(from, arrow, to, size);
    it.err.hidden = it.status !== 'error'; it.err.textContent = it.error || '';
    it.bar.hidden = it.status !== 'working'; it.fill.style.width = `${it.percent}%`;
    it.statusEl.className = `status ${it.status}`;
    const label = t(`status.${it.status}`) + (it.status === 'working' ? ` ${Math.round(it.percent)}%` : '');
    it.statusEl.innerHTML = it.status === 'done' ? icon('check') : it.status === 'error' ? icon('alert') : '';
    it.statusEl.appendChild(document.createTextNode(label));
    const [ic, tip] = it.status === 'done' ? ['folder', 'item.show'] : ['x', it.status === 'working' ? 'convert.stop' : 'item.remove'];
    setIcon(it.act, ic); it.act.title = t(tip); it.act.setAttribute('aria-label', t(tip));
    it.rm.hidden = it.status !== 'done'; it.rm.title = t('item.remove'); it.rm.setAttribute('aria-label', t('item.remove'));
  }
  function refreshQueue() {
    queue.forEach(renderItem);
    const has = queue.length > 0;
    $('queue').hidden = !has; $('queueEmpty').hidden = has;
    const nImg = queue.filter((q) => q.kind === 'image').length, nVid = queue.length - nImg;
    $('imgCount').textContent = nImg; $('vidCount').textContent = nVid;
    $('optImage').classList.toggle('is-idle', has && !nImg);
    $('optVideo').classList.toggle('is-idle', has && !nVid);
    const pending = queue.filter(isPending).length;
    $('queueBadge').hidden = !pending; $('queueBadge').textContent = pending;
    const btn = $('btnRun');
    btn.classList.toggle('is-stop', running);
    btn.disabled = !running && !pending;
    setIcon(btn.firstElementChild, running ? 'x' : 'play');
    $('btnRunText').textContent = running ? t('convert.stop') : pending ? t('convert.run', { n: pending }) : t('convert.runNone');
    $('btnClear').disabled = running || !has;
    const audio = appInfo.audioOut && appInfo.audioOut.includes(opts.vidFormat);
    $('vidHeight').disabled = audio; $('vidCodec').disabled = audio || !['mp4', 'mkv', 'mov', 'm4v'].includes(opts.vidFormat);
    $('imgQuality').disabled = !['jpg', 'webp', 'avif', 'tiff'].includes(opts.imgFormat);
  }
  function renderOutPath() {
    $('outPath').textContent = opts.outDir || t('convert.sameFolder');
    $('outPath').title = opts.outDir || '';
    $('btnOutReset').hidden = !opts.outDir;
  }
  function overall(batch) {
    const done = batch.filter((b) => b.status !== 'waiting' && b.status !== 'working').length;
    const cur = batch.find((b) => b.status === 'working');
    const pct = ((done + (cur ? cur.percent / 100 : 0)) / batch.length) * 100;
    $('overallBar').style.width = `${pct}%`;
    $('overallText').textContent = t('convert.progress', { done, total: batch.length });
  }

  async function runQueue() {
    if (running) { stopRequested = true; if (currentId) api.invoke('convert:cancel', currentId); return; }
    const batch = queue.filter(isPending);
    if (!batch.length) return;
    running = true; stopRequested = false; batchRef = batch;
    batch.forEach((b) => { b.status = 'waiting'; b.percent = 0; b.error = ''; });
    $('overall').hidden = false;
    refreshQueue(); overall(batch);
    let ok = 0, failed = 0;
    for (const it of batch) {
      if (stopRequested) break;
      if (!queue.includes(it)) continue;
      it.status = 'working'; it.percent = 0; currentId = it.id;
      renderItem(it); it.el.scrollIntoView({ block: 'nearest' });
      const format = targetOf(it);
      const options = it.kind === 'image'
        ? { quality: opts.imgQuality, maxSize: opts.imgSize }
        : { quality: opts.vidQuality, height: opts.vidHeight, codec: opts.vidCodec };
      const res = await api.invoke('convert:start', { id: it.id, input: it.path, outDir: opts.outDir, format, options });
      currentId = null;
      if (res.ok) { it.status = 'done'; it.percent = 100; it.output = res.output; it.outSize = res.size; it.doneFormat = format; ok++; }
      else if (res.cancelled) { it.status = 'cancelled'; }
      else { it.status = 'error'; it.error = res.error; failed++; }
      renderItem(it); overall(batch);
    }
    running = false; currentId = null;
    refreshQueue();
    setTimeout(() => { if (!running) $('overall').hidden = true; }, 2500);
    if (ok || failed) toast(failed ? t('toast.finishedErr', { ok, err: failed }) : t('toast.finished', { ok }));
  }
  api.on('convert:progress', ({ id, percent }) => {
    const it = queue.find((q) => q.id === id);
    if (!it || it.status !== 'working') return;
    it.percent = percent;
    it.fill.style.width = `${percent}%`;
    it.statusEl.textContent = `${t('status.working')} ${Math.round(percent)}%`;
    if (batchRef) overall(batchRef);
  });

  async function pickAndAdd() {
    const paths = await api.invoke('dialog:openFiles', { multi: true, filter: 'media' });
    if (paths.length) addToQueue(await api.invoke('paths:expand', paths));
  }
  $('btnAdd').addEventListener('click', pickAndAdd);
  $('btnAdd2').addEventListener('click', pickAndAdd);
  $('btnClear').addEventListener('click', () => { queue.length = 0; $('queue').textContent = ''; refreshQueue(); });
  $('btnRun').addEventListener('click', runQueue);
  $('btnOutPick').addEventListener('click', async () => {
    const dir = await api.invoke('dialog:pickFolder');
    if (dir) { opts.outDir = dir; store.set('outDir', dir); renderOutPath(); }
  });
  $('btnOutReset').addEventListener('click', () => { opts.outDir = null; store.set('outDir', null); renderOutPath(); });

  function buildChips(container, formats, key) {
    for (const f of formats) {
      const b = document.createElement('button');
      b.className = 'chip-btn'; b.textContent = f; b.dataset.format = f; b.dataset.key = key; b.setAttribute('role', 'radio');
      b.addEventListener('click', () => { opts[key] = f; store.set(key, f); syncChips(); refreshQueue(); });
      container.appendChild(b);
    }
  }
  function syncChips() {
    document.querySelectorAll('.chip-btn[data-format]').forEach((b) => b.setAttribute('aria-checked', String(opts[b.dataset.key] === b.dataset.format)));
  }
  function bindSelect(id, key, num) {
    const el = $(id);
    el.value = String(opts[key]);
    el.addEventListener('change', () => { opts[key] = num ? +el.value : el.value; store.set(key, opts[key]); });
  }

  // ================= Registrasi view =================
  window.Bingkai.registerView('viewer', {
    open: openPaths, onDrop: openPaths, dropText: 'drop.view',
    onShow() { view = 'viewer'; requestAnimationFrame(layoutImage); },
    onHide() { video.pause(); },
  });
  window.Bingkai.registerView('convert', {
    onShow() { view = 'convert'; },
    onDrop: async (paths) => {
      const files = await api.invoke('paths:expand', paths);
      if (!files.length) toast(t('toast.noMedia'));
      else { const n = addToQueue(files); if (n) toast(t('toast.added', { n })); }
    },
    dropText: 'drop.convert',
  });

  // ================= Keyboard =================
  window.addEventListener('keydown', (e) => {
    const cur = window.Bingkai.current();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      if (cur === 'convert') pickAndAdd(); else if (cur === 'viewer') pickAndOpen();
      return;
    }
    if (cur !== 'viewer' || !viewer.info || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    const isImg = viewer.info.kind === 'image';
    switch (e.key) {
      case 'ArrowLeft': step(-1); break;
      case 'ArrowRight': step(1); break;
      case '+': case '=': if (isImg) zoomTo(viewer.scale * 1.25); break;
      case '-': if (isImg) zoomTo(viewer.scale / 1.25); break;
      case '0': if (isImg) resetFit(); break;
      case 'r': case 'R': if (isImg) rotate(90); break;
      case 'i': case 'I': toggleInfo(); break;
      case 'e': case 'E': if (isImg) window.Bingkai.edit.open(viewer.info.path); break;
      case ' ': if (!isImg && e.target.tagName !== 'BUTTON') { e.preventDefault(); togglePlay(); } break;
      case 'f': case 'F': if (!isImg) toggleFull(); break;
      default: return;
    }
  });

  // ================= Init =================
  window.Bingkai.onLang(() => {
    refreshQueue();
    if (viewer.info) renderInfo();
    renderOutPath();
    if (batchRef) overall(batchRef);
  });
  window.Bingkai.onInit(() => {
    appInfo = window.Bingkai.info;
    if (store.get('info', false)) toggleInfo();
    const q = $('imgQuality');
    q.value = opts.imgQuality; $('imgQualityOut').textContent = q.value; setFill(q);
    q.addEventListener('input', () => { opts.imgQuality = +q.value; $('imgQualityOut').textContent = q.value; setFill(q); store.set('imgQuality', opts.imgQuality); });
    bindSelect('imgSize', 'imgSize', true); bindSelect('vidQuality', 'vidQuality'); bindSelect('vidHeight', 'vidHeight', true); bindSelect('vidCodec', 'vidCodec');
    setFill($('pVol')); setFill($('pSeek'));
    buildChips($('imgFormats'), appInfo.imageOut, 'imgFormat');
    buildChips($('vidFormats'), appInfo.videoOut, 'vidFormat');
    buildChips($('audFormats'), appInfo.audioOut, 'vidFormat');
    syncChips();
    $('appVersion').textContent = `v${appInfo.version}`;
    $('supIn').textContent = [...appInfo.imageIn, ...appInfo.videoIn].join(', ').toUpperCase();
    initPdfThumb();
    initUpdateCheck();
    $('supOut').textContent = [...appInfo.imageOut, ...appInfo.videoOut, ...appInfo.audioOut].join(', ').toUpperCase();
  });

  // Periksa pembaruan: hanya saat diklik.
  function initUpdateCheck() {
    const check = $('updateCheck'), open = $('updateOpen'), note = $('updateNote');
    let result = null;
    const render = () => {
      note.textContent = !result ? '' : t(result.status === 'update' ? 'update.available' : `update.${result.status}`, { version: result.latest });
      open.hidden = !result || result.status !== 'update';
    };
    check.addEventListener('click', async () => {
      check.disabled = true;
      result = { status: 'checking' }; render();
      try { result = await api.invoke('update:check'); } catch (_) { result = { status: 'error' }; }
      check.disabled = false; render();
    });
    open.addEventListener('click', () => api.invoke('update:openReleases'));
    window.Bingkai.onLang(render);
  }

  // Saklar thumbnail PDF di Explorer. Status berasal dari registry lewat main process.
  async function initPdfThumb() {
    const sw = $('pdfThumbSwitch'), note = $('pdfThumbNote');
    let st = { supported: false, available: false, enabled: false }, err = '';
    const render = () => {
      sw.checked = !!st.enabled;
      sw.disabled = !st.supported || (!st.available && !st.enabled);
      note.textContent = err ? t('settings.pdfThumbFail', { err })
        : !st.supported ? t('settings.pdfThumbUnsupported')
        : (!st.available && !st.enabled) ? t('settings.pdfThumbUnavailable')
        : st.enabled ? t('settings.pdfThumbOn') : t('settings.pdfThumbOff');
    };
    try { st = await api.invoke('pdfthumb:status'); } catch (_) { /* biarkan nonaktif */ }
    render();
    sw.addEventListener('change', async () => {
      const want = sw.checked;
      sw.disabled = true; err = '';
      try {
        const r = await api.invoke('pdfthumb:set', want);
        st = r; if (!r.ok) err = r.error || '?';
      } catch (e) { err = e.message; }
      render();
    });
    document.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => setTimeout(render, 0)));
  }
})();
