// =====================================================================
//                              GESTION
// =====================================================================
'use strict';
const Admin = (() => {
  let view = { type: 'live', id: null, filter: 'all', tab: 'media' };
  let editing = null, libEditing = null;
  const thumbs = new Map();
  const live = new Map(); // écran -> { info, url }
  let displays = [];
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2800); };
  const ICON = {
    tv: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="12" rx="2"></rect><path d="M8.5 20h7"></path></svg>',
    list: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 7h12M4 12h12M4 17h8"></path></svg>',
    pause: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="2" width="3.5" height="12" rx="1" fill="#fff"></rect><rect x="9.5" y="2" width="3.5" height="12" rx="1" fill="#fff"></rect></svg>',
    play: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2l10 6-10 6z" fill="#fff"></path></svg>',
    prev: '<svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true"><path d="M16 2v12l-8-6zM8 2v12L1 8z" fill="#fff"></path></svg>',
    next: '<svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true"><path d="M2 2v12l8-6zM10 2v12l7-6z" fill="#fff"></path></svg>',
  };
  const fmtTime = s => { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const fmtTimeFine = s => { s = Math.max(0, s || 0); return Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0'); };
  const typeName = t => t === 'video' ? 'Vidéo' : t === 'youtube' ? 'YouTube' : 'Photo';
  const liveOf = id => { const l = live.get(id); return l && Date.now() - l.info.at < 20000 ? l : null; };
  const screenById = id => state.screens.find(s => s.id === id);
  const screensOfPlaylist = pid => state.screens.filter(s => s.playlistId === pid);
  const playlistsOfItem = lid => state.playlists.filter(p => p.items.some(i => i.ref === lid));
  async function thumbUrl(name) {
    if (thumbs.has(name)) return thumbs.get(name);
    try { const u = URL.createObjectURL(await libFile(name)); thumbs.set(name, u); return u; } catch { return ''; }
  }
  // Enregistrement : l'interface se met à jour tout de suite, l'écriture sur le disque (ou le NAS) suit en arrière-plan.
  // Les écritures sont mises en file et regroupées : plusieurs clics rapides = une seule écriture.
  let writing = null, writeAgain = false;
  function flushConfig() {
    if (writing) { writeAgain = true; return writing; }
    writing = (async () => { try { do { writeAgain = false; await writeConfig(); } while (writeAgain); } finally { writing = null; } })();
    return writing;
  }
  async function save(msg) {
    render(); if (msg) toast(msg);
    try { await flushConfig(); Cache.run(); } catch (e) { toast('Enregistrement impossible : ' + e.message); }
  }
  // Ne remplace le contenu que s'il a changé (sinon un bouton peut disparaître entre l'appui et le relâchement du clic)
  function setHtml(el, html) { if (el._html !== html) { el._html = html; el.innerHTML = html; } return el; }

  // Vignette d'un élément (avec ses retouches)
  function fillArt(el) {
    const l = libItem(el.dataset.ref); if (!l) return;
    const filter = [flatFilter(el.dataset.filter || 'none'), editsFilter(l.edits, true, .2)].filter(Boolean).join(' ');
    const tf = editsTransform(l.edits);
    if (l.type === 'youtube') { const i = document.createElement('img'); i.src = ytThumb(l.youtubeId); i.alt = ''; i.style.filter = filter; i.style.transform = tf; el.prepend(i); return; }
    posterOf(l).then(p => {
      if (!p) return;
      const m = document.createElement('img'); m.src = p.url; m.alt = ''; m.decoding = 'async';
      m.style.filter = filter; m.style.transform = tf; el.prepend(m);
      if (l.type === 'video' && p.dur && !el.dataset.nobadge && !el.querySelector('.badge')) {
        const e = l.edits, d = e ? ((e.trimEnd || p.dur) - e.trimStart) / (e.speed || 1) : p.dur;
        const bd = document.createElement('span'); bd.className = 'badge'; bd.textContent = fmtTime(d); el.appendChild(bd);
      }
    });
  }
  // Petites images d'aperçu (≈480 px), calculées une seule fois : bien plus léger que de décoder
  // des photos 4K ou d'ouvrir chaque vidéo à chaque affichage d'une page.
  const posters = new Map(); let posterBusy = 0; const posterQueue = [];
  // Vignettes mémorisées sur ce PC (IndexedDB) : une fois calculées, le NAS n'est plus sollicité pour les afficher
  function posterOf(l) {
    const custom = l.edits && l.edits.trimStart, key = l.file + '|' + (l.type === 'video' ? (custom || 'auto') : '');
    if (!posters.has(key)) posters.set(key, (async () => {
      try { const p = await kvGet('poster:' + key); if (p && p.blob) return { url: URL.createObjectURL(p.blob), dur: p.dur }; } catch {}
      const r = await new Promise(res => { posterQueue.push(() => makePoster(l, custom).then(res, () => res(null))); pumpPosters(); });
      if (r && r.blob) { try { await kvSet('poster:' + key, { blob: r.blob, dur: r.dur || 0, at: Date.now() }); } catch {} }
      return r;
    })());
    return posters.get(key);
  }
  function pumpPosters() {
    while (posterBusy < 2 && posterQueue.length) { posterBusy++; posterQueue.shift()().finally(() => { posterBusy--; pumpPosters(); }); }
  }
  const toBlob = c => new Promise(r => c.toBlob(b => r(b), 'image/jpeg', 0.82));
  async function makePoster(l, t) {
    const W = 480;
    if (l.type === 'image') {
      const f = await libFile(l.file);
      try { const bmp = await createImageBitmap(f); const k = Math.min(1, W / bmp.width), c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close(); const blob = await toBlob(c); return { url: URL.createObjectURL(blob), blob }; }
      catch { return { url: await thumbUrl(l.file) }; }
    }
    const url = await thumbUrl(l.file); if (!url) return null;
    return new Promise(res => {
      const v = document.createElement('video'); v.muted = true; v.preload = 'metadata'; v.playsInline = true;
      let done = false, tries = [];
      const end = r => { if (done) return; done = true; v.removeAttribute('src'); v.load(); res(r); };
      setTimeout(() => end({ url: '' }), 20000);
      // Évite les images noires (fondus d'ouverture) : on essaie plusieurs instants
      v.onloadedmetadata = () => { const d = v.duration || 2; tries = t ? [t] : [Math.min(d * 0.1, 20), d * 0.25, d * 0.5].map(x => Math.min(x, Math.max(0, d - 0.1))); v.currentTime = tries.shift(); };
      v.onseeked = async () => {
        try {
          const k = Math.min(1, W / v.videoWidth), c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * k) || W; c.height = Math.round(v.videoHeight * k) || 270;
          const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(v, 0, 0, c.width, c.height);
          const px = x.getImageData(0, 0, c.width, c.height).data; let sum = 0, n = 0; for (let i = 0; i < px.length; i += 4 * 97) { sum += px[i] + px[i + 1] + px[i + 2]; n++; }
          if (sum / (n * 3) < 14 && tries.length) { v.currentTime = tries.shift(); return; }
          const blob = await toBlob(c); end({ url: URL.createObjectURL(blob), blob, dur: v.duration });
        } catch { end({ url: '', dur: v.duration }); }
      };
      v.onerror = () => end(null);
      v.src = url;
    });
  }
  const fillAll = root => root.querySelectorAll('.art[data-ref], .mosaic > div[data-ref]').forEach(fillArt);
  const versionTag = l => l.edits ? ' · retouché' : '';

  let aiTab = 'anthropic';
  // =====================================================================
  //  Médias › Arrivées du téléphone (dossier OneDrive « À traiter »)
  // =====================================================================
  const inb = { acc: null, items: null, sel: new Set(), err: '', busy: false, missing: false };
  const fmtSize = n => n > 1e9 ? (n / 1e9).toFixed(1).replace('.', ',') + ' Go' : n > 1e6 ? Math.round(n / 1e6) + ' Mo' : Math.max(1, Math.round(n / 1e3)) + ' Ko';
  const isMediaName = n => /\.(jpe?g|png|webp|gif|heic|heif|pdf|mp4|mov|m4v|webm|mkv)$/i.test(n);
  async function inboxLoad() {
    inb.err = ''; inb.missing = false;
    try {
      const accs = MS.cfg().clientId ? await MS.accounts() : [];
      inb.acc = accs.find(a => a.homeAccountId === lsGet('odm-inbox-acc')) || accs[0] || null;
      if (!inb.acc) { inb.items = null; return; }
      const list = await MS.inbox(inb.acc, state.social.inbox);
      if (list === null) { inb.missing = true; inb.items = []; return; }
      inb.items = list.filter(i => isMediaName(i.name)).sort((a, b) => String(b.lastModifiedDateTime).localeCompare(a.lastModifiedDateTime));
      inb.sel = new Set([...inb.sel].filter(id => inb.items.some(i => i.id === id)));
    } catch (e) { inb.err = e.message; inb.items = []; }
  }
  async function renderInbox(reload) {
    const box = $('#inBody');
    if (reload || inb.items === undefined || inb.items === null) { box.innerHTML = '<div class="empty-note">Lecture de OneDrive…</div>'; await inboxLoad(); }
    if (view.type !== 'inbox') return;
    if (!inb.acc) {
      box.innerHTML = `<div class="note">Pour recevoir les photos et vidéos de ton téléphone, connecte d’abord ton compte Microsoft dans <b>Paramètres › Compte Microsoft</b>.</div>
        <div><button class="btn primary" id="inGoMs">Ouvrir Compte Microsoft</button></div>`;
      return;
    }
    const folder = state.social.inbox, n = inb.items.length;
    box.innerHTML = `
      <div class="step"><b>Comment ça marche</b>
        <div class="subt" style="margin:0">Sur ton téléphone, ouvre la photo ou la vidéo › <b>Partager</b> › <b>OneDrive</b> › dossier <b>« ${esc(folder)} »</b>. Elle apparaît ici quelques secondes plus tard. Les photos HEIC de l’iPhone sont converties en JPG automatiquement.</div>
        <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><span class="subt" style="margin:0">Compte : <b>${esc(inb.acc.username)}</b></span>
          <label class="subt" style="margin:0">Dossier OneDrive <input id="inFolder" value="${esc(folder)}" style="width:240px;margin-left:6px" aria-label="Dossier OneDrive"></label>
          ${inb.missing ? '<button class="btn primary" id="inCreate">Créer ce dossier sur OneDrive</button>' : ''}</div>
      </div>
      ${inb.err ? `<div class="note">⚠ ${esc(inb.err)}</div>` : ''}
      ${n ? `<div class="inbar"><b>${n} fichier${n > 1 ? 's' : ''} en attente</b><button class="btn" id="inAll">${inb.sel.size === n ? 'Tout désélectionner' : 'Tout sélectionner'}</button>
          <span style="flex:1"></span><label class="subt" style="margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" id="inRemove" ${lsGet('odm-inbox-keep') === '1' ? '' : 'checked'}> Retirer de OneDrive après l’import (corbeille OneDrive)</label>
          <button class="btn primary" id="inImport" ${inb.sel.size && !inb.busy ? '' : 'disabled'}>Importer ${inb.sel.size || ''} ${inb.sel.size > 1 ? 'fichiers' : 'fichier'}</button></div>
        <div class="ingrid">${inb.items.map(i => { const th = i.thumbnails && i.thumbnails[0] && (i.thumbnails[0].medium || i.thumbnails[0].large || i.thumbnails[0].small); const vid = /\.(mp4|mov|m4v|webm|mkv)$/i.test(i.name);
          return `<button class="incard ${inb.sel.has(i.id) ? 'sel' : ''}" data-in="${esc(i.id)}"><div class="th" ${th ? `style="background-image:url('${esc(th.url)}')"` : ''}>${th ? '' : vid ? '🎬' : '🖼'}</div><span class="ck">${inb.sel.has(i.id) ? '✓' : ''}</span>${vid ? '<span class="vb">Vidéo</span>' : ''}
            <div class="nm"><b>${esc(i.name)}</b><span>${fmtSize(i.size)} · ${new Date(i.lastModifiedDateTime).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></div></button>`; }).join('')}</div>`
        : `<div class="empty-note" style="padding:40px">${inb.missing ? 'Le dossier n’existe pas encore sur OneDrive : crée-le avec le bouton ci-dessus.' : 'Rien en attente. Envoie une photo ou une vidéo depuis ton téléphone, puis clique sur Actualiser.'}</div>`}
      <div id="inDone"></div>`;
  }
  $('#inRefresh').onclick = () => renderInbox(true);
  $('#inBody').addEventListener('change', e => {
    if (e.target.id === 'inFolder') { const v = e.target.value.trim().replace(/[\\/:*?"<>|]/g, '-').slice(0, 80); if (v && v !== state.social.inbox) { state.social.inbox = v; save('Dossier OneDrive enregistré').then(() => renderInbox(true)); } }
    if (e.target.id === 'inRemove') lsSet('odm-inbox-keep', e.target.checked ? null : '1');
  });
  $('#inBody').addEventListener('click', async e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.id === 'inGoMs') return go({ type: 'settings', tab: 'ms' });
    if (t.id === 'inCreate') { try { await MS.ensureFolder(inb.acc, state.social.inbox); toast('Dossier créé sur OneDrive'); } catch (er) { toast(er.message); } return renderInbox(true); }
    if (t.id === 'inAll') { inb.sel = inb.sel.size === inb.items.length ? new Set() : new Set(inb.items.map(i => i.id)); return renderInbox(); }
    if (t.dataset.in) { inb.sel.has(t.dataset.in) ? inb.sel.delete(t.dataset.in) : inb.sel.add(t.dataset.in); return renderInbox(); }
    if (t.id === 'inImport') return inboxImport();
  });
  async function inboxImport() {
    const items = inb.items.filter(i => inb.sel.has(i.id)), remove = $('#inRemove') && $('#inRemove').checked, done = [];
    inb.busy = true; renderInbox();
    for (const [k, i] of items.entries()) {
      const d = $('#inDone'); if (d) d.innerHTML = `<div class="note">Import ${k + 1} / ${items.length} : ${esc(i.name)}…</div>`;
      try {
        const heic = /\.(heic|heif)$/i.test(i.name);
        const blob = await MS.fetchItem(inb.acc, i.id, heic);
        const nm = await uniqueName(heic ? i.name.replace(/\.(heic|heif)$/i, '.jpg') : i.name);
        await copyIn(new File([blob], nm), nm);
        done.push(nm);
        if (remove) { try { await MS.removeItem(inb.acc, i.id); } catch {} }
      } catch (er) { toast('Import impossible : ' + i.name + ' (' + er.message + ')'); }
    }
    inb.busy = false; inb.sel.clear();
    await syncLibrary(); pdfExpand(); await save(done.length + ' fichier' + (done.length > 1 ? 's' : '') + ' importé' + (done.length > 1 ? 's' : ''));
    await renderInbox(true);
    const ids = done.map(n => (state.library.find(l => l.file === n) || {}).id).filter(Boolean);
    const d = $('#inDone'); if (d && ids.length) d.innerHTML = `<div class="inbar"><b>✓ ${ids.length} importé${ids.length > 1 ? 's' : ''}</b><span style="flex:1"></span>
      <button class="btn" data-in-go="library">Voir dans la bibliothèque</button>${ids.length === 1 ? `<button class="btn" data-in-go="edit" data-id="${esc(ids[0])}">Retoucher</button><button class="btn primary" data-in-go="publish" data-id="${esc(ids[0])}">Publier sur les réseaux</button>` : ''}</div>`;
  }
  $('#inBody').addEventListener('click', e => {
    const b = e.target.closest('[data-in-go]'); if (!b) return;
    if (b.dataset.inGo === 'library') go({ type: 'library' });
    if (b.dataset.inGo === 'edit') { view.fxId = b.dataset.id; go({ type: 'effects' }); }
    if (b.dataset.inGo === 'publish') { soc.ref = b.dataset.id; go({ type: 'social', stab: 'compose' }); }
  });

  // =====================================================================
  //  Réseaux sociaux : Publier · Publications · Comptes
  // =====================================================================
  const FORMATS = { square: ['Carré 1:1', 1080, 1080], portrait: ['Portrait 4:5', 1080, 1350], landscape: ['Paysage 1,91:1', 1080, 566], story: ['Story 9:16', 1080, 1920], original: ['Original', 0, 0] };
  const IG_MAX = 2200, IG_TAGS = 30, FB_MAX = 63206;
  const soc = { ref: null, fb: true, ig: true, story: false, format: 'portrait', fit: 'cover', logo: false, caption: '', when: '', mode: 'now', prev: 'ig', subject: '', details: '', filter: 'all', busy: false, preview: null, prevKey: '' };
  const pageConf = () => { const c = META.conf(); const pages = c.pages || []; return pages.find(p => p.id === state.social.pageId) || pages[0] || null; };
  const hashCount = t => (t.match(/#[\p{L}\p{N}_]+/gu) || []).length;
  // Prépare la photo au bon format (rognage ou fond flou), avec les retouches et, si demandé, le logo
  async function prepImage(item, fmt, fit, logo) {
    const f = await libFile(item.file); const bmp = await createImageBitmap(f);
    let [, W, H] = FORMATS[fmt] || FORMATS.portrait;
    if (!W) { const k = Math.min(1, 2048 / Math.max(bmp.width, bmp.height)); W = Math.round(bmp.width * k); H = Math.round(bmp.height * k); }
    const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
    const filt = editsFilter(item.edits, true, H / 1080) || 'none';
    const cover = Math.max(W / bmp.width, H / bmp.height), contain = Math.min(W / bmp.width, H / bmp.height);
    if (fit === 'contain' && fmt !== 'original') {
      x.filter = 'blur(40px) brightness(.75)'; x.drawImage(bmp, (W - bmp.width * cover) / 2, (H - bmp.height * cover) / 2, bmp.width * cover, bmp.height * cover);
      x.filter = filt; x.drawImage(bmp, (W - bmp.width * contain) / 2, (H - bmp.height * contain) / 2, bmp.width * contain, bmp.height * contain);
    } else { const r = fmt === 'original' ? contain : cover; x.filter = filt; x.drawImage(bmp, (W - bmp.width * r) / 2, (H - bmp.height * r) / 2, bmp.width * r, bmp.height * r); }
    x.filter = 'none'; bmp.close && bmp.close();
    const wm = (state.settings.overlays || []).find(o => o.enabled && o.file && !o.file.startsWith('_qr-')) || state.settings.watermark;
    if (logo && wm && wm.file) {
      try { const lb = await createImageBitmap(await libFile(wm.file)); const lw = W * Math.max(0.12, (wm.size || 12) / 100), lh = lw * lb.height / lb.width, m = Math.min(W, H) * 0.035;
        x.globalAlpha = wm.opacity || 0.9; x.drawImage(lb, W - lw - m, H - lh - m, lw, lh); x.globalAlpha = 1; } catch {}
    }
    return new Promise(r => c.toBlob(b => r(new File([b], 'publication.jpg', { type: 'image/jpeg' })), 'image/jpeg', 0.92));
  }
  function socMedia() { return soc.ref ? libItem(soc.ref) : null; }
  function socWarnings() {
    const m = socMedia(), w = [], kind = m ? m.type : 'text';
    if (!soc.fb && !soc.ig) w.push('Choisis au moins un réseau.');
    if (soc.ig && !m) w.push('Instagram exige une photo ou une vidéo.');
    if (soc.ig && m && m.type === 'youtube') w.push('Instagram n’accepte pas les liens YouTube.');
    if (soc.ig && kind === 'image' && soc.format === 'original') w.push('Pour Instagram, choisis un format (le format « Original » n’est permis que sur Facebook).');
    if (soc.ig && soc.story && kind === 'image' && soc.format !== 'story') w.push('Pour une story, le format 9:16 est conseillé.');
    if (soc.ig && soc.caption.length > IG_MAX) w.push(`Texte trop long pour Instagram (${soc.caption.length} / ${IG_MAX} caractères).`);
    if (soc.ig && hashCount(soc.caption) > IG_TAGS) w.push(`Trop de hashtags pour Instagram (${hashCount(soc.caption)} / ${IG_TAGS}).`);
    if (!m && !soc.caption.trim()) w.push('Écris un texte ou choisis un média.');
    if (m && m.type === 'video' && soc.fb && m.edits && JSON.stringify(cleanEdits(m.edits)) !== JSON.stringify(cleanEdits(DEFAULT_EDITS))) w.push('Sur Facebook, c’est la vidéo d’origine qui part (sans tes retouches). Pour envoyer la version retouchée, utilise « Enregistrer le passage comme nouvelle vidéo » dans l’Atelier, puis publie ce nouveau fichier.');
    if (soc.mode === 'later') {
      const t = new Date(soc.when).getTime();
      if (!soc.when || isNaN(t)) w.push('Choisis la date et l’heure de publication.');
      else if (t < Date.now() + 10 * 60000) w.push('La date doit être au moins 10 minutes plus tard.');
      else if (t > Date.now() + 29 * 86400000) w.push('Facebook limite la programmation à 29 jours.');
    }
    return w;
  }
  function renderSocial() {
    const tab = view.stab || 'compose';
    $('#socSubt').textContent = { compose: 'Crée une publication pour Facebook et Instagram', posts: 'Historique et publications programmées', accounts: 'Connexion à ta page Facebook et à ton compte Instagram' }[tab];
    ({ compose: socCompose, posts: socPosts, accounts: socAccounts })[tab]();
  }
  // ---------- Publier
  function socCompose() {
    const pg = pageConf(), m = socMedia(), ready = META.connected() && pg;
    const lib = state.library.filter(l => !l.base && l.type !== 'youtube' && (soc.filter === 'all' || l.type === soc.filter));
    const isImg = m && m.type === 'image', w = socWarnings();
    $('#socBody').innerHTML = `${!ready ? `<div class="note">${META.conf().appId ? 'Connecte-toi à Facebook' : 'Configure d’abord la connexion à Meta'} dans <b>Réseaux sociaux › Comptes</b> pour pouvoir publier. Tu peux déjà préparer ta publication.</div>` : ''}
      <div class="soc"><div class="col">
        <div class="step"><b><i>1</i>Média</b>
          <div class="seg" id="socFilt">${[['all', 'Tout'], ['image', 'Photos'], ['video', 'Vidéos']].map(([k, n]) => `<button data-sf="${k}" class="${soc.filter === k ? 'on' : ''}">${n}</button>`).join('')}<button data-sf="none" class="${!soc.ref ? 'on' : ''}">Texte seul</button></div>
          <div class="mpick" id="socPick">${lib.map(l => `<button data-sp="${esc(l.id)}" class="${soc.ref === l.id ? 'on' : ''}" title="${esc(l.name)}"><div class="art" data-ref="${esc(l.id)}" data-nobadge="1"></div><span>${esc(l.name)}</span></button>`).join('') || '<div class="subt">Aucun média.</div>'}</div>
        </div>
        <div class="step"><b><i>2</i>Réseaux</b>
          <div class="nets">
            <div class="net ${soc.fb ? 'on' : ''}" data-net="fb" style="--nc:#1877F2" role="switch" aria-checked="${soc.fb}" tabindex="0"><span class="lg">f</span><div><b>Facebook</b><small>${pg ? esc(pg.name) : 'Page non connectée'}</small></div></div>
            <div class="net ${soc.ig ? 'on' : ''} ${pg && !pg.ig ? 'dis' : ''}" data-net="ig" style="--nc:#DD2A7B" role="switch" aria-checked="${soc.ig}" tabindex="0"><span class="lg" style="background:linear-gradient(45deg,#F58529,#DD2A7B,#8134AF)">◎</span><div><b>Instagram</b><small>${pg ? (pg.ig ? '@' + esc(pg.ig.username) : 'Aucun compte relié à la page') : 'Compte non connecté'}</small></div></div>
          </div>
          ${soc.ig ? `<div class="seg" id="socIgType"><button data-igt="feed" class="${!soc.story ? 'on' : ''}">${m && m.type === 'video' ? 'Reel' : 'Publication'}</button><button data-igt="story" class="${soc.story ? 'on' : ''}">Story (24 h)</button></div>` : ''}
        </div>
        ${isImg ? `<div class="step"><b><i>3</i>Format de la photo</b>
          <div class="seg" id="socFmt">${Object.entries(FORMATS).map(([k, f]) => `<button data-fmt="${k}" class="${soc.format === k ? 'on' : ''}">${f[0]}</button>`).join('')}</div>
          ${soc.format !== 'original' ? `<div class="seg" id="socFit"><button data-fit="cover" class="${soc.fit === 'cover' ? 'on' : ''}">Remplir (rogner)</button><button data-fit="contain" class="${soc.fit === 'contain' ? 'on' : ''}">Tout montrer (fond flou)</button></div>` : ''}
          <label class="subt" style="margin:0;display:flex;gap:8px;align-items:center"><input type="checkbox" id="socLogo" ${soc.logo ? 'checked' : ''} ${state.settings.watermark.file ? '' : 'disabled'}> Ajouter mon logo en bas à droite ${state.settings.watermark.file ? '' : '(choisis un logo dans Habillage › Filigrane)'}</label>
        </div>` : ''}
        <div class="step"><b><i>${isImg ? 4 : 3}</i>Texte</b>
          <div class="grid2"><label class="field">Sujet<input id="socSubject" value="${esc(soc.subject || (m ? m.name : ''))}" placeholder="Ex. : galette des rois frangipane"></label>
            <label class="field">Détails à inclure<input id="socDetails" value="${esc(soc.details)}" placeholder="Ex. : 24,90 $, en précommande jusqu’au 5 janvier"></label></div>
          <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><button class="btn" id="socAi">✨ Rédiger avec l’IA</button><span class="subt" style="margin:0">Ton : <select id="socTone">${['chaleureux et gourmand', 'élégant et raffiné', 'enjoué et familier', 'informatif et sobre'].map(t => `<option ${state.social.tone === t ? 'selected' : ''}>${t}</option>`).join('')}</select></span><span class="subt" id="socAiSt" style="margin:0"></span></div>
          <div class="capbox"><textarea id="socCap" placeholder="Écris ta légende, ou clique sur « Rédiger avec l’IA »">${esc(soc.caption)}</textarea></div>
          <div class="capinfo" id="socCapInfo"></div>
        </div>
        <div class="step"><b><i>${isImg ? 5 : 4}</i>Quand</b>
          <div class="seg" id="socWhen"><button data-wm="now" class="${soc.mode === 'now' ? 'on' : ''}">Maintenant</button><button data-wm="later" class="${soc.mode === 'later' ? 'on' : ''}">Programmer</button></div>
          ${soc.mode === 'later' ? `<input type="datetime-local" id="socAt" value="${esc(soc.when)}" style="max-width:260px" aria-label="Date et heure de publication">
            <div class="subt" style="margin:0">Facebook garde la publication et la met en ligne à l’heure dite, même si ton PC est éteint. Pour Instagram, <b>O Display Manager doit être ouvert</b> à ce moment-là (sur ce PC ou celui de la boutique).</div>` : ''}
        </div>
        <div id="socWarn">${w.map(x => `<div class="note" style="margin-bottom:6px">⚠ ${esc(x)}</div>`).join('')}</div>
        <div class="row" style="gap:10px"><button class="btn primary" id="socGo" ${w.length || soc.busy || !ready ? 'disabled' : ''}>${soc.mode === 'later' ? 'Programmer la publication' : 'Publier maintenant'}</button><span class="subt" id="socSt" style="margin:0"></span></div>
      </div>
      <div class="phone"><div class="ph-tabs"><button data-pv="ig" class="${soc.prev === 'ig' ? 'on' : ''}">Instagram</button><button data-pv="fb" class="${soc.prev === 'fb' ? 'on' : ''}">Facebook</button></div>
        <div class="ph-h">${soc.prev === 'ig' ? (pg && pg.ig && pg.ig.pic ? `<img src="${esc(pg.ig.pic)}" alt="">` : '<span class="av"></span>') + (pg && pg.ig ? esc(pg.ig.username) : 'odelices') : (pg && pg.pic ? `<img src="${esc(pg.pic)}" alt="">` : '<span class="av" style="background:#1877F2"></span>') + (pg ? esc(pg.name) : 'Ô Délices')}</div>
        ${soc.prev === 'fb' ? `<div class="ph-t" id="pvCapTop"></div>` : ''}<div class="ph-m" id="pvMedia"></div>${soc.prev === 'ig' ? `<div class="ph-t" id="pvCap"></div>` : ''}
      </div></div>`;
    fillAll($('#socPick')); socCapInfo(); socPreview();
  }
  function socCapInfo() {
    const t = soc.caption, el = $('#socCapInfo'); if (!el) return;
    const tags = hashCount(t);
    el.innerHTML = `<span class="${t.length > IG_MAX && soc.ig ? 'bad' : ''}">${t.length} / ${soc.ig ? IG_MAX : FB_MAX} caractères</span><span class="${tags > IG_TAGS && soc.ig ? 'bad' : ''}">${tags} hashtag${tags > 1 ? 's' : ''}${soc.ig ? ' / ' + IG_TAGS : ''}</span>`;
    const c1 = $('#pvCap'), c2 = $('#pvCapTop'); const html = esc(t).replace(/(#[\p{L}\p{N}_]+)/gu, '<span style="color:#00376B">$1</span>');
    if (c1) c1.innerHTML = (soc.story ? '' : `<b>${esc((pageConf() && pageConf().ig && pageConf().ig.username) || 'odelices')}</b> `) + (soc.story ? '<i style="color:#888">Les stories n’ont pas de légende.</i>' : html);
    if (c2) c2.innerHTML = html;
  }
  let pvTimer = null;
  function socPreview() {
    clearTimeout(pvTimer);
    pvTimer = setTimeout(async () => {
      const box = $('#pvMedia'); if (!box) return; const m = socMedia();
      if (!m) { box.innerHTML = '<div style="color:#999;padding:40px 10px;font-size:13px;text-align:center;background:#f4f4f6;width:100%">Publication texte seul (Facebook)</div>'; return; }
      const fmt = soc.prev === 'ig' && soc.format === 'original' ? 'portrait' : soc.format, key = [m.id, fmt, soc.fit, soc.logo, JSON.stringify(m.edits || {})].join('|');
      if (m.type === 'video') { const u = await thumbUrl(m.file); box.innerHTML = `<video src="${u}" muted loop autoplay playsinline></video>`; return; }
      if (key !== soc.prevKey || !soc.preview) { soc.prevKey = key; const f = await prepImage(m, fmt, soc.fit, soc.logo); if (soc.preview) URL.revokeObjectURL(soc.preview); soc.preview = URL.createObjectURL(f); }
      if ($('#pvMedia')) $('#pvMedia').innerHTML = `<img src="${soc.preview}" alt="Aperçu">`;
    }, 120);
  }
  $('#socBody').addEventListener('input', e => {
    if (e.target.id === 'socCap') { soc.caption = e.target.value; socCapInfo(); socWarnRefresh(); }
    if (e.target.id === 'socSubject') soc.subject = e.target.value;
    if (e.target.id === 'socDetails') soc.details = e.target.value;
    if (e.target.id === 'socAt') { soc.when = e.target.value; socWarnRefresh(); }
  });
  $('#socBody').addEventListener('change', e => {
    if (e.target.id === 'socLogo') { soc.logo = e.target.checked; socPreview(); }
    if (e.target.id === 'socTone') { state.social.tone = e.target.value; flushConfig().catch(() => {}); }
  });
  function socWarnRefresh() { const w = socWarnings(), el = $('#socWarn'); if (!el) return; el.innerHTML = w.map(x => `<div class="note" style="margin-bottom:6px">⚠ ${esc(x)}</div>`).join(''); const b = $('#socGo'); if (b) b.disabled = !!(w.length || soc.busy || !(META.connected() && pageConf())); }
  $('#socBody').addEventListener('click', async e => {
    const t = e.target.closest('button, [data-net]'); if (!t) return;
    if (view.stab && view.stab !== 'compose') return;
    const d = t.dataset;
    if (d.sf) { if (d.sf === 'none') soc.ref = null; else soc.filter = d.sf; return socCompose(); }
    if (d.sp) { soc.ref = d.sp; soc.subject = ''; const m = socMedia(); if (m && m.type === 'video') soc.format = 'original'; else if (soc.format === 'original') soc.format = 'portrait'; return socCompose(); }
    if (d.net) { if (t.classList.contains('dis')) return; if (d.net === 'fb') soc.fb = !soc.fb; else soc.ig = !soc.ig; return socCompose(); }
    if (d.igt) { soc.story = d.igt === 'story'; if (soc.story && socMedia() && socMedia().type === 'image') soc.format = 'story'; return socCompose(); }
    if (d.fmt) { soc.format = d.fmt; return socCompose(); }
    if (d.fit) { soc.fit = d.fit; return socCompose(); }
    if (d.wm) { soc.mode = d.wm; if (d.wm === 'later' && !soc.when) { const x = new Date(Date.now() + 86400000); x.setHours(11, 0, 0, 0); soc.when = new Date(x - x.getTimezoneOffset() * 60000).toISOString().slice(0, 16); } return socCompose(); }
    if (d.pv) { soc.prev = d.pv; return socCompose(); }
    if (t.id === 'socAi') {
      const st = $('#socAiSt'); st.textContent = 'L’IA rédige…'; t.disabled = true;
      try {
        const subject = ($('#socSubject').value || (socMedia() || {}).name || 'nos produits du jour').trim();
        soc.caption = await AI.writePost(subject, { network: soc.fb && soc.ig ? 'both' : soc.ig ? 'instagram' : 'facebook', tone: state.social.tone, details: $('#socDetails').value.trim() + (state.social.city ? ' Ville : ' + state.social.city : ''), shop: state.settings.storeName });
        $('#socCap').value = soc.caption; st.textContent = ''; socCapInfo(); socWarnRefresh();
      } catch (er) { st.textContent = '⚠ ' + er.message; } finally { t.disabled = false; }
      return;
    }
    if (t.id === 'socGo') return socPublish();
  });
  // Publication (ou programmation) : un enregistrement dans l'historique, un statut par réseau
  async function socPublish() {
    const w = socWarnings(); if (w.length) return toast(w[0]);
    const m = socMedia(), pg = pageConf(); if (!pg) return toast('Connecte d’abord ta page Facebook');
    const when = soc.mode === 'later' ? new Date(soc.when).getTime() : 0;
    const post = { id: uid(), createdAt: new Date().toISOString(), when: when ? new Date(when).toISOString() : '', pageId: pg.id, ref: m ? m.id : null, name: m ? m.name : '', kind: m ? m.type : 'text',
      format: m && m.type === 'image' ? soc.format : '', fit: soc.fit, logo: soc.logo, story: soc.story, caption: soc.caption, nets: {} };
    if (soc.fb) post.nets.facebook = { status: 'en cours' };
    if (soc.ig) post.nets.instagram = { status: when ? 'programmé' : 'en cours' };
    state.social.posts.push(post); soc.busy = true; socWarnRefresh();
    const st = m2 => { const el = $('#socSt'); if (el) el.textContent = m2; };
    try {
      st('Connexion à Facebook…');
      const page = await META.page(pg.id, true);
      if (post.nets.facebook) await runNet(post, 'facebook', page, st, when);
      if (post.nets.instagram && !when) await runNet(post, 'instagram', page, st);
    } catch (er) { Object.values(post.nets).forEach(n => { if (n.status === 'en cours') { n.status = 'échec'; n.err = er.message; } }); }
    soc.busy = false;
    const ok = Object.values(post.nets).every(n => n.status !== 'échec');
    await save(ok ? (when ? 'Publication programmée' : 'Publication en ligne') : 'Publication : il y a eu un problème');
    if (ok) { soc.caption = ''; soc.subject = ''; soc.details = ''; soc.mode = 'now'; }
    go({ type: 'social', stab: 'posts' });
  }
  async function postFile(post, net, st) {
    const m = libItem(post.ref); if (!m) throw new Error('Média introuvable dans la bibliothèque');
    if (m.type === 'image') { const fmt = post.format === 'original' && net === 'instagram' ? 'portrait' : (post.story && net === 'instagram' ? 'story' : post.format); return prepImage(m, fmt, post.fit, post.logo); }
    const f = await libFile(m.file), base = (m.file.split('/').pop() || 'video').replace(/\.[^.]+$/, '');
    // Conversion transparente pour Instagram : MP4 (H.264), 1080p, avec les retouches, si le fichier n'y est pas déjà adapté
    const hasEdits = m.edits && JSON.stringify(cleanEdits(m.edits)) !== JSON.stringify(cleanEdits(DEFAULT_EDITS));
    if (net === 'instagram' && (!/\.(mp4|mov)$/i.test(m.file) || f.size > 300e6 || hasEdits)) {
      st && st('Préparation de la vidéo pour Instagram (conversion en MP4)…');
      const out = await renderVideo(f, { edits: m.edits, height: 1080, bitrate: 8e6, mp4: true, onProgress: p => st && st('Conversion en MP4 pour Instagram… ' + Math.round(p * 100) + ' %') });
      if (out.ext !== 'mp4') throw new Error('Ce navigateur ne sait pas produire de MP4 : mets Chrome ou Edge à jour');
      return new File([out.blob], base + '.mp4', { type: 'video/mp4' });
    }
    return new File([f], base + (f.name.match(/\.[^.]+$/) || ['.mp4'])[0], { type: f.type || 'video/mp4' });
  }
  async function runNet(post, net, page, st, when) {
    const n = post.nets[net];
    try {
      n.status = 'en cours';
      const file = post.ref ? await postFile(post, net, st) : null;
      st && st(net === 'facebook' ? 'Envoi vers Facebook…' : 'Envoi vers Instagram…');
      const r = net === 'facebook' ? await META.publishFacebook(page, { file, kind: post.kind, caption: post.caption, when })
        : await META.publishInstagram(page, { file, kind: post.kind, caption: post.caption, story: post.story }, st);
      Object.assign(n, { status: when ? 'programmé' : 'publié', id: r.id, url: r.url, at: new Date().toISOString(), err: '' });
    } catch (er) { Object.assign(n, { status: 'échec', err: er.message }); }
  }
  // Instagram programmé : publié par l'application quand l'heure arrive (si elle est ouverte)
  let socTicking = false;
  setInterval(async () => {
    if (!state || socTicking || !META.conf().token) return;
    const due = state.social.posts.filter(p => p.nets.instagram && p.nets.instagram.status === 'programmé' && p.when && new Date(p.when).getTime() <= Date.now());
    if (!due.length) return; socTicking = true;
    for (const p of due) {
      try { const page = await META.page(p.pageId, false); await runNet(p, 'instagram', page); }
      catch (er) { Object.assign(p.nets.instagram, { status: 'échec', err: er.message }); }
      toast(p.nets.instagram.status === 'publié' ? 'Publication Instagram programmée : en ligne' : 'Publication Instagram programmée : échec (voir Publications)');
    }
    socTicking = false; save();
  }, 30000);
  // ---------- Publications
  const ST_CLS = { 'publié': 'ok', 'programmé': 'wait', 'en cours': 'wait', 'échec': 'err', 'annulé': '' };
  function socPosts() {
    const posts = state.social.posts.slice().reverse();
    $('#socBody').innerHTML = posts.length ? `<div class="posts">${posts.map(p => {
      const nets = Object.entries(p.nets).map(([k, n]) => `<span class="st ${ST_CLS[n.status] || ''}" title="${esc(n.err || '')}">${k === 'facebook' ? 'Facebook' : 'Instagram' + (p.story ? ' story' : '')} · ${esc(n.status)}${n.url ? ` <a class="link" href="${esc(n.url)}" target="_blank" rel="noopener">voir ›</a>` : ''}</span>`).join('');
      const errs = Object.values(p.nets).filter(n => n.status === 'échec' && n.err).map(n => esc(n.err)).join(' · ');
      const canRetry = Object.values(p.nets).some(n => n.status === 'échec'), canCancel = Object.values(p.nets).some(n => n.status === 'programmé');
      return `<div class="post"><div class="art" ${p.ref ? `data-ref="${esc(p.ref)}" data-nobadge="1"` : ''}>${p.ref ? '' : '<span style="display:flex;height:100%;align-items:center;justify-content:center;color:var(--faint)">Aa</span>'}</div>
        <div class="tx"><b>${p.when ? 'Programmée pour le ' + new Date(p.when).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : new Date(p.createdAt).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}</b>${p.name ? ' · ' + esc(p.name) : ''}
          <p>${esc(p.caption || '(sans texte)')}</p>${nets}${errs ? `<div class="subt" style="margin:6px 0 0;color:#D93A2B">${errs}</div>` : ''}</div>
        <div class="row" style="gap:6px">${canRetry ? `<button class="btn" data-pr="${esc(p.id)}">Réessayer</button>` : ''}${canCancel ? `<button class="btn" data-pc="${esc(p.id)}">Annuler</button>` : ''}<button class="btn" data-pd="${esc(p.id)}" title="Retirer de l’historique (ne supprime rien sur les réseaux)">Retirer</button></div></div>`; }).join('')}</div>`
      : '<div class="empty-note" style="padding:40px">Aucune publication pour l’instant. Va dans <b>Publier</b> pour créer la première.</div>';
    fillAll($('#socBody'));
  }
  $('#socBody').addEventListener('click', async e => {
    const b = e.target.closest('[data-pr], [data-pc], [data-pd]'); if (!b || view.stab !== 'posts') return;
    const p = state.social.posts.find(x => x.id === (b.dataset.pr || b.dataset.pc || b.dataset.pd)); if (!p) return;
    if (b.dataset.pd) { state.social.posts = state.social.posts.filter(x => x !== p); return save('Retirée de l’historique'); }
    try {
      const page = await META.page(p.pageId, true);
      if (b.dataset.pr) {
        const when = p.when && new Date(p.when).getTime() > Date.now() + 10 * 60000 ? new Date(p.when).getTime() : 0;
        for (const net of Object.keys(p.nets)) if (p.nets[net].status === 'échec') { if (net === 'instagram' && when) p.nets[net].status = 'programmé'; else await runNet(p, net, page, null, net === 'facebook' ? when : 0); }
        return save('Nouvelle tentative terminée');
      }
      if (b.dataset.pc) {
        if (p.nets.facebook && p.nets.facebook.status === 'programmé' && p.nets.facebook.id) { try { await fetch(`https://graph.facebook.com/${META.V}/${p.nets.facebook.id}?access_token=${encodeURIComponent(page.token)}`, { method: 'DELETE' }); } catch {} p.nets.facebook.status = 'annulé'; }
        if (p.nets.instagram && p.nets.instagram.status === 'programmé') p.nets.instagram.status = 'annulé';
        return save('Publication programmée annulée');
      }
    } catch (er) { toast(er.message); }
  });
  // ---------- Comptes
  async function socAccounts() {
    const c = META.conf(), pages = c.pages || [], on = META.connected();
    const origin = location.origin, host = location.hostname;
    $('#socBody').innerHTML = `
      <div class="step"><b>${on ? '✓ Connecté à Facebook' : 'Connexion à Facebook et Instagram'}</b>
        ${on ? `<div class="subt" style="margin:0">Connexion valable encore ${META.daysLeft()} jour${META.daysLeft() > 1 ? 's' : ''}${c.secret ? '' : ' (sans clé secrète, elle ne dure qu’environ 1 à 2 heures : renseigne-la ci-dessous pour 60 jours)'}.</div>` : ''}
        <div class="row" style="gap:8px"><button class="btn primary" id="mtLogin" ${c.appId ? '' : 'disabled'}>${on ? 'Se reconnecter / rafraîchir' : 'Se connecter à Facebook'}</button>${on ? '<button class="btn" id="mtLogout">Se déconnecter</button>' : ''}</div>
        <div class="subt" id="mtSt" style="margin:0"></div>
      </div>
      ${pages.length ? `<div class="step"><b>Page utilisée pour publier</b>${pages.map(p => `<div class="pagecard ${(state.social.pageId || pages[0].id) === p.id ? 'on' : ''}" data-page="${esc(p.id)}">${p.pic ? `<img src="${esc(p.pic)}" alt="">` : '<img alt="">'}<div><b>${esc(p.name)}</b><div class="subt" style="margin:0">${p.ig ? 'Instagram : @' + esc(p.ig.username) : 'Aucun compte Instagram professionnel relié'}</div></div></div>`).join('')}
        <div class="subt" id="mtQuota" style="margin:0"></div></div>` : ''}
      <div class="step"><b>Réglages de l’application Meta</b>
        <div class="grid2"><label class="field">Identifiant de l’application (App ID)<input id="mtApp" value="${esc(c.appId || '')}" placeholder="Ex. : 1234567890123456"></label>
          <label class="field">Clé secrète (facultative, reste sur ce PC)<input id="mtSecret" type="password" value="${esc(c.secret || '')}" placeholder="Pour une connexion de 60 jours" autocomplete="off"></label></div>
        <div class="grid2"><label class="field">Ville (pour les hashtags)<input id="mtCity" value="${esc(state.social.city)}" placeholder="Ex. : Melbourne FL"></label><div></div></div>
        <div><button class="btn primary" id="mtSave">Enregistrer</button></div>
      </div>
      <div class="step guide"><b>Première configuration (une seule fois, environ 10 minutes)</b>
        <ol>
          <li><b>Instagram professionnel</b> : dans l’app Instagram › Paramètres › Type de compte, passe en compte <b>Professionnel</b> (Entreprise), puis relie-le à ta page Facebook O Délices (Paramètres › Centre de comptes).</li>
          <li>Va sur <a class="link" href="https://developers.facebook.com/apps" target="_blank" rel="noopener">developers.facebook.com/apps</a> › <b>Créer une app</b> › cas d’usage « Autre » › type <b>Entreprise</b>. Nomme-la « O Display Manager ».</li>
          <li>Ajoute le produit <b>Facebook Login for Business</b>. Dans ses paramètres, active « Connexion avec le SDK JavaScript » et ajoute <code>${esc(host)}</code> aux domaines autorisés, et <code>${esc(origin)}/</code> aux URI de redirection valides.</li>
          <li>Dans Paramètres de l’app › Général, ajoute le domaine <code>${esc(host)}</code>, puis copie l’<b>ID de l’app</b> ici. La <b>clé secrète</b> est facultative : elle permet de rester connecté 60 jours au lieu de 1 à 2 heures. Ne la colle pas dans notre discussion.</li>
          <li>Clique sur <b>Se connecter à Facebook</b>, coche ta page et ton compte Instagram, et accepte les autorisations demandées. Tant que l’app est en mode développement, elle fonctionne pour toi (administrateur) sans validation par Meta.</li>
        </ol>
      </div>`;
    if (on && pages.length) { try { const pg = await META.page(state.social.pageId || pages[0].id, false); if (pg.ig) { const q = await META.limit(pg); if (q && $('#mtQuota')) $('#mtQuota').textContent = `Instagram : ${q.used} publication${q.used > 1 ? 's' : ''} sur ${q.max} autorisées ces dernières 24 h.`; } } catch {} }
  }
  $('#socBody').addEventListener('click', async e => {
    if (view.stab !== 'accounts') return;
    const t = e.target.closest('button, [data-page]'); if (!t) return;
    if (t.dataset.page) { state.social.pageId = t.dataset.page; return save('Page sélectionnée'); }
    if (t.id === 'mtSave') { META.setConf({ ...META.conf(), appId: $('#mtApp').value.trim().replace(/\D/g, ''), secret: $('#mtSecret').value.trim() }); META.reset(); state.social.city = $('#mtCity').value.trim(); return save('Réglages Meta enregistrés'); }
    if (t.id === 'mtLogout') { META.logout(); toast('Déconnecté de Facebook'); return render(); }
    if (t.id === 'mtLogin') {
      const st = $('#mtSt'); st.textContent = 'Ouverture de la fenêtre Facebook…';
      try { await META.login(); const l = await META.pages(false); if (!state.social.pageId && l[0]) state.social.pageId = l[0].id; await save(l.length ? 'Connecté : ' + l.length + ' page' + (l.length > 1 ? 's' : '') + ' trouvée' + (l.length > 1 ? 's' : '') : 'Connecté, mais aucune page trouvée'); }
      catch (er) { st.textContent = '⚠ ' + er.message; }
    }
  });

  // ---------- Dépenses IA ----------
  const dkey = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  AI.onUsage = (p, use, cost) => {
    if (!state) return; const d = dkey(new Date()); state.aiUsage = state.aiUsage || [];
    let e = state.aiUsage.find(x => x.d === d && x.p === p && x.u === use);
    if (!e) { e = { d, p, u: use, n: 0, c: 0 }; state.aiUsage.push(e); }
    e.n++; e.c += cost;
    flushConfig().catch(() => {});
    if (view.type === 'settings' && view.tab === 'ai') { const box = $('#aiCosts'); if (box) box.outerHTML = costsHtml(); }
  };
  function money(x, big) {
    x = x || 0; if (x >= 10) return x.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' $';
    const t = Math.round(x * 1000), i = Math.floor(t / 1000), r = String(t % 1000).padStart(3, '0');
    return `${i},${r.slice(0, 2)}${r[2] !== '0' ? `<small>${r[2]}</small>` : ''} $`;
  }
  function delta(cur, prev) {
    if (!prev) return '';
    const p = Math.round((cur - prev) / prev * 100); if (!p) return ' <span class="dl0">= </span>';
    return p > 0 ? ` <span class="dlup">▲ ${p} %</span>` : ` <span class="dldn">▼ ${-p} %</span>`;
  }
  // Tableau de bord des dépenses IA : 4 tuiles cliquables, détail par fournisseur, jour par jour et par usage
  let costSel = 2;
  const PROV = [['anthropic', 'Claude', 'an'], ['openai', 'OpenAI', 'oa'], ['google', 'Google', 'go']];
  const plain = x => money(x).replace(/<[^>]+>/g, '');
  function costsHtml() {
    const U = state.aiUsage || [], now = new Date(), pad = n => String(n).padStart(2, '0');
    const day = n => { const d = new Date(now); d.setDate(d.getDate() + n); return dkey(d); };
    const sum = (p, a, b) => U.filter(x => (!p || x.p === p) && x.d >= a && x.d <= b).reduce((t, x) => t + x.c, 0);
    const wd = (now.getDay() + 6) % 7, today = day(0);
    const y = now.getFullYear(), m = now.getMonth(), monthName = now.toLocaleDateString('fr-FR', { month: 'long' });
    const P = [
      { t: 'aujourd’hui', d: 'aujourd’hui', a: today, b: today, pl: 'hier', pa: day(-1), pb: day(-1) },
      { t: 'cette semaine', d: 'cette semaine', a: day(-wd), b: day(6 - wd), pl: 'semaine dernière', pa: day(-wd - 7), pb: day(-wd - 1) },
      { t: `ce mois-ci (${monthName})`, d: `ce mois-ci (${monthName})`, a: `${y}-${pad(m + 1)}-01`, b: dkey(new Date(y, m + 1, 0)), pl: 'mois dernier', pa: dkey(new Date(y, m - 1, 1)), pb: dkey(new Date(y, m, 0)) },
      { t: `cette année (${y})`, d: `cette année (${y})`, a: `${y}-01-01`, b: `${y}-12-31`, pl: String(y - 1), pa: `${y - 1}-01-01`, pb: `${y - 1}-12-31` }
    ];
    const S = P[costSel] || P[2];
    const evo = (cur, prev) => { if (!prev) return '<span class="cm0">—</span>'; const p = Math.round((cur - prev) / prev * 100); return !p ? '<span class="cm0">=</span>' : p > 0 ? `<span class="cmup">▲ ${p} %</span>` : `<span class="cmdn">▼ ${-p} %</span>`; };
    const tile = (r, i) => { const cur = sum(null, r.a, r.b), prev = sum(null, r.pa, r.pb); return `<button class="cmtile ${i === costSel ? 'on' : ''}" data-ctile="${i}" aria-pressed="${i === costSel}"><b>${money(cur)}</b><span>${r.t}</span><i>${r.pl} : <b>${money(prev)}</b> ${prev ? evo(cur, prev) : ''}</i></button>`; };
    // Barres : jours de la semaine (aujourd'hui, semaine), jours du mois, mois de l'année
    let cols = [], chartT = '';
    if (costSel <= 1) { chartT = 'cette semaine, jour par jour'; cols = [...Array(7)].map((_, i) => { const k = day(i - wd); return { k, a: k, b: k, l: new Date(k + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '') + ' ' + +k.slice(8), cur: k === today, fut: k > today }; }); }
    else if (costSel === 2) { chartT = 'ce mois-ci, jour par jour'; const n = new Date(y, m + 1, 0).getDate(); cols = [...Array(n)].map((_, i) => { const k = `${y}-${pad(m + 1)}-${pad(i + 1)}`; return { k, a: k, b: k, l: String(i + 1), cur: k === today, fut: k > today }; }); }
    else { chartT = 'cette année, mois par mois'; cols = [...Array(12)].map((_, i) => { const a = `${y}-${pad(i + 1)}-01`, b = dkey(new Date(y, i + 1, 0)); return { k: a, a, b, l: new Date(y, i, 1).toLocaleDateString('fr-FR', { month: 'short' }).replace('.', ''), cur: i === m, fut: i > m }; }); }
    cols.forEach(c => { c.v = PROV.map(([p]) => sum(p, c.a, c.b)); c.t = c.v.reduce((a, b) => a + b, 0); });
    const max = Math.max(0.0001, ...cols.map(c => c.t));
    const bars = cols.map(c => `<div class="cmcol ${c.cur ? 'cur' : ''}" title="${c.l} · ${PROV.map(([, n], i) => n + ' ' + plain(c.v[i])).join(' · ')} · total ${plain(c.t)}"><div class="cmstk">${c.t ? PROV.map(([, , k], i) => c.v[i] ? `<i style="height:${(c.v[i] / max * 100).toFixed(2)}%;background:var(--c-${k})"></i>` : '').join('') : '<i class="cmbase"></i>'}</div><span>${c.l}</span></div>`).join('');
    // Par usage, une colonne par fournisseur
    const usage = PROV.map(([p, n]) => {
      const by = {}; U.filter(x => x.p === p && x.d >= S.a && x.d <= S.b).forEach(x => { by[x.u] = by[x.u] || { u: x.u, n: 0, c: 0 }; by[x.u].n += x.n; by[x.u].c += x.c; });
      const rows = Object.values(by).sort((a, b) => b.c - a.c), top = Math.max(0.0001, ...rows.map(r => r.c)), k = PROV.find(x => x[0] === p)[2];
      return `<div class="cmuse"><table><thead><tr><th>${n}</th><th>Appels</th><th>Coût</th><th></th></tr></thead><tbody>${rows.length ? rows.map(r => `<tr><td>${esc(r.u)}</td><td>${r.n}</td><td>${money(r.c)}</td><td><span class="cmub" style="width:${Math.max(4, r.c / top * 100).toFixed(1)}%;background:var(--c-${k})"></span></td></tr>`).join('') : `<tr><td colspan="4" class="cmnone">Aucune dépense sur cette période.</td></tr>`}</tbody></table></div>`;
    }).join('');
    const tot = sum(null, S.a, S.b), ptot = sum(null, S.pa, S.pb);
    return `<div id="aiCosts" class="cm">
      <div class="cmhead"><h2>Dépenses IA — Claude + OpenAI + Google</h2><div class="subt">Clique sur une tuile pour afficher le détail de cette période.</div></div>
      <div class="cmtiles">${P.map(tile).join('')}</div>
      <h3>Détail — ${S.d}, comparé ${({ hier: 'à hier', 'semaine dernière': 'à la semaine dernière', 'mois dernier': 'au mois dernier' })[S.pl] || 'à ' + S.pl}</h3>
      <table class="cmdet"><thead><tr><th>Fournisseur</th><th>${S.d.charAt(0).toUpperCase() + S.d.slice(1)}</th><th>${S.pl.charAt(0).toUpperCase() + S.pl.slice(1)}</th><th>Évolution</th></tr></thead><tbody>
        ${PROV.map(([p, n, k]) => { const c = sum(p, S.a, S.b), pr = sum(p, S.pa, S.pb); return `<tr><td><i class="cmdot" style="background:var(--c-${k})"></i>${n}</td><td><b>${money(c)}</b></td><td>${money(pr)}</td><td>${evo(c, pr)}</td></tr>`; }).join('')}
        <tr class="cmtot"><td>Total O Display Manager</td><td><b>${money(tot)}</b></td><td>${money(ptot)}</td><td>${evo(tot, ptot)}</td></tr></tbody></table>
      <div class="cmrow"><h3>${chartT.charAt(0).toUpperCase() + chartT.slice(1)}</h3><div class="cmleg">${PROV.map(([, n, k]) => `<span><i style="background:var(--c-${k})"></i>${n}</span>`).join('')}</div></div>
      <div class="cmbars" style="--n:${cols.length}">${bars}</div>
      <h3>Répartition par usage — ${S.d}</h3>
      <div class="cmuses">${usage}</div>
      <div class="subt" style="margin:14px 0 0;font-size:12px">Estimation calculée à partir des jetons renvoyés par chaque service, au tarif public : Claude Sonnet 2 $ / 10 $ par million de jetons (entrée / sortie) ; GPT Image 5 $ texte et 8 $ image en entrée, 30 $ image en sortie ; vidéo Google de 0,03 $ (360p) à 0,30 $ (4K) par seconde. Seuls les appels faits depuis O Display Manager sont comptés. La facture réelle fait foi : <a class="link" href="https://platform.claude.com/usage" target="_blank" rel="noopener">console Anthropic</a> · <a class="link" href="https://platform.openai.com/usage" target="_blank" rel="noopener">console OpenAI</a> · <a class="link" href="https://aistudio.google.com/usage" target="_blank" rel="noopener">Google AI Studio</a>.</div>
    </div>`;
  }
  document.addEventListener('click', e => { const t = e.target.closest('#aiCosts [data-ctile]'); if (!t) return; costSel = +t.dataset.ctile; const box = $('#aiCosts'); if (box) box.outerHTML = costsHtml(); });

  // ---------- Navigation ----------
  // Rubriques du menu (un clic = une page) et onglets à l'intérieur des pages
  const SETTINGS_SEC = { waiting: 'planning' };
  const secOf = v => ({ live: 'ecrans', screen: 'ecrans', planning: 'planning', plhours: 'planning', library: 'medias', inbox: 'medias', effects: 'medias', social: 'social', playlists: 'playlists', playlist: 'playlists', watermark: 'habillage' })[v.type] || (v.type === 'settings' ? SETTINGS_SEC[v.tab] || 'parametres' : 'ecrans');
  const SEC_HOME = { ecrans: { type: 'live' }, planning: { type: 'planning' }, medias: { type: 'library' }, playlists: { type: 'playlists' }, social: { type: 'social', stab: 'compose' }, habillage: { type: 'watermark', ovk: 'img' }, parametres: { type: 'settings', tab: 'output' } };
  const SEC_NAME = { ecrans: 'Écrans', planning: 'Planification', medias: 'Médias', playlists: 'Playlists', social: 'Réseaux sociaux', habillage: 'Habillage', parametres: 'Paramètres' };
  const TABS = {
    medias: [['Bibliothèque', { type: 'library' }], ['Arrivées du téléphone', { type: 'inbox' }], ['Atelier de retouche', { type: 'effects' }]],
    habillage: [['Filigranes', { type: 'watermark', ovk: 'img' }], ['QR codes', { type: 'watermark', ovk: 'qr' }]],
    planning: [['Écrans et créneaux', { type: 'planning' }], ['Horaires des playlists', { type: 'plhours' }], ['Écran d’attente', { type: 'settings', tab: 'waiting' }]],
  };
  const tabOn = (t, v) => t.type === v.type && (t.type !== 'settings' || t.tab === v.tab) && (t.type !== 'watermark' || t.ovk === (v.ovk || 'img'));
  function renderTabs() {
    document.querySelectorAll('.view > .tabs').forEach(x => x.remove());
    const list = TABS[secOf(view)]; if (!list) return;
    const sec = document.getElementById('v-' + view.type); const head = sec && sec.querySelector(':scope > .head'); if (!head) return;
    const el = document.createElement('div'); el.className = 'tabs'; el.setAttribute('role', 'tablist');
    el.innerHTML = list.map(([n, t], i) => `<button role="tab" data-tabi="${i}" class="${tabOn(t, view) ? 'on' : ''}" aria-selected="${tabOn(t, view)}">${n}</button>`).join('');
    head.after(el);
  }
  document.addEventListener('click', e => { const b = e.target.closest('.tabs [data-tabi]'); if (!b) return; const t = TABS[secOf(view)][+b.dataset.tabi]; if (t) go({ ...t[1] }); });
  // Historique de navigation : boutons Précédent / Suivant, Alt+← / Alt+→, boutons latéraux de la souris
  const navKey = v => [v.type, v.type === 'settings' ? v.tab : '', ['screen', 'playlist'].includes(v.type) ? v.id : '', v.type === 'effects' ? v.fxId || '' : '', v.type === 'social' ? v.stab : '', v.type === 'watermark' ? v.ovk || 'img' : ''].join('|');
  let navPos = 0, navMax = 0;
  function go(v, fromHistory) {
    if (view.type === 'effects' && v.type && v.type !== 'effects') FX.leave();
    const before = navKey(view);
    view = { ...view, ...v };
    document.body.classList.remove('menu-open');
    document.querySelectorAll('.view').forEach(s => { s.hidden = s.id !== 'v-' + view.type; });
    render();
    const after = navKey(view);
    if (!fromHistory && after !== before) {
      const snap = { type: view.type, id: view.id, tab: view.tab, fxId: view.fxId, stab: view.stab, ovk: view.ovk };
      if (history.state && history.state.odm) { navPos++; navMax = navPos; history.pushState({ odm: snap, pos: navPos }, ''); }
      else { navPos = navMax = 0; history.replaceState({ odm: snap, pos: 0 }, ''); }
    }
    if (after !== before) window.scrollTo(0, 0);
    paintNav();
  }
  function paintNav() { $('#navBack').disabled = navPos <= 0; $('#navFwd').disabled = navPos >= navMax; }
  addEventListener('popstate', e => {
    const st = e.state; if (!st || !st.odm || !state || $('#app').hidden) return;
    document.querySelectorAll('dialog[open]').forEach(d => d.close('cancel'));
    navPos = st.pos; go(st.odm, true);
  });
  $('#navBack').onclick = () => { if (navPos > 0) history.back(); };
  $('#navFwd').onclick = () => { if (navPos < navMax) history.forward(); };
  // Dans une fenêtre de dialogue, Entrée dans un champ = « Enregistrer » (et non le ✕ de fermeture, premier bouton du formulaire)
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    const f = e.target.closest('dialog form'); if (!f || !e.target.matches('input:not([type=checkbox]):not([type=radio]):not([type=file]), select')) return;
    const ok = f.querySelector('button[value=save], button[value=ok], button.primary[value]'); if (!ok) return;
    e.preventDefault(); ok.click();
  });
  // Menu en tiroir sur téléphone
  const setMenu = o => { document.body.classList.toggle('menu-open', o); $('#menuBtn').setAttribute('aria-expanded', o); };
  $('#menuBtn').onclick = () => setMenu(!document.body.classList.contains('menu-open'));
  $('#menuBack').onclick = () => setMenu(false);
  // Filet de sécurité pour les clics : si le bouton a bougé ou a été redessiné entre l'appui et le relâchement,
  // le navigateur n'envoie pas de « click ». On le renvoie nous-mêmes, une seule fois.
  (() => {
    const SEL = 'button, .card, a[href], [role=tab]';
    let down = null, pend = null, got = false;
    document.addEventListener('pointerdown', e => { if (e.button !== 0 || e.pointerType === 'touch') { down = null; return; } const el = e.target.closest(SEL); down = el && !el.closest('input, select, textarea') ? { el, x: e.clientX, y: e.clientY, t: Date.now(), key: el.outerHTML.slice(0, 300) } : null; }, true);
    document.addEventListener('click', e => { const d = pend || down; if (d && (d.el.contains(e.target) || e.target.closest(SEL) === d.el)) got = true; }, true);
    document.addEventListener('pointerup', e => {
      const d = down; down = null; got = false; pend = d; if (!d || e.button !== 0) { pend = null; return; }
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10 || Date.now() - d.t > 1200) { pend = null; return; }
      setTimeout(() => {
        if (pend === d) pend = null;
        if (got) { got = false; return; }
        let el = d.el;
        if (!el.isConnected) { const c = document.elementFromPoint(d.x, d.y); el = c && c.closest(SEL); if (!el || el.outerHTML.slice(0, 300) !== d.key) return; }
        if (el.disabled || el.closest('[hidden]')) return;
        el.click();
      }, 0);
    }, true);
  })();
  // Menu : la page s'ouvre dès l'appui (pas d'attente du relâchement), le clavier reste géré par « click »
  // Sous-rubriques de Paramètres, directement dans le menu
  // Sous-menus des rubriques à onglets (Planification, Médias, Habillage), comme Réseaux sociaux et Paramètres
  for (const [sec, list] of Object.entries(TABS)) {
    const it = document.querySelector(`#menu .item[data-sec="${sec}"]`); if (!it || document.querySelector(`.subnav[data-subsec="${sec}"]`)) continue;
    const d = document.createElement('div'); d.className = 'subnav'; d.dataset.subsec = sec;
    d.innerHTML = list.map(([n], i) => `<button class="subitem" data-tabsec="${sec}" data-tabi="${i}">${n}</button>`).join('');
    it.after(d);
  }
  function goSet(btn) { if (btn.dataset.tabsec) return go({ ...TABS[btn.dataset.tabsec][+btn.dataset.tabi][1] }); if (btn.dataset.socTab) return go({ type: 'social', stab: btn.dataset.socTab }); go({ type: 'settings', tab: btn.dataset.setTab }); }
  function goSec(btn) { const sec = btn.dataset.sec; if (secOf(view) === sec && TABS[sec]) return; go({ ...SEC_HOME[sec], id: null }); }
  const side = document.querySelector('.side');
  side.addEventListener('pointerdown', e => { if (e.button !== 0) return; const b = e.target.closest('.item[data-sec], .subitem[data-set-tab], .subitem[data-soc-tab], .subitem[data-tabsec]'); if (!b) return; b._pd = Date.now(); (b.dataset.setTab || b.dataset.socTab || b.dataset.tabsec) ? goSet(b) : goSec(b); });
  side.addEventListener('click', e => { const b = e.target.closest('.item[data-sec], .subitem[data-set-tab], .subitem[data-soc-tab], .subitem[data-tabsec]'); if (!b) return; if (b._pd && Date.now() - b._pd < 1500) { b._pd = 0; return; } (b.dataset.setTab || b.dataset.socTab || b.dataset.tabsec) ? goSet(b) : goSec(b); });
  let brandKey = null, favKey = null;
  async function renderBrand() {
    const b = state.settings.branding, dark = document.documentElement.dataset.theme === 'dark';
    const file = (dark && b.logoLargeDark) || b.logoLarge, key = file + '|' + b.bannerBg;
    if (key !== brandKey) {
      brandKey = key; const el = $('#brand');
      const bi = LOGOS.isBuiltin(file) && LOGOS.get('large', file);
      const url = !bi && file ? await thumbUrl(file) : '';
      if (bi) { el.className = 'brand img' + (b.bannerBg === 'card' ? ' boxed' : ''); el.innerHTML = bi.svg(); el.firstElementChild.setAttribute('role', 'img'); el.firstElementChild.setAttribute('aria-label', 'O Display Manager'); }
      else if (url) { el.className = 'brand img' + (b.bannerBg === 'card' ? ' boxed' : ''); el.innerHTML = `<img src="${url}" alt="${esc(state.settings.storeName || 'Logo')}">`; }
      else { el.className = 'brand'; el.innerHTML = '<span class="glyph"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 1.5v9l7.5-4.5z"></path></svg></span>O Display'; }
    }
    if (b.logoSmall !== favKey) {
      favKey = b.logoSmall;
      const sb = LOGOS.isBuiltin(b.logoSmall) && LOGOS.get('small', b.logoSmall);
      const url = sb ? LOGOS.dataUrl(sb.svg()) : b.logoSmall ? await thumbUrl(b.logoSmall) : '';
      document.querySelectorAll('link[rel=icon], link[rel=apple-touch-icon]').forEach(l => { if (!l.dataset.orig) l.dataset.orig = l.getAttribute('href'); l.setAttribute('href', url || l.dataset.orig); if (url) l.removeAttribute('type'); });
    }
  }
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (state && !$('#app').hidden) { brandKey = null; renderBrand(); } });
  function renderThemeSw() { const dark = document.documentElement.dataset.theme === 'dark'; document.querySelectorAll('#themeSw [data-sw]').forEach(b => { const on = (b.dataset.sw === 'dark') === dark; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); }
  $('#themeSw').addEventListener('click', e => { const b = e.target.closest('[data-sw]'); if (!b) return; lsSet('odm-theme', b.dataset.sw); Appearance.apply(); brandKey = null; render(); });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => renderThemeSw());
  function renderSide() {
    renderBrand(); renderThemeSw();
    document.querySelectorAll('#socSub .subitem').forEach(b => { const on = view.type === 'social' && b.dataset.socTab === (view.stab || 'compose'); if (b.classList.contains('on') !== on) b.classList.toggle('on', on); });
    document.querySelectorAll('#setSub .subitem').forEach(b => { const on = view.type === 'settings' && b.dataset.setTab === view.tab; if (b.classList.contains('on') !== on) b.classList.toggle('on', on); });
    const cur = secOf(view);
    document.querySelectorAll('#menu .subnav').forEach(d => { const on = d.dataset.subsec === cur; if (d.classList.contains('open') !== on) d.classList.toggle('open', on); });
    document.querySelectorAll('#menu .subitem[data-tabsec]').forEach(b => { const t = TABS[b.dataset.tabsec][+b.dataset.tabi]; const on = !!t && tabOn(t[1], view) && secOf(view) === b.dataset.tabsec; if (b.classList.contains('on') !== on) b.classList.toggle('on', on); });
    document.querySelectorAll('#menu .item').forEach(b => { const on = b.dataset.sec === cur; if (b.classList.contains('on') !== on) { b.classList.toggle('on', on); b.setAttribute('aria-current', on ? 'page' : 'false'); } });
    const nLive = state.screens.filter(s => liveOf(s.id)).length;
    const cc = { ecrans: nLive ? '' : state.screens.length, planning: '', social: (state.social && state.social.posts || []).filter(p => Object.values(p.nets || {}).some(n => n.status === 'programmé')).length || '', medias: state.library.length || '', playlists: state.playlists.length || '', habillage: '', parametres: '' };
    document.querySelectorAll('[data-ccount]').forEach(el => { const k = el.dataset.ccount; if (el.textContent !== String(cc[k])) el.textContent = cc[k]; el.classList.toggle('live', k === 'ecrans' && nLive > 0); el.title = k === 'ecrans' && nLive ? nLive + ' écran(s) en diffusion' : ''; });
  }
  $('#addScreen').onclick = () => {
    const n = Math.max(0, ...state.screens.map(s => s.num || 0)) + 1;
    let id = 'ecran-' + n; while (state.screens.some(s => s.id === id)) id = 'ecran-' + uid().slice(0, 4);
    state.screens.push({ id, num: n, name: 'Écran ' + n, playlistId: null, slots: [] });
    save('Écran n° ' + n + ' ajouté · tape son nom');
    go({ type: 'screen', id }); setTimeout(() => { $('#scTitle').focus(); $('#scTitle').select(); }, 60);
  };
  function newPlaylist() {
    const n = state.playlists.length + 1;
    const p = { id: 'pl-' + uid(), name: 'Nouvelle playlist ' + n, createdAt: new Date().toISOString(), items: [] };
    state.playlists.push(p);
    view = { ...view, type: 'playlist', id: p.id };
    save('Playlist créée').then(() => { go({}); $('#plOptions').click(); });
  }
  $('#plsNew').onclick = newPlaylist;

  // ---------- Héros (ce qui passe en ce moment) ----------
  function heroHtml(sc, small, dyn = true) {
    const l = liveOf(sc.id), it = l && l.info.item;
    if (!l) return `<div class="hero ${small ? 'sm' : ''}"><div class="empty"><b>${esc(sc.name)} n’est pas connecté</b><span>Tu peux déjà lui attribuer une playlist : il la diffusera dès qu’il sera ouvert.</span><button class="btn primary" data-open="${esc(sc.id)}">Ouvrir sur ce PC</button></div></div>`;
    const img = it ? (it.type === 'youtube' ? ytThumb(it.youtubeId) : l.url) : '';
    const info = l.info, pct = info.progress != null ? Math.round(info.progress * 100) : null;
    const meta = it ? [typeName(it.type), info.dur ? fmtTime(info.pos) + ' sur ' + fmtTime(info.dur) : ''].filter(Boolean).join(' · ') : sc.stopped ? 'Diffusion arrêtée' : 'Rien n’est programmé en ce moment';
    return `<div class="hero ${small ? 'sm' : ''}">${img ? `<img class="shot" src="${dyn ? img : ''}" alt="">` : '<div class="fbmini"></div>'}<div class="shade"></div>
      <div class="pill ${info.paused ? 'paused' : ''}"><i></i>${info.paused ? 'En pause' : 'En direct'}${small ? ' · ' + esc(sc.name) : ''}</div>
      <div class="cap"><div class="t"><b>${esc(it ? it.name : 'Écran d’attente')}</b><span>${dyn ? esc(meta) : ''}</span>${pct != null ? `<div class="prog"><i style="width:${dyn ? pct : 0}%"></i></div>` : ''}</div>
      ${it ? `<button class="glass" data-cmd="prev" data-sc="${esc(sc.id)}" aria-label="Élément précédent">${ICON.prev}</button>` : ''}
      ${it ? `<button class="glass" data-cmd="pause" data-sc="${esc(sc.id)}" aria-label="${info.paused ? 'Reprendre' : 'Pause'}">${info.paused ? ICON.play : ICON.pause}</button>` : ''}
      ${it ? `<button class="glass" data-cmd="next" data-sc="${esc(sc.id)}" aria-label="Élément suivant">${ICON.next}</button>` : ''}</div></div>`;
  }
  // Met à jour un « héros » sans recréer ses boutons : seules l'image, la durée et la barre bougent chaque seconde
  // Aperçu de l'écran d'attente dans le bandeau « En direct » (l'écran ne diffuse aucun média)
  async function paintFbMini(el) {
    const s = state.settings, fi = s.fallback && s.fallback.image; let u = '';
    if (fi) { try { u = await thumbUrl(fi); } catch {} }
    if (el.isConnected) paintFallback(el, s, u, 'cqw');
  }
  function patchHero(box, sc, small) {
    const key = heroHtml(sc, small, false);
    if (box._key !== key) { box._key = key; box.innerHTML = heroHtml(sc, small); const fm = box.querySelector('.fbmini'); if (fm) paintFbMini(fm); return; }
    const l = liveOf(sc.id); if (!l) return;
    const it = l.info.item, info = l.info, img = it ? (it.type === 'youtube' ? ytThumb(it.youtubeId) : l.url) : '';
    const shot = box.querySelector('.shot'); if (shot && img && shot.getAttribute('src') !== img) shot.src = img;
    const sp = box.querySelector('.cap .t span'); if (sp) sp.textContent = it ? [typeName(it.type), info.dur ? fmtTime(info.pos) + ' sur ' + fmtTime(info.dur) : ''].filter(Boolean).join(' · ') : sc.stopped ? 'Diffusion arrêtée' : 'Rien n’est programmé en ce moment';
    const pr = box.querySelector('.prog i'); if (pr && info.progress != null) pr.style.width = Math.round(info.progress * 100) + '%';
  }
  document.addEventListener('click', e => {
    if ($('#app').hidden) return;
    const c = e.target.closest('[data-cmd]'); if (c) { bus.postMessage({ type: 'cmd', screen: c.dataset.sc, action: c.dataset.cmd }); return; }
    const o = e.target.closest('[data-open]'); if (o) openScreen(o.dataset.open);
  });

  // ---------- En direct ----------
  // Bandeau d'accueil (page Écrans)
  let heroKey = '';
  async function renderHero() {
    const el = $('#homeHero'); if (!el) return;
    const st = state.settings, nLive = state.screens.filter(s => liveOf(s.id)).length;
    const logo = st.watermark && st.watermark.file ? st.watermark.file : '', b = st.branding;
    const date = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const h = new Date().getHours(), hello = h < 5 || h >= 18 ? 'Bonsoir' : 'Bonjour';
    const key = [logo, b.logoLarge, st.storeName, nLive, state.screens.length, state.playlists.length, state.library.length, date, hello].join('|');
    if (key === heroKey) return; heroKey = key;
    el.innerHTML = `<div class="tx"><div class="hi">${hello} ! · ${date}</div>
      <div class="tt">${esc(st.storeName || 'O Display Manager')}</div><div class="tg">Affichage dynamique · Playlists · Réseaux sociaux</div>
      <div class="stats"><span class="${nLive ? 'live' : ''}"><b>${nLive}</b> / ${state.screens.length} écran${state.screens.length > 1 ? 's' : ''} en direct</span><span><b>${state.playlists.length}</b> playlist${state.playlists.length > 1 ? 's' : ''}</span><span><b>${state.library.length}</b> média${state.library.length > 1 ? 's' : ''}</span></div></div>`;
  }
  function renderLive() {
    renderHero();
    const n = state.screens.filter(s => liveOf(s.id)).length;
    $('#liveSub').textContent = n ? `${n} écran${n > 1 ? 's' : ''} sur ${state.screens.length} en diffusion` : 'Aucun écran ouvert pour le moment';
    setHtml($('#liveGrid'), state.screens.map(sc => { const p = activePlaylist(sc); return `<div style="display:flex;flex-direction:column;gap:10px"><div data-hero="${esc(sc.id)}"></div>
      <div class="between"><button class="link" data-view-screen="${esc(sc.id)}" style="color:var(--ink);font-weight:600;font-size:15px"><span class="numb">${sc.num}</span>${esc(sc.name)} ›</button><span class="subt" style="margin:0">${p ? 'Playlist « ' + esc(p.name) + ' »' : 'Aucune playlist'}</span></div></div>`; }).join(''));
    state.screens.forEach(sc => { const b = $('#liveGrid').querySelector(`[data-hero="${CSS.escape(sc.id)}"]`); if (b) patchHero(b, sc, true); });
  }
  $('#liveGrid').addEventListener('click', e => { const b = e.target.closest('[data-view-screen]'); if (b) go({ type: 'screen', id: b.dataset.viewScreen }); });
  $('#openAll').onclick = () => { let blocked = false; state.screens.forEach(s => { if (!liveOf(s.id) && !openScreen(s.id)) blocked = true; }); if (blocked) toast('Fenêtre bloquée : autorise les pop-up pour ce site'); };

  // ---------- Page d'un écran ----------
  const curScreen = () => screenById(view.id) || state.screens[0];
  // Renommer directement depuis le titre
  $('#scTitle').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.target.value = curScreen().name; e.target.blur(); } });
  $('#scTitle').addEventListener('change', () => { const sc = curScreen(), v = $('#scTitle').value.trim().slice(0, 60); if (!v) { $('#scTitle').value = sc.name; return; } if (v !== sc.name) { sc.name = v; save('Écran renommé : ' + v); } });
  function renderScreen() {
    const sc = curScreen(); if (!sc) return;
    view.id = sc.id;
    $('#scNum').textContent = 'Écran n° ' + sc.num; if (document.activeElement !== $('#scTitle')) $('#scTitle').value = sc.name;
    const key = lsGet('odm-display-' + sc.id), d = key && displays.find(x => displayKey(x) === key);
    $('#scSub').textContent = [d ? displayName(d) : key ? key.split('@')[0] : 'Écran principal', cache ? (Cache.status.copying ? 'copie locale en cours' : 'copie locale à jour') : null].filter(Boolean).join(' · ');
    patchHero($('#scHero'), sc, false);
    $('#scPlSel').innerHTML = '<option value="">— Aucune (écran d’attente) —</option>' + state.playlists.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    $('#scPlSel').value = sc.playlistId || '';
    const p = activePlaylist(sc), nsl = (sc.slots || []).length, asl = activeSlot(sc);
    $('#scSlots').textContent = nsl ? `${nsl} créneau${nsl > 1 ? 'x' : ''} : ` + sc.slots.map(x => { const q = playlistById(x.playlistId); return (q ? '« ' + q.name + ' » ' : '') + ODSchedule.describe({ schedule: x }).toLowerCase(); }).join(' ; ') : 'Aucun : la playlist attribuée passe tout le temps.';
    { const on = !!liveOf(sc.id); $('#scOpen').hidden = on; $('#scClose').hidden = !on; }
    $('#scStop').textContent = sc.stopped ? '▶ Reprendre la diffusion' : '■ Arrêter la diffusion'; $('#scStop').className = 'btn ' + (sc.stopped ? 'resumeb' : 'stopb');
    $('#scStop').title = sc.stopped ? 'L’écran reprend sa playlist et ses créneaux' : 'L’écran passe tout de suite sur l’écran d’attente';
    $('#scNowTitle').textContent = sc.stopped ? 'Diffusion arrêtée : écran d’attente' : p ? `En ce moment : « ${p.name} »${asl ? ' (créneau programmé)' : ''}` : 'En ce moment : écran d’attente';
    $('#scEditPl').hidden = !p;
    const l = liveOf(sc.id), playing = l && l.info.item && l.info.item.id;
    $('#scPreview').innerHTML = !p ? '<div class="empty-note" style="grid-column:1/-1">Aucune playlist attribuée : l’écran affiche l’écran d’attente. Choisis une playlist ci-dessus.</div>'
      : p.items.length ? p.items.map((e, i) => { const li = libItem(e.ref); if (!li) return ''; const wait = e.enabled && !ODSchedule.isActive(e);
        return `<button class="card ${e.enabled ? '' : 'off'} ${wait ? 'wait' : ''}" data-goto-pl="${esc(p.id)}"><div class="art" data-ref="${esc(e.ref)}" data-filter="${esc(e.filter)}">${playing === e.uid ? '<span class="now"><i></i>À l’écran</span>' : `<span class="num">${i + 1}</span>`}</div><span class="t">${esc(li.name)}</span><span class="s">${esc(e.enabled ? ODSchedule.describe(e) : 'Désactivé')}</span></button>`; }).join('')
      : '<div class="empty-note" style="grid-column:1/-1">Cette playlist est vide.</div>';
    fillAll($('#scPreview'));
  }
  $('#scPlSel').addEventListener('change', () => { const sc = curScreen(); sc.playlistId = $('#scPlSel').value || null; const p = playlistById(sc.playlistId); save(p ? '« ' + p.name + ' » attribuée à ' + sc.name : sc.name + ' : plus de playlist attribuée'); });
  $('#scPreview').addEventListener('click', e => { const c = e.target.closest('[data-goto-pl]'); if (c) go({ type: 'playlist', id: c.dataset.gotoPl }); });
  $('#scGoPlan').onclick = () => go({ type: 'planning' });
  $('#scEditPl').onclick = () => { const p = activePlaylist(curScreen()); if (p) go({ type: 'playlist', id: p.id }); };
  $('#scOpen').onclick = () => openScreen(curScreen().id);
  $('#scClose').onclick = () => { const sc = curScreen(); if (!sc) return; bus.postMessage({ type: 'cmd', screen: sc.id, action: 'close-window' }); toast('Fenêtre de diffusion de « ' + sc.name + ' » fermée'); };
  $('#scStop').onclick = () => { const sc = curScreen(); if (!sc) return; sc.stopped = !sc.stopped; save(sc.stopped ? 'Diffusion arrêtée : « ' + sc.name + ' » affiche l’écran d’attente' : 'Diffusion reprise sur « ' + sc.name + ' »'); };
  $('#scOptions').onclick = () => {
    const sc = curScreen(); $('#scName').value = sc.name; $('#scNumIn').value = sc.num;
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
    const wn = Math.round(+$('#scNumIn').value); if (wn > 0 && wn !== sc.num) { const other = state.screens.find(x => x !== sc && x.num === wn); if (other) other.num = sc.num; sc.num = wn; state.screens.sort((a, b) => a.num - b.num); }
    lsSet('odm-display-' + sc.id, $('#scDisplay').value || null);
    save('Écran enregistré');
  });
  $('#scDelete').onclick = () => {
    const sc = curScreen(); if (state.screens.length < 2 || !confirm(`Supprimer l’écran « ${sc.name} » ? Sa playlist est conservée.`)) return;
    $('#scDlg').close('cancel'); state.screens = state.screens.filter(s => s.id !== sc.id);
    view = { ...view, type: 'live', id: null }; save('Écran supprimé').then(() => go({}));
  };

  // ---------- Planification des playlists ----------
  const PL_COLORS = ['#0A84FF', '#FF9500', '#AF52DE', '#34C759', '#FF2D55', '#5AC8FA', '#FFCC00', '#FF3B30', '#30B0C7', '#A2845E', '#5856D6', '#64D2FF'];
  const plColor = id => PL_COLORS[Math.max(0, state.playlists.findIndex(p => p.id === id)) % PL_COLORS.length];
  const toMin = t => { const [h, m] = (t || '00:00').split(':').map(Number); return h * 60 + m; };
  let slotEdit = null; // { screenId, slot }
  // Plages horaires (en minutes) d'un planning pour un jour donné, sans tenir compte des dates
  function daySegs(s, d) {
    const on = x => !(s.days || []).length || s.days.includes(x);
    const a = s.startTime ? toMin(s.startTime) : 0, b = s.endTime ? toMin(s.endTime) : 1440;
    if (a <= b) return on(d) && b > a ? [[a, b]] : [];
    return [...(on((d + 6) % 7) ? [[0, b]] : []), ...(on(d) ? [[a, 1440]] : [])];
  }
  const clip = (A, B) => A.flatMap(([a, b]) => B.map(([c, e]) => [Math.max(a, c), Math.min(b, e)]).filter(([x, y]) => y > x));
  function weekHtml(sc) {
    const days = [1, 2, 3, 4, 5, 6, 0], today = new Date().getDay(), nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    const pct = m => (m / 1440 * 100).toFixed(3) + '%';
    const hrs = [0, 3, 6, 9, 12, 15, 18, 21, 24].map(h => `<span style="left:${(h / 24 * 100).toFixed(2)}%">${h}h</span>`).join('');
    const def = playlistOf(sc);
    const rows = days.map(d => {
      const plS = p => p && p.enabled !== false ? daySegs(p.schedule || {}, d) : [];
      // Les créneaux de plus faible priorité d'abord, ceux qui l'emportent dessinés par-dessus
      const blocks = (sc.slots || []).slice().reverse().filter(sl => !sl.days.length || sl.days.includes(d) || (toMin(sl.startTime) > toMin(sl.endTime || '24:00') && sl.days.includes((d + 6) % 7))).map(sl => {
        const p = playlistById(sl.playlistId); if (!p) return '';
        const a = sl.startTime ? toMin(sl.startTime) : 0, b = sl.endTime ? toMin(sl.endTime) : 1440, col = plColor(p.id);
        const segs = clip(daySegs(sl, d), plS(p));
        const seg0 = (x, y) => y > x ? `<div class="blk" style="left:${pct(x)};width:${pct(y - x)};background:${col}" title="${esc(p.name + ' · ' + ODSchedule.describe({ schedule: sl }))}">${esc(p.name)}</div>` : '';
        void a; void b; return segs.map(([x, y]) => seg0(x, y)).join('');
      }).join('');
      return `<div class="dl">${ODSchedule.DAYS[d]}</div><div class="row ${d === today ? 'today' : ''}">${plS(def).map(([x, y]) => `<div class="def" style="background:${plColor(def.id)};left:${pct(x)};right:auto;width:${pct(y - x)}"></div>`).join('')}${blocks}${d === today ? `<div class="nowline" style="left:${pct(nowMin)}"></div>` : ''}</div>`;
    }).join('');
    return `<div class="week"><div></div><div class="hrs">${hrs}</div>${rows}</div>`;
  }
  function renderPlanning() {
    $('#planList').innerHTML = state.screens.map(sc => {
      const act = activePlaylist(sc), sl = activeSlot(sc), def = playlistOf(sc);
      const used = [...new Set([sc.playlistId, ...(sc.slots || []).map(x => x.playlistId)].filter(Boolean))].map(playlistById).filter(Boolean);
      return `<section class="plan" data-sc="${esc(sc.id)}">
        <div class="ph"><b><span class="numb">${sc.num}</span>${esc(sc.name)}</b>
          <span class="nowpill" style="--pc:${act ? plColor(act.id) : '#8E8E93'}"><i></i>Maintenant : ${act ? esc(act.name) : sc.stopped ? 'écran d’attente (diffusion arrêtée)' : 'écran d’attente'}${sl ? ' · créneau programmé' : act ? ' · par défaut' : def ? ' · « ' + esc(def.name) + ' » hors horaires' : ''}</span>
          <span style="flex:1"></span><button class="btn primary" data-add-slot="${esc(sc.id)}">＋ Ajouter un créneau</button></div>
        <div class="group"><div class="line"><div class="lbl">Playlist par défaut<small>Diffusée en dehors des créneaux programmés</small></div>
          <select data-def="${esc(sc.id)}" aria-label="Playlist par défaut de ${esc(sc.name)}"><option value="">— Aucune (écran d’attente) —</option>${state.playlists.map(p => `<option value="${esc(p.id)}" ${sc.playlistId === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div></div>
        ${(sc.slots || []).length ? `<div style="display:flex;flex-direction:column;gap:8px">${sc.slots.map((x, i) => { const p = playlistById(x.playlistId); return `<div class="slot ${sl && sl.id === x.id ? 'on' : ''}" style="--pc:${plColor(x.playlistId)}"><span class="sw" style="background:${plColor(x.playlistId)}"></span>
            <div class="tx"><b>${esc(p ? p.name : '?')}</b><small>${esc(ODSchedule.describe({ schedule: x }))}${sl && sl.id === x.id ? ' · en cours' : ''}</small></div>
            <button class="iconbtn" data-slot-up="${esc(sc.id)}:${i}" ${i === 0 ? 'disabled' : ''} aria-label="Priorité plus haute" title="Priorité plus haute">▲</button><button class="iconbtn" data-slot-down="${esc(sc.id)}:${i}" ${i === sc.slots.length - 1 ? 'disabled' : ''} aria-label="Priorité plus basse" title="Priorité plus basse">▼</button>
            <button class="btn" data-slot-edit="${esc(sc.id)}:${esc(x.id)}">Modifier</button></div>`; }).join('')}</div>
            <div class="subt" style="margin:-4px 0 0">Si deux créneaux se chevauchent, celui du haut l’emporte.</div>`
          : `<div class="empty-note" style="padding:22px">Aucun créneau : ${def ? 'la playlist « ' + esc(def.name) + ' » passe tout le temps.' : 'choisis une playlist par défaut ou ajoute un créneau.'}</div>`}
        ${weekHtml(sc)}
        <div class="legend">${used.map(p => `<span><i style="background:${plColor(p.id)}"></i>${esc(p.name)}${p.id === sc.playlistId ? ' (par défaut, en pâle)' : ''}</span>`).join('')}<span><i style="background:var(--red);width:3px"></i>Maintenant</span><span><i style="background:var(--fill);outline:1px solid var(--line)"></i>Vide = écran d’attente</span></div>
      </section>`;
    }).join('');
  }
  $('#planList').addEventListener('change', e => { const d = e.target.dataset.def; if (d === undefined) return; screenById(d).playlistId = e.target.value || null; save('Playlist par défaut enregistrée'); });
  $('#planList').addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.addSlot) return openSlot(t.dataset.addSlot, null);
    if (t.dataset.slotEdit) { const [sid, id] = t.dataset.slotEdit.split(':'); return openSlot(sid, screenById(sid).slots.find(x => x.id === id)); }
    const mv = t.dataset.slotUp || t.dataset.slotDown; if (mv) { const [sid, i] = mv.split(':'), sc = screenById(sid), a = +i, b = t.dataset.slotUp ? a - 1 : a + 1; [sc.slots[a], sc.slots[b]] = [sc.slots[b], sc.slots[a]]; save('Priorité modifiée'); }
  });
  $('#slDays').innerHTML = [1, 2, 3, 4, 5, 6, 0].map(d => `<label><input type="checkbox" value="${d}">${ODSchedule.DAYS[d]}</label>`).join('');
  const slForm = () => ({ playlistId: $('#slPl').value, startTime: $('#slFrom').value, endTime: $('#slTo').value, startDate: $('#slStart').value, endDate: $('#slEnd').value, days: [...$('#slDays').querySelectorAll('input:checked')].map(i => +i.value) });
  function slSet(x) { $('#slFrom').value = x.startTime || ''; $('#slTo').value = x.endTime || ''; $('#slStart').value = x.startDate || ''; $('#slEnd').value = x.endDate || ''; $('#slDays').querySelectorAll('input').forEach(i => { i.checked = (x.days || []).includes(+i.value); }); slSum(); }
  function slSum() { const f = slForm(), p = playlistById(f.playlistId); $('#slSummary').textContent = (p ? '« ' + p.name + ' » · ' : '') + ODSchedule.describe({ schedule: f }).toLowerCase(); }
  $('#slotForm').addEventListener('input', slSum); $('#slotForm').addEventListener('change', slSum);
  $('#slPresets').addEventListener('click', e => {
    const b = e.target.closest('[data-sp]'); if (!b) return; const f = slForm();
    ({ weekend: () => { f.days = [6, 0]; }, week: () => { f.days = [1, 2, 3, 4, 5]; }, sat: () => { f.days = [6]; }, sun: () => { f.days = [0]; },
      morning: () => { f.startTime = '07:00'; f.endTime = '11:00'; }, lunch: () => { f.startTime = '11:00'; f.endTime = '14:00'; },
      afternoon: () => { f.startTime = '14:00'; f.endTime = '18:00'; }, evening: () => { f.startTime = '18:00'; f.endTime = '22:00'; }, allday: () => { f.startTime = ''; f.endTime = ''; } })[b.dataset.sp]();
    slSet(f);
  });
  function openSlot(sid, slot) {
    if (!state.playlists.length) return toast('Crée d’abord une playlist');
    slotEdit = { sid, id: slot ? slot.id : null };
    $('#slotTitle').textContent = (slot ? 'Modifier le créneau · ' : 'Nouveau créneau · ') + screenById(sid).name;
    $('#slPl').innerHTML = state.playlists.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    $('#slPl').value = slot ? slot.playlistId : (state.playlists.find(p => p.id !== screenById(sid).playlistId) || state.playlists[0]).id;
    slSet(slot || { days: [6, 0] });
    $('#slDelete').hidden = !slot;
    $('#slotDlg').showModal();
  }
  $('#slotDlg').addEventListener('close', () => {
    const ed = slotEdit; slotEdit = null; if (!ed || $('#slotDlg').returnValue !== 'save') return;
    const sc = screenById(ed.sid), f = slForm(), x = { id: ed.id || uid(), playlistId: f.playlistId, ...cleanSchedule(f) };
    if (!x.days.length && !x.startTime && !x.endTime && !x.startDate && !x.endDate && !confirm('Ce créneau couvre tout le temps : la playlist par défaut ne passera plus. Continuer ?')) return;
    sc.slots = sc.slots || [];
    const i = sc.slots.findIndex(s => s.id === x.id); if (i >= 0) sc.slots[i] = x; else sc.slots.unshift(x);
    save(i >= 0 ? 'Créneau modifié' : 'Créneau ajouté (en tête de priorité)');
  });
  $('#slDelete').onclick = () => { const ed = slotEdit; if (!ed) return; $('#slotDlg').close('cancel'); const sc = screenById(ed.sid); sc.slots = sc.slots.filter(s => s.id !== ed.id); save('Créneau supprimé'); };

  // ---------- Mes playlists ----------
  function plDuration(p) {
    let t = 0, vids = 0;
    p.items.filter(i => i.enabled).forEach(i => { const l = libItem(i.ref); if (!l) return; if (l.type === 'image') t += i.duration; else vids++; });
    return [t ? fmtTime(t) + ' de photos' : '', vids ? vids + ' vidéo' + (vids > 1 ? 's' : '') : ''].filter(Boolean).join(' + ');
  }
  function renderPlaylists() {
    $('#plsSub').textContent = `${state.playlists.length} playlist${state.playlists.length > 1 ? 's' : ''} · crée tes playlists ici, puis attribue-les à un ou plusieurs écrans`;
    $('#plsGrid').innerHTML = state.playlists.map(p => {
      const on = screensOfPlaylist(p.id).map(s => s.name), firsts = p.items.slice(0, 4);
      const tiles = [0, 1, 2, 3].map(i => firsts[i] ? `<div data-ref="${esc(firsts[i].ref)}" data-nobadge="1"></div>` : '<div></div>').join('');
      return `<button class="card" data-open-pl="${esc(p.id)}"><div class="art mosaic">${tiles}</div><span class="t">${esc(p.name)}</span><span class="s">${p.items.length} élément${p.items.length > 1 ? 's' : ''}${on.length ? ' · attribuée à ' + esc(on.join(', ')) : ' · non attribuée'}</span></button>`;
    }).join('') + `<button class="card add" id="plsAddCard"><div class="art" aria-hidden="true">＋</div><span class="t" style="color:var(--blue)">Nouvelle playlist</span><span class="s">Vide, à remplir</span></button>`;
    fillAll($('#plsGrid'));
    const scope = lsGet('odm-cache-scope') || 'screens';
    $('#plsCache').innerHTML = `<h2 style="font-size:17px;margin:10px 0 10px">Copie locale des médias</h2>
      <div class="note" style="margin-bottom:10px">Quand la copie locale est activée, les vidéos et photos des playlists sont <b>copiées</b> de la bibliothèque vers un dossier de ce PC, puis effacées de ce dossier quand elles ne font plus partie des playlists concernées. Les écrans lisent la copie : la lecture est plus fluide, même si la bibliothèque est sur le NAS. La bibliothèque et tes originaux ne sont jamais modifiés. Réglage propre à chaque ordinateur.</div>
      <div class="group">
        <div class="line"><div class="lbl">Copie locale<small id="cacheStatus"></small></div>${cache ? '<button class="btn" id="cacheOff">Désactiver</button>' : ''}<button class="btn ${cache ? '' : 'primary'}" id="cachePick">${cache ? 'Changer de dossier…' : 'Activer : choisir un dossier…'}</button></div>
        <div class="line"><div class="lbl">Playlists copiées<small>Les playlists diffusées suffisent en général</small></div><select id="cacheScope" aria-label="Playlists copiées"><option value="screens" ${scope === 'screens' ? 'selected' : ''}>Seulement celles diffusées sur un écran</option><option value="all" ${scope === 'all' ? 'selected' : ''}>Toutes les playlists</option></select></div>
      </div>`;
    showCache(Cache.status);
  }
  $('#plsCache').addEventListener('change', e => { if (e.target.id === 'cacheScope') { lsSet('odm-cache-scope', e.target.value === 'all' ? 'all' : null); toast('Réglage enregistré pour cet ordinateur'); Cache.run(); } });
  $('#plsCache').addEventListener('click', async e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.id === 'cachePick') { try { const h = await window.showDirectoryPicker({ id: 'odm-cache', mode: 'readwrite', startIn: 'videos' }); if (lib && await h.isSameEntry(lib)) return toast('Choisis un dossier différent de la bibliothèque'); cache = h; await kvSet('cache', h); renderPlaylists(); toast('Copie locale activée'); Cache.run(); } catch (err) { if (err.name !== 'AbortError') toast('Impossible d’utiliser ce dossier'); } }
    if (t.id === 'cacheOff') { cache = null; await kvSet('cache', undefined); renderPlaylists(); toast('Copie locale désactivée · le dossier n’est pas effacé'); }
  });
  $('#plsGrid').addEventListener('click', e => { if (e.target.closest('#plsAddCard')) return newPlaylist(); const c = e.target.closest('[data-open-pl]'); if (c) go({ type: 'playlist', id: c.dataset.openPl }); });

  // ---------- Une playlist ----------
  const curPl = () => playlistById(view.id) || state.playlists[0];
  function renderPlaylist() {
    const p = curPl(); if (!p) return go({ type: 'playlists' });
    view.id = p.id;
    $('#plTitle').textContent = p.name;
    const active = p.items.filter(i => i.enabled && ODSchedule.isActive(i)).length, dur = plDuration(p);
    $('#plSub').textContent = p.items.length ? `${p.items.length} élément${p.items.length > 1 ? 's' : ''} · ${active} en ce moment${dur ? ' · ' + dur : ''}` : 'Playlist vide';
    const planned = state.screens.filter(s => (s.slots || []).some(x => x.playlistId === p.id)).map(s => s.name + ' (' + s.slots.filter(x => x.playlistId === p.id).map(x => ODSchedule.describe({ schedule: x })).join(' ; ') + ')');
    $('#plSub').textContent += planned.length ? ' · programmée sur ' + planned.join(', ') : '';
    $('#plHours').innerHTML = `<span>Horaires de la playlist :</span><b>${esc(p.enabled === false ? 'désactivée' : ODSchedule.describe(p))}</b><span class="tag ${playlistOn(p) ? 'on' : ''}">${playlistOn(p) ? 'Dans ses horaires' : 'Hors horaires → écran d’attente'}</span><button class="link" data-go-hours>Modifier les horaires ›</button>`;
    $('#plScreens').innerHTML = '<span class="subt" style="margin:0 6px 0 0;align-self:center">Attribuée à</span>' + state.screens.map(s => `<button class="chip ${s.playlistId === p.id ? 'on' : ''}" data-assign="${esc(s.id)}">${s.playlistId === p.id ? '✓ ' : ''}${esc(s.name)}</button>`).join('');
    const playingIds = new Set(screensOfPlaylist(p.id).map(s => { const l = liveOf(s.id); return l && l.info.item && l.info.item.id; }).filter(Boolean));
    $('#items').innerHTML = p.items.map((e, i) => {
      const li = libItem(e.ref); if (!li) return '';
      const wait = e.enabled && !ODSchedule.isActive(e);
      return `<button class="card ${e.enabled ? '' : 'off'} ${wait ? 'wait' : ''}" data-uid="${esc(e.uid)}" title="Clic : quand le diffuser, effets, durée">
        <div class="art" data-ref="${esc(e.ref)}" data-filter="${esc(e.filter)}">${playingIds.has(e.uid) ? '<span class="now"><i></i>À l’écran</span>' : `<span class="num">${i + 1}</span>`}${li.type === 'image' ? `<span class="badge">${e.duration} s</span>` : li.type === 'youtube' ? '<span class="badge">YouTube</span>' : ''}</div>
        <span class="t">${esc(li.name)}</span><span class="s">${esc(e.enabled ? ODSchedule.describe(e) : 'Désactivé')}${versionTag(li)}</span></button>`;
    }).join('') + `<button class="card add" id="addItem"><div class="art" aria-hidden="true">＋</div><span class="t" style="color:var(--blue)">Ajouter</span><span class="s">Depuis la bibliothèque</span></button>`;
    const planMode = plMode === 'plan' && p.items.length;
    $('#plMode').hidden = !p.items.length;
    $('#plMode').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === (planMode ? 'plan' : 'cards')));
    $('#items').hidden = !!planMode; $('#ipWrap').hidden = !planMode;
    $('#plHint').textContent = !p.items.length ? '' : planMode ? 'Règle ici quand chaque média passe : une seule playlist peut ainsi couvrir toute la semaine.' : 'Clique sur un média pour ses réglages. Glisse-le pour changer l’ordre.';
    if (planMode) renderItemPlan(p); else fillAll($('#items'));
  }

  // ---------- Planning des médias (au sein d'une playlist) ----------
  let plMode = localStorage.getItem('odm-plmode') || 'cards', ipSel = new Set(), sim = null; // sim = { day, min } ou null (= maintenant)
  $('#plMode').addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (!b) return; plMode = b.dataset.m; try { localStorage.setItem('odm-plmode', plMode); } catch (_) {} renderPlaylist(); });
  const WD = [1, 2, 3, 4, 5, 6, 0];
  $('#ipSimDay').innerHTML = WD.map(d => `<button data-sd="${d}">${ODSchedule.DAYS[d]}</button>`).join('');
  const simDate = () => { const n = new Date(); if (!sim) return n; const d = new Date(n); d.setDate(n.getDate() + ((sim.day - n.getDay() + 7) % 7)); d.setHours(Math.floor(sim.min / 60), sim.min % 60, 0, 0); return d; };
  const hhmm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const EVERY = [1, 2, 3, 4, 5];
  function ipRow(e) {
    const li = libItem(e.ref); if (!li) return '';
    const s = e.schedule || {}, days = s.days || [];
    return `<div class="ip ${ipSel.has(e.uid) ? 'sel' : ''} ${e.enabled ? '' : 'dis'}" data-ip="${esc(e.uid)}">
      <span class="grip" title="Glisser pour déplacer" aria-label="Déplacer ${esc(li.name)}" role="button" tabindex="0"><svg width="12" height="18" viewBox="0 0 12 18" aria-hidden="true"><g fill="currentColor"><circle cx="3" cy="3" r="1.6"/><circle cx="9" cy="3" r="1.6"/><circle cx="3" cy="9" r="1.6"/><circle cx="9" cy="9" r="1.6"/><circle cx="3" cy="15" r="1.6"/><circle cx="9" cy="15" r="1.6"/></g></svg></span>
      <input type="checkbox" data-k="sel" ${ipSel.has(e.uid) ? 'checked' : ''} aria-label="Sélectionner ${esc(li.name)}">
      <div class="art" data-ref="${esc(e.ref)}" data-filter="${esc(e.filter)}"></div>
      <div class="nm"><b>${esc(li.name)}</b><small>${li.type === 'image' ? 'Photo · ' + e.duration + ' s' : li.type === 'youtube' ? 'YouTube' : 'Vidéo'} · ${esc(e.enabled ? ODSchedule.describe(e) : 'désactivé')}${(e.every || 1) > 1 ? ' · 1 tour sur ' + e.every : ''}</small></div>
      <div class="dd" role="group" aria-label="Jours">${WD.map(d => `<button data-k="day" data-d="${d}" class="${!days.length || days.includes(d) ? 'on' : ''}" aria-pressed="${!days.length || days.includes(d)}">${ODSchedule.DAYS[d].slice(0, 2)}</button>`).join('')}</div>
      <div class="tm"><span class="g"><span>de</span><input type="time" data-k="startTime" value="${esc(s.startTime || '')}" aria-label="Heure de début"><span>à</span><input type="time" data-k="endTime" value="${esc(s.endTime || '')}" aria-label="Heure de fin"></span>
        <span class="g"><span>du</span><input type="date" data-k="startDate" value="${esc(s.startDate || '')}" aria-label="Date de début"><span>au</span><input type="date" data-k="endDate" value="${esc(s.endDate || '')}" aria-label="Date de fin"></span></div>
      <div class="fx"><label>Fréquence<select data-k="every" aria-label="Fréquence">${EVERY.map(n => `<option value="${n}" ${(e.every || 1) === n ? 'selected' : ''}>${n === 1 ? 'À chaque tour' : '1 tour sur ' + n}</option>`).join('')}</select></label>
        ${li.type === 'image' ? `<label>Mouvement<select data-k="effect">${Object.entries(MOTION_LABELS).map(([k, n]) => `<option value="${k}" ${e.effect === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>` : ''}
        <label>Filtre<select data-k="filter">${Object.entries(FILTER_LABELS).filter(([k]) => li.type === 'image' || k !== 'aquarelle').map(([k, n]) => `<option value="${k}" ${e.filter === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label>Transition<select data-k="transition">${Object.entries(TRANSITIONS).map(([k, n]) => `<option value="${k}" ${(e.transition || '') === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        ${e.transition && e.transition !== 'none' ? `<label>en<select data-k="transDur">${[0, 0.5, 1, 1.5, 2, 3].map(d => `<option value="${d}" ${(e.transDur || 0) === d ? 'selected' : ''}>${d ? String(d).replace('.', ',') + ' s' : 'par défaut'}</option>`).join('')}</select></label>` : ''}
        ${li.type === 'image' ? `<label>Durée<select data-k="duration">${[...new Set([5, 8, 10, 15, 20, 30, 45, 60, e.duration])].sort((a, b) => a - b).map(d => `<option value="${d}" ${e.duration === d ? 'selected' : ''}>${d} s</option>`).join('')}</select></label>` : ''}
        <button type="button" class="btn sm" data-k="atelier" title="Couleurs, recadrage, texte, coupe…">Retoucher ›</button>
        <span class="fxwm ${e.watermark === true ? '' : 'off'}">Filigranes<label><input type="checkbox" data-k="wm" data-w="img" ${wmHas(e.watermark, 'img') ? 'checked' : ''}> Logo</label><label><input type="checkbox" data-k="wm" data-w="qr" ${wmHas(e.watermark, 'qr') ? 'checked' : ''}> QR codes</label></span>
      </div>
      <button class="sw2 ${e.enabled ? 'on' : ''}" data-k="on" role="switch" aria-checked="${e.enabled}" aria-label="Diffuser ${esc(li.name)}" title="${e.enabled ? 'Activé' : 'Désactivé'}"></button></div>`;
  }
  function renderItemPlan(p) {
    ipSel = new Set([...ipSel].filter(u => p.items.some(i => i.uid === u)));
    $('#ipList').innerHTML = p.items.map(ipRow).join('');
    fillAll($('#ipList'));
    paintSim(); paintBulk();
  }
  function paintBulk() { $('#ipBulk').hidden = !ipSel.size; $('#ipBulkN').textContent = ipSel.size + ' sélectionné' + (ipSel.size > 1 ? 's' : ''); }
  function paintSim() {
    const p = curPl(); if (!p) return; const d = simDate(), cur = sim || { day: d.getDay(), min: d.getHours() * 60 + d.getMinutes() };
    $('#ipSimDay').querySelectorAll('button').forEach(b => b.classList.toggle('on', +b.dataset.sd === cur.day));
    $('#ipSimH').value = Math.floor(cur.min / 15) * 15; $('#ipSimLbl').textContent = sim ? hhmm(cur.min) : 'maintenant';
    let n = 0;
    p.items.forEach(e => { const r = $('#ipList').querySelector(`[data-ip="${CSS.escape(e.uid)}"]`); if (!r) return; const on = ODSchedule.isActive(e, d); if (on) n++; r.classList.toggle('simon', on); r.classList.toggle('simoff', !on); });
    $('#ipSimRes').textContent = n ? n + ' média' + (n > 1 ? 's' : '') + ' diffusé' + (n > 1 ? 's' : '') + ' à ce moment' : 'Rien à ce moment → playlist par défaut ou écran d’attente';
  }
  $('#ipSimDay').addEventListener('click', e => { const b = e.target.closest('[data-sd]'); if (!b) return; const d = simDate(); sim = { day: +b.dataset.sd, min: sim ? sim.min : d.getHours() * 60 + d.getMinutes() }; paintSim(); });
  $('#ipSimH').addEventListener('input', () => { const d = simDate(); sim = { day: sim ? sim.day : d.getDay(), min: +$('#ipSimH').value }; paintSim(); });
  $('#ipSimNow').onclick = () => { sim = null; paintSim(); };
  let ipTimer = null;
  function ipCommit(msg) { clearTimeout(ipTimer); ipTimer = setTimeout(() => save(msg), 350); }
  function ipUpdate(uid, fn, msg) {
    const p = curPl(), i = p.items.findIndex(x => x.uid === uid); if (i < 0) return;
    const e = JSON.parse(JSON.stringify(p.items[i])); e.schedule = e.schedule || {}; fn(e);
    p.items[i] = cleanEntry({ ...e, schedule: cleanSchedule(e.schedule) }, p.items[i], (libItem(e.ref) || {}).type);
    const r = $('#ipList').querySelector(`[data-ip="${CSS.escape(uid)}"]`);
    if (r) { const t = document.createElement('div'); t.innerHTML = ipRow(p.items[i]); const nr = t.firstElementChild; const art = r.querySelector('.art'); nr.querySelector('.art').replaceWith(art); r.replaceWith(nr); }
    paintSim(); ipCommit(msg || 'Planning enregistré');
  }
  function toggleDay(days, d) { let a = days && days.length ? [...days] : [...WD]; a = a.includes(d) ? a.filter(x => x !== d) : [...a, d]; return a.length === 7 ? [] : a.length ? a : [d]; }
  $('#ipList').addEventListener('click', e => {
    const t = e.target.closest('[data-k]'), row = e.target.closest('[data-ip]'); if (!t || !row) return; const uid = row.dataset.ip;
    if (t.dataset.k === 'sel') { t.checked ? ipSel.add(uid) : ipSel.delete(uid); row.classList.toggle('sel', t.checked); return paintBulk(); }
    if (t.dataset.k === 'day') return ipUpdate(uid, x => { x.schedule.days = toggleDay(x.schedule.days, +t.dataset.d); });
    if (t.dataset.k === 'on') return ipUpdate(uid, x => { x.enabled = !x.enabled; }, 'Enregistré');
    if (t.dataset.k === 'atelier') { const it = curPl().items.find(x => x.uid === uid); if (it) { view.fxId = it.ref; go({ type: 'effects', fxId: it.ref }); } return; }
  });
  $('#ipList').addEventListener('change', e => {
    const t = e.target.closest('[data-k]'), row = e.target.closest('[data-ip]'); if (!t || !row || t.dataset.k === 'sel') return;
    if (t.dataset.k === 'every') return ipUpdate(row.dataset.ip, x => { x.every = +t.value; });
    if (['effect', 'filter', 'transition'].includes(t.dataset.k)) return ipUpdate(row.dataset.ip, x => { x[t.dataset.k] = t.value; }, 'Effet enregistré');
    if (t.dataset.k === 'transDur' || t.dataset.k === 'duration') return ipUpdate(row.dataset.ip, x => { x[t.dataset.k] = +t.value; }, 'Enregistré');
    if (t.dataset.k === 'wm') { const q = k => row.querySelector(`[data-k=wm][data-w=${k}]`).checked, w = wmFrom(q('img'), q('qr')); return ipUpdate(row.dataset.ip, x => { x.watermark = w; }, w === true ? 'Logo et QR codes affichés' : w === false ? 'Aucun filigrane sur ce média' : w === 'qr' ? 'Logo masqué, QR codes affichés' : 'QR codes masqués, logo affiché'); }
    ipUpdate(row.dataset.ip, x => { x.schedule[t.dataset.k] = t.value; });
  });
  const wmVal = v => v === 'true' ? true : v === 'false' ? false : v;
  $('#ipBulkWmGo').addEventListener('click', () => {
    const w = wmFrom($('#ipBulkLogo').checked, $('#ipBulkQr').checked), p = curPl();
    p.items = p.items.map(it => ipSel.has(it.uid) ? cleanEntry({ ...it, watermark: w }, it, (libItem(it.ref) || {}).type) : it);
    save('Filigranes mis à jour sur ' + ipSel.size + ' média' + (ipSel.size > 1 ? 's' : ''));
  });
  $('#ipBulk').addEventListener('click', e => {
    const b = e.target.closest('[data-bk]'); if (!b) return; const k = b.dataset.bk;
    if (k === 'none') { ipSel.clear(); return renderItemPlan(curPl()); }
    const T = { morning: ['07:00', '11:00'], lunch: ['11:00', '14:00'], afternoon: ['14:00', '18:00'], evening: ['18:00', '22:00'], allday: ['', ''] };
    const D = { all: [], week: [1, 2, 3, 4, 5], weekend: [6, 0] };
    const p = curPl();
    p.items = p.items.map(it => {
      if (!ipSel.has(it.uid)) return it; const s = { ...(it.schedule || {}) }; let en = it.enabled;
      if (T[k]) [s.startTime, s.endTime] = T[k]; else if (D[k]) s.days = D[k]; else en = k === 'on';
      return cleanEntry({ ...it, enabled: en, schedule: cleanSchedule(s) }, it, (libItem(it.ref) || {}).type);
    });
    save(ipSel.size + ' média' + (ipSel.size > 1 ? 's' : '') + ' mis à jour');
  });
  // ---------- Horaires des playlists entières (Planification) ----------
  function phRow(p) {
    const s = p.schedule || {}, days = s.days || [], on = p.enabled !== false, now = playlistOn(p);
    const scs = state.screens.filter(sc => sc.playlistId === p.id || (sc.slots || []).some(x => x.playlistId === p.id)).map(sc => sc.name);
    const first = p.items.find(i => libItem(i.ref));
    return `<div class="ip ph ${on ? '' : 'dis'}" data-ph="${esc(p.id)}">
      <span></span><span class="plsw" style="background:${plColor(p.id)}"></span>
      <div class="art" ${first ? `data-ref="${esc(first.ref)}"` : ''}></div>
      <div class="nm"><b>${esc(p.name)}</b><small>${p.items.length} média${p.items.length > 1 ? 's' : ''} · ${esc(on ? ODSchedule.describe(p) : 'désactivée')}${scs.length ? ' · ' + esc(scs.join(', ')) : ' · sur aucun écran'}</small>
        <small class="st ${now ? 'on' : 'off'}">${now ? '● Dans ses horaires' : '○ Hors horaires'}</small></div>
      <div class="dd" role="group" aria-label="Jours">${WD.map(d => `<button data-k="day" data-d="${d}" class="${!days.length || days.includes(d) ? 'on' : ''}" aria-pressed="${!days.length || days.includes(d)}">${ODSchedule.DAYS[d].slice(0, 2)}</button>`).join('')}</div>
      <div class="tm"><span class="g"><span>de</span><input type="time" data-k="startTime" value="${esc(s.startTime || '')}" aria-label="Heure de début"><span>à</span><input type="time" data-k="endTime" value="${esc(s.endTime || '')}" aria-label="Heure de fin"></span>
        <span class="g"><span>du</span><input type="date" data-k="startDate" value="${esc(s.startDate || '')}" aria-label="Date de début"><span>au</span><input type="date" data-k="endDate" value="${esc(s.endDate || '')}" aria-label="Date de fin"></span>
        <button class="link opn" data-k="open">Ouvrir la playlist ›</button></div>
      <button class="sw2 ${on ? 'on' : ''}" data-k="on" role="switch" aria-checked="${on}" aria-label="Activer ${esc(p.name)}" title="${on ? 'Activée' : 'Désactivée'}"></button></div>`;
  }
  function renderPlHours() {
    $('#phList').innerHTML = state.playlists.length ? state.playlists.map(phRow).join('') : '<div class="empty-note">Aucune playlist.</div>';
    fillAll($('#phList')); paintPhSim();
  }
  $('#phSimDay').innerHTML = WD.map(d => `<button data-sd="${d}">${ODSchedule.DAYS[d]}</button>`).join('');
  function paintPhSim() {
    const d = simDate(), cur = sim || { day: d.getDay(), min: d.getHours() * 60 + d.getMinutes() };
    $('#phSimDay').querySelectorAll('button').forEach(b => b.classList.toggle('on', +b.dataset.sd === cur.day));
    $('#phSimH').value = Math.floor(cur.min / 15) * 15; $('#phSimLbl').textContent = sim ? hhmm(cur.min) : 'maintenant';
    state.playlists.forEach(p => { const r = $('#phList').querySelector(`[data-ph="${CSS.escape(p.id)}"]`); if (!r) return; const on = playlistOn(p, d); r.classList.toggle('simon', on); r.classList.toggle('simoff', !on); });
    $('#phSimRes').textContent = state.screens.map(sc => sc.name + ' : ' + ((activePlaylist(sc, d) || {}).name || 'écran d’attente')).join(' · ');
  }
  $('#phSimDay').addEventListener('click', e => { const b = e.target.closest('[data-sd]'); if (!b) return; const d = simDate(); sim = { day: +b.dataset.sd, min: sim ? sim.min : d.getHours() * 60 + d.getMinutes() }; paintPhSim(); });
  $('#phSimH').addEventListener('input', () => { const d = simDate(); sim = { day: sim ? sim.day : d.getDay(), min: +$('#phSimH').value }; paintPhSim(); });
  $('#phSimNow').onclick = () => { sim = null; paintPhSim(); };
  function phUpdate(id, fn, msg) {
    const p = playlistById(id); if (!p) return;
    const sch = { ...(p.schedule || {}) }; fn(p, sch); p.schedule = cleanSchedule(sch);
    const r = $('#phList').querySelector(`[data-ph="${CSS.escape(id)}"]`);
    if (r) { const t = document.createElement('div'); t.innerHTML = phRow(p); const nr = t.firstElementChild; nr.querySelector('.art').replaceWith(r.querySelector('.art')); r.replaceWith(nr); }
    paintPhSim(); ipCommit(msg || 'Horaires de la playlist enregistrés');
  }
  $('#phList').addEventListener('click', e => {
    const t = e.target.closest('[data-k]'), row = e.target.closest('[data-ph]'); if (!t || !row) return; const id = row.dataset.ph;
    if (t.dataset.k === 'day') return phUpdate(id, (p, x) => { x.days = toggleDay(x.days, +t.dataset.d); });
    if (t.dataset.k === 'on') return phUpdate(id, p => { p.enabled = p.enabled === false; }, 'Enregistré');
    if (t.dataset.k === 'open') return go({ type: 'playlist', id });
  });
  $('#phList').addEventListener('change', e => {
    const t = e.target.closest('[data-k]'), row = e.target.closest('[data-ph]'); if (!t || !row || !/Time|Date/.test(t.dataset.k)) return;
    phUpdate(row.dataset.ph, (p, x) => { x[t.dataset.k] = t.value; });
  });
  $('#plHours').addEventListener('click', e => { if (e.target.closest('[data-go-hours]')) go({ type: 'plhours' }); });

  $('#plScreens').addEventListener('click', e => {
    const b = e.target.closest('[data-assign]'); if (!b) return;
    const sc = screenById(b.dataset.assign), p = curPl();
    if (sc.playlistId === p.id) { sc.playlistId = null; save(sc.name + ' ne diffuse plus cette playlist'); }
    else { sc.playlistId = p.id; save('« ' + p.name + ' » diffusée sur ' + sc.name); }
  });
  $('#plAdd').onclick = () => openPicker();
  $('#plBack').onclick = () => go({ type: 'playlists' });
  $('#items').addEventListener('click', e => {
    if (e.target.closest('#addItem')) return openPicker();
    const c = e.target.closest('.card[data-uid]'); if (!c) return;
    const it = curPl().items.find(x => x.uid === c.dataset.uid); if (it) openEdit(it);
  });
  let dragUid = null;
  // ---- Réorganiser par glisser-déposer : les autres éléments s'écartent en direct pour libérer la place
  function sortable(box, itemSel, handleSel, onDrop) {
    let st = null;
    const items = () => [...box.querySelectorAll(':scope > ' + itemSel)];
    const flip = (els, fn) => { const r = new Map(els.map(el => [el, el.getBoundingClientRect()])); fn(); els.forEach(el => { const a = r.get(el), b = el.getBoundingClientRect(); const dx = a.left - b.left, dy = a.top - b.top; if (!dx && !dy) return; el.style.transition = 'none'; el.style.transform = `translate(${dx}px,${dy}px)`; requestAnimationFrame(() => { el.style.transition = 'transform .18s ease'; el.style.transform = ''; }); }); };
    box.addEventListener('pointerdown', e => {
      if (e.button !== 0) return; const h = e.target.closest(handleSel), it = h && h.closest(itemSel); if (!it || it.parentElement !== box) return;
      if (e.target.closest('input, select, textarea, .switch, .sw2, [data-k]') && !e.target.closest('.grip')) return;
      st = { it, x: e.clientX, y: e.clientY, on: false, from: items().indexOf(it), id: e.pointerId };
    });
    addEventListener('pointermove', e => {
      if (!st) return;
      if (!st.on) {
        if (Math.hypot(e.clientX - st.x, e.clientY - st.y) < 6) return;
        const r = st.it.getBoundingClientRect(); st.on = true; st.dx = st.x - r.left; st.dy = st.y - r.top;
        st.ph = document.createElement(st.it.tagName === 'BUTTON' ? 'div' : 'div'); st.ph.className = 'sort-ph'; st.ph.style.height = r.height + 'px'; st.ph.style.width = r.width + 'px';
        st.it.after(st.ph); st.it.classList.add('sort-drag'); Object.assign(st.it.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', zIndex: 500, pointerEvents: 'none' });
        document.body.classList.add('sorting');
      }
      e.preventDefault();
      st.it.style.left = (e.clientX - st.dx) + 'px'; st.it.style.top = (e.clientY - st.dy) + 'px';
      // défilement automatique près des bords
      if (e.clientY < 80) scrollBy(0, -14); else if (e.clientY > innerHeight - 80) scrollBy(0, 14);
      const others = items().filter(x => x !== st.it);
      const over = others.find(x => { const r = x.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; });
      if (!over) return;
      const r = over.getBoundingClientRect(), grid = r.width < box.clientWidth * 0.7;
      const after = grid ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2;
      const target = after ? over.nextElementSibling : over;
      if (target === st.ph) return;
      flip([...others, st.ph], () => { after ? over.after(st.ph) : over.before(st.ph); });
    }, { passive: false });
    const end = () => {
      if (!st) return; const s2 = st; st = null; if (!s2.on) return;
      document.body.classList.remove('sorting');
      const to = [...box.children].filter(x => x !== s2.it && (x === s2.ph || x.matches(itemSel))).indexOf(s2.ph);
      s2.ph.replaceWith(s2.it); s2.it.classList.remove('sort-drag'); s2.it.removeAttribute('style');
      box.dataset.justSorted = Date.now();
      if (to !== s2.from) onDrop(s2.from, to);
    };
    addEventListener('pointerup', end); addEventListener('pointercancel', end);
    // un glissement ne doit pas ouvrir la fiche
    box.addEventListener('click', e => { if (Date.now() - (+box.dataset.justSorted || 0) < 300) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  }
  const movePl = (from, to) => { const p = curPl(); const [m] = p.items.splice(from, 1); p.items.splice(to, 0, m); save('Ordre modifié'); };
  sortable($('#items'), '.card[data-uid]', '.card[data-uid]', movePl);
  sortable($('#ipList'), '.ip', '.grip', movePl);
  $('#plOptions').onclick = () => { $('#plName').value = curPl().name; $('#plDelete').hidden = state.playlists.length < 2; $('#plDlg').showModal(); setTimeout(() => $('#plName').select(), 50); };
  $('#plDlg').addEventListener('close', () => { if ($('#plDlg').returnValue !== 'save') return; const p = curPl(); p.name = $('#plName').value.trim().slice(0, 80) || p.name; save('Playlist enregistrée'); });
  $('#plDup').onclick = () => {
    const p = curPl(); $('#plDlg').close('cancel');
    const c = { id: 'pl-' + uid(), name: p.name + ' (copie)', createdAt: new Date().toISOString(), items: p.items.map(i => ({ ...JSON.parse(JSON.stringify(i)), uid: uid() })) };
    state.playlists.push(c); view = { ...view, id: c.id }; save('Playlist dupliquée');
  };
  $('#plDelete').onclick = () => {
    const p = curPl(), on = screensOfPlaylist(p.id).map(s => s.name);
    if (state.playlists.length < 2 || !confirm(`Supprimer la playlist « ${p.name} » ?${on.length ? '\nElle ne sera plus diffusée sur : ' + on.join(', ') + '.' : ''}\nLes fichiers restent dans la bibliothèque.`)) return;
    $('#plDlg').close('cancel');
    state.playlists = state.playlists.filter(x => x.id !== p.id);
    state.screens.forEach(s => { if (s.playlistId === p.id) s.playlistId = null; });
    view = { ...view, type: 'playlists', id: null }; save('Playlist supprimée').then(() => go({}));
  };

  // Ajouter depuis la bibliothèque
  function openPicker() { $('#pickScreen').textContent = curPl().name; renderPicker(); $('#pickDlg').showModal(); }
  function renderPicker() {
    const p = curPl();
    $('#pickList').innerHTML = state.library.length ? state.library.map(l => {
      const n = p.items.filter(i => i.ref === l.id).length;
      return `<button type="button" class="card" data-add="${esc(l.id)}"><div class="art" data-ref="${esc(l.id)}">${n ? '<span class="now" style="background:var(--blue)">✓ Dans la playlist</span>' : ''}</div><span class="t">${esc(l.name)}</span><span class="s">${typeName(l.type)}${versionTag(l)}</span></button>`;
    }).join('') : '<div class="empty-note" style="grid-column:1/-1">La bibliothèque est vide. Importe d’abord des vidéos ou des photos.</div>';
    fillAll($('#pickList'));
  }
  $('#pickList').addEventListener('click', e => {
    const b = e.target.closest('[data-add]'); if (!b) return;
    const l = libItem(b.dataset.add); curPl().items.push(cleanEntry({ ref: l.id }, {}, l.type)); watchCopy(l, curPl());
    save('Ajouté à « ' + curPl().name + ' »').then(renderPicker);
  });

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
  function openScreen(id) {
    const key = lsGet('odm-display-' + id), d = key && displays.find(x => displayKey(x) === key);
    const feat = d ? `popup,left=${d.availLeft},top=${d.availTop},width=${d.availWidth},height=${d.availHeight}` : 'popup,width=1280,height=720';
    const w = window.open('./?ecran=' + encodeURIComponent(id), 'odm-' + id, feat);
    if (!w) { toast('Fenêtre bloquée : autorise les pop-up pour ce site'); return false; }
    return true;
  }

  // ---------- Fiche d'un élément de playlist ----------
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
    let m;
    if (l.type === 'youtube') { m = document.createElement('img'); m.className = 'yt'; m.src = ytThumb(l.youtubeId); m.alt = ''; }
    else {
      const url = await thumbUrl(l.file);
      if (l.type === 'video') { m = document.createElement('video'); Object.assign(m, { muted: true, autoplay: true, loop: true, playsInline: true, src: url + (l.edits && l.edits.trimStart ? '#t=' + l.edits.trimStart : '') }); }
      else { m = document.createElement('div'); m.className = 'ph'; m.style.backgroundImage = `url("${url}")`; }
    }
    m.dataset.base = editsFilter(l.edits, true, .5);
    m.style.filter = m.dataset.base; m.style.transform = editsTransform(l.edits);
    box.appendChild(m);
    editOverlays(l.edits, 'cqw').forEach(o => box.appendChild(o));
    box.style.containerType = 'inline-size';
  }
  function updatePreview() {
    if (!editing) return;
    const box = $('#dPreview'), f = $('#dFilter').value, l = libItem(editing.ref);
    box.classList.toggle('vignette', !!(FILTERS[f] && FILTERS[f].cls === 'vignette'));
    const media = box.querySelector('.ph, video, img.yt'); if (media) media.style.filter = [flatFilter(f), media.dataset.base].filter(Boolean).join(' ');
    if (l.type === 'image') {
      const ph = box.querySelector('.ph'), mv = MOVES[$('#dEffect').value] || MOVES.none;
      if (ph) {
        ph.style.setProperty('--from', mv[0]); ph.style.setProperty('--to', mv[1]);
        ph.style.animation = 'none'; void ph.offsetWidth;
        ph.style.animation = mv[0] === 'none' ? 'none' : `od-move ${Math.min(+$('#dDur').value || 8, 8)}s ease-in-out infinite alternate`;
      }
    }
    const wm = box.querySelector('.wm'); if (wm) wm.style.display = $('#dWmLogo').checked ? '' : 'none';
  }
  async function openEdit(e) {
    editing = e; const l = libItem(e.ref);
    $('#dTitle').textContent = l.name;
    $('#dName').value = l.name; $('#dDur').value = e.duration; $('#dEffect').value = e.effect;
    $('#dFilter').value = e.filter; $('#dWmLogo').checked = wmHas(e.watermark, 'img'); $('#dWmQr').checked = wmHas(e.watermark, 'qr'); $('#dOn').checked = e.enabled;
    $('#dTrans').innerHTML = Object.entries(TRANSITIONS).map(([k, n]) => `<option value="${k}">${n}${k === '' ? ' (' + (TRANSITIONS[state.settings.transition === 'none' ? 'none' : state.settings.transition || 'fade'] || 'Fondu').toLowerCase() + ')' : ''}</option>`).join(''); $('#dTrans').value = e.transition || ''; $('#dTransDur').value = e.transDur || '';
    $('#imgOpts').hidden = l.type !== 'image';
    $('#dFilter').querySelector('[value="aquarelle"]').disabled = l.type !== 'image';
    await fillPreview($('#dPreview'), l);
    await ovPaint($('#dPreview'), Date.now());
    setSchedule(e.schedule || {}); $('#dEvery').value = String(e.every || 1);
    updatePreview();
    $('#dlg').showModal();
  }
  $('#dlg').addEventListener('close', () => {
    const e = editing; editing = null; $('#dPreview').innerHTML = '';
    if ($('#dlg').returnValue !== 'save' || !e) return;
    const p = curPl(), i = p.items.findIndex(x => x.uid === e.uid); if (i < 0) return;
    const l = libItem(e.ref);
    const nm = $('#dName').value.trim(); if (nm) l.name = nm.slice(0, 120);
    p.items[i] = cleanEntry({ transition: $('#dTrans').value, transDur: +$('#dTransDur').value || 0, every: +$('#dEvery').value, enabled: $('#dOn').checked, duration: +$('#dDur').value, effect: $('#dEffect').value, filter: $('#dFilter').value, watermark: wmFrom($('#dWmLogo').checked, $('#dWmQr').checked), schedule: formSchedule() }, p.items[i], l.type);
    save('Enregistré · appliqué au prochain passage');
  });
  $('#dDelete').onclick = () => {
    if (!editing) return; const e = editing; $('#dlg').close('cancel');
    const p = curPl(); p.items = p.items.filter(x => x.uid !== e.uid);
    save('Retiré de la playlist · le fichier reste dans la bibliothèque');
  };
  $('#dPlay').onclick = () => {
    if (!editing) return; const scs = screensOfPlaylist(curPl().id);
    scs.forEach(sc => bus.postMessage({ type: 'cmd', screen: sc.id, action: 'play', id: editing.uid }));
    toast(scs.some(s => liveOf(s.id)) ? 'Affiché à l’écran' : 'Aucun écran ouvert ne diffuse cette playlist');
  };

  // ---------- Bibliothèque ----------
  function renderLibrary() {
    const f = view.filter || 'all';
    document.querySelectorAll('#libSeg button').forEach(b => b.classList.toggle('on', b.dataset.f === f));
    $('#drop').hidden = f === 'youtube'; $('#ytForm').hidden = f !== 'youtube'; $('#importBtn').hidden = f === 'youtube';
    const list = state.library.filter(l => f === 'all' || l.type === f);
    const c = { video: 0, image: 0, youtube: 0 }; state.library.forEach(l => { c[l.type]++; });
    $('#libSub').textContent = `${state.library.length} élément${state.library.length > 1 ? 's' : ''} · ${c.video} vidéo${c.video > 1 ? 's' : ''}, ${c.image} photo${c.image > 1 ? 's' : ''}, ${c.youtube} lien${c.youtube > 1 ? 's' : ''} YouTube`;
    $('#folderLine').textContent = 'Dossier : ' + lib.name;
    $('#library').innerHTML = list.length ? list.map(l => {
      const on = playlistsOfItem(l.id).map(p => p.name);
      return `<button class="card ${libSel.has(l.id) ? 'sel' : ''}" data-lib="${esc(l.id)}" aria-pressed="${libSelMode ? libSel.has(l.id) : ''}"><div class="art" data-ref="${esc(l.id)}">${l.type === 'youtube' ? '<span class="badge">YouTube</span>' : ''}${l.edits ? '<span class="now" style="background:rgba(0,0,0,.5)">Retouché</span>' : ''}${isPdf(l.file) ? `<span class="badge" style="left:8px;right:auto;top:8px;bottom:auto">PDF${l.pages > 1 ? ' · ' + (+(l.file.match(/#p(\d+)$/) || [0, 1])[1]) + '/' + l.pages : ''}</span>` : ''}${isLink(l.file) ? '<span class="linkb" title="Fichier laissé dans son dossier sur ce PC (aucune copie)">Sur ce PC</span>' : ''}</div>
        <span class="t">${esc(l.name)}</span><span class="s">${on.length ? 'Dans : ' + esc(on.join(', ')) : 'Dans aucune playlist'}</span></button>`;
    }).join('') : `<div class="empty-note" style="grid-column:1/-1">${f === 'all' ? 'Ta bibliothèque est vide. Glisse des fichiers ci-dessus ou copie-les dans le dossier.' : 'Rien dans cette catégorie.'}</div>`;
    fillAll($('#library')); paintSelBar();
  }
  $('#libSeg').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (b) go({ type: 'library', filter: b.dataset.f }); });
  // ---- Sélection multiple : clic (en mode sélection), Ctrl+clic ou Maj+clic pour une plage
  let libSel = new Set(), libSelMode = false, libLast = null;
  function paintSelBar() {
    const bar = $('#libSelBar'), list = [...document.querySelectorAll('#library [data-lib]')].map(c => c.dataset.lib);
    libSel = new Set([...libSel].filter(id => libItem(id)));
    $('#library').classList.toggle('selecting', libSelMode);
    $('#libSelBtn').textContent = libSelMode ? 'Terminer' : 'Sélectionner';
    document.querySelectorAll('#library [data-lib]').forEach(c => { const on = libSel.has(c.dataset.lib); c.classList.toggle('sel', on); c.setAttribute('aria-pressed', libSelMode ? on : ''); });
    bar.hidden = !libSelMode;
    if (!libSelMode) return;
    const n = libSel.size, all = list.length && list.every(id => libSel.has(id));
    bar.innerHTML = `<b>${n} sélectionné${n > 1 ? 's' : ''}</b><button class="btn" id="selAll">${all ? 'Tout désélectionner' : 'Tout sélectionner'}</button>
      <span style="flex:1"></span>
      <select id="selPl" aria-label="Ajouter à une playlist" ${n ? '' : 'disabled'}><option value="">Ajouter à une playlist…</option>${state.playlists.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>
      <button class="btn danger" id="selRetire" ${n ? '' : 'disabled'}>Retirer des médias</button>`;
  }
  $('#libSelBtn').onclick = () => { libSelMode = !libSelMode; if (!libSelMode) libSel.clear(); paintSelBar(); };
  $('#library').addEventListener('click', e => {
    const c = e.target.closest('[data-lib]'); if (!c) return; const id = c.dataset.lib;
    if (libSelMode || e.ctrlKey || e.metaKey || e.shiftKey) {
      libSelMode = true;
      if (e.shiftKey && libLast) { const ids = [...document.querySelectorAll('#library [data-lib]')].map(x => x.dataset.lib), a = ids.indexOf(libLast), b = ids.indexOf(id); if (a >= 0 && b >= 0) ids.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(x => libSel.add(x)); }
      else libSel.has(id) ? libSel.delete(id) : libSel.add(id);
      libLast = id; return paintSelBar();
    }
    openLib(libItem(id));
  });
  $('#libSelBar').addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.id === 'selAll') { const ids = [...document.querySelectorAll('#library [data-lib]')].map(x => x.dataset.lib); const all = ids.every(id => libSel.has(id)); ids.forEach(id => all ? libSel.delete(id) : libSel.add(id)); return paintSelBar(); }
    if (t.id === 'selRetire') {
      const items = [...libSel].map(libItem).filter(Boolean); if (!items.length) return;
      const used = items.filter(l => playlistsOfItem(l.id).length).length;
      if (!confirm(`Retirer ${items.length} élément${items.length > 1 ? 's' : ''} des médias ?` + (used ? `\n${used} ${used > 1 ? 'sont utilisés' : 'est utilisé'} dans des playlists et en ${used > 1 ? 'seront retirés' : 'sera retiré'}.` : '') + '\nAucun fichier n’est effacé du disque : tu pourras les réafficher dans Paramètres › Stockage.')) return;
      const gone = new Set();
      items.forEach(l => { gone.add(l.id); if (!l.edits) state.library.filter(x => x.base === l.id).forEach(v => gone.add(v.id)); if (l.file && !l.edits) state.hiddenFiles = [...new Set([...(state.hiddenFiles || []), l.file])]; });
      state.library = state.library.filter(x => !gone.has(x.id));
      state.playlists.forEach(p => { p.items = p.items.filter(i => !gone.has(i.ref)); });
      libSel.clear(); libSelMode = false;
      return save(gone.size + ' élément' + (gone.size > 1 ? 's' : '') + ' retiré' + (gone.size > 1 ? 's' : '') + ' · fichiers conservés');
    }
  });
  $('#libSelBar').addEventListener('change', e => {
    if (e.target.id !== 'selPl' || !e.target.value) return;
    const p = playlistById(e.target.value), items = [...libSel].map(libItem).filter(Boolean); let n = 0, last = null;
    items.forEach(l => { if (p.items.some(i => i.ref === l.id)) return; p.items.push(cleanEntry({ ref: l.id }, {}, l.type)); n++; last = l; });
    if (last) watchCopy(last, p);
    libSel.clear(); libSelMode = false;
    save(n ? `${n} média${n > 1 ? 's' : ''} ajouté${n > 1 ? 's' : ''} à « ${p.name} »` : 'Déjà tous dans « ' + p.name + ' »');
  });
  async function openLib(l) {
    libEditing = l;
    $('#lTitle').textContent = l.name; $('#lName').value = l.name;
    renderLibPlaylists();
    let info = typeName(l.type) + (l.edits ? ' retouchée (version de « ' + ((libItem(l.base) || {}).name || 'l’original') + ' »)' : '');
    if (l.file) { const s = await sizeOf(l.file); info += ' · ' + l.file + (s ? ' · ' + fmtSize(s) : ''); } else info += ' · youtube.com/watch?v=' + l.youtubeId;
    $('#lInfo').textContent = info;
    await fillPreview($('#lPreview'), l);
    $('#libDlg').showModal();
  }
  function renderLibPlaylists() {
    const l = libEditing;
    $('#lScreens').innerHTML = state.playlists.map(p => { const on = p.items.some(i => i.ref === l.id); return `<button type="button" class="chip ${on ? 'on' : ''}" data-lp="${esc(p.id)}">${on ? '✓ ' : ''}${esc(p.name)}</button>`; }).join('');
  }
  $('#lScreens').addEventListener('click', e => {
    const b = e.target.closest('[data-lp]'); if (!b || !libEditing) return;
    const p = playlistById(b.dataset.lp), l = libEditing;
    if (p.items.some(i => i.ref === l.id)) { p.items = p.items.filter(i => i.ref !== l.id); save('Retiré de « ' + p.name + ' »'); }
    else { p.items.push(cleanEntry({ ref: l.id }, {}, l.type)); watchCopy(l, p); save('Ajouté à « ' + p.name + ' »'); }
    renderLibPlaylists();
  });
  $('#libDlg').addEventListener('close', () => {
    const l = libEditing; libEditing = null; $('#lPreview').innerHTML = '';
    if (!l) return; const nm = $('#lName').value.trim();
    if (nm && nm !== l.name) { l.name = nm.slice(0, 120); save('Nom enregistré'); }
  });
  $('#lPublish').onclick = () => { const l = libEditing; $('#libDlg').close('cancel'); if (l) { soc.ref = l.id; go({ type: 'social', stab: 'compose' }); } };
  $('#lEdit').onclick = () => { const l = libEditing; $('#libDlg').close('cancel'); if (l) { view.fxId = l.id; go({ type: 'effects' }); } };
  // « Supprimer » retire de la bibliothèque, sans jamais effacer le fichier du disque
  $('#lDelete').onclick = async () => {
    const l = libEditing; if (!l) return;
    const used = playlistsOfItem(l.id).map(p => p.name);
    const versions = l.edits ? [] : state.library.filter(x => x.base === l.id);
    if (!confirm(`Retirer « ${l.name} » de la bibliothèque ?${l.file && !l.edits ? '\nLe fichier reste sur le disque, dans le dossier « ' + lib.name + ' ». Tu pourras le réafficher dans Réglages › Emplacement des médias.' : ''}${used.length ? '\nIl sera retiré de : ' + used.join(', ') + '.' : ''}${versions.length ? '\nSes ' + versions.length + ' version(s) retouchée(s) seront aussi retirées.' : ''}`)) return;
    libEditing = null; $('#libDlg').close('cancel');
    const gone = new Set([l.id, ...versions.map(v => v.id)]);
    if (l.file && !l.edits) state.hiddenFiles = [...new Set([...(state.hiddenFiles || []), l.file])];
    state.library = state.library.filter(x => !gone.has(x.id));
    state.playlists.forEach(p => { p.items = p.items.filter(i => !gone.has(i.ref)); });
    save('Retiré de la bibliothèque · le fichier est conservé');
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
      row.innerHTML = `<span title="Copie dans le dossier de la bibliothèque · l’original n’est pas touché">Import dans la bibliothèque · ${esc(file.name)}</span><div class="bar"><i></i></div><span>0 %</span>`; $('#uploads').appendChild(row);
      try {
        const name = await uniqueName(file.name);
        await copyIn(file, name, p => { row.querySelector('i').style.width = Math.round(p * 100) + '%'; row.lastChild.textContent = Math.round(p * 100) + ' %'; });
      } catch { toast('Copie impossible : ' + file.name); }
      row.remove();
    }
    await syncLibrary(); await pdfExpand(); render(); toast('Import terminé');
  }
  $('#file').onchange = e => { importFiles([...e.target.files]); e.target.value = ''; };
  // ---- PDF : une image par page (la 1re page est ajoutée à l'import, les suivantes ici)
  let pdfBusy = false;
  async function pdfExpand() {
    if (pdfBusy || !state) return; pdfBusy = true; let changed = false;
    try {
      for (const l of state.library.filter(x => isPdf(x.file) && /#p1$/i.test(x.file) && !x.pages)) {
        let n = 1; try { n = await pdfPages(pdfBase(l.file)); } catch { l.pages = 1; l.pdfError = true; changed = true; continue; }
        const base = pdfBase(l.file), nm = l.name.replace(/ – page 1\/\d+$/, '');
        l.pages = n; if (n > 1) l.name = `${nm} – page 1/${n}`;
        for (let p = 2; p <= n; p++) {
          const f = base + '#p' + p; if (state.library.some(x => x.file === f) || (state.hiddenFiles || []).includes(f)) continue;
          state.library.splice(state.library.indexOf(l) + p - 1, 0, { id: (l.id.startsWith(LINK) ? f : f), type: 'image', file: f, name: `${nm} – page ${p}/${n}`, pages: n, addedAt: l.addedAt });
        }
        changed = true;
      }
    } finally { pdfBusy = false; }
    if (changed) { await save(); }
  }
  // ---- Import sans copie : les fichiers déjà sur ce PC restent où ils sont (seuls ceux du NAS / réseau sont copiés)
  $('#importBtn').addEventListener('click', async e => {
    if (!window.showOpenFilePicker || e.target.id === 'file') return;
    e.preventDefault();
    let hs; try { hs = await showOpenFilePicker({ multiple: true, id: 'odm-import', types: [{ description: 'Vidéos et photos', accept: { 'video/*': ['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.ogv'], 'image/*': ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'], 'application/pdf': ['.pdf'] } }] }); } catch { return; }
    importHandles(hs);
  });
  async function whereIs(fh) {
    for (const d of await loadSrcDirs()) { try { const p = await d.handle.resolve(fh); if (p && p.length) return { d, path: p.join('/') }; } catch {} }
    return null;
  }
  async function addLinks(found) {
    let n = 0;
    for (const { d, path, name } of found) {
      const id = LINK + d.id + '/' + path + (isPdf(name) ? '#p1' : ''); if (!kindOf(name)) continue;
      if (state.library.some(l => l.file === id)) continue;
      state.library.push({ id, type: kindOf(name), file: id, name: name.replace(/\.[^.]+$/, ''), addedAt: new Date().toISOString() }); n++;
    }
    return n;
  }
  async function importHandles(hs) {
    hs = hs.filter(h => h && h.kind === 'file');
    const found = [], outside = [];
    for (const h of hs) { if (!kindOf(h.name)) { toast('Format non pris en charge : ' + h.name); continue; } const w = await whereIs(h); w ? found.push({ ...w, name: h.name }) : outside.push(h); }
    const n = await addLinks(found);
    if (n) pdfExpand();
    if (n) await save(n + ' fichier' + (n > 1 ? 's' : '') + ' ajouté' + (n > 1 ? 's' : '') + ' sans copie (laissé' + (n > 1 ? 's' : '') + ' dans leur dossier)');
    if (!outside.length) { if (!n && found.length) toast('Déjà dans la bibliothèque'); return; }
    impPending = outside;
    const many = outside.length > 1;
    $('#impT').textContent = many ? 'Où sont ces ' + outside.length + ' fichiers ?' : 'Où est ce fichier ?';
    $('#impMsg').textContent = (many ? 'Ces fichiers viennent' : 'Ce fichier vient') + ' d’un dossier que l’application ne connaît pas encore. Choisis la bonne option :';
    const sizes = await Promise.all(outside.map(h => h.getFile().then(f => f.size).catch(() => 0)));
    $('#impFiles').innerHTML = outside.map((h, i) => `<li><span title="${esc(h.name)}">${kindOf(h.name) === 'image' ? '🖼' : '🎬'} ${esc(h.name)}</span>${sizes[i] ? `<small>${fmtSize(sizes[i])}</small>` : ''}</li>`).join('');
    $('#impDlg').showModal();
  }
  let impPending = [];
  // « Sur ce PC » : on mémorise simplement chaque fichier, sans dossier à choisir et sans rien copier ni déplacer
  $('#impLink').onclick = async () => {
    const hs = impPending; impPending = []; $('#impDlg').close(); let n = 0;
    for (const h of hs) {
      const dup = state.library.find(l => isLink(l.file) && l.name === h.name.replace(/\.[^.]+$/, '') && l.handleName === h.name);
      if (dup) continue;
      const id = '@' + Math.random().toString(36).slice(2, 9);
      try { await kvSet('fh:' + id, h); } catch { toast('Impossible de mémoriser ' + h.name); continue; }
      const file = LINK + id + '/' + h.name + (isPdf(h.name) ? '#p1' : '');
      state.library.push({ id: file, type: kindOf(h.name), file, name: h.name.replace(/\.[^.]+$/, ''), handleName: h.name, addedAt: new Date().toISOString() }); n++;
    }
    await save(n ? `${n} fichier${n > 1 ? 's' : ''} ajouté${n > 1 ? 's' : ''} · laissé${n > 1 ? 's' : ''} à leur place, aucune copie` : 'Déjà dans la bibliothèque');
    pdfExpand();
  };
  $('#impCopy').onclick = async () => { const hs = impPending; impPending = []; $('#impDlg').close(); const files = []; for (const h of hs) { try { files.push(await h.getFile()); } catch {} } importFiles(files); };
  // Glisser-déposer : on récupère les « poignées » de fichiers pour pouvoir les laisser en place
  document.addEventListener('drop', e => {
    if (dragUid || !e.dataTransfer || $('#app').hidden || !e.dataTransfer.items || !e.dataTransfer.items[0] || !e.dataTransfer.items[0].getAsFileSystemHandle) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const ps = [...e.dataTransfer.items].filter(i => i.kind === 'file').map(i => i.getAsFileSystemHandle());
    drop.classList.remove('over'); if (view.type !== 'library') go({ type: 'library' });
    Promise.all(ps).then(importHandles);
  }, true);
  // Accès aux dossiers de ce PC : à redonner si le navigateur l'a oublié
  let srcNeed = [];
  async function srcPermBanner() {
    const l = await loadSrcDirs(), need = [];
    for (const d of l) { try { if ((await d.handle.queryPermission({ mode: 'read' })) !== 'granted') need.push(d); } catch {} }
    for (const x of state.library.filter(x => isLink(x.file) && linkParts(x.file).id[0] === '@')) { try { const h = await kvGet('fh:' + linkParts(x.file).id); if (h && (await h.queryPermission({ mode: 'read' })) !== 'granted') need.push({ name: x.name, handle: h }); } catch {} }
    srcNeed = need;
    if (!need.length || !state.library.some(x => isLink(x.file))) return;
    copyBox(`<b>Accès aux fichiers laissés sur ce PC</b><span class="cb-s">Le navigateur demande à nouveau l’autorisation de lire ${need.length > 3 ? need.length + ' fichiers ou dossiers' : need.map(d => '« ' + esc(d.name) + ' »').join(', ')}. Choisis « Autoriser à chaque visite » pour ne plus avoir à le refaire.</span><button class="btn primary" id="srcGrant" style="align-self:flex-start">Autoriser</button>`, '');
  }
  document.addEventListener('click', async e => {
    if (e.target.id !== 'srcGrant') return;
    for (const d of srcNeed) { try { await d.handle.requestPermission({ mode: 'read' }); } catch {} }
    posters.clear(); const cb = $('#copyBox'); cb.hidden = true; try { cb.hidePopover(); } catch {} render();
  });
  const drop = $('#drop');
  const isFileDrag = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  ['dragenter', 'dragover'].forEach(ev => document.addEventListener(ev, e => { if (dragUid || !isFileDrag(e)) return; e.preventDefault(); drop.classList.add('over'); }));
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

  // =================================================================
  //   EFFETS : atelier de retouche (non destructif)
  // =================================================================
  const FX = (() => {
    let src = null, ed = null, media = null, dur = 0, raf = 0, dirty = false;
    const root = () => $('#v-effects');
    const sl = (k, label, min, max, step, unit = '') => `<label class="sl"><span>${label}</span><input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}" aria-label="${label}"><output data-o="${k}"></output></label>`;
    const LOOKS = FILTER_NAMES.map(f => `<option value="${f}">${{ none: 'Aucun', sepia: 'Sépia', noir: 'Noir et blanc', vintage: 'Vintage', pop: 'Couleurs vives', dream: 'Rêveur', warm: 'Chaleureux', cool: 'Frais', dramatic: 'Dramatique', aquarelle: 'Aquarelle' }[f]}</option>`).join('');
    const PRESETS = [
      ['Lumineux', { brightness: 112, contrast: 104, saturation: 110 }], ['Gourmand', { saturation: 128, warmth: 25, contrast: 108 }],
      ['Doux', { contrast: 90, saturation: 92, brightness: 106, blur: 0.3 }], ['Cinéma', { contrast: 118, saturation: 88, warmth: -12, vignette: 45 }],
      ['Matin', { brightness: 108, warmth: 18, saturation: 105 }], ['Soirée', { brightness: 92, warmth: 30, vignette: 35, contrast: 110 }],
    ];
    function pickable() { return state.library.filter(l => l.type !== 'youtube' || true); }
    function render() {
      const lst = pickable();
      if (!src || !libItem(src.id)) src = libItem(view.fxId) || lst[0] || null;
      if (!src) { root().innerHTML = `<div class="head"><div><h1>Médias</h1><div class="subt">L’atelier de retouche de tes vidéos et photos.</div></div></div><div class="empty-note">Ta bibliothèque est vide : importe d’abord une vidéo ou une photo.</div>`; return; }
      ed = cleanEdits(src.edits || DEFAULT_EDITS); dirty = false;
      const isV = src.type !== 'image', isImg = src.type === 'image';
      root().innerHTML = `
        <div class="head"><div><h1>Médias</h1><div class="subt">Retouches non destructives : l’original n’est jamais modifié.</div></div>
          <div class="row"><button class="btn" id="fxReset">Tout réinitialiser</button>${src.edits ? '<button class="btn" id="fxUpdate">Mettre à jour cette version</button>' : ''}<button class="btn primary" id="fxSave">Enregistrer comme nouvelle version</button></div></div>
        <div class="strip" id="fxStrip">${lst.map(l => `<button class="card ${l.id === src.id ? 'sel' : ''}" data-fx="${esc(l.id)}"><div class="art" data-ref="${esc(l.id)}" data-nobadge="1"></div><span class="t" style="font-size:12px">${esc(l.name)}</span></button>`).join('')}</div>
        <div class="fx">
          <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
            <div class="stage" id="fxStage"></div>
            ${isV ? `<div class="row" style="gap:12px">
                <button class="btn" id="fxPlay" style="width:44px;padding:0;justify-content:center" aria-label="Lecture">▶</button>
                <span class="subt" style="margin:0;font-variant-numeric:tabular-nums" id="fxTime">0:00.0</span>
                <span style="flex:1"></span>
                <button class="btn" id="fxIn">✂ Début ici</button><button class="btn" id="fxOut">✂ Fin ici</button>
              </div>
              <div class="tl" id="fxTl"><div class="keep"></div><div class="h" data-h="in"></div><div class="h" data-h="out"></div><div class="ph"></div></div>
              <div class="subt" style="margin:0" id="fxTrimInfo"></div>` : ''}
            <div class="row"><span class="subt" style="margin:0">${esc(src.name)} · ${typeName(src.type)}${src.edits ? ' · version retouchée' : ''}</span></div>
          </div>
          <div class="tools">
            <details class="tool" open><summary>Couleur et lumière</summary><div class="in">
              <div class="chips">${PRESETS.map(([n], i) => `<button type="button" class="chip" data-preset-fx="${i}">${n}</button>`).join('')}</div>
              ${sl('brightness', 'Luminosité', 0, 200, 1, '%')}${sl('contrast', 'Contraste', 0, 200, 1, '%')}${sl('saturation', 'Saturation', 0, 300, 1, '%')}
              ${sl('warmth', 'Chaleur', -100, 100, 1)}${sl('hue', 'Teinte', -180, 180, 1, '°')}${sl('blur', 'Flou', 0, 20, 0.1)}${sl('vignette', 'Vignettage', 0, 100, 1)}
              <label class="field">Filtre prêt à l’emploi<select data-k="look">${LOOKS}</select></label>
            </div></details>
            <details class="tool"><summary>Cadrage</summary><div class="in">
              ${sl('zoom', 'Zoom', 100, 400, 1, '%')}${sl('panX', 'Horizontal', -50, 50, 1)}${sl('panY', 'Vertical', -50, 50, 1)}
              <label class="row" style="gap:8px;font-size:13px"><span class="switch"><input type="checkbox" data-k="flip" aria-label="Miroir"><span></span></span>Effet miroir</label>
            </div></details>
            ${isV ? `<details class="tool"><summary>Vitesse, son et fondus</summary><div class="in">
              <label class="field">Vitesse<select data-k="speed"><option value="0.25">× 0,25 (ralenti)</option><option value="0.5">× 0,5</option><option value="0.75">× 0,75</option><option value="1">Normale</option><option value="1.25">× 1,25</option><option value="1.5">× 1,5</option><option value="2">× 2 (accéléré)</option><option value="4">× 4</option></select></label>
              <label class="row" style="gap:8px;font-size:13px"><span class="switch"><input type="checkbox" data-k="mute" aria-label="Couper le son"><span></span></span>Couper le son</label>
              ${sl('fadeIn', 'Fondu entrée', 0, 10, 0.5, ' s')}${sl('fadeOut', 'Fondu sortie', 0, 10, 0.5, ' s')}
            </div></details>` : `<details class="tool"><summary>Fondus</summary><div class="in">${sl('fadeIn', 'Fondu entrée', 0, 10, 0.5, ' s')}${sl('fadeOut', 'Fondu sortie', 0, 10, 0.5, ' s')}</div></details>`}
            <details class="tool"><summary>Texte par-dessus</summary><div class="in">
              <label class="field">Texte<input data-t="content" placeholder="Ex. : Bûches de Noël · -20 %"></label>
              <div class="grid2">
                <label class="field">Position<select data-t="pos"><option value="top">En haut</option><option value="center">Au centre</option><option value="bottom">En bas</option></select></label>
                <label class="field">Police<select data-t="font"><option value="sans">Moderne</option><option value="serif">Élégante</option><option value="script">Manuscrite</option></select></label>
                <label class="field">Style<select data-t="style"><option value="shadow">Ombre douce</option><option value="band">Bandeau</option><option value="none">Simple</option></select></label>
                <label class="field">Couleur<input type="color" data-t="color" style="height:38px;padding:2px"></label>
              </div>
              ${sl('t.size', 'Taille', 2, 20, 0.5)}
              <button type="button" class="btn" id="fxAiText">✨ Proposer des textes avec l’IA</button>
              <div class="chips" id="fxAiTexts"></div>
            </div></details>
            <details class="tool"><summary>Filtres IA</summary><div class="in">
              ${isImg ? `<div class="subt" style="margin:0">Crée une nouvelle photo transformée par l’IA, à partir de la photo retouchée.</div>
                <div class="chips">${AI.STYLES.map(s => `<button type="button" class="chip" data-ai-style="${s.id}">${s.name}</button>`).join('')}</div>
                <label class="field">Ou décris l’effet voulu<input id="fxAiPrompt" placeholder="Ex. : ambiance chaleureuse de boulangerie au petit matin"></label>
                <button type="button" class="btn primary" id="fxAiGo">Appliquer l’effet IA</button>
                <div class="subt" id="fxAiStatus" style="margin:0"></div>`
              : `<div class="note">Les filtres IA s’appliquent aux <b>photos</b>. Transformer une vidéo image par image n’est pas faisable dans le navigateur. Pour une vidéo, utilise les réglages de couleur et les filtres prêts à l’emploi.</div>`}
            </div></details>
            ${isImg ? `<details class="tool"><summary>Animer en vidéo (IA)</summary><div class="in">
              <div class="subt" style="margin:0">Google transforme cette photo en courte vidéo animée (environ 8 s). La photo d’origine n’est pas modifiée : la vidéo est ajoutée à la bibliothèque.</div>
              <div class="chips">${AI.MOTIONS.map(m => `<button type="button" class="chip" data-motion="${m.id}">${m.name}</button>`).join('')}</div>
              <label class="field">Mouvement souhaité<textarea id="fxVidPrompt" rows="3" placeholder="Ex. : la vapeur monte doucement du café, la caméra reste fixe"></textarea></label>
              <div class="grid2"><label class="field">Définition<select id="fxVidRes"><option value="360p">360p (brouillon)</option><option value="720p" selected>720p</option><option value="1080p">1080p</option><option value="4k">4K</option></select></label>
                <label class="field">Format<select id="fxVidAsp"><option value="16:9">Paysage 16:9</option><option value="9:16">Portrait 9:16</option></select></label></div>
              <div class="subt" id="fxVidCost" style="margin:0"></div>
              <button type="button" class="btn primary" id="fxVidGo">🎬 Créer la vidéo</button>
              <div class="subt" id="fxVidStatus" style="margin:0"></div>
            </div></details>
            <details class="tool"><summary>Exporter</summary><div class="in"><div class="subt" style="margin:0">Crée un vrai fichier image avec les retouches (sans le texte ni le cadrage).</div><button type="button" class="btn" id="fxExport">Exporter en JPG dans la bibliothèque</button></div></details>` : `<details class="tool" open><summary>Enregistrer le passage comme nouvelle vidéo</summary><div class="in">
              <div class="subt" style="margin:0">Crée un vrai fichier, plus léger, avec le passage choisi et tes retouches (couleurs, cadrage, texte, fondus, vitesse). L’original n’est pas touché.</div>
              <label class="field">Format<select id="fxRecFmt">${Object.entries(REC_FORMATS).map(([k, f]) => `<option value="${k}" ${k === '1080' ? 'selected' : ''}>${f[0]}${k === '1080' ? ' (recommandé pour l’écran)' : ''}</option>`).join('')}</select></label>
              <div class="subt" id="fxRecInfo" style="margin:0"></div>
              <div class="row" style="gap:8px"><button type="button" class="btn primary" id="fxRec">Enregistrer le passage</button><button type="button" class="btn" id="fxRecStop" hidden>Annuler</button></div>
              <div class="cb-bar" id="fxRecBar" hidden><i style="width:0%"></i></div><div class="subt" id="fxRecSt" style="margin:0"></div>
            </div></details>`}
          </div>
        </div>`;
      fillAll($('#fxStrip'));
      bindValues(); buildStage(); vidCost(); recInfo();
    }
    function bindValues() {
      root().querySelectorAll('[data-k]').forEach(el => {
        const k = el.dataset.k, v = k === 't.size' ? ed.text.size : ed[k];
        if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
      });
      root().querySelectorAll('[data-t]').forEach(el => { el.value = ed.text[el.dataset.t]; });
      outputs();
    }
    function outputs() {
      root().querySelectorAll('[data-o]').forEach(o => {
        const k = o.dataset.o, v = k === 't.size' ? ed.text.size : ed[k];
        o.textContent = ['brightness', 'contrast', 'saturation', 'zoom'].includes(k) ? v + '%' : k === 'hue' ? v + '°' : ['fadeIn', 'fadeOut'].includes(k) ? v + ' s' : v;
      });
    }
    async function buildStage() {
      cancelAnimationFrame(raf);
      const st = $('#fxStage'); st.innerHTML = ''; st.style.containerType = 'inline-size';
      const wrap = document.createElement('div'); wrap.className = 'wrap'; st.appendChild(wrap);
      if (src.type === 'youtube') { const i = document.createElement('img'); i.src = ytThumb(src.youtubeId).replace('hqdefault', 'maxresdefault'); i.onerror = () => { i.src = ytThumb(src.youtubeId); }; i.className = 'img'; i.style.objectFit = 'cover'; media = i; wrap.appendChild(i); dur = 0; }
      else {
        const url = await thumbUrl(src.file);
        if (src.type === 'video') {
          const v = document.createElement('video'); v.src = url; v.muted = true; v.playsInline = true; v.preload = 'auto'; media = v; wrap.appendChild(v);
          v.addEventListener('loadedmetadata', () => { dur = v.duration || 0; if (ed.trimStart) v.currentTime = ed.trimStart; drawTimeline(); });
          v.addEventListener('timeupdate', () => { const end = ed.trimEnd || dur; if (!v.paused && end && v.currentTime >= end) { v.currentTime = ed.trimStart || 0; } });
          const tick = () => { drawTimeline(); raf = requestAnimationFrame(tick); }; raf = requestAnimationFrame(tick);
        } else { const d = document.createElement('div'); d.className = 'img'; d.style.backgroundImage = `url("${url}")`; media = d; wrap.appendChild(d); }
      }
      apply();
    }
    function apply() {
      const st = $('#fxStage'); if (!st || !media) return;
      media.style.filter = editsFilter(ed, true, st.clientHeight / 1080);
      st.querySelector('.wrap').style.transform = editsTransform(ed);
      if (media.tagName === 'VIDEO') { media.playbackRate = ed.speed; }
      st.querySelectorAll('.ov').forEach(o => o.remove());
      editOverlays(ed, 'cqw').forEach(o => { o.classList.add('ov'); st.appendChild(o); });
      outputs();
    }
    function drawTimeline() {
      const tl = $('#fxTl'); if (!tl || !dur) return;
      const a = (ed.trimStart / dur) * 100, b = ((ed.trimEnd || dur) / dur) * 100;
      tl.querySelector('.keep').style.cssText = `left:${a}%;width:${Math.max(0, b - a)}%`;
      tl.querySelector('[data-h=in]').style.left = a + '%'; tl.querySelector('[data-h=out]').style.left = b + '%';
      tl.querySelector('.ph').style.left = (media.currentTime / dur * 100) + '%';
      $('#fxTime').textContent = fmtTimeFine(media.currentTime) + ' / ' + fmtTimeFine(dur);
      const kept = (ed.trimEnd || dur) - ed.trimStart; recInfo();
      $('#fxTrimInfo').textContent = `Gardé : de ${fmtTimeFine(ed.trimStart)} à ${fmtTimeFine(ed.trimEnd || dur)} · durée ${fmtTimeFine(kept / (ed.speed || 1))}${ed.trimStart || ed.trimEnd ? '' : ' (vidéo entière)'}`;
      const pb = $('#fxPlay'); if (pb) pb.textContent = media.paused ? '▶' : '❚❚';
    }
    function change() { dirty = true; apply(); }
    // Événements de l'atelier
    root().addEventListener('input', e => {
      const el = e.target;
      if (el.dataset.k) { const k = el.dataset.k; const v = el.type === 'checkbox' ? el.checked : (k === 'look' ? el.value : +el.value); if (k === 't.size') ed.text.size = v; else ed[k] = v; change(); }
      else if (el.dataset.t) { ed.text[el.dataset.t] = el.value; change(); }
    });
    root().addEventListener('change', e => { if (e.target.dataset.k === 'speed' || e.target.dataset.k === 'look') { ed[e.target.dataset.k] = e.target.dataset.k === 'speed' ? +e.target.value : e.target.value; change(); } });
    root().addEventListener('click', async e => {
      const t = e.target;
      const pick = t.closest('[data-fx]'); if (pick) { if (dirty && !confirm('Abandonner les retouches non enregistrées ?')) return; src = libItem(pick.dataset.fx); view.fxId = src.id; return render(); }
      const pr = t.closest('[data-preset-fx]'); if (pr) { Object.assign(ed, { brightness: 100, contrast: 100, saturation: 100, warmth: 0, blur: 0, vignette: 0 }, PRESETS[+pr.dataset.presetFx][1]); bindValues(); return change(); }
      if (t.id === 'fxReset') { ed = cleanEdits(DEFAULT_EDITS); bindValues(); return change(); }
      if (t.id === 'fxPlay' && media && media.tagName === 'VIDEO') { if (media.paused) { if (media.currentTime < ed.trimStart || (ed.trimEnd && media.currentTime >= ed.trimEnd)) media.currentTime = ed.trimStart; media.play(); } else media.pause(); return; }
      if (t.id === 'fxIn' && media) { ed.trimStart = Math.min(media.currentTime, (ed.trimEnd || dur) - 0.5); return change(); }
      if (t.id === 'fxOut' && media) { ed.trimEnd = Math.max(media.currentTime, ed.trimStart + 0.5); if (dur && ed.trimEnd >= dur - 0.05) ed.trimEnd = 0; return change(); }
      if (t.id === 'fxSave') return saveVersion(false);
      if (t.id === 'fxUpdate') return saveVersion(true);
      if (t.id === 'fxAiText') return aiText();
      const tx = t.closest('[data-ai-text]'); if (tx) { ed.text.content = tx.dataset.aiText; bindValues(); return change(); }
      const st = t.closest('[data-ai-style]'); if (st) return aiPhoto(AI.STYLES.find(s => s.id === st.dataset.aiStyle).prompt, st.textContent);
      if (t.id === 'fxAiGo') { const p = $('#fxAiPrompt').value.trim(); if (!p) return toast('Décris l’effet voulu ou choisis un style'); return aiPhoto(p + '. Keep the same subject and composition.', 'IA'); }
      if (t.id === 'fxExport') return exportPhoto();
      const mo = t.closest('[data-motion]'); if (mo) { $('#fxVidPrompt').value = AI.MOTIONS.find(m => m.id === mo.dataset.motion).prompt; return; }
      if (t.id === 'fxVidGo') return aiVideo();
      if (t.id === 'fxRec') return recPassage();
      if (t.id === 'fxRecStop') { if (recAbort) recAbort.abort(); return; }
    });
    // Poignées de coupe sur la frise
    root().addEventListener('pointerdown', e => {
      const tl = e.target.closest('#fxTl'); if (!tl || !dur) return;
      const h = e.target.closest('[data-h]');
      const at = ev => { const r = tl.getBoundingClientRect(); return Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) * dur; };
      if (!h) { media.currentTime = at(e); return; }
      tl.setPointerCapture(e.pointerId);
      const move = ev => { const s = at(ev); if (h.dataset.h === 'in') ed.trimStart = Math.min(s, (ed.trimEnd || dur) - 0.5); else { ed.trimEnd = Math.max(s, ed.trimStart + 0.5); if (ed.trimEnd >= dur - 0.05) ed.trimEnd = 0; } media.currentTime = h.dataset.h === 'in' ? ed.trimStart : (ed.trimEnd || dur) - 0.05; dirty = true; drawTimeline(); };
      const up = () => { tl.removeEventListener('pointermove', move); tl.removeEventListener('pointerup', up); };
      tl.addEventListener('pointermove', move); tl.addEventListener('pointerup', up);
    });
    const isDefault = e => JSON.stringify(cleanEdits(e)) === JSON.stringify(cleanEdits(DEFAULT_EDITS));
    async function saveVersion(update) {
      if (isDefault(ed)) return toast('Aucune retouche à enregistrer');
      if (update && src.edits) { src.edits = cleanEdits(ed); dirty = false; await save('Version mise à jour · appliquée au prochain passage'); return; }
      const base = src.base ? libItem(src.base) || src : src;
      const n = state.library.filter(x => x.base === base.id).length + 1;
      const v = { id: 'v:' + uid(), type: base.type, file: base.file, youtubeId: base.youtubeId, name: (base.name + ' (retouche ' + n + ')').slice(0, 120), addedAt: new Date().toISOString(), base: base.id, edits: cleanEdits(ed) };
      state.library.splice(state.library.indexOf(base) + n, 0, v);
      src = v; view.fxId = v.id; dirty = false;
      await save('Nouvelle version enregistrée dans la bibliothèque');
    }
    async function aiText() {
      const box = $('#fxAiTexts'); box.innerHTML = '<span class="subt" style="margin:0">L’IA réfléchit…</span>';
      try { const list = await AI.writeText(src.name, state.settings.storeName); box.innerHTML = list.map(t => `<button type="button" class="chip" data-ai-text="${esc(t)}">${esc(t)}</button>`).join(''); }
      catch (e) { box.innerHTML = ''; toast(e.message); }
    }
    async function flatten(type = 'image/png', q) {
      const f = await libFile(src.file); const bmp = await createImageBitmap(f);
      const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
      const x = c.getContext('2d'); x.filter = editsFilter(ed, true, bmp.height / 1080) || 'none'; x.drawImage(bmp, 0, 0);
      return new Promise(r => c.toBlob(r, type, q));
    }
    async function addFile(blob, name) {
      const nm = await uniqueName(name); const w = await (await lib.getFileHandle(nm, { create: true })).createWritable(); await w.write(blob); await w.close();
      await syncLibrary(); const it = state.library.find(l => l.file === nm); return it;
    }
    async function aiPhoto(prompt, label) {
      const prov = 'openai', st = $('#fxAiStatus');
      if (!AI.ready(prov)) return toast('Ajoute d’abord ta clé ' + AI.PROVIDERS[prov].name + ' dans Paramètres › Intelligence artificielle');
      st.textContent = 'Envoi de la photo à ' + AI.PROVIDERS[prov].name + '… (environ 20 à 60 s)';
      try {
        const img = new File([await flatten()], 'photo.png', { type: 'image/png' });
        const out = await AI.stylize(prov, img, prompt);
        const it = await addFile(out, `${src.name.replace(/[\\/:*?"<>|]/g, '-')} (IA ${label.replace(/[^\p{L}\p{N} ]/gu, '').trim()}).png`);
        st.textContent = 'Nouvelle photo ajoutée à la bibliothèque.';
        if (it) { src = it; view.fxId = it.id; render(); }
      } catch (e) { st.textContent = 'Échec : ' + e.message; }
    }
    const vidCost = () => { const el = $('#fxVidCost'); if (!el) return; const r = AI.VIDEO_RATE[$('#fxVidRes').value] || 0.1; el.textContent = `Coût estimé : environ ${(r * 8).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $ (${r.toLocaleString('fr-FR')} $ par seconde). Compte 1 à 3 minutes.`; };
    root().addEventListener('change', e => { if (e.target.id === 'fxVidRes') vidCost(); });
    let vidBusy = false, recAbort = null;
    function recInfo() {
      const el = $('#fxRecInfo'); if (!el || !src || src.type !== 'video') return;
      const d = Math.max(0, ((ed.trimEnd || dur || 0) - ed.trimStart) / (ed.speed || 1)), mime = recMime(+($('#fxRecFmt') || {}).value || 1080);
      el.innerHTML = `Passage de <b>${fmtTime(d)}</b> · l’enregistrement se fait en temps réel (environ ${fmtTime(d)}) · fichier ${mime.includes('mp4') ? 'MP4' : 'WebM'}. Garde cette fenêtre au premier plan pendant l’enregistrement.`;
    }
    root().addEventListener('change', e => { if (e.target.id === 'fxRecFmt') recInfo(); });
    async function recPassage() {
      if (recAbort) return;
      const fmt = REC_FORMATS[$('#fxRecFmt').value] || REC_FORMATS['1080'], st = $('#fxRecSt'), bar = $('#fxRecBar');
      recAbort = new AbortController(); $('#fxRec').disabled = true; $('#fxRecStop').hidden = false; bar.hidden = false;
      try {
        const file = await libFile(src.file);
        const out = await renderVideo(file, { edits: ed, height: fmt[1], bitrate: fmt[2], signal: recAbort.signal, onProgress: p => { const b = $('#fxRecBar'); if (b) b.firstElementChild.style.width = Math.round(p * 100) + '%'; const s2 = $('#fxRecSt'); if (s2) s2.textContent = 'Enregistrement… ' + Math.round(p * 100) + ' %'; } });
        const name = `${src.name.replace(/[\\/:*?"<>|]/g, '-')} (extrait ${fmt[1] === 2160 ? '4K' : fmt[1] + 'p'}).${out.ext}`;
        const it = await addFile(out.blob, name);
        const msg = `Nouvelle vidéo ajoutée à la bibliothèque : ${name} (${fmtSize(out.blob.size)}).`;
        toast(msg); const s2 = $('#fxRecSt'); if (s2) s2.textContent = msg;
        if (it && view.type === 'effects') { src = it; view.fxId = it.id; render(); }
      } catch (er) { const s2 = $('#fxRecSt'); if (s2) s2.textContent = '⚠ ' + er.message; }
      finally { recAbort = null; const b = $('#fxRec'); if (b) b.disabled = false; const s3 = $('#fxRecStop'); if (s3) s3.hidden = true; }
    }
    async function aiVideo() {
      const st = $('#fxVidStatus');
      if (!AI.ready('google')) return toast('Ajoute d’abord ta clé Google (Gemini) dans Paramètres › Intelligence artificielle');
      if (vidBusy) return toast('Une vidéo est déjà en cours de création');
      const prompt = $('#fxVidPrompt').value.trim(); if (!prompt) return toast('Choisis un mouvement ou décris-le');
      const res = $('#fxVidRes').value, asp = $('#fxVidAsp').value, name = src.name;
      vidBusy = true; $('#fxVidGo').disabled = true;
      try {
        const photo = new File([await flatten('image/jpeg', 0.92)], 'photo.jpg', { type: 'image/jpeg' });
        const out = await AI.animate(photo, prompt + ' Keep the product exactly as in the photo. No text, no logos.', { resolution: res, aspect: asp }, m => { const s2 = $('#fxVidStatus'); if (s2) s2.textContent = m; });
        const it = await addFile(out.blob, `${name.replace(/[\\/:*?"<>|]/g, '-')} (animée ${res}).mp4`);
        const msg = `Vidéo ajoutée à la bibliothèque (${Math.round(out.seconds || 0)} s · environ ${out.cost.toFixed(2).replace('.', ',')} $).`;
        toast(msg); const s2 = $('#fxVidStatus'); if (s2) s2.textContent = msg;
        if (it && view.type === 'effects') { src = it; view.fxId = it.id; render(); }
      } catch (e) { const s2 = $('#fxVidStatus'); if (s2) s2.textContent = 'Échec : ' + e.message; else toast('Animation : ' + e.message); }
      finally { vidBusy = false; const b = $('#fxVidGo'); if (b) b.disabled = false; }
    }
    async function exportPhoto() {
      try { const it = await addFile(await flatten('image/jpeg', 0.92), `${src.name.replace(/[\\/:*?"<>|]/g, '-')} (retouchée).jpg`); toast('Photo exportée dans la bibliothèque'); if (it) { src = it; view.fxId = it.id; render(); } }
      catch (e) { toast('Export impossible : ' + e.message); }
    }
    return { render, leave() { cancelAnimationFrame(raf); if (media && media.pause) media.pause(); } };
  })();

  // ---------- Filigranes (plusieurs logos / QR codes, rythme d'apparition, cadres et effets) ----------
  const ovl = () => state.settings.overlays || (state.settings.overlays = []);
  let ovSel = null, ovSpeed = 1, ovT0 = Date.now(), ovClock0 = Date.now(), ovTimer = null, ovSaveT = null, ovBg = lsGet('odm-ov-bg') || '', ovQr = null;
  const ovNow = () => ovClock0 + (Date.now() - ovT0) * ovSpeed;
  function ovSyncWm() { const l = ovl(), f = l.find(o => o.enabled && o.file) || l[0]; state.settings.watermark = f ? { enabled: l.some(o => o.enabled && o.file), file: f.file, position: /^(top|bottom)-(left|right)$/.test(f.position) || f.position === 'center' ? f.position : 'bottom-right', opacity: f.opacity, size: f.size, margin: f.margin } : { ...DEFAULT_SETTINGS.watermark, enabled: false }; }
  function ovCommit(msg) { ovSyncWm(); clearTimeout(ovSaveT); ovSaveT = setTimeout(() => { flushConfig().then(() => { if (msg) toast(msg); Cache.run(); }).catch(e => toast('Enregistrement impossible : ' + e.message)); }, 350); }
  // Dessine les filigranes visibles à l'instant « now » dans un aperçu (unités en %)
  async function ovPaint(box, now, only) {
    box.querySelectorAll('.ovp').forEach(x => x.remove());
    const l = ovl();
    for (const o of l) {
      if (!o.file || (only && o.id !== only)) continue;
      const u = await thumbUrl(o.file); if (!u) continue;
      const d = document.createElement('div'); d.className = 'ovp'; d.dataset.ovp = o.id; d.innerHTML = `<img src="${u}" alt="">`;
      box.appendChild(d); ovStyle(d, d.firstElementChild, o, '%'); d.style.zIndex = 5; ovShow(d, o, only ? true : ovVisible(o, l, now));
    }
  }
  function ovTickPreview() {
    const box = $('#ovPrev'); if (!box || view.type !== 'watermark') { clearInterval(ovTimer); ovTimer = null; return; }
    const l = ovl(), now = ovNow();
    box.querySelectorAll('.ovp').forEach(d => { const o = l.find(x => x.id === d.dataset.ovp); if (o) ovShow(d, o, ovVisible(o, l, now)); });
    const T = ovSpan(), cur = $('#ovCursor'); if (cur) cur.style.left = ((now / 1000) % T / T * 100) + '%';
    const clk = $('#ovClock'); if (clk) clk.textContent = Math.floor((now / 1000) % T) + ' s';
  }
  // Durée de la frise : assez longue pour voir un cycle complet
  function ovSpan() {
    const l = ovl().filter(o => o.enabled && o.file); let T = 60;
    l.forEach(o => { if (o.show === 'part') T = Math.max(T, o.cycle); });
    const groups = {}; l.filter(o => o.show === 'rotate').forEach(o => { groups[o.group] = (groups[o.group] || 0) + o.dur; });
    Object.values(groups).forEach(t => { T = Math.max(T, t * 2); });
    return Math.min(T, 600);
  }
  function ovTimeline() {
    const l = ovl().filter(o => o.file), T = ovSpan(), N = 240;
    const rows = l.map(o => {
      let segs = '', start = -1;
      for (let i = 0; i <= N; i++) {
        const on = i < N && ovVisible(o, ovl(), (i * T / N) * 1000);
        if (on && start < 0) start = i; if (!on && start >= 0) { segs += `<i style="left:${start / N * 100}%;width:${(i - start) / N * 100}%"></i>`; start = -1; }
      }
      return `<div class="ovtl-n">${esc(o.name)}</div><div class="ovtl-r ${o.enabled ? '' : 'off'}">${segs}</div>`;
    }).join('');
    return `<div class="ovtl"><div></div><div class="ovtl-h"><span>0 s</span><span>${Math.round(T / 2)} s</span><span>${T} s</span><b id="ovCursor"></b></div>${rows}</div>`;
  }
  async function fillWatermark() {
    const l = ovl(), qrTab = view.ovk === 'qr', isQr = x => (x.file || '').startsWith('_qr-');
    const vis = l.map((x, i) => i).filter(i => isQr(l[i]) === qrTab);
    if (ovSel && !vis.some(i => l[i].id === ovSel)) ovSel = null;
    if (!qrTab) ovQr = null;
    const o = ovSel && l.find(x => x.id === ovSel);
    const bgs = state.library.filter(x => x.type === 'image' && !x.base).slice(0, 40);
    $('#ovBody').innerHTML = `
      <div class="ovtop">
        <div class="preview ovprev" id="ovPrev"><div class="ph" id="ovPh" style="background:linear-gradient(135deg,#3a2414,#8a5a32 55%,#d9b98e)"></div><span class="ovclock" id="ovClock"></span></div>
        <div class="ovside">
          <div class="row" style="gap:8px;flex-wrap:wrap">${qrTab ? '<button class="btn primary" id="ovQrBtn">＋ Créer un QR code</button>' : '<label class="btn primary">＋ Importer une image<input type="file" id="ovFile" accept="image/*" hidden></label>'}</div>
          <label class="field">Fond de l’aperçu<select id="ovBgSel"><option value="">Dégradé</option>${bgs.map(b => `<option value="${esc(b.id)}" ${ovBg === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
          <div class="seg" id="ovSpeed">${[[1, 'Temps réel'], [5, '× 5'], [20, '× 20']].map(([v, n]) => `<button data-spd="${v}" class="${ovSpeed === v ? 'on' : ''}">${n}</button>`).join('')}</div>
          <div class="subt" style="margin:0">Ce que tu vois ici est exactement ce qui s’affiche sur les écrans, au même moment (toutes les horloges sont synchronisées). Accélère pour voir les alternances.</div>
        </div>
      </div>
      ${l.length ? ovTimeline() : ''}
      <div id="ovQrBox"></div>
      <div class="ovlist">${vis.map((i, k) => { const x = l[i]; return `<div class="ovcard ${x.id === ovSel ? 'sel' : ''}" data-ovsel="${esc(x.id)}"><div class="ovth" data-ovth="${esc(x.file)}"></div>
          <div class="ovtx"><b>${esc(x.name)}</b><small>${esc(OV_POS[x.position])} · ${esc(ovDescribe(x, l))}</small></div>
          <span class="switch" title="Afficher"><input type="checkbox" data-oven="${esc(x.id)}" ${x.enabled ? 'checked' : ''} aria-label="Afficher ${esc(x.name)}"><span></span></span>
          <button class="iconbtn" data-ovup="${i}:${vis[k - 1]}" ${k ? '' : 'disabled'} aria-label="Monter">▲</button><button class="iconbtn" data-ovdn="${i}:${vis[k + 1]}" ${k < vis.length - 1 ? '' : 'disabled'} aria-label="Descendre">▼</button>
          <button class="btn" data-ovdup="${esc(x.id)}">Dupliquer</button><button class="btn danger" data-ovdel="${esc(x.id)}">Supprimer</button></div>`; }).join('') || `<div class="empty-note" style="padding:30px">${qrTab ? 'Aucun QR code. Crée un QR code Facebook, Instagram ou vers ton site.' : 'Aucun filigrane. Importe ton logo ou une image.'}</div>`}</div>
      ${o ? ovEditor(o) : (vis.length ? `<div class="subt">Clique sur ${qrTab ? 'un QR code' : 'un filigrane'} pour le régler.</div>` : '')}`;
    for (const el of $('#ovBody').querySelectorAll('[data-ovth]')) { const u = await thumbUrl(el.dataset.ovth); if (u) el.style.backgroundImage = `url("${u}")`; }
    if (ovBg) { const b = libItem(ovBg); if (b) { const u = await thumbUrl(b.file); if (u) $('#ovPh').style.background = `center/cover url("${u}")`; } }
    await ovPaint($('#ovPrev'), ovNow());
    if (ovQr) ovQrPanel();
    if (!ovTimer) ovTimer = setInterval(ovTickPreview, 250);
    ovTickPreview();
  }
  const sl2 = (k, label, min, max, step, val, unit = '') => `<label class="ovsl"><span>${label}<b data-ovv="${k}">${k === 'opacity' || k === 'bgOp' ? Math.round(val * 100) + ' %' : val + unit}</b></span><input type="range" data-ov="${k}" min="${min}" max="${max}" step="${step}" value="${val}" data-unit="${unit}"></label>`;
  function ovEditor(o) {
    const groups = [...new Set(ovl().filter(x => x.show === 'rotate').map(x => x.group).concat(['A', 'B', 'C']))];
    return `<div class="oved">
      <div class="step"><b>Image</b>
        <label class="field">Nom<input data-ov="name" value="${esc(o.name)}"></label>
        <label class="btn" style="align-self:flex-start">Remplacer l’image…<input type="file" id="ovReplace" accept="image/*" hidden></label></div>
      <div class="step"><b>Position et taille</b>
        <div class="ovpos">${Object.entries(OV_POS).map(([k, n]) => `<button data-ovpos="${k}" class="${o.position === k ? 'on' : ''}" title="${n}" aria-label="${n}"><i></i></button>`).join('')}</div>
        ${sl2('size', 'Taille', 3, 60, 1, o.size, ' % de la largeur')}${sl2('margin', 'Marge', 0, 20, 0.5, o.margin, ' %')}${sl2('opacity', 'Opacité', 0.05, 1, 0.05, o.opacity)}</div>
      <div class="step"><b>Apparition</b>
        <div class="seg" id="ovShow">${[['always', 'Toujours'], ['part', 'Une partie du temps'], ['rotate', 'En alternance']].map(([k, n]) => `<button data-ovshow="${k}" class="${o.show === k ? 'on' : ''}">${n}</button>`).join('')}</div>
        ${o.show === 'part' ? sl2('pct', 'Visible', 5, 100, 5, o.pct, ' % du temps') + sl2('cycle', 'Sur un cycle de', 10, 600, 5, o.cycle, ' s') : ''}
        ${o.show === 'rotate' ? `<label class="field">Groupe d’alternance<select data-ov="group">${groups.map(g => `<option ${o.group === g ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></label>${sl2('dur', 'Durée d’affichage', 2, 120, 1, o.dur, ' s')}
          <div class="subt" style="margin:0">Les filigranes du même groupe se succèdent, l’un après l’autre (par exemple QR Facebook puis QR Instagram). Place-les au même endroit.</div>` : ''}
        <label class="field">Animation<select data-ov="anim">${[['fade', 'Fondu'], ['slide', 'Glissement'], ['zoom', 'Zoom'], ['none', 'Aucune']].map(([k, n]) => `<option value="${k}" ${o.anim === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
      <div class="step"><b>Cadre</b>
        <div class="seg" id="ovFrame">${[['none', 'Aucun'], ['round', 'Coins arrondis'], ['circle', 'Rond'], ['card', 'Carte'], ['outline', 'Contour']].map(([k, n]) => `<button data-ovframe="${k}" class="${o.frame === k ? 'on' : ''}">${n}</button>`).join('')}</div>
        ${['round', 'card', 'outline'].includes(o.frame) ? sl2('radius', 'Arrondi', 0, 50, 1, o.radius, ' %') : ''}
        ${o.frame === 'card' ? sl2('pad', 'Marge intérieure', 0, 25, 1, o.pad, ' %') + `<div class="row" style="gap:12px;align-items:center"><label class="subt" style="margin:0">Fond <input type="color" data-ov="bg" value="${o.bg}"></label></div>` + sl2('bgOp', 'Opacité du fond', 0, 1, 0.05, o.bgOp) : ''}
        ${o.frame !== 'none' ? sl2('bw', 'Bordure', 0, 20, 1, o.bw) + `<label class="subt" style="margin:0">Couleur de la bordure <input type="color" data-ov="color" value="${o.color}"></label>` : ''}
        <label class="subt" style="margin:0;display:flex;gap:8px;align-items:center"><input type="checkbox" data-ovchk="shadow" ${o.shadow ? 'checked' : ''}> Ombre portée</label></div>
      <div class="step"><b>Effets</b>
        ${sl2('bright', 'Luminosité', 20, 200, 5, o.bright, ' %')}${sl2('contrast', 'Contraste', 20, 200, 5, o.contrast, ' %')}${sl2('sat', 'Saturation', 0, 200, 5, o.sat, ' %')}
        <label class="subt" style="margin:0;display:flex;gap:8px;align-items:center"><input type="checkbox" data-ovchk="gray" ${o.gray ? 'checked' : ''}> Noir et blanc</label></div>
    </div>`;
  }
  const ovCur = () => ovl().find(o => o.id === ovSel);
  async function ovUpdate(re) { const o = ovCur(); if (!o) return; Object.assign(o, cleanOverlay(o)); ovCommit(); if (re) return fillWatermark(); await ovPaint($('#ovPrev'), ovNow()); const tl = $('.ovtl'); if (tl) tl.outerHTML = ovTimeline(); const c = $('#ovBody').querySelector(`[data-ovsel="${o.id}"] small`); if (c) c.textContent = OV_POS[o.position] + ' · ' + ovDescribe(o, ovl()); }
  $('#ovBody').addEventListener('input', e => {
    const k = e.target.dataset.ov; if (!k) return; const o = ovCur(); if (!o) return;
    o[k] = e.target.type === 'range' ? +e.target.value : e.target.value;
    const v = $('#ovBody').querySelector(`[data-ovv="${k}"]`); if (v) v.textContent = (k === 'opacity' || k === 'bgOp' ? Math.round(o[k] * 100) + ' %' : o[k] + (e.target.dataset.unit || ''));
    ovUpdate(false);
  });
  $('#ovBody').addEventListener('change', async e => {
    const t = e.target;
    if (t.dataset.ov === 'name') { const c = $('#ovBody').querySelector(`[data-ovsel="${ovSel}"] b`); if (c) c.textContent = t.value; }
    if (t.dataset.oven) { const o = ovl().find(x => x.id === t.dataset.oven); if (o) { o.enabled = t.checked; ovCommit(); fillWatermark(); } return; }
    if (t.dataset.ovchk) { const o = ovCur(); o[t.dataset.ovchk] = t.checked; return ovUpdate(false); }
    if (t.id === 'ovBgSel') { ovBg = t.value; lsSet('odm-ov-bg', ovBg || null); return fillWatermark(); }
    if (t.id === 'ovFile' || t.id === 'ovReplace') {
      const f = t.files[0]; t.value = ''; if (!f) return;
      if (kindOf(f.name) !== 'image') return toast('Choisis une image (PNG transparent conseillé)');
      const name = '_filigrane-' + Date.now().toString(36) + '.' + ext(f.name);
      try { await copyIn(f, name); } catch { return toast('Copie de l’image impossible'); }
      if (t.id === 'ovReplace') { const o = ovCur(); o.file = name; }
      else { const o = cleanOverlay({ name: f.name.replace(/\.[^.]+$/, '').slice(0, 40), file: name }); ovl().push(o); ovSel = o.id; }
      ovCommit('Filigrane enregistré'); fillWatermark();
    }
  });
  $('#ovBody').addEventListener('click', async e => {
    const t = e.target.closest('button, [data-ovsel]'); if (!t) return; const d = t.dataset, l = ovl();
    if (d.spd) { ovClock0 = ovNow(); ovT0 = Date.now(); ovSpeed = +d.spd; $('#ovSpeed').querySelectorAll('button').forEach(b => b.classList.toggle('on', b === t)); return; }
    if (d.ovpos) { ovCur().position = d.ovpos; $('#ovBody').querySelectorAll('[data-ovpos]').forEach(b => b.classList.toggle('on', b === t)); return ovUpdate(false); }
    if (d.ovshow) { ovCur().show = d.ovshow; return ovUpdate(true); }
    if (d.ovframe) { ovCur().frame = d.ovframe; return ovUpdate(true); }
    if (d.ovup || d.ovdn) { const [i, j] = (d.ovup || d.ovdn).split(':').map(Number); if (!Number.isInteger(j) || !l[j]) return; [l[i], l[j]] = [l[j], l[i]]; ovCommit(); return fillWatermark(); }
    if (d.ovdup) { const o = l.find(x => x.id === d.ovdup); const c = cleanOverlay({ ...o, id: '', name: o.name + ' (copie)' }); l.splice(l.indexOf(o) + 1, 0, c); ovSel = c.id; ovCommit('Filigrane dupliqué'); return fillWatermark(); }
    if (d.ovdel) { const o = l.find(x => x.id === d.ovdel); if (!confirm('Supprimer le filigrane « ' + o.name + ' » ?')) return; state.settings.overlays = l.filter(x => x !== o); if (o.file && !state.settings.overlays.some(x => x.file === o.file)) { try { await lib.removeEntry(o.file); } catch {} } ovCommit('Filigrane supprimé'); return fillWatermark(); }
    if (d.ovsel && !e.target.closest('.switch')) { ovSel = ovSel === d.ovsel ? null : d.ovsel; return fillWatermark(); }
    if (t.id === 'ovQrBtn') { ovQr = ovQr ? null : { kind: 'instagram', url: '', caption: 'Suivez-nous sur Instagram', color: '#111111', icon: true }; return ovQr ? ovQrPanel() : ($('#ovQrBox').innerHTML = ''); }
  });

  // ---- QR codes (Facebook, Instagram, site, avis Google…)
  const QR_KINDS = { facebook: ['Facebook', 'https://www.facebook.com/', 'Retrouvez-nous sur Facebook', '#1877F2'], instagram: ['Instagram', 'https://www.instagram.com/', 'Suivez-nous sur Instagram', '#DD2A7B'], site: ['Site web', 'https://', 'Commandez sur notre site', '#111111'], avis: ['Avis Google', 'https://g.page/r/', 'Laissez-nous un avis ⭐', '#4285F4'], autre: ['Autre lien', 'https://', '', '#111111'] };
  function ovQrPanel() {
    const q = ovQr;
    $('#ovQrBox').innerHTML = `<div class="step ovqr"><b>Créer un QR code</b>
      <div class="seg" id="qrKind">${Object.entries(QR_KINDS).map(([k, v]) => `<button data-qrk="${k}" class="${q.kind === k ? 'on' : ''}">${v[0]}</button>`).join('')}</div>
      <div class="ovqr-g"><div class="col" style="display:flex;flex-direction:column;gap:10px">
        <label class="field">Adresse (lien)<input id="qrUrl" value="${esc(q.url || QR_KINDS[q.kind][1])}" placeholder="https://www.instagram.com/odelices"></label>
        <label class="field">Texte sous le QR code<input id="qrCap" value="${esc(q.caption)}" maxlength="40"></label>
        <div class="row" style="gap:14px;align-items:center;flex-wrap:wrap"><label class="subt" style="margin:0">Couleur <input type="color" id="qrCol" value="${q.color}"></label>
          <label class="subt" style="margin:0;display:flex;gap:6px;align-items:center"><input type="checkbox" id="qrIcon" ${q.icon ? 'checked' : ''}> Icône au centre</label></div>
        <div class="row" style="gap:8px"><button class="btn primary" id="qrAdd">Ajouter comme filigrane</button><button class="btn" id="qrClose">Fermer</button></div>
        <div class="subt" id="qrSt" style="margin:0">Teste-le avec l’appareil photo de ton téléphone avant de l’afficher.</div></div>
        <canvas id="qrCanvas" width="600" height="700"></canvas></div></div>`;
    qrDraw();
  }
  async function qrDraw() {
    const cv = $('#qrCanvas'); if (!cv) return; const q = ovQr, url = ($('#qrUrl').value || '').trim();
    if (!window.ODMQR) { try { await loadScript('qrlib.js'); } catch { $('#qrSt').textContent = '⚠ Le générateur de QR code n’a pas pu être chargé.'; return false; } }
    const qr = ODMQR(url || ' ', q.icon ? 'H' : 'M');
    const n = qr.count, cap = ($('#qrCap').value || '').trim(), S = 600, pad = 44, H = cap ? 700 : 600; cv.height = H;
    const x = cv.getContext('2d'); x.clearRect(0, 0, S, H);
    x.fillStyle = '#FFFFFF'; x.beginPath(); x.roundRect(0, 0, S, H, 36); x.fill();
    const cell = (S - pad * 2) / n; x.fillStyle = $('#qrCol').value;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) x.fillRect(pad + c * cell, pad + r * cell, Math.ceil(cell), Math.ceil(cell));
    if (q.icon) {
      const R = S * 0.11, cx = S / 2, cy = S / 2; x.fillStyle = '#FFFFFF'; x.beginPath(); x.arc(cx, cy, R + 10, 0, Math.PI * 2); x.fill();
      if (q.kind === 'instagram') { const g = x.createLinearGradient(cx - R, cy + R, cx + R, cy - R); g.addColorStop(0, '#F58529'); g.addColorStop(.5, '#DD2A7B'); g.addColorStop(1, '#8134AF'); x.fillStyle = g; x.beginPath(); x.roundRect(cx - R, cy - R, R * 2, R * 2, R * .55); x.fill(); x.strokeStyle = '#fff'; x.lineWidth = R * .16; x.beginPath(); x.roundRect(cx - R * .6, cy - R * .6, R * 1.2, R * 1.2, R * .38); x.stroke(); x.beginPath(); x.arc(cx, cy, R * .3, 0, Math.PI * 2); x.stroke(); x.fillStyle = '#fff'; x.beginPath(); x.arc(cx + R * .36, cy - R * .36, R * .08, 0, Math.PI * 2); x.fill(); }
      else { x.fillStyle = QR_KINDS[q.kind][3]; x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.fill(); x.fillStyle = '#fff'; x.font = `800 ${R * 1.25}px Inter, Arial, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(q.kind === 'facebook' ? 'f' : q.kind === 'avis' ? 'G' : '↗', cx, cy + R * .06); }
    }
    if (cap) { x.fillStyle = '#111'; x.font = '700 38px Montserrat, Inter, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(cap, S / 2, S + 40, S - 40); }
    return true;
  }
  $('#ovBody').addEventListener('input', e => { if (['qrUrl', 'qrCap', 'qrCol'].includes(e.target.id)) { ovQr.url = $('#qrUrl').value; ovQr.caption = $('#qrCap').value; ovQr.color = $('#qrCol').value; qrDraw(); } });
  $('#ovBody').addEventListener('change', e => { if (e.target.id === 'qrIcon') { ovQr.icon = e.target.checked; qrDraw(); } });
  $('#ovBody').addEventListener('click', async e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.qrk) { const k = t.dataset.qrk; ovQr.kind = k; ovQr.url = QR_KINDS[k][1]; ovQr.caption = QR_KINDS[k][2]; return ovQrPanel(); }
    if (t.id === 'qrClose') { ovQr = null; $('#ovQrBox').innerHTML = ''; return; }
    if (t.id === 'qrAdd') {
      const url = ($('#qrUrl').value || '').trim(); if (!/^https?:\/\/\S+\.\S+/.test(url) || url === QR_KINDS[ovQr.kind][1]) return toast('Indique l’adresse complète de ta page');
      if (!(await qrDraw())) return;
      const blob = await new Promise(r => $('#qrCanvas').toBlob(r, 'image/png')), name = '_qr-' + Date.now().toString(36) + '.png';
      try { await copyIn(new File([blob], name), name); } catch { return toast('Enregistrement du QR code impossible'); }
      const sameGroup = ovl().filter(o => o.file.startsWith('_qr-'));
      const o = cleanOverlay({ name: 'QR ' + QR_KINDS[ovQr.kind][0], file: name, position: 'bottom-right', size: 11, margin: 3, opacity: 1, frame: 'card', radius: 8, pad: 0, bw: 0, shadow: true, show: sameGroup.length ? 'rotate' : 'always', group: 'QR', dur: 12 });
      if (sameGroup.length) sameGroup.forEach(s => { if (s.show === 'always') { s.show = 'rotate'; s.group = 'QR'; s.dur = s.dur || 12; } });
      ovl().push(o); ovSel = o.id; ovQr = null;
      ovCommit(sameGroup.length ? 'QR code ajouté : il alterne avec les autres QR codes' : 'QR code ajouté'); fillWatermark();
    }
  });

  // =================================================================
  //   RÉGLAGES (5 sous-onglets)
  // =================================================================
  const Settings = (() => {
    const body = () => $('#setBody');
    const line = (label, sub, ctrl, id = '') => `<div class="line"${id ? ` id="${id}"` : ''}><div class="lbl">${label}${sub ? `<small>${sub}</small>` : ''}</div>${ctrl}</div>`;
    const sw = (id, on, label) => `<span class="switch"><input type="checkbox" id="${id}" ${on ? 'checked' : ''} aria-label="${label}"><span></span></span>`;
    const h2 = t => `<h2 style="font-size:17px;margin-top:14px">${t}</h2>`;
    let msAccounts = [];
    function render() {
      $('#setTitle').textContent = SEC_NAME[secOf(view)];
      ({ media, display, waiting, output, ms, ai, backup })[view.tab]();
    }
    // --- Emplacement des médias
    function media() {
      body().innerHTML = `${h2('Bibliothèque')}<div class="group">
        ${line('Dossier de la bibliothèque', esc(lib.name) + ' · vidéos, photos, playlists et réglages', '<button class="btn" id="changeFolder">Changer…</button>')}
        ${line('Actualiser', 'Après avoir copié des fichiers directement dans le dossier', '<button class="btn" id="rescan">Actualiser</button>')}
      </div>
      ${h2('Dossiers de ce PC (fichiers laissés en place)')}
      <div class="note">Les fichiers importés depuis ces dossiers ne sont <b>pas copiés</b> : ils restent où ils sont. Les fichiers venant du NAS ou d’un lecteur réseau, eux, sont copiés dans la bibliothèque. Attention : un fichier laissé sur ce PC n’est disponible que sur ce PC.</div>
      <div class="group" id="srcList"><div class="line"><div class="lbl">Chargement…</div></div></div>
      <div><button class="btn" id="srcAdd">＋ Déclarer un dossier de ce PC</button></div>
      ${h2('Copie locale sur ce PC')}<div class="group">
        ${line('Copie locale des médias des playlists', '<span id="cacheStatus"></span>', '<button class="btn" id="goCache">Régler dans Playlists ›</button>')}
      </div>
      ${h2('Fichiers retirés de la bibliothèque')}
      <div class="note">L’application n’efface <b>jamais</b> tes fichiers : « Retirer » les masque seulement. Ils restent dans le dossier de la bibliothèque, et tu peux les réafficher ici.</div>
      <div class="group">${(state.hiddenFiles || []).length ? state.hiddenFiles.map(f => line(esc(f), '', `<button class="btn" data-unhide="${esc(f)}">Réafficher</button>`)).join('') : line('Aucun fichier retiré', '', '')}</div>`;
      showCache(Cache.status); srcListPaint();
    }
    async function srcListPaint() {
      const l = await loadSrcDirs(), el = $('#srcList'); if (!el) return;
      const rows = [];
      for (const d of l) {
        let st = 'prompt'; try { st = await d.handle.queryPermission({ mode: 'read' }); } catch {}
        const n = state.library.filter(x => isLink(x.file) && linkParts(x.file).id === d.id).length;
        rows.push(line(esc(d.name), `${n} fichier${n > 1 ? 's' : ''} · ${st === 'granted' ? 'accès autorisé' : 'accès à autoriser'}`, `${st !== 'granted' ? `<button class="btn" data-src-ok="${esc(d.id)}">Autoriser</button>` : ''}<button class="btn danger" data-src-del="${esc(d.id)}">Oublier</button>`));
      }
      el.innerHTML = rows.join('') || line('Aucun dossier déclaré', 'Ils s’ajoutent tout seuls quand tu importes un fichier de ce PC', '');
    }
    function palCard(p, on, which) {
      const v = p.vars;
      return `<button class="pal ${on ? 'on' : ''}" data-pal="${which}:${p.id}" title="${esc(p.name)}"><span class="sw"><i style="background:${v['--side']}"></i><b style="background:${v['--bg']}"><u style="background:${p.accent};width:60%"></u><u style="background:${v['--sel']};width:85%"></u><u style="background:${v['--fill']};width:70%"></u></b></span>${esc(p.name)}</button>`;
    }
    function display() {
      const mode = lsGet('odm-theme') || 'auto', pl = lsGet('odm-pal-light') || PALETTES.light[0].id, pd = lsGet('odm-pal-dark') || PALETTES.dark[0].id, s = state.settings;
      const br = s.branding, fb = { ...s.fallback };
      const slot = (k, cls = '') => `<div class="logoslot ${cls}" data-slot="${k}">${br[k] ? '' : 'Aucun'}</div>`;
      const logoBtns = k => `<label class="btn">Importer…<input type="file" accept="image/*" hidden data-logo="${k}"></label>${br[k] ? `<button class="btn danger" data-logo-del="${k}">Retirer</button>` : ''}`;
      const picks = (k, kind) => `<div class="logopick">${Object.entries(kind === 'small' ? LOGOS.small : LOGOS.large).map(([id, L]) => `<button type="button" class="${br[k] === 'builtin:' + id ? 'on' : ''}" data-builtin="${k}:${id}" title="${esc(L.name)}" aria-label="Logo fourni : ${esc(L.name)}">${L.svg()}</button>`).join('')}</div>`;
      const gh = GH.conf();
      body().innerHTML = `${h2('Thème')}<div class="group">${line('Apparence', 'Propre à cet ordinateur', `<div class="seg" id="themeSeg">${[['auto', 'Automatique'], ['light', 'Clair'], ['dark', 'Sombre']].map(([k, n]) => `<button data-theme-set="${k}" class="${mode === k ? 'on' : ''}">${n}</button>`).join('')}</div>`)}</div>
        ${h2('Logos')}<div class="group">
          ${line('Grand logo', 'Affiché sur toute la largeur du menu de gauche. Choisis un logo fourni ou importe le tien (PNG transparent conseillé).', slot('logoLarge') + logoBtns('logoLarge'))}
          ${picks('logoLarge', 'large')}
          ${line('Grand logo pour le thème sombre', 'Facultatif : une version claire de ton logo, utilisée en thème sombre.', slot('logoLargeDark', 'dark') + logoBtns('logoLargeDark'))}
          ${picks('logoLargeDark', 'large')}
          ${line('Fond du grand logo', '', `<select id="bannerBg" aria-label="Fond du grand logo"><option value="none" ${br.bannerBg !== 'card' ? 'selected' : ''}>Transparent</option><option value="card" ${br.bannerBg === 'card' ? 'selected' : ''}>Carte arrondie</option></select>`)}
          ${line('Petit logo', 'Icône de l’onglet du navigateur et de la fenêtre. Format carré conseillé, 512 × 512 px.', slot('logoSmall', 'sq') + logoBtns('logoSmall'))}
          ${picks('logoSmall', 'small')}
        </div>
        ${h2('Icône du menu Démarrer')}
        <div class="note">L’icône de l’application installée (menu Démarrer, barre des tâches, bureau) vient des fichiers publiés sur GitHub. L’application peut les publier elle-même à partir du <b>petit logo</b>. Il faut, une seule fois, un jeton d’accès GitHub :
          <ol><li>Va sur <b>github.com › Settings › Developer settings › Personal access tokens › Fine-grained tokens</b> › <b>Generate new token</b>.</li>
          <li>Repository access : <b>Only select repositories</b> › <b>${esc(gh.repo.split('/')[1] || '')}</b>.</li>
          <li>Permissions › Repository permissions › <b>Contents : Read and write</b>. Génère et copie le jeton.</li></ol></div>
        <div class="group">
          ${line('Dépôt GitHub', 'Celui qui héberge l’application', `<input id="ghRepo" value="${esc(gh.repo)}" aria-label="Dépôt GitHub">`)}
          ${line('Jeton d’accès', gh.token ? 'Enregistré sur cet ordinateur' : 'Non renseigné', `<input type="password" id="ghToken" value="${esc(gh.token)}" placeholder="github_pat_…" autocomplete="off" aria-label="Jeton GitHub">`)}
          ${line('Publier l’icône', '<span id="ghStatus">Prise en compte par Windows sous quelques heures à un jour (ou en réinstallant l’application).</span>', `<button class="btn" id="genIcons" ${br.logoSmall ? '' : 'disabled'}>Télécharger</button><button class="btn primary" id="pubIcons" ${br.logoSmall ? '' : 'disabled'}>Publier</button>`)}
        </div>
        ${h2('Palette du thème clair')}<div class="pals">${PALETTES.light.map(p => palCard(p, p.id === pl, 'light')).join('')}</div>
        ${h2('Palette du thème sombre')}<div class="pals">${PALETTES.dark.map(p => palCard(p, p.id === pd, 'dark')).join('')}</div>
`;
      body().querySelectorAll('[data-slot]').forEach(async el => { const f = br[el.dataset.slot]; if (!f) return; const L = LOGOS.isBuiltin(f) && LOGOS.get(el.dataset.slot === 'logoSmall' ? 'small' : 'large', f); if (L) { el.innerHTML = L.svg(); return; } const u = await thumbUrl(f); if (u) el.innerHTML = `<img src="${u}" alt="">`; });
    }
    // --- Diffusion › Écran d'attente
    function waiting() {
      const s = state.settings, fb = { ...s.fallback };
      body().innerHTML = `<div class="subt" style="margin:-14px 0 0">Ce qui s’affiche sur un écran quand aucune playlist n’est active ou qu’aucun média n’est programmé à ce moment.</div>
        <div class="group">${line('Nom de la boutique', 'Affiché sous le texte', `<input id="sName" value="${esc(s.storeName)}" aria-label="Nom de la boutique">`)}</div>
        <div style="display:flex;flex-direction:column;gap:14px">
          <div class="fbprev" id="fbPrev"></div>
          <div class="group">
            ${line('Image ou logo', fb.image ? esc(fb.image.replace(/^_attente-\w+-/, '')) : 'Aucune', `<label class="btn">Importer…<input type="file" accept="image/*" hidden id="fbFile"></label>${fb.image ? '<button class="btn danger" id="fbDel">Retirer</button>' : ''}`)}
            ${line('Ou une photo de la bibliothèque', '', `<select id="fbLib" aria-label="Photo de la bibliothèque"><option value="">—</option>${state.library.filter(l => l.type === 'image' && !l.edits).map(l => `<option value="${esc(l.file)}" ${fb.image === l.file ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select>`)}
            ${line('Cadrage', '', `<select id="fbFit" aria-label="Cadrage">${Object.entries(FIT_LABELS).map(([k, n]) => `<option value="${k}" ${fb.fit === k ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}
            <div class="line" id="fbSizeLine" ${['center', 'tile'].includes(fb.fit) ? '' : 'hidden'}><div class="lbl">Taille<small id="fbSizeV">${fb.size} % de la largeur</small></div><input type="range" id="fbSize" min="5" max="100" value="${fb.size}" style="width:200px;accent-color:var(--blue)" aria-label="Taille"></div>
            ${line('Couleur de fond', '', `<div class="swatches" id="fbBg">${['#000000', '#FFFFFF', '#1C1C1E', '#F5F0E8', '#2B1A12', '#0B2545', '#1F3D2B', '#6B1E2E', '#C9963A'].map(c => `<button type="button" data-bg="${c}" style="background:${c}" class="${fb.bg.toUpperCase() === c ? 'on' : ''}" aria-label="Fond ${c}"></button>`).join('')}<input type="color" id="fbBgPick" value="${esc(fb.bg)}" aria-label="Autre couleur"></div>`)}
            ${line('Afficher le texte', '', sw('fbText', fb.showText, 'Afficher le texte'))}
            ${line('Texte', '', `<input id="sFallback" value="${esc(s.fallbackText)}" aria-label="Texte de l’écran d’attente">`)}
            ${line('Position du texte', '', `<select id="fbPos" aria-label="Position du texte"><option value="top" ${fb.textPos === 'top' ? 'selected' : ''}>En haut</option><option value="center" ${fb.textPos === 'center' ? 'selected' : ''}>Au centre</option><option value="bottom" ${fb.textPos === 'bottom' ? 'selected' : ''}>En bas</option></select>`)}
            ${line('Couleur du texte', '', `<input type="color" id="fbTextColor" value="${esc(fb.textColor)}" style="min-width:0;width:44px;height:32px;padding:0;border:0;background:none" aria-label="Couleur du texte">`)}
          </div>
        </div>
        <div><button class="btn primary" id="sSave">Enregistrer</button></div>
`;
      fbDraft = { ...fb }; paintFbPrev();
    }
    // --- Diffusion › Réglages de diffusion
    function output() {
      const s = state.settings;
      body().innerHTML = `${h2('Lecture')}<div class="group">
          ${line('Durée d’une photo', 'En secondes, par défaut', `<input type="number" id="sDur" min="2" max="3600" value="${s.defaultImageDuration}" aria-label="Durée d’une photo">`)}
          ${line('Transition', '', `<select id="sTrans" aria-label="Transition"><option value="fade" ${s.transition === 'fade' ? 'selected' : ''}>Fondu enchaîné</option><option value="none" ${s.transition === 'none' ? 'selected' : ''}>Coupe franche</option></select>`)}
          ${line('Durée du fondu', 'En secondes', `<input type="number" id="sTransDur" min="0" max="5" step="0.1" value="${s.transitionDuration}" aria-label="Durée du fondu">`)}
          ${line('Son des vidéos', '', sw('sSound', s.sound, 'Son des vidéos'))}
        </div>
        <div><button class="btn primary" id="sSave">Enregistrer</button></div>
        ${h2('Cet ordinateur')}<div class="group">
          ${line('Lancer les écrans à l’ouverture', 'Pour le PC de la boutique. Autorise les fenêtres pop-up pour ce site.', sw('autostart', lsGet('odm-autostart') === '1', 'Lancer les écrans à l’ouverture'))}
          ${line('Écrans branchés', displays.length ? esc(displays.map(displayName).join(' — ')) : 'Pour choisir sur quel écran s’affiche chaque playlist', '<button class="btn" id="detect">Détecter</button>')}
          ${deferred ? line('Installer l’application', 'Une icône sur le bureau, une fenêtre à part', '<button class="btn primary" id="installBtn">Installer</button>') : ''}
        </div>`;
    }
    // --- Connexion Microsoft
    async function ms() {
      const c = MS.cfg();
      body().innerHTML = `<div class="note"><b>Pour relier ton compte Microsoft (OneDrive), il faut un « ID d’application ».</b> C’est gratuit et ça ne se fait qu’une fois :
        <ol><li>Va sur <b>portal.azure.com</b>, puis <b>Inscriptions d’applications</b> › <b>Nouvelle inscription</b>.</li>
        <li>Nom : « O Display ». Types de comptes : <b>comptes personnels et professionnels</b>.</li>
        <li>URI de redirection : choisis <b>Application monopage (SPA)</b> et colle : <span class="copy">${esc(MS.redirectUri())}</span></li>
        <li>Copie l’<b>ID d’application (client)</b> et colle-le ci-dessous.</li></ol></div>
        <div class="group">
          ${line('ID d’application (client)', 'Fourni par le portail Azure', `<input id="msClient" value="${esc(c.clientId)}" placeholder="00000000-0000-0000-0000-000000000000" aria-label="ID d’application">`)}
          ${line('Type de comptes', '', `<select id="msTenant" aria-label="Type de comptes"><option value="common" ${c.tenant === 'common' ? 'selected' : ''}>Personnels et professionnels</option><option value="consumers" ${c.tenant === 'consumers' ? 'selected' : ''}>Personnels uniquement</option><option value="organizations" ${c.tenant === 'organizations' ? 'selected' : ''}>Professionnels uniquement</option></select>`)}
        </div>
        <div class="row"><button class="btn" id="msSaveCfg">Enregistrer</button><button class="btn primary" id="msLogin" ${c.clientId ? '' : 'disabled'}>Se connecter avec Microsoft</button></div>
        ${h2('Comptes connectés')}<div class="group" id="msAccounts"><div class="line"><div class="lbl"><small>Chargement…</small></div></div></div>`;
      msAccounts = c.clientId ? await MS.accounts() : [];
      const box = $('#msAccounts'); if (!box) return;
      box.innerHTML = msAccounts.length ? msAccounts.map(a => line(esc(a.name || a.username), esc(a.username) + ' · <span data-quota="' + esc(a.homeAccountId) + '"></span>', `<button class="btn danger" data-ms-out="${esc(a.homeAccountId)}">Déconnecter</button>`)).join('')
        : line('Aucun compte connecté', c.clientId ? 'Clique sur « Se connecter avec Microsoft »' : 'Renseigne d’abord l’ID d’application', '');
      msAccounts.forEach(async a => { try { const q = await MS.quota(a); const el = document.querySelector(`[data-quota="${CSS.escape(a.homeAccountId)}"]`); if (q && el) el.textContent = `OneDrive : ${fmtSize(q.used)} utilisés sur ${fmtSize(q.total)}`; } catch {} });
    }
    // --- Connexions IA
    function ai() {
      const ids = Object.keys(AI.PROVIDERS); if (!ids.includes(aiTab)) aiTab = ids[0];
      const p = AI.PROVIDERS[aiTab], g = AI.get(aiTab);
      body().innerHTML = `${costsHtml()}
        <h2 style="font-size:17px;margin-top:14px">Clés d’API</h2>
        <div class="note">Les clés sont enregistrées <b>uniquement sur cet ordinateur</b>, jamais dans le dossier de la bibliothèque ni sur GitHub. Chaque service est facturé par son fournisseur, à l’usage.</div>
        <div class="seg aiseg" id="aiSeg">${ids.map(id => `<button data-ai-tab="${id}" class="${id === aiTab ? 'on' : ''}">${esc(AI.PROVIDERS[id].name)}${AI.ready(id) ? ' ✓' : ''}</button>`).join('')}</div>
        <div class="group">
          ${line('Utilisé pour', esc(p.use), `<a class="link" href="${p.keyUrl}" target="_blank" rel="noopener">Obtenir une clé ›</a>`)}
          ${line('Clé d’API', g.key ? 'Enregistrée' : 'Non renseignée', `<input type="password" data-ai-key="${aiTab}" value="${esc(g.key)}" placeholder="Colle ta clé ici" autocomplete="off" aria-label="Clé ${esc(p.name)}">`)}
          ${line('Modèle', 'Laisse la valeur proposée si tu ne sais pas', `<input data-ai-model="${aiTab}" value="${esc(g.model)}" aria-label="Modèle ${esc(p.name)}">`)}
          ${line('Vérifier la connexion', `<span data-ai-st="${aiTab}"></span>`, `<button class="btn" data-ai-test="${aiTab}">Tester</button>`)}
        </div>
        <div><button class="btn primary" id="aiSave">Enregistrer la clé</button></div>`;
    }
    // --- Sauvegarde des données
    async function backup() {
      const c = Backup.conf();
      const accs = MS.cfg().clientId ? await MS.accounts() : [];
      body().innerHTML = `${!accs.length ? `<div class="note">Connecte d’abord un ou plusieurs comptes OneDrive dans <b>Connexion Microsoft</b>.</div>` : ''}
        ${h2('Comptes OneDrive de sauvegarde')}<div class="group">${accs.length ? accs.map(a => line(esc(a.name || a.username), esc(a.username), sw('bk-' + a.homeAccountId.replace(/[^\w]/g, ''), c.accounts.includes(a.homeAccountId), 'Sauvegarder sur ' + (a.username || '')).replace('<input', `<input data-bk-acc="${esc(a.homeAccountId)}"`))).join('') : line('Aucun compte', 'Ajoute un compte dans Connexion Microsoft', '')}</div>
        ${h2('Contenu et fréquence')}<div class="group">
          ${line('Dossier dans OneDrive', 'Créé automatiquement', `<input id="bkFolder" value="${esc(c.folder)}" aria-label="Dossier OneDrive">`)}
          ${line('Inclure les vidéos et photos', 'Seuls les fichiers nouveaux ou modifiés sont envoyés', sw('bkMedia', c.media, 'Inclure les médias'))}
          ${line('Sauvegarde automatique', 'Chaque jour, tant que l’application est ouverte', `<select id="bkAuto" aria-label="Sauvegarde automatique"><option value="off" ${c.auto === 'off' ? 'selected' : ''}>Désactivée</option><option value="daily" ${c.auto === 'daily' ? 'selected' : ''}>Chaque jour</option></select> <input type="time" id="bkTime" value="${esc(c.time)}" style="min-width:0;width:110px" aria-label="Heure">`)}
          ${line('Dernière sauvegarde', `<span id="bkLast">${c.last ? (c.last.ok ? '✓ ' : '⚠ ') + esc(c.last.msg) + ' · ' + new Date(c.last.at).toLocaleString('fr-FR') : 'Jamais'}</span>`, `<button class="btn primary" id="bkNow" ${accs.length ? '' : 'disabled'}>Sauvegarder maintenant</button>`)}
        </div><div class="subt" id="bkStatus" style="margin:0"></div>
        ${h2('Restaurer')}<div class="group">
          ${line('Depuis le compte', 'Remplace les playlists et réglages actuels', `<select id="bkFrom" aria-label="Compte">${accs.map(a => `<option value="${esc(a.homeAccountId)}">${esc(a.username)}</option>`).join('')}</select>`)}
          ${line('Restaurer', 'Les fichiers déjà présents ne sont pas retéléchargés', `<button class="btn" id="bkRestore" ${accs.length ? '' : 'disabled'}>Playlists et réglages</button><button class="btn" id="bkRestoreAll" ${accs.length ? '' : 'disabled'}>+ médias manquants</button>`)}
        </div>`;
    }
    function bkSave() {
      const c = Backup.conf();
      c.accounts = [...document.querySelectorAll('[data-bk-acc]')].filter(i => i.checked).map(i => i.dataset.bkAcc);
      c.folder = ($('#bkFolder').value.trim() || 'O Display Manager').replace(/[\\:*?"<>|]/g, '-');
      c.media = $('#bkMedia').checked; c.auto = $('#bkAuto').value; c.time = $('#bkTime').value || '23:30';
      Backup.setConf(c);
    }
    // Événements
    body().addEventListener('change', async e => {
      const t = e.target;
      if (t.dataset.logo) {
        const k = t.dataset.logo, f = t.files[0]; t.value = ''; if (!f) return;
        if (kindOf(f.name) !== 'image') return toast('Choisis une image (PNG, JPG, WebP, SVG non pris en charge)');
        const name = '_logo-' + k + '-' + Date.now().toString(36) + '.' + ext(f.name);
        try {
          await copyIn(f, name);
          const old = state.settings.branding[k]; state.settings.branding[k] = name;
          if (old && !LOGOS.isBuiltin(old)) { try { await lib.removeEntry(old); } catch {} }
          brandKey = null; favKey = null; await save('Logo enregistré');
        } catch { toast('Copie du logo impossible'); }
        return;
      }
      if (t.id === 'fbFile') {
        const f = t.files[0]; t.value = ''; if (!f) return;
        if (kindOf(f.name) !== 'image') return toast('Choisis une image');
        const name = '_attente-' + Date.now().toString(36) + '-' + f.name.replace(/[\\/:*?"<>|]/g, '-');
        try { await copyIn(f, name); const old = state.settings.fallback.image; state.settings.fallback = { ...fbDraft, image: name }; if (old && old.startsWith('_attente-')) { try { await lib.removeEntry(old); } catch {} } await save('Image de l’écran d’attente enregistrée'); } catch { toast('Copie impossible'); }
        return;
      }
      if (t.id === 'fbLib') { fbDraft.image = t.value; paintFbPrev(); return; }
      if (t.id === 'bannerBg') { state.settings.branding.bannerBg = t.value; brandKey = null; return save('Enregistré'); }
      if (t.id === 'autostart') { lsSet('odm-autostart', t.checked ? '1' : null); toast(t.checked ? 'Les écrans s’ouvriront au lancement' : 'Lancement automatique désactivé'); }
      if (view.tab === 'backup' && (t.dataset.bkAcc !== undefined || ['bkFolder', 'bkMedia', 'bkAuto', 'bkTime'].includes(t.id))) { bkSave(); toast('Réglages de sauvegarde enregistrés'); }
    });
    body().addEventListener('click', async e => {
      const t = e.target.closest('button, a'); if (!t) return;
      if (t.dataset.aiTab) { aiTab = t.dataset.aiTab; return render(); }
      const th = t.dataset.themeSet; if (th) { lsSet('odm-theme', th === 'auto' ? null : th); Appearance.apply(); brandKey = null; return Admin_render(); }
      if (t.dataset.unhide) { state.hiddenFiles = (state.hiddenFiles || []).filter(f => f !== t.dataset.unhide); await syncLibrary(); return save('Fichier réaffiché dans la bibliothèque'); }
      if (t.dataset.logoDel) { const k = t.dataset.logoDel, old = state.settings.branding[k]; state.settings.branding[k] = ''; if (old && !LOGOS.isBuiltin(old)) { try { await lib.removeEntry(old); } catch {} } brandKey = null; favKey = null; return save('Logo retiré'); }
      if (t.dataset.builtin) { const [k, id] = t.dataset.builtin.split(':'), old = state.settings.branding[k]; state.settings.branding[k] = 'builtin:' + id; if (old && !LOGOS.isBuiltin(old)) { try { await lib.removeEntry(old); } catch {} } brandKey = null; favKey = null; return save('Logo choisi'); }
      if (t.dataset.bg) { autoText(t.dataset.bg); fbDraft.bg = t.dataset.bg; document.querySelectorAll('#fbBg [data-bg]').forEach(b => b.classList.toggle('on', b === t)); $('#fbBgPick').value = t.dataset.bg; return paintFbPrev(); }
      if (t.id === 'fbDel') { const old = state.settings.fallback.image; state.settings.fallback = { ...fbDraft, image: '' }; if (old && old.startsWith('_attente-')) { try { await lib.removeEntry(old); } catch {} } return save('Image retirée'); }
      if (t.id === 'genIcons') return genIcons(false);
      if (t.id === 'pubIcons') { GH.setConf({ repo: $('#ghRepo').value.trim(), token: $('#ghToken').value.trim() }); return genIcons(true); }
      const pal = t.dataset.pal; if (pal) { const [w, id] = pal.split(':'); lsSet(w === 'light' ? 'odm-pal-light' : 'odm-pal-dark', id); if ((lsGet('odm-theme') || 'auto') !== (w === 'light' ? 'light' : 'dark')) { const dark = w === 'dark'; if (Appearance.apply().dark !== dark) toast('Palette enregistrée · elle s’appliquera en thème ' + (dark ? 'sombre' : 'clair')); } Appearance.apply(); brandKey = null; return Admin_render(); }
      if (t.dataset.srcOk) { const d = (await loadSrcDirs()).find(x => x.id === t.dataset.srcOk); if (d) { try { await d.handle.requestPermission({ mode: 'read' }); } catch {} } return render(); }
      if (t.dataset.srcDel) {
        const l = await loadSrcDirs(), d = l.find(x => x.id === t.dataset.srcDel); if (!d) return;
        const n = state.library.filter(x => isLink(x.file) && linkParts(x.file).id === d.id).length;
        if (!confirm(`Oublier le dossier « ${d.name} » ?` + (n ? ` Ses ${n} fichier(s) ne seront plus lisibles par l’application (ils restent sur ton PC).` : ''))) return;
        await saveSrcDirs(l.filter(x => x !== d)); return render();
      }
      if (t.id === 'srcAdd') { let dir; try { dir = await showDirectoryPicker({ id: 'odm-src', mode: 'read' }); } catch { return; } const l = await loadSrcDirs(); l.push({ id: Math.random().toString(36).slice(2, 8), name: dir.name, handle: dir }); await saveSrcDirs(l); toast('Dossier « ' + dir.name + ' » déclaré'); return render(); }
      switch (t.id) {
        case 'goCache': return go({ type: 'playlists' });
        case 'changeFolder': return pick();
        case 'rescan': sizeCache.clear(); state = await readConfig(); await syncLibrary(); Admin_render(); return toast('Bibliothèque actualisée');
        case 'cachePick': try { const h = await window.showDirectoryPicker({ id: 'odm-cache', mode: 'readwrite', startIn: 'videos' }); if (lib && await h.isSameEntry(lib)) return toast('Choisis un dossier différent de la bibliothèque'); cache = h; await kvSet('cache', h); render(); toast('Copie locale activée'); Cache.run(); } catch (err) { if (err.name !== 'AbortError') toast('Impossible d’utiliser ce dossier'); } return;
        case 'cacheOff': cache = null; await kvSet('cache', undefined); render(); return toast('Copie locale désactivée · le dossier n’est pas effacé');
        case 'sSave': if (fbDraft) { const old = state.settings.fallback.image; if (old && old !== fbDraft.image && old.startsWith('_attente-')) { try { await lib.removeEntry(old); } catch {} } state.settings.fallback = { ...fbDraft }; }
          if ($('#sName')) Object.assign(state.settings, { storeName: $('#sName').value.slice(0, 80), fallbackText: $('#sFallback').value.slice(0, 120) });
          if ($('#sDur')) Object.assign(state.settings, { defaultImageDuration: Math.min(3600, Math.max(2, +$('#sDur').value || 10)), transition: $('#sTrans').value, transitionDuration: Math.min(5, Math.max(0, +$('#sTransDur').value || 0)), sound: $('#sSound').checked });
          return save(fbDraft && $('#fbPrev') ? 'Écran d’attente enregistré' : 'Réglages enregistrés');
        case 'detect': if (!('getScreenDetails' in window)) return toast('Détection disponible dans Edge ou Chrome'); if (await loadDisplays(true)) { render(); toast(displays.length + ' écran(s) détecté(s)'); } else toast('Autorisation refusée'); return;
        case 'installBtn': if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; return render();
        case 'msSaveCfg': MS.setCfg({ clientId: $('#msClient').value.trim(), tenant: $('#msTenant').value }); toast('Enregistré'); return render();
        case 'msLogin': MS.setCfg({ clientId: $('#msClient').value.trim(), tenant: $('#msTenant').value }); try { const a = await MS.login(); toast('Connecté : ' + a.username); } catch (err) { toast('Connexion impossible : ' + (err.errorMessage || err.message || err)); } return render();
        case 'aiSave': { const c = AI.conf(); document.querySelectorAll('[data-ai-key]').forEach(i => { const id = i.dataset.aiKey; c[id] = { ...(c[id] || {}), key: i.value.trim(), model: document.querySelector(`[data-ai-model="${id}"]`).value.trim() || AI.PROVIDERS[id].model }; }); AI.setConf(c); toast('Clé enregistrée sur cet ordinateur'); return render(); }
        case 'bkNow': bkSave(); $('#bkStatus').textContent = 'Sauvegarde en cours…'; { const r = await Backup.run(s => { const el = $('#bkStatus'); if (el) el.textContent = s; }); toast(r.ok ? 'Sauvegarde terminée' : 'Sauvegarde : ' + r.msg); } return render();
        case 'bkRestore': case 'bkRestoreAll': {
          const acc = (await MS.accounts()).find(a => a.homeAccountId === $('#bkFrom').value); if (!acc) return;
          if (!confirm('Remplacer les playlists et réglages actuels par ceux de la sauvegarde ?')) return;
          try { await Backup.restore(acc, t.id === 'bkRestoreAll', s => { const el = $('#bkStatus'); if (el) el.textContent = s; }); await syncLibrary(); Admin_render(); toast('Restauration terminée'); } catch (err) { toast('Restauration impossible : ' + err.message); }
          return;
        }
      }
      if (t.dataset.msOut) { const a = (await MS.accounts()).find(x => x.homeAccountId === t.dataset.msOut); if (a) await MS.logout(a); return render(); }
      if (t.dataset.aiTest) {
        const id = t.dataset.aiTest, st = document.querySelector(`[data-ai-st="${id}"]`);
        const c = AI.conf(); c[id] = { ...(c[id] || {}), key: document.querySelector(`[data-ai-key="${id}"]`).value.trim(), model: document.querySelector(`[data-ai-model="${id}"]`).value.trim() || AI.PROVIDERS[id].model }; AI.setConf(c);
        st.textContent = 'Test en cours…';
        try { await AI.test(id); st.textContent = '✓ Connexion réussie · clé enregistrée'; const k = document.querySelector(`[data-ai-key="${id}"]`).closest('.line').querySelector('small'); if (k) k.textContent = 'Enregistrée'; } catch (err) { st.textContent = '⚠ ' + err.message; }
      }
    });
    // Écran d'attente : brouillon modifié en direct, enregistré avec « Enregistrer »
    let fbDraft = null;
    async function paintFbPrev() {
      const el = $('#fbPrev'); if (!el || !fbDraft) return;
      const url = fbDraft.image ? await thumbUrl(fbDraft.image) : '';
      paintFallback(el, { ...state.settings, fallbackText: ($('#sFallback') || {}).value ?? state.settings.fallbackText, storeName: ($('#sName') || {}).value ?? state.settings.storeName, fallback: fbDraft }, url, 'cqw');
    }
    // Garde le texte lisible : blanc sur fond foncé, presque noir sur fond clair
    function autoText(bg) {
      const n = parseInt(bg.slice(1), 16), lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
      const cur = fbDraft.textColor.toUpperCase();
      if (cur === '#FFFFFF' || cur === '#1D1D1F') { fbDraft.textColor = lum > 0.6 ? '#1D1D1F' : '#FFFFFF'; const i = $('#fbTextColor'); if (i) i.value = fbDraft.textColor; }
    }
    function fbRead() {
      if (!fbDraft) return;
      fbDraft.fit = $('#fbFit').value; fbDraft.size = +$('#fbSize').value; fbDraft.showText = $('#fbText').checked;
      fbDraft.textPos = $('#fbPos').value; fbDraft.textColor = $('#fbTextColor').value;
      $('#fbSizeLine').hidden = !['center', 'tile'].includes(fbDraft.fit); $('#fbSizeV').textContent = fbDraft.size + ' % de la largeur';
      paintFbPrev();
    }
    body().addEventListener('input', e => { if (view.tab === 'waiting' && fbDraft && ['fbFit', 'fbSize', 'fbText', 'fbPos', 'fbTextColor', 'sFallback', 'sName', 'fbBgPick'].includes(e.target.id)) { if (e.target.id === 'fbBgPick') { autoText(e.target.value); fbDraft.bg = e.target.value; document.querySelectorAll('#fbBg [data-bg]').forEach(b => b.classList.remove('on')); } fbRead(); } });
    // Icônes de l'application (menu Démarrer, barre des tâches) à partir du petit logo
    async function logoBitmap(v) {
      if (LOGOS.isBuiltin(v)) { const L = LOGOS.get('small', v); const img = new Image(); img.src = LOGOS.dataUrl(L.svg().replace('<svg ', '<svg width="1024" height="1024" ')); await img.decode(); return img; }
      return createImageBitmap(await libFile(v));
    }
    async function genIcons(publish) {
      const bmp = await logoBitmap(state.settings.branding.logoSmall);
      const make = (size, pad, bg) => new Promise(r => {
        const c = document.createElement('canvas'); c.width = c.height = size; const x = c.getContext('2d');
        if (bg) { x.fillStyle = bg; x.fillRect(0, 0, size, size); }
        const inner = size * (1 - pad * 2), k = Math.min(inner / bmp.width, inner / bmp.height);
        const w = bmp.width * k, h = bmp.height * k; x.drawImage(bmp, (size - w) / 2, (size - h) / 2, w, h);
        c.toBlob(r, 'image/png');
      });
      const files = [['icon-512.png', await make(512, .04)], ['icon-192.png', await make(192, .04)], ['icon-maskable-512.png', await make(512, .14, '#FFFFFF')], ['apple-touch-icon.png', await make(180, .08, '#FFFFFF')]];
      if (publish) {
        const st = $('#ghStatus');
        try { await GH.test(); await GH.publishIcons(files, m => { if (st) st.textContent = m; }); if (st) st.textContent = '✓ Icône publiée. GitHub met le site à jour en 1 à 2 minutes ; Windows l’affichera sous quelques heures à un jour.'; toast('Icône publiée sur GitHub'); }
        catch (e) { if (st) st.textContent = '⚠ ' + e.message; toast('Publication impossible : ' + e.message); }
        return;
      }
      for (const [n, b] of files) { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = n; document.body.appendChild(a); a.click(); a.remove(); await new Promise(z => setTimeout(z, 400)); }
      toast('4 icônes téléchargées');
    }
    return { render };
  })();
  const Admin_render = () => render();
  function showCache(st) {
    const el = $('#cacheStatus'); if (!el) return;
    el.textContent = !cache ? 'Non activée · les écrans lisent directement la bibliothèque' : st.copying ? `« ${cache.name} » · copie en cours : ${st.copying} (${st.pct} %)` : st.error ? `« ${cache.name} » · ${st.error}` : `« ${cache.name} » · ${st.files} fichier${st.files > 1 ? 's' : ''} · ${fmtSize(st.bytes || 0)}`;
  }
  window.onCacheStatus = st => { showCache(st); copyPanel(st); };
  // ---- Fenêtre de progression : copie locale des médias ajoutés à une playlist
  let copyWatch = null, copyHide = null, copyShown = false;
  const mo = n => n >= 1e9 ? (n / 1e9).toFixed(2).replace('.', ',') + ' Go' : Math.max(0.1, n / 1e6).toFixed(1).replace('.', ',') + ' Mo';
  function copyBox(html, cls, ms) {
    let el = $('#copyBox'); if (!el) { el = document.createElement('div'); el.id = 'copyBox'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); if (el.showPopover) el.popover = 'manual'; document.body.appendChild(el); }
    el.className = 'copybox ' + (cls || ''); el.innerHTML = html; el.hidden = false; clearTimeout(copyHide);
    // Au premier plan, même au-dessus d'une fenêtre ouverte (sélection des médias…)
    if (el.showPopover) { try { if (el.matches(':popover-open')) el.hidePopover(); el.showPopover(); } catch {} }
    if (ms) copyHide = setTimeout(() => { if (el.hidePopover) { try { el.hidePopover(); } catch {} } el.hidden = true; copyShown = false; }, ms);
  }
  function copyPanel(st) {
    if (st.copying) {
      copyShown = true; const pct = st.total ? Math.round(st.done / st.total * 100) : st.pct;
      copyBox(`<b>Copie locale sur ce PC</b><span class="cb-f">${esc(st.copying)}</span>
        <div class="cb-bar"><i style="width:${pct}%"></i></div><span class="cb-s">${st.n > 1 ? `Fichier ${st.i} / ${st.n} · ` : ''}${mo(st.done || 0)} / ${mo(st.total || 0)} · ${pct} %</span>`, 'busy');
      return;
    }
    if (st.error && (copyShown || copyWatch)) { copyBox(`<b>⚠ ${esc(st.error)}</b><span class="cb-s">Vérifie le dossier de copie locale dans Playlists.</span>`, 'err', 8000); copyWatch = null; return; }
    if (copyShown && st.copied) { copyBox(`<b>✓ Copie locale terminée</b><span class="cb-s">${st.copied} fichier${st.copied > 1 ? 's' : ''} copié${st.copied > 1 ? 's' : ''} sur ce PC · les écrans liront la copie locale</span>`, 'ok', 4000); copyWatch = null; return; }
    if (copyWatch && st.at && st.at >= copyWatch.at) {
      const w = copyWatch; copyWatch = null;
      if (Cache.needed().has(w.file)) copyBox(`<b>✓ Déjà présent sur ce PC</b><span class="cb-s">${esc(w.name)} est déjà dans la copie locale.</span>`, 'ok', 3500);
      else copyBox(`<b>Pas de copie locale pour l’instant</b><span class="cb-s">La playlist « ${esc(w.pl)} » n’est attribuée à aucun écran : le fichier sera copié dès qu’elle le sera.</span>`, '', 6000);
    }
  }
  // Appelé quand un média est ajouté à une playlist
  function watchCopy(l, p) {
    if (!l || !l.file) return;
    if (!cache) { copyBox(`<b>Ajouté à « ${esc(p.name)} »</b><span class="cb-s">La copie locale n’est pas activée : les écrans liront le fichier directement dans la bibliothèque.</span><button class="link" id="cbGo">Activer la copie locale ›</button>`, '', 7000); return; }
    copyWatch = { file: l.file, name: l.name, pl: p.name, at: Date.now() };
    copyBox(`<b>Copie locale sur ce PC</b><span class="cb-f">${esc(l.name)}</span><div class="cb-bar"><i style="width:0%"></i></div><span class="cb-s">Préparation…</span>`, 'busy');
  }
  document.addEventListener('click', e => { if (e.target.id === 'cbGo') { const cb = $('#copyBox'); cb.hidden = true; try { cb.hidePopover(); } catch {} go({ type: 'playlists' }); setTimeout(() => { const c = $('#plsCache'); if (c) c.scrollIntoView({ behavior: 'smooth' }); }, 80); } });
  let deferred = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; });

  // ---------- Rendu global ----------
  function render() {
    if (!state || $('#app').hidden) return;
    renderSide();
    ({ live: renderLive, screen: renderScreen, planning: renderPlanning, plhours: renderPlHours, inbox: renderInbox, social: renderSocial, playlists: renderPlaylists, playlist: renderPlaylist, library: renderLibrary, effects: FX.render, watermark: fillWatermark, settings: Settings.render })[view.type]();
    renderTabs();
  }
  function refreshLive() {
    if (!state || $('#app').hidden) return;
    renderSide();
    if (view.type === 'live') renderLive();
    else if (view.type === 'screen') { const sc = curScreen(); if (sc) patchHero($('#scHero'), sc, false); }
  }
  function setLive(info, blob) {
    const old = live.get(info.screen);
    if (blob) { if (old && old.url) URL.revokeObjectURL(old.url); live.set(info.screen, { info, url: URL.createObjectURL(blob) }); }
    else live.set(info.screen, { info, url: old ? old.url : '' });
  }
  async function pollRemoteLive() {
    let changed = false;
    try {
      const d = await lib.getDirectoryHandle(LIVE_DIR);
      for (const sc of state.screens) {
        const mine = live.get(sc.id);
        if (mine && Date.now() - mine.info.at < 3000) continue;
        try {
          const info = JSON.parse(await (await (await d.getFileHandle(sc.id + '.json')).getFile()).text());
          if (mine && mine.info.at >= info.at) continue;
          let blob = null; try { blob = await (await d.getFileHandle(sc.id + '.jpg')).getFile(); } catch {}
          setLive(info, blob); changed = true;
        } catch {}
      }
    } catch {}
    if (changed) refreshLive();
  }
  let lastLive = 0;
  bus.addEventListener('message', e => {
    const m = e.data || {};
    if ($('#app').hidden) return;
    if (m.type === 'live') { setLive(m.info, m.blob); if (Date.now() - lastLive > 900) { lastLive = Date.now(); refreshLive(); } }
    else if (m.type === 'closed') { const o = live.get(m.screen); if (o && o.url) URL.revokeObjectURL(o.url); live.delete(m.screen); refreshLive(); render(); }
    else if (m.type === 'cache') { Cache.status = m.status; showCache(m.status); copyPanel(m.status); }
    else if (m.type === 'state' && state && m.state.rev > state.rev) { state = normalize(m.state); if (view.type !== 'effects') render(); }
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
    if (state.format !== 3 || !state.updatedAt) await writeConfig();
    setTimeout(pdfExpand, 800);
    // Retour au logo rectangulaire si la version 8.0 l'avait remplacé par le médaillon
    if (!lsGet('odm-brand-3')) { lsSet('odm-brand-3', '1'); if (state.settings.branding.logoLarge === 'builtin:medaillon' && lsGet('odm-brand-2')) { state.settings.branding.logoLarge = 'builtin:horizontal'; await writeConfig(); } }
    await loadDisplays(false);
    setTimeout(srcPermBanner, 1500);
    go({ type: 'live' }, true); navPos = navMax = 0; history.replaceState({ odm: { type: 'live' }, pos: 0 }, ''); paintNav();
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
    if (!lib || $('#app').hidden || document.querySelector('dialog[open]') || view.type === 'effects' || view.type === 'settings') return;
    try {
      const f = await libFile(CONFIG);
      if (f.lastModified !== configStamp) { state = await readConfig(); render(); }
      if (await syncLibrary()) { render(); Cache.run(); pdfExpand(); }
    } catch {}
  }, 15000);
  setInterval(() => { if (lib && !$('#app').hidden) pollRemoteLive(); }, 5000);

  const verLbl = () => { $('#ver').textContent = 'Version ' + VERSION + ' · ' + new Date().toLocaleDateString('fr-FR') + ' · ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', ' h '); };
  verLbl(); setInterval(verLbl, 30000);
  $('#ver').onclick = () => {
    $('#verTitle').textContent = 'O Display Manager · version ' + VERSION;
    const T = { C: 'Nouvelle catégorie', S: 'Nouveau sous-onglet', F: 'Nouvelle fonctionnalité', R: 'Rectificatif' };
    $('#verBody').innerHTML = `<p class="subt" style="margin:0">Catégorie . sous-onglet . fonctionnalité . rectificatif. Chaque ajout fait +1 et remet à zéro les chiffres suivants.</p>
      <div style="display:flex;flex-direction:column;gap:2px;margin-top:8px">${HISTORY.slice().reverse().map(h => `<div style="display:grid;grid-template-columns:78px 150px 1fr;gap:10px;padding:5px 0;border-bottom:1px solid var(--line)"><b style="font-variant-numeric:tabular-nums">${h.version}</b><span style="color:var(--sub)">${T[h.type]}</span><span>${esc(h.label)}</span></div>`).join('')}</div>`;
    $('#verDlg').showModal();
  };
  async function init() {
    $('#admin').hidden = false; $('#welcome').hidden = false;
    if (!('showDirectoryPicker' in window)) { $('#unsupported').hidden = false; $('#welcomeFirst').hidden = true; return; }
    lib = await kvGet('dir'); cache = await kvGet('cache');
    if (!lib) return;
    if (await permitted(lib, false)) return start();
    $('#welcomeFirst').hidden = true; $('#welcomeAgain').hidden = false; $('#againName').textContent = lib.name;
  }
  return { init };
})();
