// O Display Manager — application web (gestion + écran), sans serveur.
// Les vidéos, photos et la liste (odm-config.json) vivent dans un dossier choisi par l'utilisateur.
'use strict';

const $ = s => document.querySelector(s);
const CONFIG = 'odm-config.json';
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
  aquarelle: { css: 'url(#aquarelle) saturate(1.3) brightness(1.05)', preview: 'saturate(1.3) brightness(1.05) contrast(.95) blur(.4px)', imageOnly: true },
};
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
let dir = null, state = null, configStamp = 0;

// ---------- Petit stockage local (mémorise le dossier choisi) ----------
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('odm', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function kvGet(k) { const db = await idb(); return new Promise(res => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(undefined); }); }
async function kvSet(k, v) { const db = await idb(); return new Promise(res => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = res; }); }
const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} };

// ---------- Dossier ----------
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
async function getFile(name) { return (await dir.getFileHandle(name)).getFile(); }
async function exists(name) { try { await dir.getFileHandle(name); return true; } catch { return false; } }
async function listMedia() {
  const out = [];
  for await (const [name, h] of dir.entries()) {
    if (h.kind !== 'file' || name.startsWith('_') || name.startsWith('.') || name === CONFIG || /\.crswap$/i.test(name)) continue;
    if (kindOf(name)) out.push(name);
  }
  return out;
}

// ---------- Liste de diffusion ----------
function cleanSchedule(s = {}) {
  const t = v => (typeof v === 'string' && /^\d{2}:\d{2}$/.test(v) ? v : '');
  const d = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
  return { startDate: d(s.startDate), endDate: d(s.endDate), startTime: t(s.startTime), endTime: t(s.endTime),
    days: Array.isArray(s.days) ? [...new Set(s.days.map(Number).filter(n => n >= 0 && n <= 6))].sort() : [] };
}
function cleanItem(it, base = {}) {
  const pick = (k, def) => it[k] !== undefined ? it[k] : (base[k] !== undefined ? base[k] : def);
  const type = base.type || it.type || kindOf(it.file || base.file);
  return {
    id: base.id || it.id || it.file, file: base.file || it.file, type,
    name: String(pick('name', '')).slice(0, 120),
    enabled: !!pick('enabled', true),
    duration: Math.min(3600, Math.max(2, Number(pick('duration', state ? state.settings.defaultImageDuration : 10)) || 10)),
    effect: EFFECTS.includes(pick('effect', '')) ? pick('effect') : (type === 'video' ? 'none' : 'kenburns'),
    filter: FILTER_NAMES.includes(pick('filter', '')) ? pick('filter') : 'none',
    watermark: !!pick('watermark', true),
    schedule: cleanSchedule(pick('schedule', {})),
  };
}
function normalize(s) {
  s = s && typeof s === 'object' ? s : {};
  const set = { ...DEFAULT_SETTINGS, ...(s.settings || {}) };
  set.watermark = { ...DEFAULT_SETTINGS.watermark, ...((s.settings || {}).watermark || {}) };
  return { app: 'O Display Manager', rev: s.rev || 0, settings: set, media: Array.isArray(s.media) ? s.media.filter(m => m && m.file) : [] };
}
async function readConfig() {
  try {
    const f = await getFile(CONFIG);
    configStamp = f.lastModified;
    return normalize(JSON.parse(await f.text()));
  } catch { return normalize({}); }
}
async function writeConfig() {
  state.rev = (state.rev || 0) + 1;
  state.updatedAt = new Date().toISOString();
  const fh = await dir.getFileHandle(CONFIG, { create: true });
  const w = await fh.createWritable();
  await w.write(JSON.stringify(state, null, 2));
  await w.close();
  try { configStamp = (await fh.getFile()).lastModified; } catch {}
  bus.postMessage({ type: 'state', state });
}
// Ajoute les fichiers déposés dans le dossier, retire ceux qui ont disparu.
async function sync() {
  const files = await listMedia();
  const have = new Set(files);
  const known = new Set(state.media.map(m => m.file));
  let changed = false;
  const kept = state.media.filter(m => have.has(m.file));
  if (kept.length !== state.media.length) changed = true;
  for (const f of files.sort((a, b) => a.localeCompare(b, 'fr'))) {
    if (!known.has(f)) { kept.push(cleanItem({ file: f, name: f.replace(/\.[^.]+$/, '') })); changed = true; }
  }
  state.media = kept.map(m => cleanItem(m, m));
  if (changed) await writeConfig();
  return changed;
}

