// ---------- Démarrage ----------
(function boot() {
  // Fenêtre de connexion Microsoft : laisser MSAL lire la réponse, ne rien afficher.
  if (window.opener && /[#&?](code|error)=/.test(location.hash + location.search)) { document.body.innerHTML = '<p style="font:15px Inter,sans-serif;padding:24px">Connexion en cours…</p>'; return; }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  const q = new URLSearchParams(location.search);
  if (q.has('ecran')) Screen.init(q.get('ecran') || 'ecran-1');
  else Admin.init();
})();
