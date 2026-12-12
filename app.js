// O Display Manager — application web (gestion + écrans), sans serveur.
// Médiathèque et listes de diffusion (odm-config.json) dans un dossier choisi (PC ou NAS).
'use strict';

const $ = s => document.querySelector(s);
const CONFIG = 'odm-config.json';
const LIVE_DIR = '_ecrans';
const VIDEO_EXT = ['mp4', 'webm', 'mov', 'm4v', 'ogv', 'mkv'];
const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'];
const EFFECTS = ['none', 'zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'pan-up', 'pan-down', 'kenburns', 'random'];
const FILTER_NAMES = ['none', 'sepia', 'noir', 'vintage', 'pop', 'dream', 'warm', 'cool', 'dramatic', 'aquarelle'];
const FILTERS = {
  none: { css: '' },
  sepia: { css: 'sepia(.8) contrast(1.05)' },
  noir: { css: 'grayscale(1) contrast(1.25) brightness(.95)', cls: 'vignette' },
  vintage: { css: 'sepia(.45) saturate(.8) contrast(1.1) hue-rotate(-10deg) brightness(1.05)', cls: 'vignette' },
  pop: { css: 'saturate(1.8) contrast(1.15)' },
  dream: { css: 'saturate(1.2) brightness(1.08) blur(.6px)', cls: 'glow' },
  warm: { css: 'sepia(.25) saturate(1.3) hue-rotate(-8deg)' },
  cool: { css: 'saturate(1.1) hue-rotate(12deg) brightness(1.03)' },
  dramatic: { css: 'contrast(1.4) saturate(1.2) brightness(.9)', cls: 'vignette' },
  aquarelle: { css: 'url(#aquarelle) saturate(1.3) brightness(1.05)', flat: 'saturate(1.3) brightness(1.05) contrast(.95) blur(.4px)', imageOnly: true },
};
const flatFilter = f => (FILTERS[f] && (FILTERS[f].flat ?? FILTERS[f].css)) || '';
const MOVES = {
  'zoom-in': ['scale(1)', 'scale(1.18)'], 'zoom-out': ['scale(1.18)', 'scale(1)'],
  'pan-left': ['scale(1.15) translateX(4%)', 'scale(1.15) translateX(-4%)'], 'pan-right': ['scale(1.15) translateX(-4%)', 'scale(1.15) translateX(4%)'],
  'pan-up': ['scale(1.15) translateY(4%)', 'scale(1.15) translateY(-4%)'], 'pan-down': ['scale(1.15) translateY(-4%)', 'scale(1.15) translateY(4%)'],
  kenburns: ['scale(1.05)', 'scale(1.2) translate(-2%,-2%)'], random: ['scale(1.05)', 'scale(1.2) translate(2%,-2%)'], none: ['none', 'none'],
};
const DEFAULT_SETTINGS = {
  storeName: 'O Délices', defaultImageDuration: 10, transition: 'fade', transitionDuration: 1, sound: false, fallbackText: 'Bienvenue',
  watermark: { enabled: false, file: '', position: 'bottom-right', opacity: 0.85, size: 12, margin: 3 },
};

const bus = 'BroadcastChannel' in window ? new BroadcastChannel('odm') : { postMessage() {}, addEventListener() {} };
let lib = null, cache = null, state = null, configStamp = 0;

// ---------- Stockage local (mémorise les dossiers choisis) ----------
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('odm', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function kvGet(k) { const db = await idb(); return new Promise(res => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(undefined); }); }
async function kvSet(k, v) { const db = await idb(); return new Promise(res => { const t = db.transaction('kv', 'readwrite'); v === undefined ? t.objectStore('kv').delete(k) : t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = res; }); }
const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const fmtSize = b => b > 1e9 ? (b / 1e9).toFixed(1) + ' Go' : b > 1e6 ? Math.round(b / 1e6) + ' Mo' : Math.max(1, Math.round(b / 1e3)) + ' Ko';

// ---------- Dossiers ----------
const ext = n => (n.split('.').pop() || '').toLowerCase();
const kindOf = n => VIDEO_EXT.includes(ext(n)) ? 'video' : IMAGE_EXT.includes(ext(n)) ? 'image' : null;
async function permitted(h, ask) {
  if (!h) return false;
  const o = { mode: 'readwrite' };
  try {
    if (await h.queryPermission(o) === 'granted') return true;
    if (ask && await h.requestPermission(o) === 'granted') return true;
  } catch {}
  return false;
}
async function libFile(name) { return (await lib.getFileHandle(name)).getFile(); }
async function libExists(name) { try { await lib.getFileHandle(name); return true; } catch { return false; } }
// Lecture : copie locale si elle est complète, sinon le fichier de la médiathèque.
async function playFile(name) {
  if (cache) {
    try { const f = await (await cache.getFileHandle(name)).getFile(); const want = await sizeOf(name); if (!want || f.size === want) return f; } catch {}
  }
  return libFile(name);
}
const sizeCache = new Map();
async function sizeOf(name) {
  if (sizeCache.has(name)) return sizeCache.get(name);
  try { const s = (await libFile(name)).size; sizeCache.set(name, s); return s; } catch { return 0; }
}
async function listLibraryFiles() {
  const out = [];
  for await (const [name, h] of lib.entries()) {
    if (h.kind !== 'file' || name.startsWith('_') || name.startsWith('.') || name === CONFIG || /\.(crswap|part)$/i.test(name)) continue;
    if (kindOf(name)) out.push(name);
  }
  return out;
}

// ---------- Données ----------
function cleanSchedule(s = {}) {
  const t = v => (typeof v === 'string' && /^\d{2}:\d{2}$/.test(v) ? v : '');
  const d = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
  return { startDate: d(s.startDate), endDate: d(s.endDate), startTime: t(s.startTime), endTime: t(s.endTime),
    days: Array.isArray(s.days) ? [...new Set(s.days.map(Number).filter(n => n >= 0 && n <= 6))].sort() : [] };
}
function cleanEntry(it, base = {}, type = 'image') {
  const pick = (k, def) => it[k] !== undefined ? it[k] : (base[k] !== undefined ? base[k] : def);
  return {
    uid: base.uid || it.uid || uid(), ref: base.ref || it.ref,
    enabled: !!pick('enabled', true),
    duration: Math.min(3600, Math.max(2, Number(pick('duration', state ? state.settings.defaultImageDuration : 10)) || 10)),
    effect: EFFECTS.includes(pick('effect', '')) ? pick('effect') : (type === 'image' ? 'kenburns' : 'none'),
    filter: FILTER_NAMES.includes(pick('filter', '')) ? pick('filter') : 'none',
    watermark: !!pick('watermark', true),
    schedule: cleanSchedule(pick('schedule', {})),
  };
}
function normalize(s) {
  s = s && typeof s === 'object' ? s : {};
  const set = { ...DEFAULT_SETTINGS, ...(s.settings || {}) };
  set.watermark = { ...DEFAULT_SETTINGS.watermark, ...((s.settings || {}).watermark || {}) };
  let library = Array.isArray(s.library) ? s.library.filter(x => x && x.id) : [];
  let screens = Array.isArray(s.screens) ? s.screens.filter(x => x && x.id) : [];
  if (!s.library && Array.isArray(s.media)) { // ancienne version : une seule liste
    library = s.media.map(m => ({ id: m.file, type: kindOf(m.file), file: m.file, name: m.name || m.file }));
    screens = [{ id: 'ecran-1', name: 'Écran 1', items: s.media.map(m => ({ ...m, uid: uid(), ref: m.file })) }];
  }
  if (!screens.length) screens = [{ id: 'ecran-1', name: 'Écran 1', items: [] }];
  const byId = new Map(library.map(x => [x.id, x]));
  screens = screens.map(sc => ({ id: sc.id, name: String(sc.name || 'Écran').slice(0, 60),
    items: (sc.items || []).filter(i => byId.has(i.ref)).map(i => cleanEntry(i, i, byId.get(i.ref).type)) }));
  return { app: 'O Display Manager', format: 2, rev: s.rev || 0, settings: set, library, screens };
}
async function readConfig() {
  try { const f = await libFile(CONFIG); configStamp = f.lastModified; return normalize(JSON.parse(await f.text())); }
  catch { return normalize({}); }
}
async function writeConfig() {
  state.rev = (state.rev || 0) + 1;
  state.updatedAt = new Date().toISOString();
  const fh = await lib.getFileHandle(CONFIG, { create: true });
  const w = await fh.createWritable();
  await w.write(JSON.stringify(state, null, 2));
  await w.close();
  try { configStamp = (await fh.getFile()).lastModified; } catch {}
  bus.postMessage({ type: 'state', state });
}
// Ajoute à la médiathèque les fichiers présents dans le dossier, retire ceux qui ont disparu.
async function syncLibrary() {
  const files = await listLibraryFiles(), have = new Set(files);
  const known = new Set(state.library.filter(x => x.file).map(x => x.file));
  let changed = false;
  const before = state.library.length;
  state.library = state.library.filter(x => x.type === 'youtube' || have.has(x.file));
  if (state.library.length !== before) {
    changed = true;
    const ids = new Set(state.library.map(x => x.id));
    state.screens.forEach(sc => { sc.items = sc.items.filter(i => ids.has(i.ref)); });
  }
  for (const f of files.sort((a, b) => a.localeCompare(b, 'fr'))) {
    if (!known.has(f)) { state.library.push({ id: f, type: kindOf(f), file: f, name: f.replace(/\.[^.]+$/, ''), addedAt: new Date().toISOString() }); changed = true; }
  }
  if (changed) await writeConfig();
  return changed;
}
const libItem = id => state.library.find(x => x.id === id);
const resolveEntry = e => { const l = libItem(e.ref); return l ? { ...l, ...e, id: e.uid, name: l.name } : null; };

// ---------- Copie locale automatique ----------
const Cache = {
  status: { files: 0, bytes: 0, copying: '', pct: 0, error: '' },
  needed() {
    const s = new Set();
    state.screens.forEach(sc => sc.items.forEach(i => { const l = libItem(i.ref); if (l && l.file) s.add(l.file); }));
    const w = state.settings.watermark.file; if (w) s.add(w);
    return s;
  },
  async run() {
    if (!cache || !lib || !state || !navigator.locks) return;
    await navigator.locks.request('odm-cache', { ifAvailable: true }, async lock => {
      if (!lock) return;
      if (!(await permitted(cache, false))) { this.status.error = 'Accès au dossier local à autoriser'; return this.emit(); }
      const need = this.needed();
      const present = new Map();
      for await (const [name, h] of cache.entries()) if (h.kind === 'file') present.set(name, h);
      // effacer ce qui n'est plus dans aucune liste
      for (const [name] of present) {
        if (!need.has(name) && !name.startsWith('.')) { try { await cache.removeEntry(name); } catch {} present.delete(name); }
      }
      let files = 0, bytes = 0;
      for (const name of need) {
        let src; try { src = await libFile(name); } catch { continue; }
        let ok = false;
        if (present.has(name)) { try { ok = (await present.get(name).getFile()).size === src.size; } catch {} }
        if (!ok) {
          this.status.copying = name; this.status.pct = 0; this.emit();
          const tmp = name + '.part';
          try {
            const w = await (await cache.getFileHandle(tmp, { create: true })).createWritable();
            const r = src.stream().getReader(); let done = 0;
            for (;;) { const { value, done: end } = await r.read(); if (end) break; await w.write(value); done += value.length; const p = Math.round(done / src.size * 100); if (p !== this.status.pct) { this.status.pct = p; this.emit(); } }
            await w.close();
            try { await cache.removeEntry(name); } catch {}
            await (await cache.getFileHandle(tmp)).move(name);
            ok = true;
          } catch (e) { try { await cache.removeEntry(tmp); } catch {} this.status.error = 'Copie impossible : ' + name; }
        }
        if (ok) { files++; bytes += src.size; }
      }
      Object.assign(this.status, { files, bytes, copying: '', pct: 0 });
      this.emit();
    });
  },
  emit() { bus.postMessage({ type: 'cache', status: this.status }); if (window.onCacheStatus) window.onCacheStatus(this.status); },
};

// ---------- YouTube ----------
function youtubeId(url) {
  const m = String(url).trim().match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/) || String(url).trim().match(/^([\w-]{11})$/);
  return m ? m[1] : null;
}
let ytReady = null;
function loadYouTube() {
  if (ytReady) return ytReady;
  ytReady = new Promise((res, rej) => {
    window.onYouTubeIframeAPIReady = () => res(window.YT);
    const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; s.onerror = () => { ytReady = null; rej(new Error('YouTube injoignable')); };
    document.head.appendChild(s);
  });
  return ytReady;
}
const ytThumb = id => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

