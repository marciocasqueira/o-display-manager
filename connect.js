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
  return { cfg, setCfg, redirectUri, accounts, login, logout, upload, download, list, itemSize, quota };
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
  };
  // Tarifs publics en $ par million de jetons (décembre 2026). Les modèles inconnus prennent le tarif de leur famille.
  const PRICES = {
    'claude-sonnet': { in: 2, out: 10 }, 'claude-opus': { in: 4, out: 20 }, 'claude-haiku': { in: 1, out: 5 },
    'gpt-image': { textIn: 5, imageIn: 8, textOut: 10, imageOut: 30 },
    'gpt-4o-mini': { in: 0.15, out: 0.6 }, 'gpt': { in: 2, out: 10 }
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
    const p = get(provider); if (!p.key) throw new Error('Ajoute ta clé ' + PROVIDERS[provider].name + ' dans Réglages › Connexions IA');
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
    throw new Error('Ajoute une clé Anthropic ou OpenAI dans Réglages › Connexions IA');
  }
  return { PROVIDERS, STYLES, PRICES, conf, setConf, get, ready, test, stylize, writeText, set onUsage(f) { onUsage = f; } };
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