// =====================================================================
//                               ÉCRAN
// =====================================================================
const Screen = (() => {
  let current = null, lastIndex = -1, active = 'A', timer = null, watchdog = null, fallbackTimer = null, gen = 0;
  const wmCache = { name: '', url: '' };
  const settings = () => (state && state.settings) || DEFAULT_SETTINGS;
  const list = () => state ? state.media.filter(m => ODSchedule.isActive(m)) : [];

  function status(msg, ms) {
    const s = $('#status'); s.textContent = msg; s.classList.add('show');
    clearTimeout(status.t); status.t = setTimeout(() => s.classList.remove('show'), ms || 4000);
  }
  async function wmUrl(name) {
    if (wmCache.name === name) return wmCache.url;
    if (wmCache.url) URL.revokeObjectURL(wmCache.url);
    wmCache.name = name; wmCache.url = '';
    try { wmCache.url = URL.createObjectURL(await getFile(name)); } catch {}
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
    current = null; report(null);
    clearTimeout(fallbackTimer); fallbackTimer = setTimeout(next, 15000);
  }
  function stopLayer(layer) {
    const v = layer.querySelector('video');
    if (v) { try { v.pause(); v.removeAttribute('src'); v.load(); } catch {} }
    if (layer.dataset.url) { URL.revokeObjectURL(layer.dataset.url); delete layer.dataset.url; }
    layer.innerHTML = '';
  }
  function report(item) { bus.postMessage({ type: 'now', item: item ? { id: item.id, name: item.name } : null }); }

  async function play(item) {
    clearTimeout(timer); clearTimeout(watchdog); clearTimeout(fallbackTimer);
    const g = ++gen;
    const s = settings(), fadeS = s.transition === 'none' ? 0 : (s.transitionDuration ?? 1);
    const nextId = active === 'A' ? 'B' : 'A', layer = $('#' + nextId), prev = $('#' + active);
    stopLayer(layer);
    layer.className = 'layer';
    layer.style.transition = `opacity ${fadeS}s ease`;
    let f = FILTERS[item.filter] || FILTERS.none;
    if (f.imageOnly && item.type === 'video') f = FILTERS.none;
    if (f.cls) layer.classList.add(f.cls);
    let done = false;
    const fail = msg => {
      if (g !== gen) return;
      status('Lecture impossible : ' + item.name + (msg ? ' (' + msg + ')' : ''));
      setTimeout(() => { if (g === gen) { current = item; next(); } }, 1000);
    };
    let src;
    try { src = URL.createObjectURL(await getFile(item.file)); } catch { return fail('fichier introuvable'); }
    if (g !== gen) { URL.revokeObjectURL(src); return; }
    layer.dataset.url = src;
    const reveal = () => {
      if (g !== gen || done) return; done = true;
      clearTimeout(watchdog);
      $('#fallback').classList.remove('show');
      layer.classList.add('show'); prev.classList.remove('show');
      setTimeout(() => { if (g === gen) stopLayer(prev); }, fadeS * 1000 + 150);
      active = nextId; current = item;
      applyWatermark(item); report(item);
    };
    watchdog = setTimeout(() => fail('délai dépassé'), 20000);

    if (item.type === 'video') {
      const v = document.createElement('video');
      v.playsInline = true; v.preload = 'auto'; v.muted = !s.sound;
      if (f.css) v.style.filter = f.css;
      v.addEventListener('ended', () => { if (g === gen) next(); });
      v.addEventListener('error', () => fail('format non lu par le navigateur'));
      v.addEventListener('playing', reveal, { once: true });
      v.src = src; layer.appendChild(v);
      const p = v.play();
      if (p && p.catch) p.catch(() => { v.muted = true; v.play().catch(() => fail('lecture bloquée')); });
    } else {
      const img = new Image();
      img.onload = () => {
        if (g !== gen) return;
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
    if (first || !current) return next();
    const still = state.media.find(m => m.id === current.id);
    if (!still || still.enabled === false) { status('Liste mise à jour'); return next(); }
    current = still; applyWatermark(current); status('Liste mise à jour');
  }
  async function begin() {
    $('#start').hidden = true;
    state = null;
    onState(await readConfig());
    bus.addEventListener('message', e => {
      const m = e.data || {};
      if (m.type === 'state') onState(m.state);
      else if (m.type === 'ping') report(current);
      else if (m.type === 'cmd') {
        if (m.action === 'next') next();
        else if (m.action === 'reload') location.reload();
        else if (m.action === 'play') { const it = state.media.find(x => x.id === m.id); if (it) play(it); }
      }
    });
    // Modifications faites depuis un autre ordinateur (dossier sur le NAS)
    setInterval(async () => {
      try { const f = await getFile(CONFIG); if (f.lastModified !== configStamp) onState(await readConfig()); } catch {}
    }, 5000);
    // Fichiers copiés directement dans le dossier
    setInterval(async () => { try { if (await sync()) onState(state); } catch {} }, 60000);
    setInterval(() => report(current), 10000);
  }
  function fullscreen() { if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {}); }

  async function init() {
    document.title = 'O Display Manager — Écran';
    document.body.classList.add('screen');
    $('#screen').hidden = false;
    let idle;
    const wake = () => { document.body.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => document.body.classList.add('idle'), 2500); };
    addEventListener('mousemove', wake); wake();
    $('#fsBtn').onclick = () => document.fullscreenElement ? document.exitFullscreen() : fullscreen();
    $('#toAdmin').onclick = () => { location.href = './?gestion'; };
    document.addEventListener('dblclick', () => document.fullscreenElement ? document.exitFullscreen() : fullscreen());

    dir = await kvGet('dir');
    if (!dir) {
      $('#start').hidden = false;
      $('#startMsg').textContent = "Aucun dossier de diffusion n'est encore choisi sur cet ordinateur.";
      $('#startBtn').textContent = 'Ouvrir la gestion';
      $('#startBtn').onclick = () => { location.href = './?gestion'; };
      return;
    }
    if (await permitted(dir, false)) {
      begin();
      document.addEventListener('click', fullscreen, { once: true });
    } else {
      $('#start').hidden = false;
      $('#startBtn').onclick = async () => {
        if (await permitted(dir, true)) { fullscreen(); begin(); }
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
  let editing = null, screenNow = null, screenSeen = 0;
  const thumbs = new Map(); // fichier -> object URL
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600); }
  async function thumbUrl(name) {
    if (thumbs.has(name)) return thumbs.get(name);
    try { const u = URL.createObjectURL(await getFile(name)); thumbs.set(name, u); return u; } catch { return ''; }
  }
  const filterLabel = f => ($('#dFilter').querySelector(`[value="${f}"]`) || {}).textContent || f;
  const prevCss = f => (FILTERS[f] && (FILTERS[f].preview ?? FILTERS[f].css)) || '';

  // ---------- Liste ----------
  function render() {
    const box = $('#items');
    if (!state.media.length) { box.innerHTML = '<div class="empty">Le dossier ne contient encore aucune vidéo ni photo.<br>Ajoute-en ci-dessus, ou copie-les directement dans le dossier.</div>'; return; }
    const live = Date.now() - screenSeen < 25000;
    box.innerHTML = state.media.map((m, i) => {
      const active = ODSchedule.isActive(m), playing = live && screenNow && screenNow.id === m.id;
      return `<div class="item ${m.enabled ? '' : 'off'} ${playing ? 'playing' : ''}" data-id="${esc(m.id)}">
        <div class="order"><button data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="Monter">▲</button><button data-act="down" ${i === state.media.length - 1 ? 'disabled' : ''} aria-label="Descendre">▼</button></div>
        <div class="thumb" data-thumb="${esc(m.file)}" data-type="${m.type}" data-filter="${esc(m.filter)}"><span class="t">${m.type === 'video' ? 'Vidéo' : 'Photo · ' + m.duration + ' s'}</span></div>
        <div class="meta"><b>${esc(m.name)}</b><small>${esc(ODSchedule.describe(m))}</small>
          <div class="tags">
            ${playing ? '<span class="tag ok">● À l’écran</span>' : ''}
            ${m.enabled ? (active ? '<span class="tag ok">Dans la boucle</span>' : '<span class="tag wait">Hors créneau</span>') : '<span class="tag">Désactivé</span>'}
            ${m.filter !== 'none' ? `<span class="tag">${esc(filterLabel(m.filter))}</span>` : ''}
          </div></div>
        <div class="actions">
          <label class="switch" title="Dans la boucle"><input type="checkbox" data-act="toggle" ${m.enabled ? 'checked' : ''} aria-label="Activer ${esc(m.name)}"><span></span></label>
          <button class="btn sm" data-act="now" aria-label="Afficher tout de suite">▶</button>
          <button class="btn sm" data-act="edit">Modifier</button>
        </div></div>`;
    }).join('');
    box.querySelectorAll('[data-thumb]').forEach(async el => {
      const url = await thumbUrl(el.dataset.thumb); if (!url) return;
      const media = document.createElement(el.dataset.type === 'video' ? 'video' : 'img');
      if (el.dataset.type === 'video') { media.muted = true; media.preload = 'metadata'; media.src = url + '#t=1'; } else { media.src = url; media.alt = ''; }
      media.style.filter = prevCss(el.dataset.filter);
      el.prepend(media);
    });
  }
  async function save(msg) { try { await writeConfig(); render(); if (msg) toast(msg); } catch (e) { toast('Enregistrement impossible : ' + e.message); } }

  $('#items').addEventListener('click', async e => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const row = e.target.closest('.item'); const i = state.media.findIndex(m => m.id === row.dataset.id); if (i < 0) return;
    const act = el.dataset.act;
    if (act === 'up' || act === 'down') { const j = act === 'up' ? i - 1 : i + 1; [state.media[i], state.media[j]] = [state.media[j], state.media[i]]; save(); }
    else if (act === 'toggle') { state.media[i].enabled = el.checked; save(el.checked ? 'Ajouté à la boucle' : 'Retiré de la boucle'); }
    else if (act === 'now') { bus.postMessage({ type: 'cmd', action: 'play', id: state.media[i].id }); toast(screenOpen() ? 'Affiché à l’écran' : 'Ouvre d’abord l’écran'); }
    else if (act === 'edit') openEdit(state.media[i]);
  });

  // ---------- Ajout de fichiers (copiés dans le dossier) ----------
  async function uniqueName(name) {
    const clean = name.replace(/[\\/:*?"<>|]/g, '-');
    if (!(await exists(clean))) return clean;
    const dot = clean.lastIndexOf('.'), base = dot > 0 ? clean.slice(0, dot) : clean, ex = dot > 0 ? clean.slice(dot) : '';
    for (let n = 2; ; n++) { const c = `${base} (${n})${ex}`; if (!(await exists(c))) return c; }
  }
  async function copyIn(file, name, onProgress) {
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    const reader = file.stream().getReader();
    let done = 0;
    try {
      for (;;) { const { value, done: end } = await reader.read(); if (end) break; await w.write(value); done += value.length; onProgress && onProgress(done / (file.size || 1)); }
      await w.close();
    } catch (e) { try { await w.abort(); } catch {} try { await dir.removeEntry(name); } catch {} throw e; }
  }
  async function addFiles(files) {
    for (const file of files) {
      if (!kindOf(file.name)) { toast('Format non pris en charge : ' + file.name); continue; }
      const row = document.createElement('div'); row.className = 'up';
      row.innerHTML = `${esc(file.name)} <span></span><div class="bar"><i></i></div>`; $('#uploads').appendChild(row);
      try {
        const name = await uniqueName(file.name);
        await copyIn(file, name, p => { row.querySelector('i').style.width = Math.round(p * 100) + '%'; row.querySelector('span').textContent = Math.round(p * 100) + ' %'; });
      } catch (e) { toast('Copie impossible : ' + file.name); }
      row.remove();
    }
    await sync(); render(); toast('Ajout terminé');
  }
  $('#file').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); if (ev === 'drop' || e.target === drop) drop.classList.remove('over'); }));
  document.addEventListener('drop', e => { if (e.dataTransfer.files.length && !$('#app').hidden) addFiles([...e.dataTransfer.files]); });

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
    const box = $('#dPreview'), f = $('#dFilter').value;
    box.classList.toggle('vignette', !!(FILTERS[f] && FILTERS[f].cls === 'vignette'));
    const media = box.querySelector('.ph, video'); if (media) media.style.filter = prevCss(f);
    if (editing.type === 'image') {
      const ph = box.querySelector('.ph'), mv = MOVES[$('#dEffect').value] || MOVES.none;
      if (ph) {
        ph.style.setProperty('--from', mv[0]); ph.style.setProperty('--to', mv[1]);
        ph.style.animation = 'none'; void ph.offsetWidth;
        ph.style.animation = mv[0] === 'none' ? 'none' : `od-move ${Math.min(+$('#dDur').value || 8, 8)}s ease-in-out infinite alternate`;
      }
    }
    const wm = box.querySelector('.wm'); if (wm) wm.style.display = $('#dWm').checked ? '' : 'none';
  }
  async function openEdit(m) {
    editing = m;
    $('#dTitle').textContent = m.type === 'video' ? 'Vidéo' : 'Photo';
    $('#dName').value = m.name; $('#dDur').value = m.duration; $('#dEffect').value = m.effect;
    $('#dFilter').value = m.filter; $('#dWm').checked = m.watermark !== false;
    $('#imgOpts').style.display = m.type === 'image' ? '' : 'none';
    $('#dFilter').querySelector('[value="aquarelle"]').disabled = m.type === 'video';
    const box = $('#dPreview'); box.innerHTML = '';
    const url = await thumbUrl(m.file);
    if (m.type === 'video') { const v = document.createElement('video'); Object.assign(v, { muted: true, autoplay: true, loop: true, playsInline: true, src: url }); box.appendChild(v); }
    else { const d = document.createElement('div'); d.className = 'ph'; d.style.backgroundImage = `url("${url}")`; box.appendChild(d); }
    const w = state.settings.watermark;
    if (w.enabled && w.file) { const u = await thumbUrl(w.file); if (u) { const img = document.createElement('img'); img.className = 'wm'; img.src = u; img.alt = ''; placeWm(img, w); box.appendChild(img); } }
    setSchedule(m.schedule || {});
    updatePreview();
    $('#dlg').showModal();
  }
  $('#dlg').addEventListener('close', () => {
    const m = editing; editing = null; $('#dPreview').innerHTML = '';
    if ($('#dlg').returnValue !== 'save' || !m) return;
    const i = state.media.findIndex(x => x.id === m.id); if (i < 0) return;
    state.media[i] = cleanItem({ name: $('#dName').value, duration: +$('#dDur').value, effect: $('#dEffect').value,
      filter: $('#dFilter').value, watermark: $('#dWm').checked, schedule: formSchedule() }, state.media[i]);
    save('Enregistré — appliqué au prochain passage');
  });
  $('#dDelete').onclick = async () => {
    if (!editing || !confirm(`Supprimer « ${editing.name} » ? Le fichier sera effacé du dossier.`)) return;
    const m = editing; $('#dlg').close('cancel');
    try { await dir.removeEntry(m.file); } catch {}
    state.media = state.media.filter(x => x.id !== m.id);
    if (thumbs.has(m.file)) { URL.revokeObjectURL(thumbs.get(m.file)); thumbs.delete(m.file); }
    save('Supprimé');
  };

  // ---------- Filigrane ----------
  const wmForm = () => ({ enabled: $('#wmEnabled').checked, position: $('#wmPos').value, opacity: +$('#wmOp').value, size: +$('#wmSize').value, margin: +$('#wmMargin').value });
  async function wmRefresh() {
    const w = { ...state.settings.watermark, ...wmForm() };
    $('#wmOpV').textContent = Math.round(w.opacity * 100) + ' %'; $('#wmSizeV').textContent = w.size + ' %'; $('#wmMarginV').textContent = w.margin;
    const img = $('#wmImg');
    const u = w.file ? await thumbUrl(w.file) : '';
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
      if (old && old !== name) { try { await dir.removeEntry(old); } catch {} }
      await save('Logo enregistré'); wmRefresh();
    } catch (err) { toast('Copie du logo impossible'); }
  };
  $('#wmSave').onclick = () => { state.settings.watermark = { ...state.settings.watermark, ...wmForm() }; save('Filigrane enregistré'); };

  // ---------- Réglages ----------
  function fillSettings() {
    const s = state.settings, w = s.watermark;
    $('#sName').value = s.storeName; $('#sFallback').value = s.fallbackText; $('#sDur').value = s.defaultImageDuration;
    $('#sTrans').value = s.transition; $('#sTransDur').value = s.transitionDuration; $('#sSound').checked = s.sound;
    $('#wmEnabled').checked = w.enabled; $('#wmPos').value = w.position; $('#wmOp').value = w.opacity; $('#wmSize').value = w.size; $('#wmMargin').value = w.margin;
    $('#kiosk').checked = lsGet('odm-kiosk') === '1';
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
  $('#kiosk').onchange = e => { lsSet('odm-kiosk', e.target.checked ? '1' : null); toast(e.target.checked ? 'Au prochain lancement, cet ordinateur ouvrira directement l’écran' : 'Mode écran au lancement désactivé'); };

  // ---------- Écran : ouverture, état, commandes ----------
  const screenOpen = () => Date.now() - screenSeen < 25000;
  function renderLive() {
    const on = screenOpen();
    $('#dot').classList.toggle('on', on);
    $('#liveTxt').textContent = on ? 'Écran ouvert' + (screenNow ? ' · ' + screenNow.name : ' · écran d’attente') : 'Écran fermé';
  }
  bus.addEventListener('message', e => {
    const m = e.data || {};
    if ($('#app').hidden) return;
    if (m.type === 'now') { screenNow = m.item; screenSeen = Date.now(); renderLive(); render(); }
    else if (m.type === 'state' && state && m.state.rev > state.rev) { state = normalize(m.state); render(); }
  });
  setInterval(renderLive, 5000);
  $('#openScreen').onclick = () => {
    const w = window.open('./?ecran', 'odm-ecran', 'popup,width=1280,height=720');
    if (!w) toast('Fenêtre bloquée : autorise les fenêtres pop-up pour ce site');
  };
  $('#btnNext').onclick = () => { bus.postMessage({ type: 'cmd', action: 'next' }); toast(screenOpen() ? 'Élément suivant' : 'Ouvre d’abord l’écran'); };

  // ---------- Dossier ----------
  async function pick() {
    try {
      const h = await window.showDirectoryPicker({ id: 'odm', mode: 'readwrite', startIn: 'videos' });
      dir = h; await kvSet('dir', h); start();
    } catch (e) { if (e.name !== 'AbortError') toast('Impossible d’ouvrir ce dossier'); }
  }
  async function start() {
    $('#welcome').hidden = true; $('#app').hidden = false;
    $('#folderName').textContent = dir.name;
    thumbs.forEach(u => URL.revokeObjectURL(u)); thumbs.clear();
    state = await readConfig();
    await sync();
    render(); fillSettings();
    bus.postMessage({ type: 'state', state });
    bus.postMessage({ type: 'ping' });
  }
  $('#pick').onclick = pick; $('#pick2').onclick = pick; $('#changeFolder').onclick = pick;
  $('#regrant').onclick = async () => { if (await permitted(dir, true)) start(); else toast('Accès refusé'); };
  $('#rescan').onclick = async () => { state = await readConfig(); await sync(); render(); toast('Dossier actualisé'); };
  // Fichiers copiés directement dans le dossier, ou changements faits depuis un autre ordinateur
  setInterval(async () => {
    if (!dir || $('#app').hidden || $('#dlg').open) return;
    try {
      const f = await getFile(CONFIG);
      if (f.lastModified !== configStamp) { state = await readConfig(); render(); }
      if (await sync()) render();
    } catch {}
  }, 15000);
  setInterval(() => state && !$('#app').hidden && render(), 60000);

  // ---------- Onglets ----------
  document.querySelectorAll('nav.tabs button').forEach(b => b.onclick = () => {
    document.querySelectorAll('nav.tabs button').forEach(x => x.classList.toggle('on', x === b));
    document.querySelectorAll('.panel').forEach(p => p.classList.toggle('on', p.id === 'tab-' + b.dataset.tab));
  });

  // ---------- Installation ----------
  let deferred = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('#installRow').hidden = false; });
  $('#installBtn').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('#installRow').hidden = true; };

  async function init() {
    $('#admin').hidden = false;
    $('#welcome').hidden = false;
    if (!('showDirectoryPicker' in window)) {
      $('#unsupported').hidden = false; $('#welcomeFirst').hidden = true; return;
    }
    dir = await kvGet('dir');
    if (!dir) { $('#welcomeFirst').hidden = false; return; }
    if (await permitted(dir, false)) return start();
    $('#welcomeFirst').hidden = true; $('#welcomeAgain').hidden = false; $('#againName').textContent = dir.name;
  }
  return { init };
})();

// ---------- Démarrage ----------
(function boot() {
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  const q = new URLSearchParams(location.search);
  const screenMode = q.has('ecran') || (!q.has('gestion') && lsGet('odm-kiosk') === '1');
  (screenMode ? Screen : Admin).init();
})();