// =====================================================================
//                               ÉCRAN
// =====================================================================
const Screen = (() => {
  let screenId = '', current = null, lastIndex = -1, active = 'A', timer = null, watchdog = null, fallbackTimer = null, gen = 0;
  let curMedia = null; // élément affiché (video, img) pour l'aperçu en direct
  let paused = false, imgEnd = 0, imgRemain = 0;
  const wmCache = { name: '', url: '', img: null };
  const settings = () => (state && state.settings) || DEFAULT_SETTINGS;
  const myScreen = () => state && state.screens.find(s => s.id === screenId);
  const list = () => { const sc = myScreen(); return sc ? sc.items.map(resolveEntry).filter(e => e && ODSchedule.isActive(e)) : []; };

  function status(msg, ms) {
    const s = $('#status'); s.textContent = msg; s.classList.add('show');
    clearTimeout(status.t); status.t = setTimeout(() => s.classList.remove('show'), ms || 4000);
  }
  async function wmUrl(name) {
    if (wmCache.name === name) return wmCache.url;
    if (wmCache.url) URL.revokeObjectURL(wmCache.url);
    Object.assign(wmCache, { name, url: '', img: null });
    try { wmCache.url = URL.createObjectURL(await playFile(name)); const i = new Image(); i.src = wmCache.url; wmCache.img = i; } catch {}
    return wmCache.url;
  }
  async function applyWatermark(item) {
    const w = settings().watermark, el = $('#wm');
    const on = w.enabled && w.file && (!item || item.watermark !== false);
    if (!on) { el.style.opacity = 0; return; }
    const src = await wmUrl(w.file);
    if (!src) { el.style.opacity = 0; return; }
    if (el.src !== src) el.src = src;
    const m = (w.margin ?? 3) + 'vmin';
    Object.assign(el.style, { width: (w.size || 12) + 'vw', height: 'auto', top: 'auto', bottom: 'auto', left: 'auto', right: 'auto', transform: '' });
    if (w.position === 'center') Object.assign(el.style, { top: '50%', left: '50%', transform: 'translate(-50%,-50%)' });
    else { el.style[w.position.startsWith('top') ? 'top' : 'bottom'] = m; el.style[w.position.endsWith('left') ? 'left' : 'right'] = m; }
    el.style.opacity = w.opacity ?? .85;
  }
  async function showFallback() {
    const s = settings(), w = s.watermark;
    $('#fbText').textContent = s.fallbackText || 'Bienvenue';
    $('#fbSub').textContent = s.storeName || '';
    const logo = w.file ? await wmUrl(w.file) : '';
    $('#fbLogo').hidden = !logo; if (logo) $('#fbLogo').src = logo;
    $('#fallback').classList.add('show');
    $('#wm').style.opacity = 0;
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
    const s = settings(), fadeS = s.transition === 'none' ? 0 : (s.transitionDuration ?? 1);
    const nextId = active === 'A' ? 'B' : 'A', layer = $('#' + nextId), prev = $('#' + active);
    stopLayer(layer);
    layer.className = 'layer';
    layer.style.transition = `opacity ${fadeS}s ease`;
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

    if (item.type === 'youtube') {
      let YT; try { YT = await loadYouTube(); } catch { return fail('pas de connexion Internet'); }
      if (g !== gen) return;
      const box = document.createElement('div'); box.className = 'ytbox'; const holder = document.createElement('div'); box.appendChild(holder);
      if (f.css) box.style.filter = f.css;
      layer.appendChild(box);
      media = { youtube: item.youtubeId };
      layer._yt = new YT.Player(holder, {
        videoId: item.youtubeId, width: '100%', height: '100%',
        playerVars: { autoplay: 1, mute: s.sound ? 0 : 1, controls: 0, rel: 0, playsinline: 1, modestbranding: 1, iv_load_policy: 3, disablekb: 1, fs: 0 },
        events: {
          onReady: e => { try { e.target.setPlaybackQuality && e.target.setPlaybackQuality('highres'); if (!s.sound) e.target.mute(); e.target.playVideo(); } catch {} },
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
      if (f.css) v.style.filter = f.css;
      v.addEventListener('ended', () => { if (g === gen) next(); });
      v.addEventListener('error', () => fail('format non lu par le navigateur'));
      v.addEventListener('playing', reveal, { once: true });
      v.src = src; layer.appendChild(v); media = v;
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
        if (f.css) ph.style.filter = f.css;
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
        layer.appendChild(ph);
        requestAnimationFrame(reveal);
        imgEnd = Date.now() + (item.duration || s.defaultImageDuration || 10) * 1000;
        timer = setTimeout(() => { if (g === gen) next(); }, (item.duration || s.defaultImageDuration || 10) * 1000);
      };
      img.onerror = () => fail('image illisible');
      img.src = src;
    }
  }
  function next() {
    const l = list();
    if (!l.length) return showFallback();
    const idx = current ? l.findIndex(m => m.id === current.id) : -1;
    const n = idx >= 0 ? (idx + 1) % l.length : (lastIndex + 1) % l.length;
    lastIndex = n;
    play(l[n]);
  }
  function onState(s) {
    const first = !state;
    state = normalize(s);
    const sc = myScreen();
    document.title = 'O Display — ' + (sc ? sc.name : 'Écran');
    if (first || !current) return next();
    const still = list().find(m => m.id === current.id) || (sc && sc.items.find(i => i.uid === current.id && i.enabled));
    if (!still) { status('Liste mise à jour'); return next(); }
    current = resolveEntry(sc.items.find(i => i.uid === current.id)) || current;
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
      ctx.filter = flatFilter(item.filter) || 'none';
      try {
        if (curMedia.tagName === 'VIDEO' && curMedia.videoWidth) drawCover(curMedia, curMedia.videoWidth, curMedia.videoHeight, true);
        else if (curMedia.tagName === 'IMG') drawCover(curMedia, curMedia.naturalWidth, curMedia.naturalHeight, false);
      } catch {}
      ctx.filter = 'none';
      const w = s.watermark, wi = wmCache.img;
      if (w.enabled && item.watermark !== false && wi && wi.complete && wi.naturalWidth) {
        const ww = W * w.size / 100, wh = ww * wi.naturalHeight / wi.naturalWidth, m = Math.min(W, H) * (w.margin || 0) / 100;
        const x = w.position === 'center' ? (W - ww) / 2 : w.position.endsWith('left') ? m : W - ww - m;
        const y = w.position === 'center' ? (H - wh) / 2 : w.position.startsWith('top') ? m : H - wh - m;
        ctx.globalAlpha = w.opacity; ctx.drawImage(wi, x, y, ww, wh); ctx.globalAlpha = 1;
      }
    } else if (!item) {
      ctx.fillStyle = '#FFFFFF'; ctx.font = '600 34px Inter, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(s.fallbackText || 'Bienvenue', W / 2, H / 2 + 14);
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
    return { screen: screenId, at: Date.now(), paused, pos, dur, item: item ? { id: item.id, name: item.name, type: item.type, youtubeId: item.youtubeId || null } : null, progress };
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
        else if (m.action === 'pause') togglePause();
        else if (m.action === 'reload') location.reload();
        else if (m.action === 'play') { const e2 = myScreen() && myScreen().items.find(x => x.uid === m.id); const r = e2 && resolveEntry(e2); if (r) play(r); }
      }
    });
    setInterval(async () => { try { const f = await libFile(CONFIG); if (f.lastModified !== configStamp) { onState(await readConfig()); Cache.run(); } } catch {} }, 5000);
    setInterval(publishLive, 1000);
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

// =====================================================================
//                              GESTION
// =====================================================================
const Admin = (() => {
  let view = { type: 'live', id: null, filter: 'all' };
  let editing = null, libEditing = null;
  const thumbs = new Map();
  const live = new Map(); // écran -> { info, url }
  let displays = [];
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600); };
  const ICON = {
    tv: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="12" rx="2"></rect><path d="M8.5 20h7"></path></svg>',
    pause: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="2" width="3.5" height="12" rx="1" fill="#fff"></rect><rect x="9.5" y="2" width="3.5" height="12" rx="1" fill="#fff"></rect></svg>',
    play: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2l10 6-10 6z" fill="#fff"></path></svg>',
    next: '<svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true"><path d="M2 2v12l8-6zM10 2v12l7-6z" fill="#fff"></path></svg>',
  };
  const fmtTime = s => { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const typeName = t => t === 'video' ? 'Vidéo' : t === 'youtube' ? 'YouTube' : 'Photo';
  const liveOf = id => { const l = live.get(id); return l && Date.now() - l.info.at < 20000 ? l : null; };
  const screenById = id => state.screens.find(s => s.id === id);
  async function thumbUrl(name) {
    if (thumbs.has(name)) return thumbs.get(name);
    try { const u = URL.createObjectURL(await libFile(name)); thumbs.set(name, u); return u; } catch { return ''; }
  }
  async function save(msg) { try { await writeConfig(); render(); if (msg) toast(msg); Cache.run(); } catch (e) { toast('Enregistrement impossible : ' + e.message); } }

  // Remplit un cadre avec la vignette d'un élément de la bibliothèque
  function fillArt(el) {
    const l = libItem(el.dataset.ref); if (!l) return;
    const filter = flatFilter(el.dataset.filter || 'none');
    if (l.type === 'youtube') { const i = document.createElement('img'); i.src = ytThumb(l.youtubeId); i.alt = ''; i.style.filter = filter; el.prepend(i); return; }
    thumbUrl(l.file).then(url => {
      if (!url) return;
      const m = document.createElement(l.type === 'video' ? 'video' : 'img');
      if (l.type === 'video') {
        m.muted = true; m.preload = 'metadata'; m.src = url + '#t=1';
        m.addEventListener('loadedmetadata', () => { if (!el.querySelector('.badge') && m.duration && isFinite(m.duration)) { const b = document.createElement('span'); b.className = 'badge'; b.textContent = fmtTime(m.duration); el.appendChild(b); } });
      } else { m.src = url; m.alt = ''; }
      m.style.filter = filter; el.prepend(m);
    });
  }
  const fillAll = root => root.querySelectorAll('.art[data-ref]').forEach(fillArt);

  // ---------- Navigation ----------
  function go(v) {
    view = { ...view, ...v };
    document.querySelectorAll('.view').forEach(s => { s.hidden = s.id !== 'v-' + view.type; });
    render();
    document.querySelector('.content').scrollTo?.(0, 0);
  }
  document.querySelector('.side').addEventListener('click', e => {
    const b = e.target.closest('[data-view]'); if (!b) return;
    go({ type: b.dataset.view, id: b.dataset.id || null, filter: b.dataset.filter || view.filter });
  });
  function renderSide() {
    $('#sideScreens').innerHTML = state.screens.map(s => `<button class="nav ${view.type === 'screen' && view.id === s.id ? 'on' : ''}" data-view="screen" data-id="${esc(s.id)}">${ICON.tv}${esc(s.name)}${liveOf(s.id) ? '<span class="ldot" title="En diffusion"></span>' : ''}</button>`).join('');
    document.querySelectorAll('.side .nav[data-view]').forEach(b => {
      if (b.dataset.view === 'screen') return;
      b.classList.toggle('on', b.dataset.view === view.type && (b.dataset.view !== 'library' || b.dataset.filter === view.filter));
    });
    const c = { all: state.library.length, video: 0, image: 0, youtube: 0 };
    state.library.forEach(l => { c[l.type] = (c[l.type] || 0) + 1; });
    document.querySelectorAll('[data-count]').forEach(el => { el.textContent = c[el.dataset.count] || ''; });
    const n = state.screens.filter(s => liveOf(s.id)).length;
    $('#liveCount').textContent = n || '';
  }
  $('#addScreen').onclick = () => {
    const n = state.screens.length + 1;
    let id = 'ecran-' + n; while (state.screens.some(s => s.id === id)) id = 'ecran-' + uid().slice(0, 4);
    state.screens.push({ id, name: 'Écran ' + n, items: [] });
    view = { ...view, type: 'screen', id };
    save('Écran ajouté').then(() => go({}));
  };

  // ---------- Héros (ce qui passe en ce moment) ----------
  function heroHtml(sc, small) {
    const l = liveOf(sc.id), it = l && l.info.item;
    if (!l) return `<div class="hero ${small ? 'sm' : ''}"><div class="empty"><b>${esc(sc.name)} est fermé</b><span>L’écran ne diffuse pas en ce moment.</span><button class="btn primary" data-open="${esc(sc.id)}">Ouvrir l’écran</button></div></div>`;
    const img = it && it.type === 'youtube' ? ytThumb(it.youtubeId) : l.url;
    const info = l.info, pct = info.progress != null ? Math.round(info.progress * 100) : null;
    const meta = it ? [typeName(it.type), info.dur ? fmtTime(info.pos) + ' sur ' + fmtTime(info.dur) : ''].filter(Boolean).join(' · ') : 'Rien n’est programmé en ce moment';
    return `<div class="hero ${small ? 'sm' : ''}">${img ? `<img class="shot" src="${img}" alt="">` : ''}<div class="shade"></div>
      <div class="pill ${info.paused ? 'paused' : ''}"><i></i>${info.paused ? 'En pause' : 'En direct'}${small ? ' · ' + esc(sc.name) : ''}</div>
      <div class="cap"><div class="t"><b>${esc(it ? it.name : 'Écran d’attente')}</b><span>${esc(meta)}</span>${pct != null ? `<div class="prog"><i style="width:${pct}%"></i></div>` : ''}</div>
      ${it ? `<button class="glass" data-cmd="pause" data-sc="${esc(sc.id)}" aria-label="${info.paused ? 'Reprendre' : 'Pause'}">${info.paused ? ICON.play : ICON.pause}</button>` : ''}
      <button class="glass" data-cmd="next" data-sc="${esc(sc.id)}" aria-label="Élément suivant">${ICON.next}</button></div></div>`;
  }
  document.addEventListener('click', e => {
    if ($('#app').hidden) return;
    const c = e.target.closest('[data-cmd]'); if (c) { bus.postMessage({ type: 'cmd', screen: c.dataset.sc, action: c.dataset.cmd }); return; }
    const o = e.target.closest('[data-open]'); if (o) openScreen(o.dataset.open);
  });

  // ---------- En direct ----------
  function renderLive() {
    const n = state.screens.filter(s => liveOf(s.id)).length;
    $('#liveSub').textContent = n ? `${n} écran${n > 1 ? 's' : ''} sur ${state.screens.length} en diffusion` : 'Aucun écran ouvert pour le moment';
    $('#liveGrid').innerHTML = state.screens.map(sc => `<div style="display:flex;flex-direction:column;gap:10px">${heroHtml(sc, true)}
      <div class="between"><button class="link" data-view-screen="${esc(sc.id)}" style="color:var(--ink);font-weight:600;font-size:15px">${esc(sc.name)} ›</button><span class="subt" style="margin:0">${sc.items.filter(i => i.enabled).length} élément(s) dans la boucle</span></div></div>`).join('');
  }
  $('#liveGrid').addEventListener('click', e => { const b = e.target.closest('[data-view-screen]'); if (b) go({ type: 'screen', id: b.dataset.viewScreen }); });
  $('#openAll').onclick = () => { let blocked = false; state.screens.forEach(s => { if (!liveOf(s.id) && !openScreen(s.id)) blocked = true; }); if (blocked) toast('Fenêtre bloquée : autorise les pop-up pour ce site'); };

  // ---------- Page d'un écran ----------
  const curScreen = () => screenById(view.id) || state.screens[0];
  function loopLength(sc) {
    let t = 0, unknown = false;
    sc.items.filter(i => i.enabled && ODSchedule.isActive(i)).forEach(i => { const l = libItem(i.ref); if (!l) return; if (l.type === 'image') t += i.duration; else unknown = true; });
    return { t, unknown };
  }
  function renderScreen() {
    const sc = curScreen(); if (!sc) return;
    view.id = sc.id;
    $('#scTitle').textContent = sc.name;
    const key = lsGet('odm-display-' + sc.id), d = key && displays.find(x => displayKey(x) === key);
    const ready = Cache.status;
    $('#scSub').textContent = [d ? displayName(d) : key ? key.split('@')[0] : 'Écran principal', cache ? (ready.copying ? 'copie locale en cours' : 'copie locale à jour') : null].filter(Boolean).join(' · ');
    $('#scHero').innerHTML = heroHtml(sc, false);
    const active = sc.items.filter(i => i.enabled && ODSchedule.isActive(i)).length;
    const ll = loopLength(sc);
    $('#scLoop').textContent = sc.items.length ? `${active} sur ${sc.items.length} en ce moment${ll.t ? ' · photos : ' + fmtTime(ll.t) : ''}${ll.unknown ? ' + vidéos' : ''}` : '';
    const l = liveOf(sc.id), playing = l && l.info.item && l.info.item.id;
    $('#items').innerHTML = sc.items.map((e, i) => {
      const li = libItem(e.ref); if (!li) return '';
      const wait = e.enabled && !ODSchedule.isActive(e);
      return `<button class="card ${e.enabled ? '' : 'off'} ${wait ? 'wait' : ''}" draggable="true" data-uid="${esc(e.uid)}">
        <div class="art" data-ref="${esc(e.ref)}" data-filter="${esc(e.filter)}">${playing === e.uid ? '<span class="now"><i></i>À l’écran</span>' : `<span class="num">${i + 1}</span>`}${li.type === 'image' ? `<span class="badge">${e.duration} s</span>` : li.type === 'youtube' ? '<span class="badge">YouTube</span>' : ''}</div>
        <span class="t">${esc(li.name)}</span><span class="s">${esc(e.enabled ? ODSchedule.describe(e) : 'Désactivé')}</span></button>`;
    }).join('') + `<button class="card add" id="addItem"><div class="art" aria-hidden="true">＋</div><span class="t" style="color:var(--blue)">Ajouter</span><span class="s">Depuis la bibliothèque</span></button>`;
    fillAll($('#items'));
  }
  $('#scOpen').onclick = () => openScreen(curScreen().id);
  $('#items').addEventListener('click', e => {
    if (e.target.closest('#addItem')) return openPicker();
    const c = e.target.closest('.card[data-uid]'); if (!c) return;
    const it = curScreen().items.find(x => x.uid === c.dataset.uid); if (it) openEdit(it);
  });
  // Glisser-déposer pour réordonner
  let dragUid = null;
  $('#items').addEventListener('dragstart', e => { const c = e.target.closest('.card[data-uid]'); if (!c) return; dragUid = c.dataset.uid; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragUid); });
  $('#items').addEventListener('dragover', e => { const c = e.target.closest('.card[data-uid]'); if (!dragUid || !c) return; e.preventDefault(); e.stopPropagation(); document.querySelectorAll('.drag-over').forEach(x => x.classList.remove('drag-over')); c.classList.add('drag-over'); });
  $('#items').addEventListener('drop', e => {
    const c = e.target.closest('.card[data-uid]'); if (!dragUid || !c) return; e.preventDefault(); e.stopPropagation();
    const sc = curScreen(), from = sc.items.findIndex(x => x.uid === dragUid), to = sc.items.findIndex(x => x.uid === c.dataset.uid);
    dragUid = null; if (from < 0 || to < 0 || from === to) return render();
    const [m] = sc.items.splice(from, 1); sc.items.splice(to, 0, m); save('Ordre modifié');
  });
  $('#items').addEventListener('dragend', () => { dragUid = null; document.querySelectorAll('.drag-over').forEach(x => x.classList.remove('drag-over')); });

  // Ajouter depuis la bibliothèque
  function openPicker() { $('#pickScreen').textContent = curScreen().name; renderPicker(); $('#pickDlg').showModal(); }
  function renderPicker() {
    const sc = curScreen();
    $('#pickList').innerHTML = state.library.length ? state.library.map(l => {
      const n = sc.items.filter(i => i.ref === l.id).length;
      return `<button type="button" class="card" data-add="${esc(l.id)}"><div class="art" data-ref="${esc(l.id)}">${n ? '<span class="now" style="background:var(--blue)">✓ Dans la liste</span>' : ''}</div><span class="t">${esc(l.name)}</span><span class="s">${typeName(l.type)} · cliquer pour ajouter</span></button>`;
    }).join('') : '<div class="empty-note" style="grid-column:1/-1">La bibliothèque est vide. Importe d’abord des vidéos ou des photos.</div>';
    fillAll($('#pickList'));
  }
  $('#pickList').addEventListener('click', e => {
    const b = e.target.closest('[data-add]'); if (!b) return;
    const l = libItem(b.dataset.add); curScreen().items.push(cleanEntry({ ref: l.id }, {}, l.type));
    save('Ajouté à « ' + curScreen().name + ' »').then(renderPicker);
  });

  // Options de l'écran
  $('#scOptions').onclick = () => {
    const sc = curScreen(); $('#scName').value = sc.name;
    const saved = lsGet('odm-display-' + sc.id) || '';
    const opts = ['<option value="">Écran principal / fenêtre actuelle</option>'].concat(displays.map(d => `<option value="${esc(displayKey(d))}">${esc(displayName(d))}</option>`));
    if (saved && !displays.some(d => displayKey(d) === saved)) opts.push(`<option value="${esc(saved)}">${esc(saved.split('@')[0])} (non détecté)</option>`);
    $('#scDisplay').innerHTML = opts.join(''); $('#scDisplay').value = saved;
    $('#scDelete').hidden = state.screens.length < 2;
    $('#scDlg').showModal();
  };
  $('#scDlg').addEventListener('close', () => {
    if ($('#scDlg').returnValue !== 'save') return;
    const sc = curScreen(); sc.name = $('#scName').value.trim().slice(0, 60) || sc.name;
    lsSet('odm-display-' + sc.id, $('#scDisplay').value || null);
    save('Écran enregistré');
  });
  $('#scDelete').onclick = () => {
    const sc = curScreen(); if (state.screens.length < 2 || !confirm(`Supprimer l’écran « ${sc.name} » et sa liste ? Les fichiers restent dans la bibliothèque.`)) return;
    $('#scDlg').close('cancel'); state.screens = state.screens.filter(s => s.id !== sc.id);
    view = { ...view, type: 'live', id: null }; save('Écran supprimé').then(() => go({}));
  };

  // ---------- Écrans physiques ----------
  async function loadDisplays(ask) {
    if (!('getScreenDetails' in window)) return false;
    try {
      if (!ask) { const p = await navigator.permissions.query({ name: 'window-management' }); if (p.state !== 'granted') return false; }
      const d = await window.getScreenDetails();
      displays = d.screens; d.onscreenschange = () => { displays = d.screens; render(); };
      return true;
    } catch { return false; }
  }
  const displayKey = d => `${d.label || 'Écran'}@${d.left},${d.top}`;
  const displayName = d => `${d.label || 'Écran'} · ${d.width}×${d.height}${d.isPrimary ? ' · principal' : ''}`;
  $('#detect').onclick = async () => {
    if (!('getScreenDetails' in window)) return toast('Détection disponible dans Edge ou Chrome');
    if (await loadDisplays(true)) { render(); toast(displays.length + ' écran(s) détecté(s)'); } else toast('Autorisation refusée');
  };
  function openScreen(id) {
    const key = lsGet('odm-display-' + id), d = key && displays.find(x => displayKey(x) === key);
    const feat = d ? `popup,left=${d.availLeft},top=${d.availTop},width=${d.availWidth},height=${d.availHeight}` : 'popup,width=1280,height=720';
    const w = window.open('./?ecran=' + encodeURIComponent(id), 'odm-' + id, feat);
    if (!w) { toast('Fenêtre bloquée : autorise les pop-up pour ce site'); return false; }
    return true;
  }

  // ---------- Fiche d'un élément de liste ----------
  $('#dDays').innerHTML = [1, 2, 3, 4, 5, 6, 0].map(d => `<label><input type="checkbox" value="${d}">${ODSchedule.DAYS[d]}</label>`).join('');
  const formSchedule = () => ({ startDate: $('#dStart').value, endDate: $('#dEnd').value, startTime: $('#dFrom').value, endTime: $('#dTo').value,
    days: [...$('#dDays').querySelectorAll('input:checked')].map(i => +i.value) });
  function setSchedule(s) {
    $('#dStart').value = s.startDate || ''; $('#dEnd').value = s.endDate || ''; $('#dFrom').value = s.startTime || ''; $('#dTo').value = s.endTime || '';
    $('#dDays').querySelectorAll('input').forEach(i => { i.checked = (s.days || []).includes(+i.value); });
    updateSummary();
  }
  function updateSummary() { $('#dSummary').textContent = 'Diffusé : ' + ODSchedule.describe({ schedule: formSchedule() }).toLowerCase(); }
  $('#form').addEventListener('input', () => { updateSummary(); updatePreview(); });
  $('#form').addEventListener('change', () => { updateSummary(); updatePreview(); });
  $('#presets').addEventListener('click', e => {
    const b = e.target.closest('[data-preset]'); if (!b) return;
    const s = formSchedule();
    switch (b.dataset.preset) {
      case 'always': return setSchedule({});
      case 'weekend': s.days = [6, 0]; break;
      case 'sat': s.days = [6]; break;
      case 'sun': s.days = [0]; break;
      case 'week': s.days = [1, 2, 3, 4, 5]; break;
      case 'morning': s.startTime = '08:00'; s.endTime = '12:00'; break;
      case 'afternoon': s.startTime = '12:00'; s.endTime = '19:00'; break;
    }
    setSchedule(s);
  });
  function placeWm(img, w) {
    Object.assign(img.style, { width: w.size + '%', opacity: w.opacity, top: 'auto', bottom: 'auto', left: 'auto', right: 'auto', transform: '' });
    const m = w.margin + '%';
    if (w.position === 'center') Object.assign(img.style, { top: '50%', left: '50%', transform: 'translate(-50%,-50%)' });
    else { img.style[w.position.startsWith('top') ? 'top' : 'bottom'] = m; img.style[w.position.endsWith('left') ? 'left' : 'right'] = m; }
  }
  async function fillPreview(box, l) {
    box.innerHTML = '';
    if (l.type === 'youtube') { const i = document.createElement('img'); i.className = 'yt'; i.src = ytThumb(l.youtubeId); i.alt = ''; box.appendChild(i); }
    else {
      const url = await thumbUrl(l.file);
      if (l.type === 'video') { const v = document.createElement('video'); Object.assign(v, { muted: true, autoplay: true, loop: true, playsInline: true, src: url }); box.appendChild(v); }
      else { const d = document.createElement('div'); d.className = 'ph'; d.style.backgroundImage = `url("${url}")`; box.appendChild(d); }
    }
  }
  function updatePreview() {
    if (!editing) return;
    const box = $('#dPreview'), f = $('#dFilter').value, l = libItem(editing.ref);
    box.classList.toggle('vignette', !!(FILTERS[f] && FILTERS[f].cls === 'vignette'));
    const media = box.querySelector('.ph, video, img.yt'); if (media) media.style.filter = flatFilter(f);
    if (l.type === 'image') {
      const ph = box.querySelector('.ph'), mv = MOVES[$('#dEffect').value] || MOVES.none;
      if (ph) {
        ph.style.setProperty('--from', mv[0]); ph.style.setProperty('--to', mv[1]);
        ph.style.animation = 'none'; void ph.offsetWidth;
        ph.style.animation = mv[0] === 'none' ? 'none' : `od-move ${Math.min(+$('#dDur').value || 8, 8)}s ease-in-out infinite alternate`;
      }
    }
    const wm = box.querySelector('.wm'); if (wm) wm.style.display = $('#dWm').checked ? '' : 'none';
  }
  async function openEdit(e) {
    editing = e; const l = libItem(e.ref);
    $('#dTitle').textContent = l.name;
    $('#dName').value = l.name; $('#dDur').value = e.duration; $('#dEffect').value = e.effect;
    $('#dFilter').value = e.filter; $('#dWm').checked = e.watermark !== false; $('#dOn').checked = e.enabled;
    $('#imgOpts').hidden = l.type !== 'image';
    $('#dFilter').querySelector('[value="aquarelle"]').disabled = l.type !== 'image';
    await fillPreview($('#dPreview'), l);
    const w = state.settings.watermark;
    if (w.enabled && w.file) { const u = await thumbUrl(w.file); if (u) { const img = document.createElement('img'); img.className = 'wm'; img.src = u; img.alt = ''; placeWm(img, w); $('#dPreview').appendChild(img); } }
    setSchedule(e.schedule || {});
    updatePreview();
    $('#dlg').showModal();
  }
  $('#dlg').addEventListener('close', () => {
    const e = editing; editing = null; $('#dPreview').innerHTML = '';
    if ($('#dlg').returnValue !== 'save' || !e) return;
    const sc = curScreen(), i = sc.items.findIndex(x => x.uid === e.uid); if (i < 0) return;
    const l = libItem(e.ref);
    const nm = $('#dName').value.trim(); if (nm) l.name = nm.slice(0, 120);
    sc.items[i] = cleanEntry({ enabled: $('#dOn').checked, duration: +$('#dDur').value, effect: $('#dEffect').value, filter: $('#dFilter').value, watermark: $('#dWm').checked, schedule: formSchedule() }, sc.items[i], l.type);
    save('Enregistré · appliqué au prochain passage');
  });
  $('#dDelete').onclick = () => {
    if (!editing) return; const e = editing; $('#dlg').close('cancel');
    const sc = curScreen(); sc.items = sc.items.filter(x => x.uid !== e.uid);
    save('Retiré de la liste · le fichier reste dans la bibliothèque');
  };
  $('#dPlay').onclick = () => {
    if (!editing) return; const sc = curScreen();
    bus.postMessage({ type: 'cmd', screen: sc.id, action: 'play', id: editing.uid });
    toast(liveOf(sc.id) ? 'Affiché à l’écran' : 'Ouvre d’abord l’écran');
  };

  // ---------- Bibliothèque ----------
  function renderLibrary() {
    const f = view.filter || 'all';
    document.querySelectorAll('#libSeg button').forEach(b => b.classList.toggle('on', b.dataset.f === f));
    const list = state.library.filter(l => f === 'all' || l.type === f);
    const c = { video: 0, image: 0, youtube: 0 }; state.library.forEach(l => { c[l.type]++; });
    $('#libSub').textContent = `${state.library.length} élément${state.library.length > 1 ? 's' : ''} · ${c.video} vidéo${c.video > 1 ? 's' : ''}, ${c.image} photo${c.image > 1 ? 's' : ''}, ${c.youtube} lien${c.youtube > 1 ? 's' : ''} YouTube`;
    $('#folderLine').textContent = 'Dossier : ' + lib.name;
    $('#library').innerHTML = list.length ? list.map(l => {
      const on = state.screens.filter(s => s.items.some(i => i.ref === l.id)).map(s => s.name);
      return `<button class="card" data-lib="${esc(l.id)}"><div class="art" data-ref="${esc(l.id)}">${l.type === 'youtube' ? '<span class="badge">YouTube</span>' : ''}</div>
        <span class="t">${esc(l.name)}</span><span class="s">${on.length ? 'Sur : ' + esc(on.join(', ')) : 'Pas encore diffusé'}</span></button>`;
    }).join('') : `<div class="empty-note" style="grid-column:1/-1">${f === 'all' ? 'Ta bibliothèque est vide. Glisse des fichiers ci-dessus ou copie-les dans le dossier.' : 'Rien dans cette catégorie.'}</div>`;
    fillAll($('#library'));
  }
  $('#libSeg').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (b) go({ type: 'library', filter: b.dataset.f }); });
  $('#library').addEventListener('click', e => { const c = e.target.closest('[data-lib]'); if (c) openLib(libItem(c.dataset.lib)); });
  async function openLib(l) {
    libEditing = l;
    $('#lTitle').textContent = l.name; $('#lName').value = l.name;
    renderLibScreens();
    let info = typeName(l.type);
    if (l.file) { const s = await sizeOf(l.file); info += ' · ' + l.file + (s ? ' · ' + fmtSize(s) : ''); } else info += ' · youtube.com/watch?v=' + l.youtubeId;
    $('#lInfo').textContent = info;
    await fillPreview($('#lPreview'), l);
    $('#libDlg').showModal();
  }
  function renderLibScreens() {
    const l = libEditing;
    $('#lScreens').innerHTML = state.screens.map(s => `<button type="button" class="chip ${s.items.some(i => i.ref === l.id) ? 'on' : ''}" data-ls="${esc(s.id)}">${s.items.some(i => i.ref === l.id) ? '✓ ' : ''}${esc(s.name)}</button>`).join('');
  }
  $('#lScreens').addEventListener('click', e => {
    const b = e.target.closest('[data-ls]'); if (!b || !libEditing) return;
    const sc = screenById(b.dataset.ls), l = libEditing;
    if (sc.items.some(i => i.ref === l.id)) { sc.items = sc.items.filter(i => i.ref !== l.id); save('Retiré de « ' + sc.name + ' »'); }
    else { sc.items.push(cleanEntry({ ref: l.id }, {}, l.type)); save('Ajouté à « ' + sc.name + ' »'); }
    renderLibScreens();
  });
  $('#libDlg').addEventListener('close', () => {
    const l = libEditing; libEditing = null; $('#lPreview').innerHTML = '';
    if (!l) return; const nm = $('#lName').value.trim();
    if (nm && nm !== l.name) { l.name = nm.slice(0, 120); save('Nom enregistré'); }
  });
  $('#lDelete').onclick = async () => {
    const l = libEditing; if (!l) return;
    const used = state.screens.filter(s => s.items.some(i => i.ref === l.id)).map(s => s.name);
    if (!confirm(`Supprimer « ${l.name} »${l.file ? ' et effacer le fichier du dossier' : ''} ?${used.length ? '\nIl sera aussi retiré de : ' + used.join(', ') + '.' : ''}`)) return;
    libEditing = null; $('#libDlg').close('cancel');
    if (l.file) { try { await lib.removeEntry(l.file); } catch {} if (thumbs.has(l.file)) { URL.revokeObjectURL(thumbs.get(l.file)); thumbs.delete(l.file); } sizeCache.delete(l.file); }
    state.library = state.library.filter(x => x.id !== l.id);
    state.screens.forEach(s => { s.items = s.items.filter(i => i.ref !== l.id); });
    save('Supprimé');
  };
  // Import
  async function uniqueName(name) {
    const clean = name.replace(/[\\/:*?"<>|]/g, '-');
    if (!(await libExists(clean))) return clean;
    const dot = clean.lastIndexOf('.'), base = dot > 0 ? clean.slice(0, dot) : clean, ex = dot > 0 ? clean.slice(dot) : '';
    for (let n = 2; ; n++) { const c = `${base} (${n})${ex}`; if (!(await libExists(c))) return c; }
  }
  async function copyIn(file, name, onProgress) {
    const tmp = name + '.part';
    const w = await (await lib.getFileHandle(tmp, { create: true })).createWritable();
    const reader = file.stream().getReader(); let done = 0;
    try {
      for (;;) { const { value, done: end } = await reader.read(); if (end) break; await w.write(value); done += value.length; onProgress && onProgress(done / (file.size || 1)); }
      await w.close();
      await (await lib.getFileHandle(tmp)).move(name);
    } catch (e) { try { await w.abort(); } catch {} try { await lib.removeEntry(tmp); } catch {} throw e; }
  }
  async function importFiles(files) {
    if (view.type !== 'library') go({ type: 'library' });
    for (const file of files) {
      if (!kindOf(file.name)) { toast('Format non pris en charge : ' + file.name); continue; }
      const row = document.createElement('div'); row.className = 'up';
      row.innerHTML = `<span>${esc(file.name)}</span><div class="bar"><i></i></div><span>0 %</span>`; $('#uploads').appendChild(row);
      try {
        const name = await uniqueName(file.name);
        await copyIn(file, name, p => { row.querySelector('i').style.width = Math.round(p * 100) + '%'; row.lastChild.textContent = Math.round(p * 100) + ' %'; });
      } catch { toast('Copie impossible : ' + file.name); }
      row.remove();
    }
    await syncLibrary(); render(); toast('Import terminé');
  }
  $('#file').onchange = e => { importFiles([...e.target.files]); e.target.value = ''; };
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach(ev => document.addEventListener(ev, e => { if (dragUid || !e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return; e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => document.addEventListener(ev, e => { if (dragUid) return; if (ev === 'drop' || e.target === drop) drop.classList.remove('over'); }));
  document.addEventListener('drop', e => { if (dragUid || !e.dataTransfer || !e.dataTransfer.files.length || $('#app').hidden) return; e.preventDefault(); importFiles([...e.dataTransfer.files]); });
  $('#ytForm').onsubmit = async e => {
    e.preventDefault();
    const id = youtubeId($('#ytUrl').value);
    if (!id) return toast('Lien YouTube non reconnu');
    if (state.library.some(l => l.id === 'yt:' + id)) return toast('Déjà dans la bibliothèque');
    let name = 'Vidéo YouTube';
    try { const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id)); if (r.ok) name = (await r.json()).title || name; } catch {}
    state.library.push({ id: 'yt:' + id, type: 'youtube', youtubeId: id, name: name.slice(0, 120), addedAt: new Date().toISOString() });
    $('#ytUrl').value = ''; save('Lien YouTube ajouté');
  };

  // ---------- Filigrane ----------
  const wmForm = () => ({ enabled: $('#wmEnabled').checked, position: $('#wmPos').value, opacity: +$('#wmOp').value, size: +$('#wmSize').value, margin: +$('#wmMargin').value });
  async function wmRefresh() {
    const w = { ...state.settings.watermark, ...wmForm() };
    $('#wmOpV').textContent = Math.round(w.opacity * 100) + ' %'; $('#wmSizeV').textContent = w.size + ' % de la largeur'; $('#wmMarginV').textContent = w.margin + ' %';
    $('#wmName').textContent = w.file ? 'Logo enregistré dans la bibliothèque' : 'Aucun logo choisi';
    const img = $('#wmImg'), u = w.file ? await thumbUrl(w.file) : '';
    if (u) { img.src = u; img.style.display = w.enabled ? '' : 'none'; placeWm(img, w); } else img.style.display = 'none';
  }
  function fillWatermark() {
    const w = state.settings.watermark;
    $('#wmEnabled').checked = w.enabled; $('#wmPos').value = w.position; $('#wmOp').value = w.opacity; $('#wmSize').value = w.size; $('#wmMargin').value = w.margin;
    wmRefresh();
  }
  ['#wmEnabled', '#wmPos', '#wmOp', '#wmSize', '#wmMargin'].forEach(s => $(s).addEventListener('input', wmRefresh));
  $('#wmFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    if (kindOf(f.name) !== 'image') return toast('Choisis une image (PNG transparent conseillé)');
    const name = '_filigrane-' + Date.now().toString(36) + '.' + ext(f.name);
    try {
      await copyIn(f, name);
      const old = state.settings.watermark.file;
      state.settings.watermark = { ...state.settings.watermark, ...wmForm(), file: name, enabled: true };
      if (old && old !== name) { try { await lib.removeEntry(old); } catch {} }
      await save('Logo enregistré'); fillWatermark();
    } catch { toast('Copie du logo impossible'); }
  };
  $('#wmSave').onclick = () => { state.settings.watermark = { ...state.settings.watermark, ...wmForm() }; save('Filigrane enregistré'); };

  // ---------- Réglages ----------
  function applyTheme(t) {
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
    document.querySelectorAll('#themeSeg button').forEach(b => b.classList.toggle('on', b.dataset.themeSet === (t || 'auto')));
  }
  $('#themeSeg').addEventListener('click', e => { const b = e.target.closest('[data-theme-set]'); if (!b) return; const t = b.dataset.themeSet; lsSet('odm-theme', t === 'auto' ? null : t); applyTheme(t); });
  function fillSettings() {
    const s = state.settings;
    $('#sName').value = s.storeName; $('#sFallback').value = s.fallbackText; $('#sDur').value = s.defaultImageDuration;
    $('#sTrans').value = s.transition; $('#sTransDur').value = s.transitionDuration; $('#sSound').checked = s.sound;
    $('#autostart').checked = lsGet('odm-autostart') === '1';
    $('#libFolder').textContent = lib.name;
    $('#cacheOff').hidden = !cache; $('#cachePick').textContent = cache ? 'Changer…' : 'Choisir un dossier…';
    $('#displaysInfo').textContent = displays.length ? displays.map(displayName).join(' — ') : 'Pour choisir sur quel écran s’affiche chaque liste';
    applyTheme(lsGet('odm-theme') || 'auto');
    showCache(Cache.status);
  }
  $('#sSave').onclick = () => {
    Object.assign(state.settings, {
      storeName: $('#sName').value.slice(0, 80), fallbackText: $('#sFallback').value.slice(0, 120),
      defaultImageDuration: Math.min(3600, Math.max(2, +$('#sDur').value || 10)), transition: $('#sTrans').value,
      transitionDuration: Math.min(5, Math.max(0, +$('#sTransDur').value || 0)), sound: $('#sSound').checked,
    });
    save('Réglages enregistrés');
  };
  $('#autostart').onchange = e => { lsSet('odm-autostart', e.target.checked ? '1' : null); toast(e.target.checked ? 'Les écrans s’ouvriront au lancement' : 'Lancement automatique désactivé'); };
  $('#cachePick').onclick = async () => {
    try {
      const h = await window.showDirectoryPicker({ id: 'odm-cache', mode: 'readwrite', startIn: 'videos' });
      if (lib && await h.isSameEntry(lib)) return toast('Choisis un dossier différent de la bibliothèque');
      cache = h; await kvSet('cache', h); fillSettings(); toast('Copie locale activée'); Cache.run();
    } catch (e) { if (e.name !== 'AbortError') toast('Impossible d’utiliser ce dossier'); }
  };
  $('#cacheOff').onclick = async () => { cache = null; await kvSet('cache', undefined); fillSettings(); toast('Copie locale désactivée · le dossier n’est pas effacé'); };
  function showCache(st) {
    const el = $('#cacheStatus'); if (!el) return;
    el.textContent = !cache ? 'Les fichiers des listes sont copiés sur ce PC et effacés quand ils sont retirés. Lecture plus fluide.'
      : st.copying ? `Dossier « ${cache.name} » · copie en cours : ${st.copying} (${st.pct} %)`
      : st.error ? `Dossier « ${cache.name} » · ${st.error}`
      : `Dossier « ${cache.name} » · ${st.files} fichier${st.files > 1 ? 's' : ''} · ${fmtSize(st.bytes || 0)}`;
  }
  window.onCacheStatus = st => { showCache(st); };
  $('#changeFolder').onclick = () => pick();
  $('#rescan').onclick = async () => { sizeCache.clear(); state = await readConfig(); await syncLibrary(); render(); toast('Bibliothèque actualisée'); };
  let deferred = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('#installRow').hidden = false; });
  $('#installBtn').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('#installRow').hidden = true; };

  // ---------- Rendu global ----------
  function render() {
    if (!state || $('#app').hidden) return;
    renderSide();
    if (view.type === 'live') renderLive();
    else if (view.type === 'screen') renderScreen();
    else if (view.type === 'library') renderLibrary();
    else if (view.type === 'watermark') fillWatermark();
    else if (view.type === 'settings') fillSettings();
  }
  // Rafraîchissement léger du direct (sans toucher aux vignettes)
  function refreshLive() {
    if (!state || $('#app').hidden) return;
    renderSide();
    if (view.type === 'live') renderLive();
    else if (view.type === 'screen') {
      const sc = curScreen(); $('#scHero').innerHTML = heroHtml(sc, false);
      const l = liveOf(sc.id), playing = l && l.info.item && l.info.item.id;
      document.querySelectorAll('#items .card[data-uid]').forEach((c, i) => {
        const art = c.querySelector('.art'), tag = art.querySelector('.now, .num');
        const want = playing === c.dataset.uid;
        if (want && !(tag && tag.classList.contains('now'))) { tag && tag.remove(); art.insertAdjacentHTML('afterbegin', '<span class="now"><i></i>À l’écran</span>'); }
        else if (!want && !(tag && tag.classList.contains('num'))) { tag && tag.remove(); art.insertAdjacentHTML('afterbegin', `<span class="num">${i + 1}</span>`); }
      });
    }
  }
  function setLive(info, blob) {
    const old = live.get(info.screen);
    if (blob) { if (old && old.url) URL.revokeObjectURL(old.url); live.set(info.screen, { info, url: URL.createObjectURL(blob) }); }
    else live.set(info.screen, { info, url: old ? old.url : '' });
  }
  async function pollRemoteLive() {
    try {
      const d = await lib.getDirectoryHandle(LIVE_DIR);
      for (const sc of state.screens) {
        const mine = live.get(sc.id);
        if (mine && Date.now() - mine.info.at < 3000) continue;
        try {
          const info = JSON.parse(await (await (await d.getFileHandle(sc.id + '.json')).getFile()).text());
          if (mine && mine.info.at >= info.at) continue;
          let blob = null; try { blob = await (await d.getFileHandle(sc.id + '.jpg')).getFile(); } catch {}
          setLive(info, blob);
        } catch {}
      }
    } catch {}
    refreshLive();
  }
  let lastLive = 0;
  bus.addEventListener('message', e => {
    const m = e.data || {};
    if ($('#app').hidden) return;
    if (m.type === 'live') { setLive(m.info, m.blob); if (Date.now() - lastLive > 900) { lastLive = Date.now(); refreshLive(); } }
    else if (m.type === 'cache') { Cache.status = m.status; showCache(m.status); }
    else if (m.type === 'state' && state && m.state.rev > state.rev) { state = normalize(m.state); render(); }
  });

  // ---------- Dossier de la bibliothèque ----------
  async function pick() {
    try {
      const h = await window.showDirectoryPicker({ id: 'odm', mode: 'readwrite', startIn: 'videos' });
      lib = h; await kvSet('dir', h); start();
    } catch (e) { if (e.name !== 'AbortError') toast('Impossible d’ouvrir ce dossier'); }
  }
  async function start() {
    $('#welcome').hidden = true; $('#app').hidden = false;
    thumbs.forEach(u => URL.revokeObjectURL(u)); thumbs.clear(); sizeCache.clear();
    state = await readConfig();
    await syncLibrary();
    if (!state.updatedAt) await writeConfig();
    await loadDisplays(false);
    go({ type: 'live' });
    bus.postMessage({ type: 'state', state });
    Cache.run();
    if (lsGet('odm-autostart') === '1') {
      setTimeout(() => {
        let blocked = false; state.screens.forEach(s => { if (!liveOf(s.id) && !openScreen(s.id)) blocked = true; });
        if (blocked) toast('Clique sur « Lancer tous les écrans » (pop-up bloquées)');
      }, 2500);
    }
  }
  $('#pick').onclick = pick; $('#pick2').onclick = pick;
  $('#regrant').onclick = async () => { if (await permitted(lib, true)) { if (cache) await permitted(cache, true); start(); } else toast('Accès refusé'); };
  setInterval(async () => {
    if (!lib || $('#app').hidden || document.querySelector('dialog[open]')) return;
    try {
      const f = await libFile(CONFIG);
      if (f.lastModified !== configStamp) { state = await readConfig(); render(); }
      if (await syncLibrary()) { render(); Cache.run(); }
    } catch {}
  }, 15000);
  setInterval(() => { if (lib && !$('#app').hidden) pollRemoteLive(); }, 5000);

  async function init() {
    $('#admin').hidden = false; $('#welcome').hidden = false;
    applyTheme(lsGet('odm-theme') || 'auto');
    if (!('showDirectoryPicker' in window)) { $('#unsupported').hidden = false; $('#welcomeFirst').hidden = true; return; }
    lib = await kvGet('dir'); cache = await kvGet('cache');
    if (!lib) return;
    if (await permitted(lib, false)) return start();
    $('#welcomeFirst').hidden = true; $('#welcomeAgain').hidden = false; $('#againName').textContent = lib.name;
  }
  return { init };
})();

// ---------- Démarrage ----------
(function boot() {
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  const q = new URLSearchParams(location.search);
  if (q.has('ecran')) Screen.init(q.get('ecran') || 'ecran-1');
  else Admin.init();
})();
