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
      ctx.fillStyle = '#E6B65A'; ctx.font = '42px "Great Vibes", cursive'; ctx.textAlign = 'center';
      ctx.fillText(s.fallbackText || 'Bienvenue', W / 2, H / 2 + 14);
    }
    return item;
  }
  function liveInfo(item) {
    let progress = null;
    if (curMedia && curMedia.tagName === 'VIDEO' && curMedia.duration) progress = curMedia.currentTime / curMedia.duration;
    return { screen: screenId, at: Date.now(), item: item ? { id: item.id, name: item.name, type: item.type, youtubeId: item.youtubeId || null } : null, progress };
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
        else if (m.action === 'reload') location.reload();
        else if (m.action === 'play') { const e2 = myScreen() && myScreen().items.find(x => x.uid === m.id); const r = e2 && resolveEntry(e2); if (r) play(r); }
      }
    });
    setInterval(async () => { try { const f = await libFile(CONFIG); if (f.lastModified !== configStamp) { onState(await readConfig()); Cache.run(); } } catch {} }, 5000);
    setInterval(publishLive, 1000);
    Cache.run(); setInterval(() => Cache.run(), 60000);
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
  let editing = null, cur = null; // cur = id de l'écran sélectionné
  const thumbs = new Map();
  const live = new Map(); // écran -> {info, url}
  let displays = []; // écrans physiques détectés
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600); }
  async function thumbUrl(name) {
    if (thumbs.has(name)) return thumbs.get(name);
    try { const u = URL.createObjectURL(await libFile(name)); thumbs.set(name, u); return u; } catch { return ''; }
  }
  const filterLabel = f => ($('#dFilter').querySelector(`[value="${f}"]`) || {}).textContent || f;
  const screen = () => state.screens.find(s => s.id === cur) || state.screens[0];
  async function save(msg) { try { await writeConfig(); renderAll(); if (msg) toast(msg); Cache.run(); } catch (e) { toast('Enregistrement impossible : ' + e.message); } }
  function fillThumb(el) {
    const l = libItem(el.dataset.ref); if (!l) return;
    const filter = flatFilter(el.dataset.filter || 'none');
    if (l.type === 'youtube') { const i = document.createElement('img'); i.src = ytThumb(l.youtubeId); i.alt = ''; i.style.filter = filter; el.prepend(i); return; }
    thumbUrl(l.file).then(url => {
      if (!url) return;
      const m = document.createElement(l.type === 'video' ? 'video' : 'img');
      if (l.type === 'video') { m.muted = true; m.preload = 'metadata'; m.src = url + '#t=1'; } else { m.src = url; m.alt = ''; }
      m.style.filter = filter; el.prepend(m);
    });
  }
  const typeLabel = (l, e) => l.type === 'video' ? 'Vidéo' : l.type === 'youtube' ? 'YouTube' : 'Photo' + (e ? ' · ' + e.duration + ' s' : '');
  const liveOf = id => { const l = live.get(id); return l && Date.now() - l.info.at < 20000 ? l : null; };

  // ---------- EN DIRECT ----------
  function renderLive() {
    $('#liveGrid').innerHTML = state.screens.map(sc => {
      const l = liveOf(sc.id), it = l && l.info.item;
      const shot = !l ? `<div class="off">Écran fermé<br><small>Ouvre-le avec « Lancer tous les écrans »</small></div>`
        : it && it.type === 'youtube' ? `<img src="${ytThumb(it.youtubeId)}" alt="">` : l.url ? `<img src="${l.url}" alt="">` : '';
      const pct = l && l.info.progress != null ? Math.round(l.info.progress * 100) : null;
      return `<div class="livecard"><div class="shot">${shot}</div>
        <div class="info"><span class="dot ${l ? 'on' : ''}"></span><b>${esc(sc.name)}<small>${l ? (it ? 'Diffuse : ' + esc(it.name) + (pct != null ? ' · ' + pct + ' %' : '') : 'Écran d’attente') : 'Hors ligne'}</small></b>
        <button class="btn sm" data-live-open="${esc(sc.id)}">${l ? 'Suivant' : 'Ouvrir'}</button></div>
        ${pct != null ? `<div class="bar" style="margin:0 12px 12px"><i style="width:${pct}%;transition:none"></i></div>` : ''}</div>`;
    }).join('');
    const n = state.screens.filter(s => liveOf(s.id)).length;
    $('#dot').classList.toggle('on', n > 0);
    $('#liveTxt').textContent = n ? `${n} écran${n > 1 ? 's' : ''} en diffusion` : 'Aucun écran ouvert';
  }
  $('#liveGrid').addEventListener('click', e => {
    const b = e.target.closest('[data-live-open]'); if (!b) return;
    const id = b.dataset.liveOpen;
    if (liveOf(id)) bus.postMessage({ type: 'cmd', screen: id, action: 'next' }); else openScreen(id);
  });
  function setLive(info, blob) {
    const old = live.get(info.screen);
    if (blob) { if (old && old.url && old.blobUrl) URL.revokeObjectURL(old.url); live.set(info.screen, { info, url: URL.createObjectURL(blob), blobUrl: true }); }
    else live.set(info.screen, { info, url: old ? old.url : '', blobUrl: old ? old.blobUrl : false });
  }
  // Écrans d'un autre ordinateur : lecture des fichiers d'état dans le dossier
  async function pollRemoteLive() {
    try {
      const d = await lib.getDirectoryHandle(LIVE_DIR);
      for (const sc of state.screens) {
        const mine = live.get(sc.id);
        if (mine && Date.now() - mine.info.at < 3000) continue; // déjà reçu en direct sur ce PC
        try {
          const info = JSON.parse(await (await (await d.getFileHandle(sc.id + '.json')).getFile()).text());
          if (mine && mine.info.at >= info.at) continue;
          let blob = null; try { blob = await (await d.getFileHandle(sc.id + '.jpg')).getFile(); } catch {}
          setLive(info, blob);
        } catch {}
      }
    } catch {}
    if (!$('#tab-live').classList.contains('on')) return; renderLive();
  }

  // ---------- ÉCRANS ----------
  function renderScreens() {
    if (!state.screens.find(s => s.id === cur)) cur = state.screens[0].id;
    $('#screenChips').innerHTML = state.screens.map(s => `<button class="chip ${s.id === cur ? 'on' : ''}" data-sc="${esc(s.id)}">${esc(s.name)}</button>`).join('') +
      '<button class="chip add" id="addScreen">＋ Nouvel écran</button>';
    const sc = screen();
    if (document.activeElement !== $('#scName')) $('#scName').value = sc.name;
    renderDisplaySelect();
    $('#scDelete').hidden = state.screens.length < 2;
    renderItems();
  }
  $('#screenChips').addEventListener('click', async e => {
    if (e.target.id === 'addScreen') {
      const n = state.screens.length + 1;
      let id = 'ecran-' + n; while (state.screens.some(s => s.id === id)) id = 'ecran-' + uid().slice(0, 4);
      state.screens.push({ id, name: 'Écran ' + n, items: [] }); cur = id; return save('Écran ajouté');
    }
    const c = e.target.closest('[data-sc]'); if (c) { cur = c.dataset.sc; renderScreens(); }
  });
  $('#scName').addEventListener('change', () => { screen().name = $('#scName').value.trim().slice(0, 60) || screen().name; save('Nom enregistré'); });
  $('#scDelete').onclick = () => {
    const sc = screen(); if (state.screens.length < 2 || !confirm(`Supprimer l'écran « ${sc.name} » et sa liste de diffusion ? Les fichiers restent dans la médiathèque.`)) return;
    state.screens = state.screens.filter(s => s.id !== sc.id); cur = state.screens[0].id; save('Écran supprimé');
  };
  $('#scOpen').onclick = () => openScreen(screen().id);
  $('#scNext').onclick = () => { bus.postMessage({ type: 'cmd', screen: screen().id, action: 'next' }); toast(liveOf(screen().id) ? 'Élément suivant' : 'Ouvre d’abord cet écran'); };

  function renderItems() {
    const sc = screen(), box = $('#items');
    if (!sc.items.length) { box.innerHTML = '<div class="empty">Aucun élément dans la liste de cet écran.<br>Ajoute des vidéos ou photos depuis la médiathèque.</div>'; return; }
    const l = liveOf(sc.id), playingId = l && l.info.item && l.info.item.id;
    box.innerHTML = sc.items.map((e, i) => {
      const li = libItem(e.ref); if (!li) return '';
      const active = ODSchedule.isActive(e);
      return `<div class="item ${e.enabled ? '' : 'off'} ${playingId === e.uid ? 'playing' : ''}" data-uid="${esc(e.uid)}">
        <div class="order"><button data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="Monter">▲</button><button data-act="down" ${i === sc.items.length - 1 ? 'disabled' : ''} aria-label="Descendre">▼</button></div>
        <div class="thumb" data-ref="${esc(e.ref)}" data-filter="${esc(e.filter)}"><span class="t">${typeLabel(li, e)}</span></div>
        <div class="meta"><b>${esc(li.name)}</b><small>${esc(ODSchedule.describe(e))}</small>
          <div class="tags">
            ${playingId === e.uid ? '<span class="tag ok">● À l’écran</span>' : ''}
            ${e.enabled ? (active ? '<span class="tag ok">Dans la boucle</span>' : '<span class="tag wait">Hors créneau</span>') : '<span class="tag">Désactivé</span>'}
            ${e.filter !== 'none' ? `<span class="tag">${esc(filterLabel(e.filter))}</span>` : ''}
          </div></div>
        <div class="actions">
          <label class="switch" title="Dans la boucle"><input type="checkbox" data-act="toggle" ${e.enabled ? 'checked' : ''} aria-label="Activer ${esc(li.name)}"><span></span></label>
          <button class="btn sm" data-act="now" aria-label="Afficher tout de suite">▶</button>
          <button class="btn sm" data-act="edit">Modifier</button>
        </div></div>`;
    }).join('');
    box.querySelectorAll('.thumb[data-ref]').forEach(fillThumb);
  }
  $('#items').addEventListener('click', e => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const sc = screen(), row = e.target.closest('.item'), i = sc.items.findIndex(x => x.uid === row.dataset.uid); if (i < 0) return;
    const act = el.dataset.act;
    if (act === 'up' || act === 'down') { const j = act === 'up' ? i - 1 : i + 1; [sc.items[i], sc.items[j]] = [sc.items[j], sc.items[i]]; save(); }
    else if (act === 'toggle') { sc.items[i].enabled = el.checked; save(el.checked ? 'Ajouté à la boucle' : 'Retiré de la boucle'); }
    else if (act === 'now') { bus.postMessage({ type: 'cmd', screen: sc.id, action: 'play', id: sc.items[i].uid }); toast(liveOf(sc.id) ? 'Affiché à l’écran' : 'Ouvre d’abord cet écran'); }
    else if (act === 'edit') openEdit(sc.items[i]);
  });
  // Ajouter depuis la médiathèque
  $('#addFromLib').onclick = () => {
    const sc = screen(); $('#pickScreen').textContent = sc.name;
    renderPick(); $('#pickDlg').showModal();
  };
  function renderPick() {
    const sc = screen();
    $('#pickList').innerHTML = state.library.length ? state.library.map(l => {
      const n = sc.items.filter(i => i.ref === l.id).length;
      return `<div class="pick"><div class="thumb" data-ref="${esc(l.id)}"><span class="t">${typeLabel(l)}</span></div><div><b>${esc(l.name)}</b>${n ? `<small style="display:block;color:var(--ok)">Déjà dans la liste${n > 1 ? ' ×' + n : ''}</small>` : ''}</div>
        <button class="btn sm gold" type="button" data-add="${esc(l.id)}">Ajouter</button></div>`;
    }).join('') : '<div class="empty">La médiathèque est vide : importe d’abord des fichiers.</div>';
    $('#pickList').querySelectorAll('.thumb[data-ref]').forEach(fillThumb);
  }
  $('#pickList').addEventListener('click', e => {
    const b = e.target.closest('[data-add]'); if (!b) return;
    const l = libItem(b.dataset.add); screen().items.push(cleanEntry({ ref: l.id }, {}, l.type));
    save('Ajouté à « ' + screen().name + ' »').then(renderPick);
  });

  // ---------- Écrans physiques ----------
  async function loadDisplays(ask) {
    if (!('getScreenDetails' in window)) return false;
    try {
      if (!ask) { const p = await navigator.permissions.query({ name: 'window-management' }); if (p.state !== 'granted') return false; }
      const d = await window.getScreenDetails();
      displays = d.screens;
      d.onscreenschange = () => { displays = d.screens; renderDisplaySelect(); };
      return true;
    } catch { return false; }
  }
  const displayKey = d => `${d.label || 'Écran'}@${d.left},${d.top}`;
  const displayName = (d, i) => `${d.label || 'Écran ' + (i + 1)} — ${d.width}×${d.height}${d.isPrimary ? ' (principal)' : ''}`;
  function renderDisplaySelect() {
    const sel = $('#scDisplay'), saved = lsGet('odm-display-' + cur) || '';
    const opts = ['<option value="">Écran principal / fenêtre actuelle</option>'].concat(displays.map((d, i) => `<option value="${esc(displayKey(d))}">${esc(displayName(d, i))}</option>`));
    if (saved && !displays.some(d => displayKey(d) === saved)) opts.push(`<option value="${esc(saved)}">${esc(saved.split('@')[0])} (non branché)</option>`);
    sel.innerHTML = opts.join(''); sel.value = saved;
    $('#detect').textContent = displays.length ? `${displays.length} écran${displays.length > 1 ? 's' : ''} détecté${displays.length > 1 ? 's' : ''}` : 'Détecter les écrans branchés';
  }
  $('#detect').onclick = async () => {
    if (!('getScreenDetails' in window)) return toast('Détection non disponible : utilise Edge ou Chrome');
    if (await loadDisplays(true)) { renderDisplaySelect(); toast(displays.length + ' écran(s) détecté(s)'); } else toast('Autorisation « Gestion des fenêtres » refusée');
  };
  $('#scDisplay').onchange = e => { lsSet('odm-display-' + cur, e.target.value || null); toast('Enregistré pour cet ordinateur'); };
  function openScreen(id) {
    const key = lsGet('odm-display-' + id);
    const d = key && displays.find(x => displayKey(x) === key);
    const feat = d ? `popup,left=${d.availLeft},top=${d.availTop},width=${d.availWidth},height=${d.availHeight}` : 'popup,width=1280,height=720';
    const w = window.open('./?ecran=' + encodeURIComponent(id), 'odm-' + id, feat);
    if (!w) { toast('Fenêtre bloquée : autorise les pop-up pour ce site'); return false; }
    return true;
  }
  $('#openAll').onclick = () => { state.screens.forEach(s => { if (!liveOf(s.id)) openScreen(s.id); }); };

  // ---------- MÉDIATHÈQUE ----------
  function renderLibrary() {
    const box = $('#library');
    if (!state.library.length) { box.innerHTML = '<div class="empty">La médiathèque est vide.</div>'; return; }
    box.innerHTML = state.library.map(l => `<div class="lib" data-id="${esc(l.id)}">
        <div class="thumb" data-ref="${esc(l.id)}"><span class="t">${typeLabel(l)}</span></div>
        <div class="meta"><b>${esc(l.name)}</b><small>${l.type === 'youtube' ? 'youtube.com · ' + esc(l.youtubeId) : esc(l.file)}<span data-size="${esc(l.file || '')}"></span></small></div>
        <div class="on-screens">
          ${state.screens.map(sc => { const on = sc.items.some(i => i.ref === l.id);
            return `<button class="chip ${on ? 'on' : ''}" data-toggle-screen="${esc(sc.id)}" title="${on ? 'Retirer de' : 'Ajouter à'} ${esc(sc.name)}">${on ? '✓ ' : '＋ '}${esc(sc.name)}</button>`; }).join('')}
          <button class="btn sm danger" data-del="1">Supprimer</button>
        </div></div>`).join('');
    box.querySelectorAll('.thumb[data-ref]').forEach(fillThumb);
    box.querySelectorAll('[data-size]').forEach(async el => { if (el.dataset.size) { const s = await sizeOf(el.dataset.size); if (s) el.textContent = ' · ' + fmtSize(s); } });
  }
  $('#library').addEventListener('click', async e => {
    const row = e.target.closest('.lib'); if (!row) return;
    const l = libItem(row.dataset.id); if (!l) return;
    const t = e.target.closest('[data-toggle-screen]');
    if (t) {
      const sc = state.screens.find(s => s.id === t.dataset.toggleScreen);
      if (sc.items.some(i => i.ref === l.id)) { sc.items = sc.items.filter(i => i.ref !== l.id); save('Retiré de « ' + sc.name + ' »'); }
      else { sc.items.push(cleanEntry({ ref: l.id }, {}, l.type)); save('Ajouté à « ' + sc.name + ' »'); }
      return;
    }
    if (e.target.closest('[data-del]')) {
      const used = state.screens.filter(s => s.items.some(i => i.ref === l.id)).map(s => s.name);
      if (!confirm(`Supprimer « ${l.name} » de la médiathèque${l.file ? ' et effacer le fichier' : ''} ?${used.length ? '\nIl sera aussi retiré de : ' + used.join(', ') + '.' : ''}`)) return;
      if (l.file) { try { await lib.removeEntry(l.file); } catch {} if (thumbs.has(l.file)) { URL.revokeObjectURL(thumbs.get(l.file)); thumbs.delete(l.file); } sizeCache.delete(l.file); }
      state.library = state.library.filter(x => x.id !== l.id);
      state.screens.forEach(s => { s.items = s.items.filter(i => i.ref !== l.id); });
      save('Supprimé');
    }
  });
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
    for (const file of files) {
      if (!kindOf(file.name)) { toast('Format non pris en charge : ' + file.name); continue; }
      const row = document.createElement('div'); row.className = 'up';
      row.innerHTML = `${esc(file.name)} <span></span><div class="bar"><i></i></div>`; $('#uploads').appendChild(row);
      try {
        const name = await uniqueName(file.name);
        await copyIn(file, name, p => { row.querySelector('i').style.width = Math.round(p * 100) + '%'; row.querySelector('span').textContent = Math.round(p * 100) + ' %'; });
      } catch { toast('Copie impossible : ' + file.name); }
      row.remove();
    }
    await syncLibrary(); renderAll(); toast('Import terminé');
  }
  $('#file').onchange = e => { importFiles([...e.target.files]); e.target.value = ''; };
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); if (ev === 'drop' || e.target === drop) drop.classList.remove('over'); }));
  document.addEventListener('drop', e => { if (e.dataTransfer.files.length && !$('#app').hidden) { importFiles([...e.dataTransfer.files]); } });
  $('#ytForm').onsubmit = async e => {
    e.preventDefault();
    const id = youtubeId($('#ytUrl').value);
    if (!id) return toast('Lien YouTube non reconnu');
    if (state.library.some(l => l.id === 'yt:' + id)) return toast('Cette vidéo est déjà dans la médiathèque');
    let name = 'Vidéo YouTube ' + id;
    try { const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id)); if (r.ok) name = (await r.json()).title || name; } catch {}
    state.library.push({ id: 'yt:' + id, type: 'youtube', youtubeId: id, name: name.slice(0, 120), addedAt: new Date().toISOString() });
    $('#ytUrl').value = '';
    save('Lien YouTube ajouté');
  };

  // ---------- Fiche d'un élément ----------
  $('#dDays').innerHTML = [1, 2, 3, 4, 5, 6, 0].map(d => `<label><input type="checkbox" value="${d}">${ODSchedule.DAYS[d]}</label>`).join('');
  const formSchedule = () => ({ startDate: $('#dStart').value, endDate: $('#dEnd').value, startTime: $('#dFrom').value, endTime: $('#dTo').value,
    days: [...$('#dDays').querySelectorAll('input:checked')].map(i => +i.value) });
  function setSchedule(s) {
    $('#dStart').value = s.startDate || ''; $('#dEnd').value = s.endDate || ''; $('#dFrom').value = s.startTime || ''; $('#dTo').value = s.endTime || '';
    $('#dDays').querySelectorAll('input').forEach(i => { i.checked = (s.days || []).includes(+i.value); });
    updateSummary();
  }
  function updateSummary() { $('#dSummary').textContent = 'Diffusion : ' + ODSchedule.describe({ schedule: formSchedule() }); }
  $('#form').addEventListener('input', () => { updateSummary(); updatePreview(); });
  $('#form').addEventListener('change', () => { updateSummary(); updatePreview(); });
  document.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => {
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
    $('#dFilter').value = e.filter; $('#dWm').checked = e.watermark !== false;
    $('#imgOpts').style.display = l.type === 'image' ? '' : 'none';
    $('#dFilter').querySelector('[value="aquarelle"]').disabled = l.type !== 'image';
    const box = $('#dPreview'); box.innerHTML = '';
    if (l.type === 'youtube') { const i = document.createElement('img'); i.className = 'yt'; i.src = ytThumb(l.youtubeId); i.alt = ''; i.style.cssText = 'width:100%;height:100%;object-fit:cover'; box.appendChild(i); }
    else {
      const url = await thumbUrl(l.file);
      if (l.type === 'video') { const v = document.createElement('video'); Object.assign(v, { muted: true, autoplay: true, loop: true, playsInline: true, src: url }); box.appendChild(v); }
      else { const d = document.createElement('div'); d.className = 'ph'; d.style.backgroundImage = `url("${url}")`; box.appendChild(d); }
    }
    const w = state.settings.watermark;
    if (w.enabled && w.file) { const u = await thumbUrl(w.file); if (u) { const img = document.createElement('img'); img.className = 'wm'; img.src = u; img.alt = ''; placeWm(img, w); box.appendChild(img); } }
    setSchedule(e.schedule || {});
    updatePreview();
    $('#dlg').showModal();
  }
  $('#dlg').addEventListener('close', () => {
    const e = editing; editing = null; $('#dPreview').innerHTML = '';
    if ($('#dlg').returnValue !== 'save' || !e) return;
    const sc = screen(), i = sc.items.findIndex(x => x.uid === e.uid); if (i < 0) return;
    const l = libItem(e.ref);
    const newName = $('#dName').value.trim(); if (newName) l.name = newName.slice(0, 120);
    sc.items[i] = cleanEntry({ duration: +$('#dDur').value, effect: $('#dEffect').value, filter: $('#dFilter').value, watermark: $('#dWm').checked, schedule: formSchedule() }, sc.items[i], l.type);
    save('Enregistré — appliqué au prochain passage');
  });
  $('#dDelete').onclick = () => {
    if (!editing) return;
    const e = editing; $('#dlg').close('cancel');
    const sc = screen(); sc.items = sc.items.filter(x => x.uid !== e.uid);
    save('Retiré de la liste (le fichier reste dans la médiathèque)');
  };

  // ---------- Filigrane ----------
  const wmForm = () => ({ enabled: $('#wmEnabled').checked, position: $('#wmPos').value, opacity: +$('#wmOp').value, size: +$('#wmSize').value, margin: +$('#wmMargin').value });
  async function wmRefresh() {
    const w = { ...state.settings.watermark, ...wmForm() };
    $('#wmOpV').textContent = Math.round(w.opacity * 100) + ' %'; $('#wmSizeV').textContent = w.size + ' %'; $('#wmMarginV').textContent = w.margin;
    const img = $('#wmImg'), u = w.file ? await thumbUrl(w.file) : '';
    if (u) { img.src = u; img.style.display = w.enabled ? '' : 'none'; placeWm(img, w); } else img.style.display = 'none';
  }
  ['#wmEnabled', '#wmPos', '#wmOp', '#wmSize', '#wmMargin'].forEach(s => $(s).addEventListener('input', wmRefresh));
  $('#wmFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    if (kindOf(f.name) !== 'image') return toast('Le filigrane doit être une image (PNG conseillé).');
    const name = '_filigrane-' + Date.now().toString(36) + '.' + ext(f.name);
    try {
      await copyIn(f, name);
      const old = state.settings.watermark.file;
      state.settings.watermark.file = name; state.settings.watermark.enabled = true; $('#wmEnabled').checked = true;
      if (old && old !== name) { try { await lib.removeEntry(old); } catch {} }
      await save('Logo enregistré'); wmRefresh();
    } catch { toast('Copie du logo impossible'); }
  };
  $('#wmSave').onclick = () => { state.settings.watermark = { ...state.settings.watermark, ...wmForm() }; save('Filigrane enregistré'); };

  // ---------- Réglages ----------
  function fillSettings() {
    const s = state.settings, w = s.watermark;
    $('#sName').value = s.storeName; $('#sFallback').value = s.fallbackText; $('#sDur').value = s.defaultImageDuration;
    $('#sTrans').value = s.transition; $('#sTransDur').value = s.transitionDuration; $('#sSound').checked = s.sound;
    $('#wmEnabled').checked = w.enabled; $('#wmPos').value = w.position; $('#wmOp').value = w.opacity; $('#wmSize').value = w.size; $('#wmMargin').value = w.margin;
    $('#autostart').checked = lsGet('odm-autostart') === '1';
    $('#cacheName').textContent = cache ? cache.name : 'aucun';
    $('#cacheOff').hidden = !cache; $('#cachePick').textContent = cache ? 'Changer' : 'Choisir';
    wmRefresh();
  }
  $('#sSave').onclick = () => {
    Object.assign(state.settings, {
      storeName: $('#sName').value.slice(0, 80), fallbackText: $('#sFallback').value.slice(0, 120),
      defaultImageDuration: Math.min(3600, Math.max(2, +$('#sDur').value || 10)), transition: $('#sTrans').value,
      transitionDuration: Math.min(5, Math.max(0, +$('#sTransDur').value || 0)), sound: $('#sSound').checked,
    });
    save('Réglages enregistrés');
  };
  $('#autostart').onchange = e => { lsSet('odm-autostart', e.target.checked ? '1' : null); toast(e.target.checked ? 'Les écrans s’ouvriront au lancement de l’application' : 'Lancement automatique désactivé'); };
  $('#cachePick').onclick = async () => {
    try {
      const h = await window.showDirectoryPicker({ id: 'odm-cache', mode: 'readwrite', startIn: 'videos' });
      if (lib && await h.isSameEntry(lib)) return toast('Choisis un dossier différent de la médiathèque');
      cache = h; await kvSet('cache', h); fillSettings(); toast('Copie locale activée'); Cache.run();
    } catch (e) { if (e.name !== 'AbortError') toast('Impossible d’utiliser ce dossier'); }
  };
  $('#cacheOff').onclick = async () => { cache = null; await kvSet('cache', undefined); fillSettings(); $('#cacheStatus').textContent = ''; toast('Copie locale désactivée (le dossier n’est pas effacé)'); };
  window.onCacheStatus = st => {
    $('#cacheStatus').textContent = st.copying ? `Copie en cours : ${st.copying} — ${st.pct} %` : st.error ? st.error : cache ? `${st.files} fichier${st.files > 1 ? 's' : ''} en copie locale · ${fmtSize(st.bytes)}` : '';
  };

  // ---------- Événements ----------
  bus.addEventListener('message', e => {
    const m = e.data || {};
    if ($('#app').hidden) return;
    if (m.type === 'live') { setLive(m.info, m.blob); if ($('#tab-live').classList.contains('on')) renderLive(); else throttleRender(); }
    else if (m.type === 'cache') window.onCacheStatus(m.status);
    else if (m.type === 'state' && state && m.state.rev > state.rev) { state = normalize(m.state); renderAll(); }
  });
  let rt = 0; function throttleRender() { if (Date.now() - rt > 3000) { rt = Date.now(); renderLive(); if ($('#tab-screens').classList.contains('on')) renderItems(); } }

  function renderAll() { renderLive(); renderScreens(); renderLibrary(); }

  // ---------- Dossier de la médiathèque ----------
  async function pick() {
    try {
      const h = await window.showDirectoryPicker({ id: 'odm', mode: 'readwrite', startIn: 'videos' });
      lib = h; await kvSet('dir', h); start();
    } catch (e) { if (e.name !== 'AbortError') toast('Impossible d’ouvrir ce dossier'); }
  }
  async function start() {
    $('#welcome').hidden = true; $('#app').hidden = false;
    $('#folderName').textContent = lib.name;
    thumbs.forEach(u => URL.revokeObjectURL(u)); thumbs.clear(); sizeCache.clear();
    state = await readConfig();
    await syncLibrary();
    if (!state.updatedAt) await writeConfig();
    cur = state.screens[0].id;
    await loadDisplays(false);
    if (cache && !(await permitted(cache, false))) $('#cacheStatus').textContent = 'Clique sur « Changer » pour autoriser de nouveau le dossier local.';
    renderAll(); fillSettings();
    bus.postMessage({ type: 'state', state });
    Cache.run();
    if (lsGet('odm-autostart') === '1') {
      setTimeout(() => {
        const missing = state.screens.filter(s => !liveOf(s.id));
        let blocked = false; missing.forEach(s => { if (!openScreen(s.id)) blocked = true; });
        if (blocked) toast('Clique sur « Lancer tous les écrans » (pop-up bloquées)');
      }, 2500);
    }
  }
  $('#pick').onclick = pick; $('#pick2').onclick = pick; $('#changeFolder').onclick = pick;
  $('#regrant').onclick = async () => { if (await permitted(lib, true)) { if (cache) await permitted(cache, true); start(); } else toast('Accès refusé'); };
  $('#rescan').onclick = async () => { sizeCache.clear(); state = await readConfig(); await syncLibrary(); renderAll(); toast('Médiathèque actualisée'); };
  setInterval(async () => {
    if (!lib || $('#app').hidden || $('#dlg').open || $('#pickDlg').open) return;
    try {
      const f = await libFile(CONFIG);
      if (f.lastModified !== configStamp) { state = await readConfig(); renderAll(); }
      if (await syncLibrary()) { renderAll(); Cache.run(); }
    } catch {}
  }, 15000);
  setInterval(() => { if (lib && !$('#app').hidden) pollRemoteLive(); }, 5000);
  setInterval(() => { if (state && !$('#app').hidden) renderLive(); }, 10000);

  document.querySelectorAll('nav.tabs button').forEach(b => b.onclick = () => {
    document.querySelectorAll('nav.tabs button').forEach(x => x.classList.toggle('on', x === b));
    document.querySelectorAll('.panel').forEach(p => p.classList.toggle('on', p.id === 'tab-' + b.dataset.tab));
    if (state) renderAll();
  });

  let deferred = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('#installRow').hidden = false; });
  $('#installBtn').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('#installRow').hidden = true; };

  async function init() {
    $('#admin').hidden = false; $('#welcome').hidden = false;
    if (!('showDirectoryPicker' in window)) { $('#unsupported').hidden = false; $('#welcomeFirst').hidden = true; return; }
    lib = await kvGet('dir'); cache = await kvGet('cache');
    if (!lib) { $('#welcomeFirst').hidden = false; return; }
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
