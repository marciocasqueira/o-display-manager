// O Display Manager — connexions : Microsoft (OneDrive, sauvegardes) et services d'IA.
'use strict';

function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[src="${src}"]`)) return res();
    const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Chargement impossible : ' + src));
    document.head.appendChild(s);
  });
}
const jget = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const jset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

// ---------------------------------------------------------------------
//  Microsoft (connexion + OneDrive via Microsoft Graph)
// ---------------------------------------------------------------------
const MS = (() => {
  const SCOPES = ['User.Read', 'Files.ReadWrite'];
  const MSAL_URL = 'https://cdn.jsdelivr.net/npm/@azure/msal-browser@2.38.3/lib/msal-browser.min.js';
  let app = null;
  const cfg = () => jget('odm-ms', { clientId: '', tenant: 'common' });
  const setCfg = c => { jset('odm-ms', c); app = null; };
  const redirectUri = () => location.origin + location.pathname;
  async function client() {
    const c = cfg();
    if (!c.clientId) throw new Error('Renseigne d’abord l’ID d’application Microsoft');
    if (app) return app;
    await loadScript(MSAL_URL);
    app = new msal.PublicClientApplication({
      auth: { clientId: c.clientId, authority: 'https://login.microsoftonline.com/' + (c.tenant || 'common'), redirectUri: redirectUri() },
      cache: { cacheLocation: 'localStorage' },
    });
    if (app.initialize) await app.initialize();
    try { await app.handleRedirectPromise(); } catch {}
    return app;
  }
  async function accounts() { try { return (await client()).getAllAccounts(); } catch { return []; } }
  async function login() { const a = await client(); const r = await a.loginPopup({ scopes: SCOPES, prompt: 'select_account' }); return r.account; }
  async function logout(acc) { const a = await client(); try { await a.logoutPopup({ account: acc, mainWindowRedirectUri: redirectUri() }); } catch { /* fenêtre fermée */ } }
  async function token(acc) {
    const a = await client();
    try { return (await a.acquireTokenSilent({ scopes: SCOPES, account: acc })).accessToken; }
    catch { return (await a.acquireTokenPopup({ scopes: SCOPES, account: acc })).accessToken; }
  }
  async function graph(acc, path, opts = {}) {
    const t = await token(acc);
    return fetch('https://graph.microsoft.com/v1.0' + path, { ...opts, headers: { Authorization: 'Bearer ' + t, ...(opts.headers || {}) } });
  }
  const enc = p => p.split('/').map(encodeURIComponent).join('/');
  async function itemSize(acc, path) { const r = await graph(acc, `/me/drive/root:/${enc(path)}`); if (!r.ok) return -1; return (await r.json()).size; }
  async function quota(acc) { const r = await graph(acc, '/me/drive'); if (!r.ok) return null; return (await r.json()).quota; }
  // Envoi d'un fichier (session d'envoi par morceaux de 10 Mo, adaptée aux vidéos 4K)
  async function upload(acc, path, blob, onProg) {
    if (blob.size < 4 * 1024 * 1024) {
      const r = await graph(acc, `/me/drive/root:/${enc(path)}:/content`, { method: 'PUT', body: blob });
      if (!r.ok) throw new Error('OneDrive ' + r.status); onProg && onProg(1); return;
    }
    const s = await graph(acc, `/me/drive/root:/${enc(path)}:/createUploadSession`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }) });
    if (!s.ok) throw new Error('OneDrive ' + s.status);
    const { uploadUrl } = await s.json();
    const CH = 320 * 1024 * 32; // 10 Mo, multiple de 320 Kio
    for (let o = 0; o < blob.size; o += CH) {
      const end = Math.min(o + CH, blob.size);
      let tries = 0;
      for (;;) {
        const r = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Range': `bytes ${o}-${end - 1}/${blob.size}` }, body: blob.slice(o, end) });
        if (r.ok || r.status === 202) break;
        if (++tries > 3) throw new Error('OneDrive ' + r.status);
        await new Promise(z => setTimeout(z, 2000 * tries));
      }
      onProg && onProg(end / blob.size);
    }
  }
  async function download(acc, path) { const r = await graph(acc, `/me/drive/root:/${enc(path)}:/content`); if (!r.ok) throw new Error('OneDrive ' + r.status); return r.blob(); }
  async function list(acc, path) { const r = await graph(acc, `/me/drive/root:/${enc(path)}:/children?$top=999`); if (!r.ok) return []; return (await r.json()).value || []; }
  // Dossier « À traiter » : photos et vidéos envoyées depuis le téléphone
  async function ensureFolder(acc, name) {
    const r = await graph(acc, `/me/drive/root:/${enc(name)}`); if (r.ok) return r.json();
    const c = await graph(acc, '/me/drive/root/children', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }) });
    if (!c.ok && c.status !== 409) throw new Error('OneDrive ' + c.status); return c.ok ? c.json() : null;
  }
  async function inbox(acc, name) {
    const r = await graph(acc, `/me/drive/root:/${enc(name)}:/children?$top=999&$expand=thumbnails`);
    if (r.status === 404) return null; if (!r.ok) throw new Error('OneDrive ' + r.status);
    return ((await r.json()).value || []).filter(i => i.file);
  }
  // Les photos HEIC/HEIF de l'iPhone sont converties en JPG par OneDrive
  async function fetchItem(acc, id, asJpg) { const r = await graph(acc, `/me/drive/items/${id}/content${asJpg ? '?format=jpg' : ''}`); if (!r.ok) throw new Error('OneDrive ' + r.status); return r.blob(); }
  async function removeItem(acc, id) { const r = await graph(acc, `/me/drive/items/${id}`, { method: 'DELETE' }); if (!r.ok && r.status !== 404) throw new Error('OneDrive ' + r.status); }
  return { cfg, setCfg, redirectUri, accounts, login, logout, upload, download, list, itemSize, quota, ensureFolder, inbox, fetchItem, removeItem };
})();

// ---------------------------------------------------------------------
//  Sauvegarde des données vers OneDrive
// ---------------------------------------------------------------------
const Backup = (() => {
  const conf = () => ({ accounts: [], folder: 'O Display Manager', media: true, auto: 'off', time: '23:30', last: null, ...jget('odm-backup', {}) });
  const setConf = c => jset('odm-backup', c);
  let running = false;
  async function run(onStatus = () => {}) {
    if (running) return; running = true;
    const c = conf(), accs = (await MS.accounts()).filter(a => c.accounts.includes(a.homeAccountId));
    try {
      if (!accs.length) throw new Error('Aucun compte OneDrive choisi pour la sauvegarde');
      for (const acc of accs) {
        onStatus(`${acc.username} : liste et réglages…`);
        await MS.upload(acc, `${c.folder}/${CONFIG}`, new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
        if (c.media) {
          const files = [...new Set(state.library.filter(l => l.file).map(l => l.file).concat(state.settings.watermark.file ? [state.settings.watermark.file] : []))];
          let i = 0;
          for (const name of files) {
            i++;
            let f; try { f = await libFile(name); } catch { continue; }
            if (await MS.itemSize(acc, `${c.folder}/medias/${name}`) === f.size) continue;
            await MS.upload(acc, `${c.folder}/medias/${name}`, f, p => onStatus(`${acc.username} : ${name} (${i}/${files.length}) ${Math.round(p * 100)} %`));
          }
        }
      }
      c.last = { at: new Date().toISOString(), ok: true, msg: `Sauvegardé sur ${accs.length} compte${accs.length > 1 ? 's' : ''}` };
    } catch (e) { c.last = { at: new Date().toISOString(), ok: false, msg: e.message }; }
    setConf({ ...conf(), last: c.last }); running = false; onStatus(''); return c.last;
  }
  // Récupère la liste et les réglages (et les médias manquants) depuis un compte
  async function restore(acc, withMedia, onStatus = () => {}) {
    const c = conf();
    const blob = await MS.download(acc, `${c.folder}/${CONFIG}`);
    const data = normalize(JSON.parse(await blob.text()));
    if (withMedia) {
      const files = await MS.list(acc, `${c.folder}/medias`);
      let i = 0;
      for (const it of files) {
        i++; if (!it.file || await libExists(it.name)) continue;
        onStatus(`Téléchargement ${it.name} (${i}/${files.length})`);
        const b = await MS.download(acc, `${c.folder}/medias/${it.name}`);
        const w = await (await lib.getFileHandle(it.name, { create: true })).createWritable(); await w.write(b); await w.close();
      }
    }
    data.rev = (state.rev || 0); state = data; await writeConfig(); onStatus('');
  }
  // Sauvegarde automatique quotidienne (tant que l'application est ouverte)
  function tick() {
    const c = conf(); if (c.auto !== 'daily' || running || !state) return;
    const now = new Date(), [h, m] = c.time.split(':').map(Number);
    const due = new Date(now); due.setHours(h, m, 0, 0);
    if (now >= due && (!c.last || new Date(c.last.at) < due)) run();
  }
  setInterval(tick, 60000);
  return { conf, setConf, run, restore, isRunning: () => running };
})();

// ---------------------------------------------------------------------
//  Services d'IA (clés enregistrées sur cet ordinateur)
// ---------------------------------------------------------------------
const AI = (() => {
  const PROVIDERS = {
    anthropic: { name: 'Anthropic (Claude)', use: 'Rédaction des textes et accroches promotionnelles', model: 'claude-sonnet-5-5', keyUrl: 'https://platform.claude.com/settings/keys' },
    openai: { name: 'OpenAI', use: 'Filtres IA sur les photos, et textes si Claude n’est pas configuré', model: 'gpt-image-2', keyUrl: 'https://platform.openai.com/api-keys' },
    google: { name: 'Google (Gemini)', use: 'Animation de photos en courtes vidéos', model: 'gemini-omni-1.1-flash', keyUrl: 'https://aistudio.google.com/apikey' },
  };
  // Tarifs publics en $ par million de jetons (décembre 2026). Les modèles inconnus prennent le tarif de leur famille.
  const PRICES = {
    'claude-sonnet': { in: 2, out: 10 }, 'claude-opus': { in: 4, out: 20 }, 'claude-haiku': { in: 1, out: 5 },
    'gpt-image': { textIn: 5, imageIn: 8, textOut: 10, imageOut: 30 },
    'gpt-4o-mini': { in: 0.15, out: 0.6 }, 'gpt': { in: 2, out: 10 },
    'gemini-omni': { in: 1.5, videoOut: 17.5 }
  };
  const priceOf = model => { const m = String(model || ''); const k = Object.keys(PRICES).sort((a, b) => b.length - a.length).find(x => m.startsWith(x)); return PRICES[k] || PRICES[m.startsWith('claude') ? 'claude-sonnet' : 'gpt']; };
  let onUsage = null; // branché par l'interface : (fournisseur, usage, coût en $)
  function track(provider, use, model, u) {
    if (!u || !onUsage) return; const pr = priceOf(model); let cost = 0;
    if (provider === 'anthropic') cost = ((u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25 + (u.cache_read_input_tokens || 0) * 0.1) * pr.in / 1e6 + (u.output_tokens || 0) * pr.out / 1e6;
    else if (pr.imageOut) { const d = u.input_tokens_details || {}, txt = d.text_tokens != null ? d.text_tokens : (u.input_tokens || 0) - (d.image_tokens || 0); cost = txt * pr.textIn / 1e6 + (d.image_tokens || 0) * pr.imageIn / 1e6 + (u.output_tokens || 0) * pr.imageOut / 1e6; }
    else cost = (u.prompt_tokens || u.input_tokens || 0) * pr.in / 1e6 + (u.completion_tokens || u.output_tokens || 0) * pr.out / 1e6;
    try { onUsage(provider, use, cost); } catch {}
  }
  const conf = () => jget('odm-ai', {});
  const setConf = c => jset('odm-ai', c);
  const get = id => ({ key: '', model: PROVIDERS[id].model, ...(conf()[id] || {}) });
  const ready = id => !!get(id).key;
  async function test(id) {
    const p = get(id); if (!p.key) throw new Error('Clé manquante');
    let r;
    if (id === 'openai') r = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: 'Bearer ' + p.key } });
    else if (id === 'google') r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': p.key } });
    else r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: anthropicHeaders(p.key), body: JSON.stringify({ model: p.model, max_tokens: 5, messages: [{ role: 'user', content: 'ok' }] }) });
    if (!r.ok) throw new Error(r.status === 401 ? 'Clé refusée' : 'Erreur ' + r.status);
    if (id === 'anthropic') { try { track('anthropic', 'Tests de connexion', p.model, (await r.json()).usage); } catch {} }
    return true;
  }
  const anthropicHeaders = key => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true', 'content-type': 'application/json' });
  const STYLES = [
    { id: 'pro', name: 'Photo pro', prompt: 'Turn this into a professional, appetizing commercial photograph: balanced studio lighting, rich but natural colors, crisp details. Keep the same subject and composition.' },
    { id: 'huile', name: 'Peinture à l’huile', prompt: 'Repaint this image as a classic oil painting with visible brush strokes and warm tones. Keep the same subject and composition.' },
    { id: 'aquarelle', name: 'Aquarelle', prompt: 'Repaint this image as a delicate watercolor illustration with soft washes and paper texture. Keep the same subject and composition.' },
    { id: 'illustration', name: 'Illustration', prompt: 'Redraw this image as a clean, modern flat illustration with bold shapes and a refined palette. Keep the same subject and composition.' },
    { id: 'affiche', name: 'Affiche vintage', prompt: 'Turn this image into a 1950s vintage advertising poster with lithograph texture and limited colors. Keep the same subject and composition.' },
    { id: 'crayon', name: 'Croquis au crayon', prompt: 'Redraw this image as a detailed graphite pencil sketch on cream paper. Keep the same subject and composition.' },
    { id: 'noel', name: 'Ambiance de Noël', prompt: 'Add a cozy Christmas atmosphere to this image: warm bokeh lights, subtle snow, festive mood. Keep the main subject unchanged.' },
    { id: 'printemps', name: 'Ambiance de printemps', prompt: 'Add a fresh spring atmosphere to this image: soft natural daylight, light pastel tones, a few flowers. Keep the main subject unchanged.' },
  ];
  const b64toBlob = (b64, type = 'image/png') => { const bin = atob(b64), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type }); };
  // Retouche d'une photo par IA → nouvelle image (Blob)
  async function stylize(provider, file, prompt) {
    const p = get(provider); if (!p.key) throw new Error('Ajoute ta clé ' + PROVIDERS[provider].name + ' dans Paramètres › Intelligence artificielle');
    if (provider === 'openai') {
      const fd = new FormData(); fd.append('model', p.model); fd.append('image', file, file.name || 'image.png'); fd.append('prompt', prompt);
      const r = await fetch('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { Authorization: 'Bearer ' + p.key }, body: fd });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((j.error && j.error.message) || 'Erreur ' + r.status);
      track('openai', 'Filtres IA sur les photos', p.model, j.usage);
      return b64toBlob(j.data[0].b64_json);
    }
    throw new Error('Ce service ne retouche pas les images');
  }
  // Propositions de textes courts à afficher par-dessus une vidéo
  async function writeText(subject, shop) {
    const ask = `Tu écris pour l'écran d'une boutique (${shop || 'boulangerie-café'}). Propose 5 accroches très courtes (6 mots maximum chacune), en français, pour : ${subject}. Réponds uniquement par les 5 accroches, une par ligne, sans numéro ni guillemets.`;
    if (ready('anthropic')) {
      const p = get('anthropic');
      const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: anthropicHeaders(p.key), body: JSON.stringify({ model: p.model, max_tokens: 300, messages: [{ role: 'user', content: ask }] }) });
      const j = await r.json(); if (!r.ok) throw new Error((j.error && j.error.message) || 'Erreur ' + r.status);
      track('anthropic', 'Accroches et textes', p.model, j.usage);
      return j.content.map(c => c.text || '').join('').split('\n').map(s => s.trim()).filter(Boolean).slice(0, 5);
    }
    if (ready('openai')) {
      const p = get('openai');
      const r = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer ' + p.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: p.textModel || 'gpt-4o-mini', messages: [{ role: 'user', content: ask }] }) });
      const j = await r.json(); if (!r.ok) throw new Error((j.error && j.error.message) || 'Erreur ' + r.status);
      track('openai', 'Accroches et textes', p.textModel || 'gpt-4o-mini', j.usage);
      return j.choices[0].message.content.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 5);
    }
    throw new Error('Ajoute une clé Anthropic ou OpenAI dans Paramètres › Intelligence artificielle');
  }
  // ---- Animation d'une photo en vidéo (Google Gemini Omni Flash, API Interactions)
  // Tarif public par seconde de vidéo produite, selon la définition
  const VIDEO_RATE = { '360p': 0.03, '720p': 0.10, '1080p': 0.15, '4k': 0.30 };
  const G = 'https://generativelanguage.googleapis.com/v1beta/';
  const MOTIONS = [
    { id: 'vapeur', name: 'Vapeur légère', prompt: 'Gentle wisps of steam rise slowly, soft natural light, the camera stays still. Calm, appetizing bakery atmosphere.' },
    { id: 'travelling', name: 'Travelling lent', prompt: 'A slow, smooth cinematic dolly move across the scene, shallow depth of field, warm bakery lighting.' },
    { id: 'zoom', name: 'Zoom doux', prompt: 'A slow, gentle push-in towards the main subject, subtle light shimmer, everything else stays still.' },
    { id: 'lumiere', name: 'Lumière du matin', prompt: 'Warm morning sunlight slowly sweeps across the scene, light dust particles float in the air, static camera.' },
    { id: 'vivant', name: 'Ambiance vivante', prompt: 'Subtle lifelike motion in the scene, soft background movement and bokeh, cozy French bakery café ambience, static camera.' },
  ];
  const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
  // Cherche la vidéo dans la réponse, quelle que soit sa forme exacte (steps[].content[], outputs[]…)
  function findVideo(o, depth = 0) {
    if (!o || typeof o !== 'object' || depth > 8) return null;
    if ((o.type === 'video' || /^video\//.test(o.mime_type || o.mimeType || '')) && (o.uri || o.data)) return o;
    for (const v of Array.isArray(o) ? o : Object.values(o)) { const f = findVideo(v, depth + 1); if (f) return f; }
    return null;
  }
  async function animate(photo, prompt, opts = {}, onStatus = () => {}) {
    const p = get('google'); if (!p.key) throw new Error('Ajoute ta clé Google (Gemini) dans Paramètres › Intelligence artificielle');
    const res = opts.resolution || '720p', H = { 'x-goog-api-key': p.key, 'Content-Type': 'application/json' };
    onStatus('Envoi de la photo à Google…');
    const body = { model: p.model, input: [{ type: 'image', data: await b64(photo), mime_type: photo.type || 'image/jpeg' }, { type: 'text', text: prompt }],
      generation_config: { video_config: { task: 'image_to_video' } },
      response_format: { type: 'video', resolution: res, aspect_ratio: opts.aspect || '16:9', delivery: 'uri' }, store: false, stream: false };
    let r = await fetch(G + 'interactions', { method: 'POST', headers: H, body: JSON.stringify(body) });
    let j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j.error && j.error.message) || 'Erreur ' + r.status);
    // Si Google répond « en cours », on attend le résultat
    const t0 = Date.now();
    while (!findVideo(j) && j.id && /progress|running|pending|queued|processing/i.test(String(j.status || j.state || ''))) {
      if (Date.now() - t0 > 10 * 60000) throw new Error('Délai dépassé (10 min)');
      onStatus('Google crée la vidéo… ' + Math.round((Date.now() - t0) / 1000) + ' s');
      await new Promise(s => setTimeout(s, 5000));
      r = await fetch(G + 'interactions/' + encodeURIComponent(j.id), { headers: H }); j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((j.error && j.error.message) || 'Erreur ' + r.status);
    }
    if (/fail|error|cancel/i.test(String(j.status || ''))) throw new Error((j.error && j.error.message) || 'La génération a échoué');
    const v = findVideo(j); if (!v) throw new Error('Google n’a pas renvoyé de vidéo (contenu refusé ou format de réponse inattendu)');
    let blob;
    if (v.data) blob = new Blob([Uint8Array.from(atob(v.data), c => c.charCodeAt(0))], { type: 'video/mp4' });
    else {
      onStatus('Téléchargement de la vidéo…');
      const fileId = (String(v.uri).match(/files\/([^/:?]+)/) || [])[1];
      if (fileId) { // le fichier peut ne pas être prêt tout de suite
        for (let i = 0; i < 60; i++) { const s = await (await fetch(G + 'files/' + fileId, { headers: H })).json().catch(() => ({})); if (!s.state || s.state === 'ACTIVE') break; if (s.state === 'FAILED') throw new Error('Le fichier vidéo a échoué'); await new Promise(x => setTimeout(x, 3000)); }
      }
      const url = /:download/.test(v.uri) ? v.uri : fileId ? G + 'files/' + fileId + ':download?alt=media' : v.uri;
      const d = await fetch(url, { headers: { 'x-goog-api-key': p.key } });
      if (!d.ok) throw new Error('Téléchargement impossible (' + d.status + ')');
      blob = await d.blob(); if (!/^video/.test(blob.type)) blob = new Blob([blob], { type: 'video/mp4' });
    }
    // Coût : d'après les jetons renvoyés si présents, sinon d'après la durée réelle de la vidéo
    let seconds = 0; try { seconds = await new Promise(res => { const el = document.createElement('video'); el.preload = 'metadata'; el.onloadedmetadata = () => res(el.duration || 0); el.onerror = () => res(0); el.src = URL.createObjectURL(blob); }); } catch {}
    const u = j.usage || j.usage_metadata || j.usageMetadata || null, outTok = u && (u.total_output_tokens || u.output_tokens || u.candidatesTokenCount), inTok = u && (u.total_input_tokens || u.input_tokens || u.promptTokenCount);
    const cost = outTok ? outTok * 17.5 / 1e6 + (inTok || 0) * 1.5 / 1e6 : (seconds || 8) * (VIDEO_RATE[res] || 0.1);
    if (onUsage) try { onUsage('google', 'Animation de photos', cost); } catch {}
    return { blob, seconds, cost };
  }
  // Légende de publication pour Facebook / Instagram
  async function writePost(subject, o = {}) {
    const ask = `Tu es le community manager de ${o.shop || 'une boulangerie-café française'}. Écris une légende ${o.network === 'instagram' ? 'Instagram' : o.network === 'facebook' ? 'Facebook' : 'pour Facebook et Instagram'} en français, ton ${o.tone || 'chaleureux et gourmand'}, pour : ${subject}.
