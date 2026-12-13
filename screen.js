// =====================================================================
//                               ÉCRAN
// =====================================================================
const Screen = (() => {
  let screenId = '', current = null, lastIndex = -1, active = 'A', timer = null, watchdog = null, fallbackTimer = null, gen = 0;
  let curMedia = null; // élément affiché (video, img) pour l'aperçu en direct
  let paused = false, imgEnd = 0, imgRemain = 0;
  const settings = () => (state && state.settings) || DEFAULT_SETTINGS;
  const myScreen = () => state && state.screens.find(s => s.id === screenId);
  let lastPl = null;
  const myItems = () => { const p = activePlaylist(myScreen()); return p ? p.items : []; };
  let loop = 0; // numéro du tour de boucle, pour les médias « 1 tour sur N »
  const list = () => myItems().map(resolveEntry).filter(e => e && ODSchedule.isActive(e) && (e.every <= 1 || loop % e.every === 0));

  function status(msg, ms) {
    const s = $('#status'); s.textContent = msg; s.classList.add('show');
    clearTimeout(status.t); status.t = setTimeout(() => s.classList.remove('show'), ms || 4000);
  }
  // ---------- Filigranes : plusieurs logos / QR codes, chacun avec son rythme d'apparition
  const ovFiles = new Map(); // fichier → { url, img }
  let ovItem = null, ovOff = true;
  async function ovFile(name) {
    if (ovFiles.has(name)) return ovFiles.get(name);
    const e = { url: '', img: null }; ovFiles.set(name, e);
    try { e.url = URL.createObjectURL(await playFile(name)); const i = new Image(); i.src = e.url; e.img = i; } catch {}
    return e;
  }
  async function ovSync() {
    const list = settings().overlays || [], root = $('#ovl');
    const want = new Set(list.map(o => o.id));
    root.querySelectorAll('[data-ov]').forEach(el => { if (!want.has(el.dataset.ov)) el.remove(); });
    for (const o of list) {
      if (!o.file) continue;
      let box = root.querySelector(`[data-ov="${o.id}"]`);
      if (!box) { box = document.createElement('div'); box.dataset.ov = o.id; box.style.opacity = 0; box.innerHTML = '<img alt="">'; root.appendChild(box); }
      const f = await ovFile(o.file), img = box.firstElementChild;
      if (f.url && img.getAttribute('src') !== f.url) img.src = f.url;
      ovStyle(box, img, o, 'vw');
    }
    ovTick();
  }
  function ovTick() {
    const list = settings().overlays || [], now = Date.now();
    list.forEach(o => { const box = $('#ovl').querySelector(`[data-ov="${o.id}"]`); if (box) ovShow(box, o, !ovOff && ovAllowed(ovItem, o) && ovVisible(o, list, now)); });
  }
  setInterval(ovTick, 500);
  async function applyWatermark(item) {
    ovItem = item; ovOff = !!(item && item.watermark === false);
    await ovSync();
  }
  let fbUrl = { name: '', url: '' };
  async function showFallback() {
    const s = settings(), fi = s.fallback && s.fallback.image;
    if (fi !== fbUrl.name) { if (fbUrl.url) URL.revokeObjectURL(fbUrl.url); fbUrl = { name: fi, url: '' }; if (fi) { try { fbUrl.url = URL.createObjectURL(await playFile(fi)); } catch {} } }
    paintFallback($('#fallback'), s, fbUrl.url, 'vw');
    $('#fallback').classList.add('show');
    ovOff = true; ovTick();
    ['A', 'B'].forEach(id => { const l = $('#' + id); l.classList.remove('show'); stopLayer(l); });
    current = null; curMedia = null;
    clearTimeout(fallbackTimer); fallbackTimer = setTimeout(next, 15000);
  }
  function stopLayer(layer) {
    const v = layer.querySelector('video');
    if (v) { try { v.pause(); v.removeAttribute('src'); v.load(); } catch {} }
    if (layer._yt) { try { layer._yt.destroy(); } catch {} layer._yt = null; }
    if (layer.dataset.url) { URL.revokeObjectURL(layer.dataset.url); delete layer.dataset.url; }
    layer.innerHTML = '';
  }

  async function play(item) {
    clearTimeout(timer); clearTimeout(watchdog); clearTimeout(fallbackTimer);
    paused = false;
    const g = ++gen;
    // Transition propre au média, sinon celle des réglages
    const s = settings(), tr = item.transition || (s.transition === 'none' ? 'none' : (s.transition || 'fade'));
    const fadeS = tr === 'none' ? 0 : (item.transition && item.transDur ? item.transDur : (s.transitionDuration ?? 1));
    const nextId = active === 'A' ? 'B' : 'A', layer = $('#' + nextId), prev = $('#' + active);
    stopLayer(layer);
    layer.className = 'layer'; delete layer.dataset.out; layer.dataset.tr = tr; prev.dataset.out = tr; delete prev.dataset.tr;
    const half = tr === 'black' ? fadeS / 2 : 0;
    layer.style.transition = `opacity ${fadeS - half}s ease ${half}s, transform ${fadeS}s cubic-bezier(.2,.7,.2,1), filter ${fadeS}s ease`;
    prev.style.transition = `opacity ${tr === 'black' ? half : fadeS}s ease, transform ${fadeS}s cubic-bezier(.2,.7,.2,1), filter ${fadeS}s ease`;
    let f = FILTERS[item.filter] || FILTERS.none;
    if (f.imageOnly && item.type !== 'image') f = FILTERS.none;
    if (f.cls) layer.classList.add(f.cls);
    let done = false, media = null;
    const fail = msg => {
      if (g !== gen) return;
      status('Lecture impossible : ' + item.name + (msg ? ' (' + msg + ')' : ''));
      setTimeout(() => { if (g === gen) { current = item; next(); } }, 1500);
    };
    const reveal = () => {
      if (g !== gen || done) return; done = true;
      clearTimeout(watchdog);
      $('#fallback').classList.remove('show');
      layer.classList.add('show'); prev.classList.remove('show');
      setTimeout(() => { if (g === gen) stopLayer(prev); }, fadeS * 1000 + 150);
      active = nextId; current = item; curMedia = media;
      applyWatermark(item);
    };
    watchdog = setTimeout(() => fail('délai dépassé'), 25000);
    const ed = item.edits || null, sc = innerHeight / 1080;
    const overlays = () => editOverlays(ed).forEach(o => layer.appendChild(o));

    if (item.type === 'youtube') {
      let YT; try { YT = await loadYouTube(); } catch { return fail('pas de connexion Internet'); }
      if (g !== gen) return;
      const box = document.createElement('div'); box.className = 'ytbox'; const holder = document.createElement('div'); box.appendChild(holder);
      box.style.filter = [f.css, editsFilter(ed, false, sc)].filter(Boolean).join(' ');
      box.style.transform = editsTransform(ed);
      layer.appendChild(box); overlays();
      media = { youtube: item.youtubeId };
      layer._yt = new YT.Player(holder, {
        videoId: item.youtubeId, width: '100%', height: '100%',
        playerVars: { ...(ed && ed.trimStart ? { start: Math.floor(ed.trimStart) } : {}), ...(ed && ed.trimEnd ? { end: Math.ceil(ed.trimEnd) } : {}), autoplay: 1, mute: (s.sound && !(ed && ed.mute)) ? 0 : 1, controls: 0, rel: 0, playsinline: 1, modestbranding: 1, iv_load_policy: 3, disablekb: 1, fs: 0 },
        events: {
          onReady: e => { try { e.target.setPlaybackQuality && e.target.setPlaybackQuality('highres'); if (!s.sound || (ed && ed.mute)) e.target.mute(); if (ed && ed.speed !== 1) e.target.setPlaybackRate(ed.speed); e.target.playVideo(); } catch {} },
          onStateChange: e => { if (g !== gen) return; if (e.data === 1) reveal(); if (e.data === 0) next(); },
          onError: () => fail('vidéo YouTube indisponible'),
        },
      });
      return;
    }

    let src;
    try { src = URL.createObjectURL(await playFile(item.file)); } catch { return fail('fichier introuvable'); }
    if (g !== gen) { URL.revokeObjectURL(src); return; }
    layer.dataset.url = src;
    if (item.type === 'video') {
      const v = document.createElement('video');
      v.playsInline = true; v.preload = 'auto'; v.muted = !s.sound;
      v.style.filter = [f.css, editsFilter(ed, false, sc)].filter(Boolean).join(' ');
      v.style.transform = editsTransform(ed);
      if (ed && ed.mute) v.muted = true;
      if (ed && (ed.trimStart || ed.trimEnd || ed.fadeIn || ed.fadeOut || ed.speed !== 1)) {
        v.addEventListener('loadedmetadata', () => { if (ed.trimStart && ed.trimStart < v.duration) v.currentTime = ed.trimStart; v.playbackRate = ed.speed; }, { once: true });
        if (ed.fadeIn) { v.style.opacity = 0; v.style.transition = `opacity ${ed.fadeIn}s ease`; v.addEventListener('playing', () => requestAnimationFrame(() => { v.style.opacity = 1; }), { once: true }); }
        let ending = false;
        v.addEventListener('timeupdate', () => {
          if (g !== gen) return;
          const end = ed.trimEnd && ed.trimEnd > ed.trimStart ? Math.min(ed.trimEnd, v.duration || ed.trimEnd) : v.duration;
          if (ed.fadeOut && !ending && end - v.currentTime <= ed.fadeOut) { ending = true; v.style.transition = `opacity ${ed.fadeOut}s ease`; v.style.opacity = 0; }
          if (ed.trimEnd && v.currentTime >= end - 0.05) { v.pause(); next(); }
        });
      }
      v.addEventListener('ended', () => { if (g === gen) next(); });
      v.addEventListener('error', () => fail('format non lu par le navigateur'));
      v.addEventListener('playing', reveal, { once: true });
      v.src = src; layer.appendChild(v); overlays(); media = v;
      const p = v.play();
      if (p && p.catch) p.catch(() => { v.muted = true; v.play().catch(() => fail('lecture bloquée')); });
    } else {
      const img = new Image();
      img.onload = () => {
        if (g !== gen) return;
        media = img;
        const dur = (item.duration || s.defaultImageDuration || 10) + fadeS;
        const cover = (innerWidth >= innerHeight) === (img.naturalWidth >= img.naturalHeight);
        if (!cover) { const bd = document.createElement('div'); bd.className = 'backdrop'; bd.style.backgroundImage = `url("${src}")`; layer.appendChild(bd); }
        const ph = document.createElement('div');
        ph.className = cover ? 'photo' : 'fit';
        ph.style.backgroundImage = `url("${src}")`;
        ph.style.filter = [f.css, editsFilter(ed, false, sc)].filter(Boolean).join(' ');
        let eff = item.effect || 'kenburns';
        if (eff === 'random') eff = ['kenburns', 'zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'pan-up', 'pan-down'][Math.floor(Math.random() * 7)];
        let mv;
        if (eff === 'kenburns') {
          const zin = Math.random() < .5, dx = (Math.random() * 6 - 3).toFixed(1), dy = (Math.random() * 6 - 3).toFixed(1);
          const a = 'scale(1.05) translate(0,0)', b = `scale(1.22) translate(${dx}%,${dy}%)`;
          mv = { from: zin ? a : b, to: zin ? b : a, origin: ['center', 'top left', 'top right', 'bottom left', 'bottom right'][Math.floor(Math.random() * 5)] };
        } else mv = { from: MOVES[eff][0], to: MOVES[eff][1], origin: 'center' };
        if (eff !== 'none') {
          ph.style.setProperty('--from', mv.from); ph.style.setProperty('--to', mv.to);
          ph.style.transformOrigin = mv.origin; ph.style.animation = `od-move ${dur}s ease-in-out forwards`;
        }
        const wrap = document.createElement('div'); wrap.style.cssText = 'position:absolute;inset:0'; wrap.style.transform = editsTransform(ed); wrap.appendChild(ph);
        if (ed && ed.fadeIn) { wrap.style.opacity = 0; wrap.style.transition = `opacity ${ed.fadeIn}s ease`; requestAnimationFrame(() => requestAnimationFrame(() => { wrap.style.opacity = 1; })); }
        if (ed && ed.fadeOut) setTimeout(() => { if (g === gen) { wrap.style.transition = `opacity ${ed.fadeOut}s ease`; wrap.style.opacity = 0; } }, Math.max(0, (item.duration || 10) - ed.fadeOut) * 1000);
        layer.appendChild(wrap); overlays();
        requestAnimationFrame(reveal);
        imgEnd = Date.now() + (item.duration || s.defaultImageDuration || 10) * 1000;
        timer = setTimeout(() => { if (g === gen) next(); }, (item.duration || s.defaultImageDuration || 10) * 1000);
      };
      img.onerror = () => fail('image illisible');
      img.src = src;
    }
  }
  function next() {
    let l = list();
    if (!l.length && myItems().length) { loop++; l = list(); } // tour où seuls des médias « 1 sur N » restaient
    if (!l.length) return showFallback();
    const idx = current ? l.findIndex(m => m.id === current.id) : -1;
    let n = idx >= 0 ? idx + 1 : lastIndex + 1;
    if (n >= l.length) { loop++; const l2 = list(); if (l2.length) { lastIndex = 0; return play(l2[0]); } return showFallback(); }
    lastIndex = n;
    play(l[n]);
  }
  function prev() {
    const l = list(); if (!l.length) return showFallback();
    const idx = current ? l.findIndex(m => m.id === current.id) : lastIndex;
    const n = ((idx >= 0 ? idx : 0) - 1 + l.length) % l.length;
    lastIndex = n; play(l[n]);
  }
  function onState(s) {
    const first = !state;
    state = normalize(s);
    const sc = myScreen();
    document.title = 'O Display — ' + (sc ? sc.name : 'Écran');
    if (first || !current) return next();
    const still = list().find(m => m.id === current.id) || myItems().find(i => i.uid === current.id && i.enabled);
    if (!still) { status('Liste mise à jour'); return next(); }
    current = resolveEntry(myItems().find(i => i.uid === current.id)) || current;
    applyWatermark(current); status('Liste mise à jour');
  }

  // ---------- Aperçu en direct ----------
  const canvas = document.createElement('canvas'); canvas.width = 480; canvas.height = 270;
  const ctx = canvas.getContext('2d');
  function drawCover(src, w, h, fit) {
    const W = canvas.width, H = canvas.height;
    const r = fit ? Math.min(W / w, H / h) : Math.max(W / w, H / h);
    ctx.drawImage(src, (W - w * r) / 2, (H - h * r) / 2, w * r, h * r);
  }
  function snapshot() {
    const W = canvas.width, H = canvas.height, s = settings();
    ctx.filter = 'none'; ctx.fillStyle = '#050505'; ctx.fillRect(0, 0, W, H);
    const item = current;
    if (item && curMedia && !curMedia.youtube) {
      ctx.filter = [flatFilter(item.filter), editsFilter(item.edits, true, H / 1080)].filter(Boolean).join(' ') || 'none';
      try {
        if (curMedia.tagName === 'VIDEO' && curMedia.videoWidth) drawCover(curMedia, curMedia.videoWidth, curMedia.videoHeight, true);
        else if (curMedia.tagName === 'IMG') drawCover(curMedia, curMedia.naturalWidth, curMedia.naturalHeight, false);
      } catch {}
      ctx.filter = 'none';
      if (item.watermark !== false) {
        const list = s.overlays || [], now = Date.now();
        list.forEach(o => {
          const f = ovFiles.get(o.file), wi = f && f.img; if (!wi || !wi.complete || !wi.naturalWidth || !ovAllowed(item, o) || !ovVisible(o, list, now)) return;
          const ww = W * o.size / 100, wh = o.frame === 'circle' ? ww : ww * wi.naturalHeight / wi.naturalWidth, m = Math.min(W, H) * o.margin / 100;
          const [v, h] = o.position === 'center' ? ['middle', 'center'] : o.position.split('-');
          const x = h === 'left' ? m : h === 'right' ? W - ww - m : (W - ww) / 2, y = v === 'top' ? m : v === 'bottom' ? H - wh - m : (H - wh) / 2;
          ctx.globalAlpha = o.opacity; if (o.frame === 'card') { ctx.fillStyle = hexA(o.bg, o.bgOp); ctx.fillRect(x, y, ww, wh); } ctx.drawImage(wi, x, y, ww, wh); ctx.globalAlpha = 1;
        });
      }
    } else if (!item) {
      ctx.fillStyle = '#FFFFFF'; ctx.font = '600 34px Inter, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(s.fallbackText || '', W / 2, H / 2 + 14);
    }
    return item;
  }
  function liveInfo(item) {
    let progress = null;
    if (curMedia && curMedia.tagName === 'VIDEO' && curMedia.duration) progress = curMedia.currentTime / curMedia.duration;
    let pos = null, dur = null;
    if (curMedia && curMedia.tagName === 'VIDEO' && curMedia.duration) { pos = curMedia.currentTime; dur = curMedia.duration; }
    else if (curMedia && curMedia.tagName === 'IMG' && current) { dur = current.duration; const left = paused ? imgRemain : Math.max(0, imgEnd - Date.now()); pos = Math.max(0, dur - left / 1000); progress = dur ? pos / dur : null; }
    else if (curMedia && curMedia.youtube) { const yt = $('#' + active)._yt; try { pos = yt.getCurrentTime(); dur = yt.getDuration(); progress = dur ? pos / dur : null; } catch {} }
    const apl = state && activePlaylist(myScreen());
    return { screen: screenId, at: Date.now(), playlist: apl ? apl.name : null, paused, pos, dur, item: item ? { id: item.id, name: item.name, type: item.type, youtubeId: item.youtubeId || null } : null, progress };
  }
  let lastFileWrite = 0;
  async function publishLive() {
    if (document.hidden && !document.fullscreenElement) { /* fenêtre masquée : on continue quand même */ }
    const item = snapshot();
    const info = liveInfo(item);
    const blob = (item && item.type === 'youtube') ? null : await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.7));
    bus.postMessage({ type: 'live', info, blob });
    if (Date.now() - lastFileWrite > 5000) {
      lastFileWrite = Date.now();
      try {
        const d = await lib.getDirectoryHandle(LIVE_DIR, { create: true });
        if (blob) { const w = await (await d.getFileHandle(screenId + '.jpg', { create: true })).createWritable(); await w.write(blob); await w.close(); }
        const w2 = await (await d.getFileHandle(screenId + '.json', { create: true })).createWritable(); await w2.write(JSON.stringify(info)); await w2.close();
      } catch {}
    }
  }

  async function begin() {
    $('#start').hidden = true;
    state = null;
    onState(await readConfig());
    bus.addEventListener('message', e => {
      const m = e.data || {};
      if (m.type === 'state') { onState(m.state); Cache.run(); }
      else if (m.type === 'cmd' && (!m.screen || m.screen === screenId)) {
        if (m.action === 'next') next();
        else if (m.action === 'prev') prev();
        else if (m.action === 'pause') togglePause();
        else if (m.action === 'reload') location.reload();
        // Seul le bouton « Fermer la fenêtre de diffusion » ferme cette fenêtre
        else if (m.action === 'close-window' && m.screen === screenId) { bus.postMessage({ type: 'closed', screen: screenId }); window.close(); }
        else if (m.action === 'play') { const e2 = myItems().find(x => x.uid === m.id); const r = e2 && resolveEntry(e2); if (r) play(r); }
      }
    });
    setInterval(async () => { try { const f = await libFile(CONFIG); if (f.lastModified !== configStamp) { onState(await readConfig()); Cache.run(); } } catch {} }, 5000);
    setInterval(publishLive, 1000);
    // Planification : changement de playlist à l'heure prévue (à la fin du média en cours)
    lastPl = (activePlaylist(myScreen()) || {}).id || null;
    setInterval(() => {
      if (!state) return;
      const p = activePlaylist(myScreen()), id = p ? p.id : null;
      if (id === lastPl) return;
      lastPl = id; status('Planification : ' + (p ? 'playlist « ' + p.name + ' »' : 'aucune playlist'), 6000);
      if (!current) next();
    }, 15000);
    Cache.run(); setInterval(() => Cache.run(), 60000);
  }
  function togglePause() {
    if (!current || !curMedia) return;
    const layer = $('#' + active), ph = layer.querySelector('.photo, .fit');
    if (!paused) {
      paused = true;
      if (curMedia.tagName === 'VIDEO') curMedia.pause();
      else if (curMedia.youtube) { try { layer._yt.pauseVideo(); } catch {} }
      else { clearTimeout(timer); imgRemain = Math.max(0, imgEnd - Date.now()); if (ph) ph.style.animationPlayState = 'paused'; }
      status('Pause');
    } else {
      paused = false;
      if (curMedia.tagName === 'VIDEO') curMedia.play().catch(() => {});
      else if (curMedia.youtube) { try { layer._yt.playVideo(); } catch {} }
      else { const g = gen; imgEnd = Date.now() + imgRemain; timer = setTimeout(() => { if (g === gen) next(); }, imgRemain); if (ph) ph.style.animationPlayState = 'running'; }
      status('Lecture');
    }
  }
  function fullscreen() { if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {}); }

  async function init(id) {
    screenId = id;
    document.body.classList.add('screen');
    $('#screen').hidden = false;
    let idle;
    const wake = () => { document.body.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => document.body.classList.add('idle'), 2500); };
    addEventListener('mousemove', wake); wake();
    $('#fsBtn').onclick = () => document.fullscreenElement ? document.exitFullscreen() : fullscreen();
    $('#toAdmin').onclick = () => { window.open('./', 'odm-gestion'); };
    document.addEventListener('dblclick', () => document.fullscreenElement ? document.exitFullscreen() : fullscreen());

    lib = await kvGet('dir'); cache = await kvGet('cache');
    if (!lib) {
      $('#start').hidden = false;
      $('#startMsg').textContent = "Aucun dossier de médiathèque n'est encore choisi sur cet ordinateur.";
      $('#startBtn').textContent = 'Ouvrir la gestion';
      $('#startBtn').onclick = () => { location.href = './'; };
      return;
    }
    if (await permitted(lib, false)) {
      begin();
      document.addEventListener('click', fullscreen, { once: true });
    } else {
      $('#start').hidden = false;
      $('#startBtn').onclick = async () => {
        if (await permitted(lib, true)) { if (cache) await permitted(cache, true); fullscreen(); begin(); }
        else $('#startMsg').textContent = "L'accès au dossier a été refusé. Réessaie et choisis « Autoriser ».";
      };
    }
  }
  return { init };
})();

