// O Display Manager — application web (gestion + écrans), sans serveur.
// Médiathèque et listes de diffusion (odm-config.json) dans un dossier choisi (PC ou NAS).
'use strict';

const $ = s => document.querySelector(s);
const CONFIG = 'odm-config.json';
const LIVE_DIR = '_ecrans';
const VIDEO_EXT = ['mp4', 'webm', 'mov', 'm4v', 'ogv', 'mkv'];
const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'pdf'];
const EFFECTS = ['none', 'zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'pan-up', 'pan-down', 'kenburns', 'random'];
const TRANSITIONS = { '': 'Celle par défaut', fade: 'Fondu enchaîné', black: 'Fondu au noir', 'slide-left': 'Glissement vers la gauche', 'slide-up': 'Glissement vers le haut', zoom: 'Zoom', blur: 'Flou', none: 'Coupe franche' };
const MOTION_LABELS = { kenburns: 'Ken Burns', 'zoom-in': 'Zoom avant', 'zoom-out': 'Zoom arrière', 'pan-left': 'Vers la gauche', 'pan-right': 'Vers la droite', 'pan-up': 'Vers le haut', 'pan-down': 'Vers le bas', random: 'Aléatoire', none: 'Fixe' };
const FILTER_LABELS = { none: 'Aucun', warm: 'Chaleureux', cool: 'Frais', pop: 'Couleurs vives', vintage: 'Vintage', sepia: 'Sépia', noir: 'Noir et blanc', dramatic: 'Dramatique', dream: 'Rêveur', aquarelle: 'Aquarelle (photos)' };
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
  fallback: { image: '', bg: '#000000', fit: 'contain', size: 40, showText: true, textColor: '#FFFFFF', textPos: 'bottom' },
  branding: { logoLarge: 'builtin:horizontal', logoLargeDark: '', logoSmall: 'builtin:icone', bannerBg: 'none' },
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
// ---------- Fichiers liés : ils restent dans leur dossier d'origine sur ce PC (aucune copie) ----------
// Nom de la forme « lnk:<dossier>/<chemin> » ; les dossiers déclarés sont mémorisés sur ce PC (IndexedDB)
const LINK = 'lnk:';
const isLink = n => String(n || '').startsWith(LINK);
const srcDirs = new Map();
async function loadSrcDirs() { const l = (await kvGet('srcdirs')) || []; srcDirs.clear(); l.forEach(d => srcDirs.set(d.id, d)); return l; }
async function saveSrcDirs(l) { await kvSet('srcdirs', l); await loadSrcDirs(); }
function linkParts(name) { const r = name.slice(LINK.length), i = r.indexOf('/'); return { id: r.slice(0, i), path: r.slice(i + 1).split('/') }; }
async function linkFile(name) {
  const { id, path } = linkParts(name);
  // « @… » : fichier mémorisé seul (sans dossier), sa poignée est gardée sur ce PC
  if (id[0] === '@') { const h = await kvGet('fh:' + id); if (!h) throw new Error('Fichier lié à un autre PC'); return h.getFile(); }
  if (!srcDirs.has(id)) await loadSrcDirs();
  const d = srcDirs.get(id); if (!d) throw new Error('Fichier lié à un autre PC');
  let h = d.handle; for (const p of path.slice(0, -1)) h = await h.getDirectoryHandle(p);
  return (await h.getFileHandle(path[path.length - 1])).getFile();
}
async function rawFile(name) { if (isLink(name)) return linkFile(name); return (await lib.getFileHandle(name)).getFile(); }
// ---------- PDF : chaque page est traitée comme une image (« menu.pdf#p2 » = page 2) ----------
const PDF_PAGE = /#p(\d+)$/i;
const isPdf = n => /\.pdf(#p\d+)?$/i.test(String(n || ''));
const pdfBase = n => String(n).replace(PDF_PAGE, '');
let pdfLib = null;
function pdfjs() {
  if (!pdfLib) pdfLib = import(new URL('vendor/pdfjs/pdf.min.mjs', location.href).href).then(m => { m.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.mjs', location.href).href; return m; });
  return pdfLib;
}
const pdfDocs = new Map();
async function pdfDoc(base) {
  const f = await rawFile(base), key = base + '|' + f.size + '|' + f.lastModified;
  if (!pdfDocs.has(key)) pdfDocs.set(key, (async () => {
    const m = await pdfjs(), u = p => new URL('vendor/pdfjs/' + p, location.href).href;
    return m.getDocument({ data: new Uint8Array(await f.arrayBuffer()), standardFontDataUrl: u('standard_fonts/'), cMapUrl: u('cmaps/'), cMapPacked: true, wasmUrl: u('wasm/'), iccUrl: u('iccs/') }).promise;
  })());
  return { doc: await pdfDocs.get(key), key };
}
async function pdfPages(base) { return (await pdfDoc(base)).doc.numPages; }
const pdfRendered = new Map();
// Rendu d'une page en JPEG (jusqu'à 3840 px de large), mémorisé sur ce PC
async function pdfPageFile(name) {
  const base = pdfBase(name), page = +(name.match(PDF_PAGE) || [0, 1])[1] || 1;
  const { doc, key } = await pdfDoc(base), ck = 'pdfr:' + key + '|' + page;
  if (pdfRendered.has(ck)) return pdfRendered.get(ck);
  let blob = null; try { blob = await kvGet(ck); } catch {}
  if (!blob) {
    const pg = await doc.getPage(Math.min(page, doc.numPages)), vp1 = pg.getViewport({ scale: 1 });
    const s = Math.min(3840 / vp1.width, 3840 / vp1.height, 8), vp = pg.getViewport({ scale: s });
    const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const x = c.getContext('2d'); x.fillStyle = '#FFFFFF'; x.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvasContext: x, viewport: vp, background: '#FFFFFF' }).promise;
    blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
    try { await kvSet(ck, blob); } catch {}
  }
  const file = new File([blob], base.split('/').pop().replace(/\.pdf$/i, '') + '-p' + page + '.jpg', { type: 'image/jpeg' });
  pdfRendered.set(ck, file); return file;
}
async function libFile(name) { if (PDF_PAGE.test(name)) return pdfPageFile(name); return rawFile(name); }
async function libExists(name) { name = pdfBase(name); try { if (isLink(name)) { await linkFile(name); return true; } await lib.getFileHandle(name); return true; } catch { return false; } }
// Lecture : copie locale si elle est complète, sinon le fichier de la médiathèque.
async function playFile(name) {
  if (cache && !isLink(name)) {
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
    // Habillage du média : true = tout, 'qr' = QR codes seulement (sans logo), 'img' = logo seulement, false = rien
    watermark: (w => [true, false, 'qr', 'img'].includes(w) ? w : !!w)(pick('watermark', true)),
    every: Math.min(10, Math.max(1, Math.round(Number(pick('every', 1)) || 1))),
    transition: TRANSITIONS[pick('transition', '')] !== undefined ? pick('transition', '') : '',
    transDur: Math.min(5, Math.max(0, Number(pick('transDur', 0)) || 0)),
    schedule: cleanSchedule(pick('schedule', {})),
  };
}
// ---------- Retouches (non destructives) ----------
const DEFAULT_EDITS = { trimStart: 0, trimEnd: 0, brightness: 100, contrast: 100, saturation: 100, hue: 0, warmth: 0, blur: 0, vignette: 0,
  zoom: 100, panX: 0, panY: 0, flip: false, speed: 1, mute: false, fadeIn: 0, fadeOut: 0, look: 'none',
  text: { content: '', pos: 'bottom', size: 6, color: '#FFFFFF', style: 'shadow', font: 'sans' } };
function cleanEdits(e) {
  if (!e || typeof e !== 'object') return null;
  const n = (v, d, lo, hi) => { v = Number(v); return isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
  const t = e.text || {};
  return {
    trimStart: n(e.trimStart, 0, 0, 86400), trimEnd: n(e.trimEnd, 0, 0, 86400),
    brightness: n(e.brightness, 100, 0, 200), contrast: n(e.contrast, 100, 0, 200), saturation: n(e.saturation, 100, 0, 300),
    hue: n(e.hue, 0, -180, 180), warmth: n(e.warmth, 0, -100, 100), blur: n(e.blur, 0, 0, 20), vignette: n(e.vignette, 0, 0, 100),
    zoom: n(e.zoom, 100, 100, 400), panX: n(e.panX, 0, -50, 50), panY: n(e.panY, 0, -50, 50), flip: !!e.flip,
    speed: n(e.speed, 1, 0.25, 4), mute: !!e.mute, fadeIn: n(e.fadeIn, 0, 0, 10), fadeOut: n(e.fadeOut, 0, 0, 10),
    look: FILTER_NAMES.includes(e.look) ? e.look : 'none',
    text: { content: String(t.content || '').slice(0, 200), pos: ['top', 'center', 'bottom'].includes(t.pos) ? t.pos : 'bottom',
      size: n(t.size, 6, 2, 20), color: /^#[0-9a-f]{6}$/i.test(t.color || '') ? t.color : '#FFFFFF',
      style: ['shadow', 'band', 'none'].includes(t.style) ? t.style : 'shadow', font: ['sans', 'serif', 'script'].includes(t.font) ? t.font : 'sans' },
  };
}
// Filtre CSS (flat : sans le filtre SVG aquarelle, pour les aperçus et le canvas)
function editsFilter(e, flat, scale = 1) {
  if (!e) return '';
  const p = [];
  const look = e.look && e.look !== 'none' ? (flat ? flatFilter(e.look) : (FILTERS[e.look] || {}).css) : '';
  if (look) p.push(look);
  if (e.brightness !== 100) p.push(`brightness(${e.brightness}%)`);
  if (e.contrast !== 100) p.push(`contrast(${e.contrast}%)`);
  if (e.saturation !== 100) p.push(`saturate(${e.saturation}%)`);
  if (e.hue) p.push(`hue-rotate(${e.hue}deg)`);
  if (e.warmth > 0) p.push(`sepia(${(e.warmth / 250).toFixed(3)}) saturate(${(1 + e.warmth / 400).toFixed(3)})`);
  if (e.warmth < 0) p.push(`hue-rotate(${(-e.warmth * 0.12).toFixed(1)}deg) saturate(${(1 + e.warmth / 600).toFixed(3)})`);
  if (e.blur) p.push(`blur(${(e.blur * scale).toFixed(2)}px)`);
  return p.join(' ');
}
function editsTransform(e) {
  if (!e) return '';
  const t = [];
  if (e.zoom !== 100 || e.panX || e.panY) t.push(`scale(${e.zoom / 100}) translate(${e.panX}%, ${e.panY}%)`);
  if (e.flip) t.push('scaleX(-1)');
  return t.join(' ');
}
const TEXT_FONTS = { sans: "Inter, -apple-system, sans-serif", serif: "'Playfair Display', Georgia, serif", script: "'Great Vibes', cursive" };
// Calques posés par-dessus le média : vignettage et texte
function editOverlays(e, unit = 'vw') {
  const out = [];
  if (!e) return out;
  if (e.vignette) { const v = document.createElement('div'); v.style.cssText = `position:absolute;inset:0;pointer-events:none;z-index:3;background:radial-gradient(ellipse at center, transparent ${70 - e.vignette * 0.4}%, rgba(0,0,0,${(e.vignette / 100 * 0.85).toFixed(2)}) 100%)`; out.push(v); }
  if (e.text && e.text.content) {
    const t = e.text, d = document.createElement('div');
    const pos = t.pos === 'top' ? 'top:6%;' : t.pos === 'center' ? 'top:50%;transform:translateY(-50%);' : 'bottom:7%;';
    const bg = t.style === 'band' ? 'background:rgba(0,0,0,.55);padding:.25em .7em;border-radius:.3em;' : '';
    const sh = t.style === 'shadow' ? 'text-shadow:0 .05em .25em rgba(0,0,0,.6);' : '';
    d.style.cssText = `position:absolute;left:0;right:0;${pos}z-index:4;display:flex;justify-content:center;pointer-events:none;padding:0 5%`;
    const s = document.createElement('span');
    s.style.cssText = `font-family:${TEXT_FONTS[t.font]};font-weight:${t.font === 'script' ? 400 : 700};font-size:${t.size}${unit};line-height:1.15;color:${t.color};text-align:center;letter-spacing:${t.font === 'sans' ? '-.02em' : '0'};${bg}${sh}`;
    s.textContent = t.content; d.appendChild(s); out.push(d);
  }
  return out;
}

// ---------- Enregistrement d'une vidéo (extrait, retouches, autre définition, MP4 si possible) ----------
// En temps réel dans le navigateur : la durée de l'enregistrement = la durée du passage.
const REC_FORMATS = { '2160': ['4K · 30 i/s', 2160, 25e6], '1080': ['1080p · 30 i/s', 1080, 8e6], '720': ['720p · 30 i/s (léger)', 720, 4e6] };
function recMime(h, wantMp4 = true) {
  const mp4 = [h > 1080 ? 'video/mp4;codecs=avc1.640033,mp4a.40.2' : 'video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4'];
  const webm = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return (wantMp4 ? [...mp4, ...webm] : [...webm, ...mp4]).find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
}
async function renderVideo(file, o = {}) {
  const e = o.edits ? cleanEdits(o.edits) : null, fps = o.fps || 30;
  const url = URL.createObjectURL(file), v = document.createElement('video');
  v.src = url; v.playsInline = true; v.preload = 'auto';
  await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error('Vidéo illisible par le navigateur')); });
  const dur = v.duration || 0, start = Math.max(0, e ? e.trimStart : 0), end = Math.min(dur, e && e.trimEnd ? e.trimEnd : dur);
  if (end - start < 0.3) throw new Error('Passage trop court');
  // Définition : le petit côté vaut la cible (jamais d'agrandissement)
  const short = Math.min(v.videoWidth, v.videoHeight), k = Math.min(1, (o.height || 1080) / short);
  const W = Math.round(v.videoWidth * k / 2) * 2, H = Math.round(v.videoHeight * k / 2) * 2;
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  const mime = o.mime || recMime(Math.min(W, H), o.mp4 !== false); if (!mime) throw new Error('Ce navigateur ne sait pas enregistrer de vidéo');
  const stream = c.captureStream(fps);
  let actx = null;
  if (!(e && e.mute)) { try { actx = new AudioContext(); const s = actx.createMediaElementSource(v), d = actx.createMediaStreamDestination(); s.connect(d); d.stream.getAudioTracks().forEach(t => stream.addTrack(t)); await actx.resume(); } catch { actx = null; } }
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: o.bitrate || 8e6, audioBitsPerSecond: 160000 });
  const chunks = []; rec.ondataavailable = ev => { if (ev.data && ev.data.size) chunks.push(ev.data); };
  const filt = e ? (editsFilter(e, true, H / 1080) || 'none') : 'none', t = e && e.text && e.text.content ? e.text : null;
  function draw() {
    x.save(); x.fillStyle = '#000'; x.fillRect(0, 0, W, H); x.filter = filt;
    if (e) { x.translate(W / 2, H / 2); x.scale(e.zoom / 100, e.zoom / 100); x.translate(e.panX / 100 * W, e.panY / 100 * H); if (e.flip) x.scale(-1, 1); x.translate(-W / 2, -H / 2); }
    x.drawImage(v, 0, 0, W, H); x.restore();
    if (e && e.vignette) { const g = x.createRadialGradient(W / 2, H / 2, Math.min(W, H) * (0.7 - e.vignette * 0.004) / 2, W / 2, H / 2, Math.hypot(W, H) / 2); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${Math.min(0.85, e.vignette / 100)})`); x.fillStyle = g; x.fillRect(0, 0, W, H); }
    if (t) {
      const fs = t.size / 100 * W; x.font = `${t.font === 'script' ? 400 : 700} ${fs}px ${TEXT_FONTS[t.font]}`; x.textAlign = 'center'; x.textBaseline = 'middle';
      const y = t.pos === 'top' ? H * 0.06 + fs * 0.6 : t.pos === 'center' ? H / 2 : H * 0.93 - fs * 0.6;
      if (t.style === 'band') { const w = x.measureText(t.content).width + fs * 1.4; x.fillStyle = 'rgba(0,0,0,.55)'; x.fillRect((W - w) / 2, y - fs * 0.75, w, fs * 1.5); }
      if (t.style === 'shadow') { x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = fs * 0.25; x.shadowOffsetY = fs * 0.05; }
      x.fillStyle = t.color; x.fillText(t.content, W / 2, y, W * 0.9); x.shadowColor = 'transparent';
    }
    if (e && (e.fadeIn || e.fadeOut)) { const ct = v.currentTime; let a = 0; if (e.fadeIn && ct - start < e.fadeIn) a = 1 - (ct - start) / e.fadeIn; if (e.fadeOut && end - ct < e.fadeOut) a = Math.max(a, 1 - (end - ct) / e.fadeOut); if (a > 0) { x.fillStyle = `rgba(0,0,0,${Math.min(1, a)})`; x.fillRect(0, 0, W, H); } }
  }
  v.currentTime = start; await new Promise(r => { v.onseeked = r; });
  v.playbackRate = e ? e.speed || 1 : 1;
  draw();
  return new Promise((resolve, reject) => {
    let stopped = false, iv = null;
    const finish = () => { if (stopped) return; stopped = true; clearInterval(iv); v.pause(); try { rec.stop(); } catch {} };
    rec.onstop = () => { stream.getTracks().forEach(tr => tr.stop()); if (actx) actx.close().catch(() => {}); URL.revokeObjectURL(url); resolve({ blob: new Blob(chunks, { type: mime.split(';')[0] }), mime, width: W, height: H, ext: mime.includes('mp4') ? 'mp4' : 'webm' }); };
    // Image après image (et rattrapage par minuterie si la fenêtre passe en arrière-plan)
    const check = () => { if (o.onProgress) o.onProgress(Math.min(1, (v.currentTime - start) / (end - start))); if (v.currentTime >= end - 0.02 || v.ended) finish(); };
    const tick = () => { if (stopped) return; draw(); check(); if (!stopped && v.requestVideoFrameCallback) v.requestVideoFrameCallback(tick); };
    // minuterie de secours : fenêtre en arrière-plan ou navigateur sans requestVideoFrameCallback
    const backup = () => { if (stopped) return; if (document.hidden || !v.requestVideoFrameCallback) draw(); check(); };
    v.onended = finish;
    if (o.signal) o.signal.addEventListener('abort', () => { finish(); reject(new Error('Enregistrement annulé')); });
    rec.start(1000);
    v.play().then(() => { if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(tick); iv = setInterval(backup, 1000 / fps); }).catch(err => { finish(); reject(new Error('Lecture impossible : ' + err.message)); });
  });
}

// Écran d'attente : fond, image et texte (unit : vw sur l'écran, cqw dans un aperçu)
// ---------- Filigranes (plusieurs logos / QR codes superposés à l'écran) ----------
const OV_POS = { 'top-left': 'En haut à gauche', 'top-center': 'En haut au centre', 'top-right': 'En haut à droite', 'middle-left': 'Au milieu à gauche', center: 'Au centre', 'middle-right': 'Au milieu à droite', 'bottom-left': 'En bas à gauche', 'bottom-center': 'En bas au centre', 'bottom-right': 'En bas à droite' };
const OV_DEFAULT = { id: '', name: 'Filigrane', file: '', enabled: true, position: 'bottom-right', size: 12, margin: 3, opacity: 0.9,
  show: 'always', pct: 50, cycle: 60, group: 'A', dur: 10,
  frame: 'none', radius: 12, pad: 6, color: '#FFFFFF', bw: 4, bg: '#FFFFFF', bgOp: 1, shadow: false, anim: 'fade',
  bright: 100, contrast: 100, sat: 100, gray: false };
const WM_MODES = [[true, 'Logo et QR codes'], ['qr', 'QR codes seulement'], ['img', 'Logo seulement'], [false, 'Aucun']];
const wmHas = (w, k) => w === true || w === undefined || w === k; // k : 'img' (logo) ou 'qr'
const wmFrom = (logo, qr) => logo && qr ? true : logo ? 'img' : qr ? 'qr' : false;
const isQrOv = o => String((o && o.file) || '').startsWith('_qr-');
// Le média autorise-t-il ce filigrane ?
function ovAllowed(item, o) { const w = item ? item.watermark : true; return w === true || w === undefined || (w === 'qr' && isQrOv(o)) || (w === 'img' && !isQrOv(o)); }
function cleanOverlay(o) {
  o = { ...OV_DEFAULT, ...(o || {}) };
  const n = (v, a, b, d) => { v = +v; return Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d; };
  const col = (v, d) => /^#[0-9a-f]{6}$/i.test(v || '') ? v : d;
  return { id: String(o.id || 'ov-' + Math.random().toString(36).slice(2, 8)), name: String(o.name || 'Filigrane').slice(0, 60), file: String(o.file || ''), enabled: o.enabled !== false,
    position: OV_POS[o.position] ? o.position : 'bottom-right', size: n(o.size, 3, 60, 12), margin: n(o.margin, 0, 20, 3), opacity: n(o.opacity, 0.05, 1, 0.9),
    show: ['always', 'part', 'rotate'].includes(o.show) ? o.show : 'always', pct: n(o.pct, 5, 100, 50), cycle: n(o.cycle, 5, 3600, 60), group: String(o.group || 'A').slice(0, 20), dur: n(o.dur, 2, 600, 10),
    frame: ['none', 'round', 'circle', 'card', 'outline'].includes(o.frame) ? o.frame : 'none', radius: n(o.radius, 0, 50, 12), pad: n(o.pad, 0, 25, 6), color: col(o.color, '#FFFFFF'), bw: n(o.bw, 0, 20, 4),
    bg: col(o.bg, '#FFFFFF'), bgOp: n(o.bgOp, 0, 1, 1), shadow: !!o.shadow, anim: ['fade', 'slide', 'zoom', 'none'].includes(o.anim) ? o.anim : 'fade',
    bright: n(o.bright, 20, 200, 100), contrast: n(o.contrast, 20, 200, 100), sat: n(o.sat, 0, 200, 100), gray: !!o.gray };
}
// Visible à l'instant « now » ? (horloge commune : tous les écrans sont synchronisés)
function ovVisible(o, all, now = Date.now()) {
  if (!o.enabled || !o.file) return false;
  const t = now / 1000;
  if (o.show === 'part') return (t % o.cycle) < o.cycle * o.pct / 100;
  if (o.show === 'rotate') {
    const grp = all.filter(x => x.enabled && x.file && x.show === 'rotate' && x.group === o.group);
    const total = grp.reduce((s, x) => s + x.dur, 0); if (!total) return false;
    let ph = t % total; for (const x of grp) { if (ph < x.dur) return x.id === o.id; ph -= x.dur; }
    return false;
  }
  return true;
}
function ovDescribe(o, all) {
  if (o.show === 'part') { const on = Math.round(o.cycle * o.pct / 100); return `Visible ${o.pct} % du temps (${on} s toutes les ${o.cycle} s)`; }
  if (o.show === 'rotate') { const grp = all.filter(x => x.enabled && x.show === 'rotate' && x.group === o.group); return `En alternance (groupe ${o.group} : ${grp.length} élément${grp.length > 1 ? 's' : ''}), ${o.dur} s chacun`; }
  return 'Toujours visible';
}
const hexA = (hex, a) => { const v = parseInt(hex.slice(1), 16); return `rgba(${v >> 16 & 255},${v >> 8 & 255},${v & 255},${a})`; };
// Met en forme un filigrane (boîte + image). « unit » : vw à l'écran, % dans un aperçu
function ovStyle(box, img, o, unit = 'vw') {
  const W = o.size, m = o.margin, mU = unit === 'vw' ? 'vmin' : '%';
  const s = box.style; s.position = 'absolute'; s.width = W + unit; s.top = s.bottom = s.left = s.right = 'auto';
  const [v, h] = o.position === 'center' ? ['middle', 'center'] : o.position.split('-');
  let tx = '0', ty = '0';
  if (v === 'top') s.top = m + mU; else if (v === 'bottom') s.bottom = m + mU; else { s.top = '50%'; ty = '-50%'; }
  if (h === 'left') s.left = m + mU; else if (h === 'right') s.right = m + mU; else { s.left = '50%'; tx = '-50%'; }
  box.dataset.base = `translate(${tx},${ty})`;
  s.boxSizing = 'border-box'; s.overflow = 'hidden'; s.lineHeight = '0';
  s.padding = o.frame === 'card' ? (o.pad * W / 100) + unit : '0';
  s.background = o.frame === 'card' ? hexA(o.bg, o.bgOp) : 'transparent';
  s.border = o.frame === 'outline' || (o.frame === 'card' && o.bw) || (o.frame === 'circle' && o.bw) || (o.frame === 'round' && o.bw) ? `${(o.bw * W / 300).toFixed(3)}${unit} solid ${o.color}` : '0';
  s.borderRadius = o.frame === 'circle' ? '50%' : o.frame === 'none' ? '0' : o.radius + '%';
  s.aspectRatio = o.frame === 'circle' ? '1 / 1' : 'auto';
  s.boxShadow = o.shadow ? `0 ${0.6 * W / 12}${unit} ${2 * W / 12}${unit} rgba(0,0,0,.45)` : 'none';
  s.transition = 'opacity .7s ease, transform .7s ease';
  img.style.width = '100%'; img.style.height = o.frame === 'circle' ? '100%' : 'auto'; img.style.objectFit = o.frame === 'circle' ? 'cover' : 'contain'; img.style.display = 'block';
  img.style.borderRadius = o.frame === 'round' && !o.bw ? o.radius + '%' : '0';
  img.style.filter = [o.bright !== 100 ? `brightness(${o.bright}%)` : '', o.contrast !== 100 ? `contrast(${o.contrast}%)` : '', o.sat !== 100 ? `saturate(${o.sat}%)` : '', o.gray ? 'grayscale(1)' : ''].filter(Boolean).join(' ') || 'none';
  if (o.frame === 'round' && !o.bw) { s.borderRadius = '0'; s.overflow = 'visible'; }
}
function ovShow(box, o, on) {
  const hid = o.anim === 'slide' ? ' translateY(25%)' : o.anim === 'zoom' ? ' scale(.85)' : '';
  box.style.opacity = on ? o.opacity : 0;
  box.style.transform = (box.dataset.base || '') + (on ? '' : hid);
  if (o.anim === 'none') box.style.transition = 'none';
}
const FIT_LABELS = { contain: 'Ajuster', cover: 'Remplir', fill: 'Étirer', center: 'Centrer', tile: 'Mosaïque' };
function paintFallback(el, s, url, unit = 'vw') {
  const fb = s.fallback || DEFAULT_SETTINGS.fallback;
  el.innerHTML = ''; el.style.background = fb.bg;
  // Sans texte à afficher (désactivé ou champs vides), l'image est centrée comme si le texte n'existait pas
  const title = String(s.fallbackText || '').trim(), store = String(s.storeName || '').trim(), hasText = !!(fb.showText && (title || store));
  if (url) {
    const d = document.createElement('div'), sz = Math.max(2, fb.size);
    d.style.cssText = `position:absolute;inset:0;background-image:url("${url}");background-position:center;background-repeat:no-repeat`;
    d.style.backgroundSize = { contain: 'contain', cover: 'cover', fill: '100% 100%', center: 'contain', tile: `${sz / 2.5}% auto` }[fb.fit] || 'contain';
    if (fb.fit === 'tile') d.style.backgroundRepeat = 'repeat';
    if (fb.fit === 'contain' || fb.fit === 'center') {
      const txt = hasText && fb.textPos !== 'center', side = fb.fit === 'center' ? (100 - sz) / 2 : 6;
      d.style.inset = `${txt && fb.textPos === 'top' ? 24 : 7}% ${side}% ${txt && fb.textPos === 'bottom' ? 24 : 7}% ${side}%`;
    }
    el.appendChild(d);
  }
  if (hasText) {
    const t = document.createElement('div');
    const pos = !url || fb.textPos === 'center' ? 'top:50%;transform:translateY(-50%)' : fb.textPos === 'top' ? 'top:6%' : 'bottom:6%';
    t.style.cssText = `position:absolute;left:5%;right:5%;${pos};text-align:center;color:${fb.textColor};font-family:Inter,-apple-system,sans-serif`;
    const h = document.createElement('div'); h.textContent = title; h.style.cssText = `font-weight:700;font-size:${url ? 4.5 : 6}${unit};letter-spacing:-.02em;line-height:1.1`;
    const p = document.createElement('div'); p.textContent = store; p.style.cssText = `font-weight:500;font-size:${url ? 1.4 : 1.6}${unit};opacity:.7;margin-top:.6em`;
    if (h.textContent) t.appendChild(h); if (p.textContent) t.appendChild(p);
    el.appendChild(t);
  }
}

function normalize(s) {
  s = s && typeof s === 'object' ? s : {};
  const set = { ...DEFAULT_SETTINGS, ...(s.settings || {}) };
  set.watermark = { ...DEFAULT_SETTINGS.watermark, ...((s.settings || {}).watermark || {}) };
  // Plusieurs filigranes ; l'ancien filigrane unique devient le premier de la liste
  if (Array.isArray(set.overlays)) set.overlays = set.overlays.map(cleanOverlay).slice(0, 30);
  else set.overlays = set.watermark.file ? [cleanOverlay({ id: 'ov-logo', name: 'Logo', file: set.watermark.file, enabled: set.watermark.enabled, position: set.watermark.position, size: set.watermark.size, margin: set.watermark.margin, opacity: set.watermark.opacity })] : [];
  { const f = set.overlays.find(o => o.enabled && o.file) || set.overlays[0]; set.watermark = f ? { enabled: set.overlays.some(o => o.enabled && o.file), file: f.file, position: f.position.includes('-') && !f.position.startsWith('middle') && !f.position.endsWith('center') ? f.position : 'bottom-right', opacity: f.opacity, size: f.size, margin: f.margin } : { ...DEFAULT_SETTINGS.watermark }; }
  set.fallback = { ...DEFAULT_SETTINGS.fallback, ...((s.settings || {}).fallback || {}) };
  set.branding = { ...DEFAULT_SETTINGS.branding, ...((s.settings || {}).branding || {}) };
  let library = Array.isArray(s.library) ? s.library.filter(x => x && x.id) : [];
  let screens = Array.isArray(s.screens) ? s.screens.filter(x => x && x.id) : [];
  let playlists = Array.isArray(s.playlists) ? s.playlists.filter(x => x && x.id) : null;
  if (!s.library && Array.isArray(s.media)) { // version 1 : une seule liste
    library = s.media.map(m => ({ id: m.file, type: kindOf(m.file), file: m.file, name: m.name || m.file }));
    screens = [{ id: 'ecran-1', name: 'Écran 1', items: s.media.map(m => ({ ...m, uid: uid(), ref: m.file })) }];
  }
  if (!playlists) { // version 2 : une liste par écran → une playlist par écran
    playlists = screens.map(sc => ({ id: 'pl-' + sc.id, name: sc.name, items: sc.items || [] }));
    screens = screens.map(sc => ({ id: sc.id, name: sc.name, playlistId: 'pl-' + sc.id }));
  }
  library = library.map(l => ({ id: l.id, type: l.type, file: l.file, youtubeId: l.youtubeId, name: String(l.name || '').slice(0, 120), addedAt: l.addedAt,
    ...(l.base ? { base: l.base } : {}), ...(l.edits ? { edits: cleanEdits(l.edits) } : {}) }));
  const byId = new Map(library.map(x => [x.id, x]));
  playlists = playlists.map(p => ({ id: p.id, name: String(p.name || 'Playlist').slice(0, 80), createdAt: p.createdAt, enabled: p.enabled !== false, schedule: cleanSchedule(p.schedule || {}),
    items: (p.items || []).filter(i => byId.has(i.ref)).map(i => cleanEntry(i, i, byId.get(i.ref).type)) }));
  if (!playlists.length) playlists = [{ id: 'pl-1', name: 'Ma première playlist', items: [] }];
  if (!screens.length) screens = [{ id: 'ecran-1', name: 'Écran 1', playlistId: playlists[0].id }];
  const pIds = new Set(playlists.map(p => p.id));
  // Chaque écran a un numéro (fixe, unique) et un nom libre
  const usedNums = new Set();
  screens = screens.map(sc => { let n = Number.isInteger(sc.num) && sc.num > 0 && !usedNums.has(sc.num) ? sc.num : 0; if (n) usedNums.add(n); return { ...sc, num: n }; });
  screens.forEach(sc => { if (!sc.num) { let n = 1; while (usedNums.has(n)) n++; sc.num = n; usedNums.add(n); } });
  screens = screens.map(sc => ({ id: sc.id, num: sc.num, name: String(sc.name || ('Écran ' + sc.num)).slice(0, 60), playlistId: pIds.has(sc.playlistId) ? sc.playlistId : null, stopped: sc.stopped === true,
    slots: (Array.isArray(sc.slots) ? sc.slots : []).filter(sl => sl && pIds.has(sl.playlistId)).map(sl => ({ id: sl.id || uid(), playlistId: sl.playlistId, ...cleanSchedule(sl) })) }));
  screens.sort((a, b) => a.num - b.num);
  const hiddenFiles = Array.isArray(s.hiddenFiles) ? [...new Set(s.hiddenFiles.filter(f => typeof f === 'string'))] : [];
  // Dépenses IA : un total par jour, par fournisseur et par usage (léger, partagé entre les PC via le dossier)
  const aiUsage = (Array.isArray(s.aiUsage) ? s.aiUsage : []).filter(u => u && /^\d{4}-\d\d-\d\d$/.test(u.d) && ['anthropic', 'openai', 'google'].includes(u.p))
    .map(u => ({ d: u.d, p: u.p, u: String(u.u || 'Autres').slice(0, 40), n: Math.max(0, Math.round(+u.n || 0)), c: Math.max(0, +u.c || 0) })).slice(-3000);
  // Réseaux sociaux : historique et publications programmées (jamais de jeton ici)
  const so = s.social && typeof s.social === 'object' ? s.social : {};
  const social = { pageId: String(so.pageId || ''), inbox: String(so.inbox || 'O Display – À traiter'), city: String(so.city || '').slice(0, 60), tone: String(so.tone || 'chaleureux et gourmand').slice(0, 60),
    posts: (Array.isArray(so.posts) ? so.posts : []).filter(p => p && p.id).slice(-500) };
  return { app: 'O Display Manager', format: 3, rev: s.rev || 0, updatedAt: s.updatedAt, settings: set, library, playlists, screens, hiddenFiles, aiUsage, social };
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
  const known = new Set(state.library.filter(x => x.file).map(x => pdfBase(x.file)));
  // un fichier versionné (retouche) d'un fichier lié reste valide aussi
  const hidden = new Set(state.hiddenFiles || []);
  const stillHidden = [...hidden].filter(f => have.has(pdfBase(f)));
  if (stillHidden.length !== hidden.size) state.hiddenFiles = stillHidden;
  let changed = false;
  const before = state.library.length;
  state.library = state.library.filter(x => x.type === 'youtube' || isLink(x.file) || have.has(pdfBase(x.file)));
  if (state.library.length !== before) {
    changed = true;
    const ids = new Set(state.library.map(x => x.id));
    state.playlists.forEach(p => { p.items = p.items.filter(i => ids.has(i.ref)); });
  }
  for (const f of files.sort((a, b) => a.localeCompare(b, 'fr'))) {
    if (!known.has(f) && !hidden.has(f) && !hidden.has(f + '#p1')) { const v = isPdf(f) ? f + '#p1' : f; state.library.push({ id: v, type: kindOf(f), file: v, name: f.replace(/\.[^.]+$/, ''), addedAt: new Date().toISOString() }); changed = true; }
  }
  if (stillHidden.length !== hidden.size) changed = true;
  if (changed) await writeConfig();
  return changed;
}
const libItem = id => state.library.find(x => x.id === id);
const resolveEntry = e => { const l = libItem(e.ref); return l ? { ...l, ...e, id: e.uid, name: l.name, edits: l.edits || null } : null; };
const playlistById = id => state.playlists.find(p => p.id === id);
const playlistOf = sc => (sc && playlistById(sc.playlistId)) || null;
// Planification : le premier créneau actif l'emporte, sinon la playlist par défaut de l'écran
// Horaires de la playlist entière : en dehors, elle ne passe pas (créneau suivant, playlist par défaut, sinon écran d'attente)
function playlistOn(p, now = new Date()) { return !!p && p.enabled !== false && ODSchedule.isActive({ enabled: true, schedule: p.schedule || {} }, now); }
function activeSlot(sc, now = new Date()) { return sc && !sc.stopped && (sc.slots || []).find(sl => ODSchedule.isActive({ enabled: true, schedule: sl }, now) && playlistOn(playlistById(sl.playlistId), now)) || null; }
function activePlaylist(sc, now = new Date()) { if (!sc || sc.stopped) return null; const sl = activeSlot(sc, now); if (sl) return playlistById(sl.playlistId); const d = playlistOf(sc); return playlistOn(d, now) ? d : null; }

// ---------- Copie locale automatique ----------
const Cache = {
  status: { files: 0, bytes: 0, copying: '', pct: 0, error: '' },
  needed() {
    const s = new Set();
    let scope = 'screens'; try { scope = localStorage.getItem('odm-cache-scope') || 'screens'; } catch {}
    const pls = scope === 'all' ? state.playlists : [...new Set(state.screens.flatMap(sc => [sc.playlistId, ...(sc.slots || []).map(sl => sl.playlistId)]))].map(playlistById).filter(Boolean);
    // les fichiers liés sont déjà sur ce PC : pas de copie locale supplémentaire
    pls.forEach(p => p.items.forEach(i => { const l = libItem(i.ref); if (l && l.file && !isLink(l.file)) s.add(l.file); }));
    (state.settings.overlays || []).forEach(o => { if (o.enabled && o.file) s.add(o.file); });
    const fi = state.settings.fallback.image; if (fi) s.add(fi);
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
      // 1) ce qui manque ou a changé  2) copie, avec progression globale (fichier i / n, octets)
      const todo = [];
      for (const name of need) {
        let src; try { src = await libFile(name); } catch { continue; }
        let ok = false;
        if (present.has(name)) { try { ok = (await present.get(name).getFile()).size === src.size; } catch {} }
        if (ok) { files++; bytes += src.size; } else todo.push({ name, src });
      }
      const total = todo.reduce((s, t) => s + t.src.size, 0); let base = 0;
      for (const [i, { name, src }] of todo.entries()) {
        Object.assign(this.status, { copying: name, pct: 0, i: i + 1, n: todo.length, total, done: base, error: '' }); this.emit();
        const tmp = name + '.part';
        try {
          const w = await (await cache.getFileHandle(tmp, { create: true })).createWritable();
          const r = src.stream().getReader(); let done = 0, last = 0;
          for (;;) { const { value, done: end } = await r.read(); if (end) break; await w.write(value); done += value.length; const p = Math.round(done / (src.size || 1) * 100); if (p !== this.status.pct || Date.now() - last > 400) { last = Date.now(); this.status.pct = p; this.status.done = base + done; this.emit(); } }
          await w.close();
          try { await cache.removeEntry(name); } catch {}
          await (await cache.getFileHandle(tmp)).move(name);
          files++; bytes += src.size;
        } catch (e) { try { await cache.removeEntry(tmp); } catch {} this.status.error = 'Copie impossible : ' + name; }
        base += src.size;
      }
      this.status.copied = todo.length; this.status.at = Date.now();
      Object.assign(this.status, { files, bytes, copying: '', pct: 0, i: 0, n: 0, total: 0, done: 0 });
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