${o.details ? 'Informations à inclure : ' + o.details + '.\n' : ''}Règles : 2 à 4 phrases courtes, 2 ou 3 émojis bien choisis, une invitation à passer en boutique, puis une ligne de ${o.hashtags === false ? '0' : '5 à 8'} hashtags pertinents (dont la ville si elle est donnée). 600 caractères maximum. Réponds uniquement par la légende, sans guillemets ni commentaire.`;
    if (ready('anthropic')) {
      const p = get('anthropic');
      const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: anthropicHeaders(p.key), body: JSON.stringify({ model: p.model, max_tokens: 700, messages: [{ role: 'user', content: ask }] }) });
      const j = await r.json(); if (!r.ok) throw new Error((j.error && j.error.message) || 'Erreur ' + r.status);
      track('anthropic', 'Textes réseaux sociaux', p.model, j.usage);
      return j.content.map(c => c.text || '').join('').trim();
    }
    if (ready('openai')) {
      const p = get('openai');
      const r = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer ' + p.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: p.textModel || 'gpt-4o-mini', messages: [{ role: 'user', content: ask }] }) });
      const j = await r.json(); if (!r.ok) throw new Error((j.error && j.error.message) || 'Erreur ' + r.status);
      track('openai', 'Textes réseaux sociaux', p.textModel || 'gpt-4o-mini', j.usage);
      return j.choices[0].message.content.trim();
    }
    throw new Error('Ajoute une clé Anthropic ou OpenAI dans Paramètres › Intelligence artificielle');
  }
  return { PROVIDERS, STYLES, MOTIONS, writePost, VIDEO_RATE, animate, PRICES, conf, setConf, get, ready, test, stylize, writeText, set onUsage(f) { onUsage = f; } };
})();

// ---------------------------------------------------------------------
//  Meta : publication sur une page Facebook et un compte Instagram professionnel
//  (Facebook Login for Business, SDK JavaScript, API Graph). Les jetons restent sur cet ordinateur.
// ---------------------------------------------------------------------
const META = (() => {
  const V = 'v25.0', G = 'https://graph.facebook.com/' + V + '/', GV = 'https://graph-video.facebook.com/' + V + '/';
  const SCOPE = 'pages_show_list,pages_read_engagement,pages_manage_posts,business_management,instagram_basic,instagram_content_publish';
  const conf = () => jget('odm-meta', {});
  const setConf = c => jset('odm-meta', c);
  let sdkReady = null;
  function sdk() {
    const id = conf().appId; if (!id) return Promise.reject(new Error('Renseigne d’abord l’identifiant de ton application Meta (Réseaux sociaux › Comptes)'));
    if (!sdkReady) sdkReady = loadScript('https://connect.facebook.net/fr_FR/sdk.js').then(() => { FB.init({ appId: id, version: V, cookie: false, xfbml: false }); });
    return sdkReady;
  }
  const reset = () => { sdkReady = null; };
  // Connexion (fenêtre Facebook) → jeton utilisateur, rendu durable (60 jours) si la clé secrète est renseignée
  async function login() {
    await sdk();
    const r = await new Promise(res => FB.login(res, { scope: SCOPE, auth_type: 'rerequest', return_scopes: true }));
    if (!r || !r.authResponse) throw new Error('Connexion à Facebook annulée');
    let token = r.authResponse.accessToken, exp = Date.now() + (r.authResponse.expiresIn || 3600) * 1000;
    const c = conf();
    if (c.secret) {
      try {
        const x = await (await fetch(G + 'oauth/access_token?' + new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: c.appId, client_secret: c.secret, fb_exchange_token: token }))).json();
        if (x.access_token) { token = x.access_token; exp = Date.now() + (x.expires_in || 60 * 86400) * 1000; }
      } catch {}
    }
    setConf({ ...c, token, exp, granted: r.authResponse.grantedScopes || '' });
    return token;
  }
  function logout() { const c = conf(); delete c.token; delete c.exp; delete c.pages; setConf(c); }
  const connected = () => { const c = conf(); return !!(c.token && c.exp > Date.now() + 60000); };
  const daysLeft = () => { const c = conf(); return c.exp ? Math.max(0, Math.floor((c.exp - Date.now()) / 86400000)) : 0; };
  async function userToken(interactive = true) { if (connected()) return conf().token; if (!interactive) throw new Error('Connexion Facebook expirée : reconnecte-toi dans Réseaux sociaux › Comptes'); return login(); }
  async function api(path, params = {}, method = 'GET', token, host = G) {
    let url = host + path, opt = { method };
    if (method === 'GET' || method === 'DELETE') url += '?' + new URLSearchParams({ ...params, access_token: token });
    else { const fd = new FormData(); Object.entries({ ...params, access_token: token }).forEach(([k, v]) => { if (v !== undefined && v !== null) v instanceof Blob ? fd.append(k, v, v.name || 'media') : fd.append(k, String(v)); }); opt.body = fd; }
    const r = await fetch(url, opt); const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error((j.error && (j.error.error_user_msg || j.error.message)) || 'Erreur Meta ' + r.status);
    return j;
  }
  // Pages Facebook gérées + compte Instagram professionnel relié
  async function pages(interactive = true) {
    const t = await userToken(interactive);
    const j = await api('me/accounts', { fields: 'id,name,access_token,picture{url},instagram_business_account{id,username,profile_picture_url}', limit: 50 }, 'GET', t);
    const list = (j.data || []).map(p => ({ id: p.id, name: p.name, token: p.access_token, pic: p.picture && p.picture.data && p.picture.data.url, ig: p.instagram_business_account ? { id: p.instagram_business_account.id, username: p.instagram_business_account.username, pic: p.instagram_business_account.profile_picture_url } : null }));
    setConf({ ...conf(), pages: list.map(p => ({ id: p.id, name: p.name, pic: p.pic, ig: p.ig })) });
    return list;
  }
  async function page(id, interactive) { const l = await pages(interactive); const p = l.find(x => x.id === id) || l[0]; if (!p) throw new Error('Aucune page Facebook trouvée pour ce compte'); return p; }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  // ---- Facebook
  async function publishFacebook(p, { file, kind, caption, when }) {
    const sched = when ? { published: false, scheduled_publish_time: Math.floor(when / 1000) } : {};
    let j;
    if (kind === 'image') j = await api(p.id + '/photos', { source: file, caption, ...sched }, 'POST', p.token);
    else if (kind === 'video') j = await api(p.id + '/videos', { source: file, description: caption, ...sched }, 'POST', p.token, GV);
    else j = await api(p.id + '/feed', { message: caption, ...sched }, 'POST', p.token);
    const postId = j.post_id || j.id; let url = '';
    try { const q = await api(postId, { fields: 'permalink_url' }, 'GET', p.token); url = q.permalink_url || ''; } catch {}
    return { id: postId, url: url || (kind === 'video' ? 'https://www.facebook.com/' + j.id : '') };
  }
  // ---- Instagram (les photos doivent être sur une adresse publique : on passe par une photo Facebook non publiée, supprimée ensuite)
  async function container(p, id, onStatus) {
    for (let i = 0; i < 120; i++) {
      const s = await api(id, { fields: 'status_code,status' }, 'GET', p.token);
      if (s.status_code === 'FINISHED' || s.status_code === 'PUBLISHED') return;
      if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error('Instagram a refusé le média' + (s.status ? ' : ' + s.status : ''));
      onStatus && onStatus('Instagram prépare le média…'); await wait(4000);
    }
    throw new Error('Instagram met trop de temps à préparer le média');
  }
  async function publishInstagram(p, { file, kind, caption, story }, onStatus) {
    if (!p.ig) throw new Error('Aucun compte Instagram professionnel relié à la page « ' + p.name + ' »');
    const ig = p.ig.id; let cont, temp = null;
    if (kind === 'image') {
      onStatus && onStatus('Préparation de la photo pour Instagram…');
      const ph = await api(p.id + '/photos', { source: file, published: false, temporary: true }, 'POST', p.token); temp = ph.id;
      const im = await api(ph.id, { fields: 'images' }, 'GET', p.token); const url = im.images && im.images[0] && im.images[0].source;
      if (!url) throw new Error('Adresse temporaire de la photo introuvable');
      cont = (await api(ig + '/media', story ? { image_url: url, media_type: 'STORIES' } : { image_url: url, caption }, 'POST', p.token)).id;
    } else if (kind === 'video') {
      const base = story ? { media_type: 'STORIES' } : { media_type: 'REELS', caption, share_to_feed: true };
      onStatus && onStatus('Envoi de la vidéo à Instagram…');
      try {
        const c = await api(ig + '/media', { ...base, upload_type: 'resumable' }, 'POST', p.token);
        const up = await fetch(c.uri, { method: 'POST', headers: { Authorization: 'OAuth ' + p.token, offset: '0', file_size: String(file.size) }, body: file });
        if (!up.ok) throw new Error('rupload ' + up.status);
        cont = c.id;
      } catch (e) { // repli : vidéo Facebook non publiée, puis adresse publique de la vidéo
        const v = await api(p.id + '/videos', { source: file, published: false }, 'POST', p.token, GV); temp = v.id;
        let src = ''; for (let i = 0; i < 60 && !src; i++) { try { src = (await api(v.id, { fields: 'source' }, 'GET', p.token)).source || ''; } catch {} if (!src) await wait(5000); }
        if (!src) throw new Error('La vidéo n’a pas pu être préparée pour Instagram');
        cont = (await api(ig + '/media', { ...base, video_url: src }, 'POST', p.token)).id;
      }
    } else throw new Error('Instagram exige une photo ou une vidéo');
    await container(p, cont, onStatus);
    const pub = await api(ig + '/media_publish', { creation_id: cont }, 'POST', p.token);
    if (temp) api(temp, {}, 'DELETE', p.token).catch(() => {});
    let url = ''; try { url = (await api(pub.id, { fields: 'permalink' }, 'GET', p.token)).permalink || ''; } catch {}
    return { id: pub.id, url };
  }
  async function limit(p) { try { const j = await api(p.ig.id + '/content_publishing_limit', { fields: 'quota_usage,config' }, 'GET', p.token); const d = (j.data || [])[0] || {}; return { used: d.quota_usage || 0, max: (d.config && d.config.quota_total) || 100 }; } catch { return null; } }
  return { V, SCOPE, conf, setConf, reset, login, logout, connected, daysLeft, pages, page, publishFacebook, publishInstagram, limit };
})();

// ---------------------------------------------------------------------
//  GitHub : publication de l'icône de l'application (menu Démarrer)
// ---------------------------------------------------------------------
const GH = (() => {
  const guess = () => {
    const h = location.hostname, seg = location.pathname.split('/').filter(Boolean)[0];
    return h.endsWith('.github.io') ? h.split('.')[0] + '/' + (seg || h) : 'marciocasqueira/o-display-manager';
  };
  const conf = () => ({ token: '', repo: guess(), ...jget('odm-gh', {}) });
  const setConf = c => jset('odm-gh', c);
  const api = (path, opts = {}) => fetch('https://api.github.com/repos/' + conf().repo + path, { ...opts, headers: { Authorization: 'Bearer ' + conf().token, Accept: 'application/vnd.github+json', ...(opts.headers || {}) } });
  const b64 = async blob => { const buf = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000)); return btoa(s); };
  async function put(path, blob, message) {
    const cur = await api('/contents/' + path); const sha = cur.ok ? (await cur.json()).sha : undefined;
    const r = await api('/contents/' + path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message, content: await b64(blob), ...(sha ? { sha } : {}) }) });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(r.status === 401 ? 'Jeton GitHub refusé' : r.status === 403 || r.status === 404 ? 'Le jeton n’a pas le droit d’écrire dans ' + conf().repo : (j.message || 'Erreur ' + r.status)); }
  }
  async function test() { const r = await api(''); if (!r.ok) throw new Error(r.status === 401 ? 'Jeton refusé' : 'Dépôt introuvable ou inaccessible'); const j = await r.json(); if (!j.permissions || !j.permissions.push) throw new Error('Le jeton ne peut pas écrire dans ce dépôt'); return true; }
  // files : [[nom, Blob]] → icons/<nom> ; met aussi à jour le manifeste pour forcer le rafraîchissement
  async function publishIcons(files, onStatus = () => {}) {
    const c = conf(); if (!c.token) throw new Error('Renseigne d’abord ton jeton GitHub');
    for (const [name, blob] of files) { onStatus('Envoi de ' + name + '…'); await put('icons/' + name, blob, 'Icône de l’application : ' + name); }
    onStatus('Mise à jour du manifeste…');
    const cur = await api('/contents/manifest.webmanifest'); const j = await cur.json();
    const man = JSON.parse(decodeURIComponent(escape(atob(j.content.replace(/\n/g, '')))));
    const v = Date.now().toString(36);
    const fix = s => s.replace(/\?v=[^"]*$/, '') + '?v=' + v;
    man.icons = man.icons.map(i => ({ ...i, src: fix(i.src) }));
    (man.shortcuts || []).forEach(s => { s.icons = (s.icons || []).map(i => ({ ...i, src: fix(i.src) })); });
    await put('manifest.webmanifest', new Blob([JSON.stringify(man, null, 2)], { type: 'application/json' }), 'Nouvelle icône de l’application');
    onStatus('');
  }
  return { conf, setConf, test, publishIcons };
})();
