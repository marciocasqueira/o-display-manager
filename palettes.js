// O Display Manager — palettes de l'interface (25 claires, 25 sombres).
// Chaque palette : teinte de fond (h, s) et couleur d'accent. Les nuances sont calculées.
'use strict';
const PALETTES = (() => {
  const L = [
    ['classique', 'Classique', 220, 0, '#0071E3'], ['graphite', 'Graphite', 220, 4, '#3A3A3C'], ['ciel', 'Ciel', 205, 40, '#0A7CC2'],
    ['ocean', 'Océan', 195, 35, '#00718F'], ['turquoise', 'Turquoise', 175, 30, '#00857A'], ['menthe', 'Menthe', 155, 30, '#1E8A5A'],
    ['sauge', 'Sauge', 120, 14, '#4E7A4A'], ['foret', 'Forêt', 140, 18, '#2C6E49'], ['olive', 'Olive', 70, 18, '#6B7323'],
    ['citron', 'Citron', 55, 45, '#8A7300'], ['moutarde', 'Moutarde', 42, 45, '#A0670A'], ['sable', 'Sable', 38, 30, '#9A6A24'],
    ['caramel', 'Caramel', 30, 35, '#A4581E'], ['peche', 'Pêche', 22, 55, '#C2552E'], ['terracotta', 'Terracotta', 14, 35, '#B0452A'],
    ['corail', 'Corail', 6, 55, '#D0413A'], ['framboise', 'Framboise', 345, 45, '#C21E56'], ['rose', 'Rose poudré', 340, 35, '#B83C6E'],
    ['bordeaux', 'Bordeaux', 350, 25, '#8E1F3A'], ['prune', 'Prune', 300, 18, '#7D3C7A'], ['lilas', 'Lilas', 275, 35, '#7A4FC0'],
    ['lavande', 'Lavande', 255, 40, '#5E5CE6'], ['indigo', 'Indigo', 235, 30, '#3F51B5'], ['ardoise', 'Ardoise', 215, 14, '#46607A'],
    ['mono', 'Monochrome', 0, 0, '#1D1D1F'],
  ];
  const D = [
    ['nuit', 'Nuit', 220, 0, '#0A84FF'], ['graphite', 'Graphite', 220, 4, '#AEAEB2'], ['minuit', 'Minuit', 225, 30, '#5E8BFF'],
    ['abysse', 'Abysse', 200, 35, '#40C8E0'], ['lagon', 'Lagon', 180, 30, '#30D5C8'], ['jade', 'Jade', 155, 25, '#30D158'],
    ['foret', 'Forêt', 140, 20, '#63D28A'], ['mousse', 'Mousse', 100, 18, '#A8D45A'], ['olive', 'Olive', 70, 18, '#C9C24A'],
    ['ambre', 'Ambre', 45, 35, '#FFB340'], ['or', 'Or', 40, 30, '#E6B65A'], ['cuivre', 'Cuivre', 28, 30, '#E39A5A'],
    ['braise', 'Braise', 18, 40, '#FF7A45'], ['corail', 'Corail', 8, 40, '#FF6B61'], ['rubis', 'Rubis', 355, 35, '#FF4D6D'],
    ['framboise', 'Framboise', 340, 35, '#FF5C9A'], ['bordeaux', 'Bordeaux', 345, 30, '#E2577B'], ['prune', 'Prune', 300, 22, '#D97BE0'],
    ['orchidee', 'Orchidée', 285, 30, '#BF5AF2'], ['lavande', 'Lavande', 260, 30, '#9F8CFF'], ['indigo', 'Indigo', 240, 30, '#7D7AFF'],
    ['ardoise', 'Ardoise', 215, 16, '#8FB0D0'], ['acier', 'Acier', 210, 8, '#64D2FF'], ['cafe', 'Café', 25, 18, '#D2A679'],
    ['oled', 'Noir absolu', 0, 0, '#FFFFFF'],
  ];
  const hsl = (h, s, l) => `hsl(${h} ${s}% ${l}%)`;
  const light = L.map(([id, name, h, s, accent]) => ({ id, name, accent, vars: {
    '--bg': hsl(h, Math.min(s, 30) * .6, 99.5), '--side': hsl(h, s * .55, 96.5), '--fill': hsl(h, s * .5, 94.5), '--sel': hsl(h, s * .55, 89.5),
    '--line': hsl(h, s * .35, 89), '--ink': hsl(h, Math.min(s, 20) * .5, 12), '--sub': hsl(h, Math.min(s, 20) * .5, 43), '--faint': hsl(h, Math.min(s, 20) * .4, 56),
    '--card': '#FFFFFF', '--sheet': hsl(h, Math.min(s, 30) * .5, 99.5), '--blue': accent, '--blue-ink': '#FFFFFF' } }));
  const dark = D.map(([id, name, h, s, accent]) => ({ id, name, accent, vars: {
    '--bg': id === 'oled' ? '#000000' : hsl(h, s * .5, 5), '--side': id === 'oled' ? '#0A0A0A' : hsl(h, s * .45, 10.5), '--fill': id === 'oled' ? '#141414' : hsl(h, s * .45, 12),
    '--sel': id === 'oled' ? '#262626' : hsl(h, s * .45, 19), '--line': id === 'oled' ? '#1F1F1F' : hsl(h, s * .35, 17), '--ink': hsl(h, Math.min(s, 20) * .3, 96),
    '--sub': hsl(h, Math.min(s, 20) * .3, 64), '--faint': hsl(h, Math.min(s, 20) * .25, 55), '--card': hsl(h, s * .45, 11), '--sheet': hsl(h, s * .45, 11),
    '--blue': accent, '--blue-ink': ['oled', 'graphite', 'or', 'ambre', 'olive', 'mousse', 'acier', 'lagon', 'abysse', 'jade', 'foret', 'cafe', 'cuivre'].includes(id) ? '#000000' : '#FFFFFF' } }));
  // Palette maison (par défaut), dans l'esprit d'Ô Délices Production : bleu pétrole, gris bleutés, accents dorés
  light.unshift({ id: 'delices', name: 'Ô Délices', accent: '#2E6475', vars: {
    '--bg': '#F2F5F7', '--side': '#EAEFF2', '--fill': '#E9EEF1', '--sel': '#DCE6EB', '--line': '#DDE4E8', '--ink': '#16252D', '--sub': '#5D6E78', '--faint': '#8A99A2',
    '--card': '#FFFFFF', '--sheet': '#FFFFFF', '--blue': '#2E6475', '--blue-ink': '#FFFFFF', '--gold': '#B8892E', '--hero': 'linear-gradient(120deg,#E6EDF1,#F4F7F9)' } });
  dark.unshift({ id: 'delices', name: 'Ô Délices', accent: '#5BB9CC', vars: {
    '--bg': '#0C1216', '--side': '#141C22', '--fill': '#1A252C', '--sel': '#22323B', '--line': '#24323B', '--ink': '#EAF0F3', '--sub': '#9DADB6', '--faint': '#7B8C95',
    '--card': '#162026', '--sheet': '#162026', '--blue': '#5BB9CC', '--blue-ink': '#08171C', '--gold': '#D9AE55', '--hero': 'linear-gradient(120deg,#183038,#132228)' } });
  return { light, dark };
})();

// Applique le thème (auto / clair / sombre) et les palettes choisies sur cet ordinateur.
const Appearance = (() => {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const get = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
  try { if (!localStorage.getItem('odm-style-2')) { localStorage.removeItem('odm-pal-light'); localStorage.removeItem('odm-pal-dark'); localStorage.setItem('odm-style-2', '1'); } } catch {}
  function apply() {
    const mode = get('odm-theme', 'auto');
    const dark = mode === 'dark' || (mode === 'auto' && mq.matches);
    const pal = (dark ? PALETTES.dark : PALETTES.light).find(p => p.id === get(dark ? 'odm-pal-dark' : 'odm-pal-light', '')) || (dark ? PALETTES.dark[0] : PALETTES.light[0]);
    const root = document.documentElement;
    root.dataset.theme = dark ? 'dark' : 'light';
    ['--gold', '--hero'].forEach(k => root.style.removeProperty(k));
    Object.entries(pal.vars).forEach(([k, v]) => root.style.setProperty(k, v));
    // Thème forcé : on l'annonce au navigateur pour qu'il ne l'assombrisse/éclaircisse pas lui-même (mode sombre automatique d'Edge/Chrome)
    const forced = mode !== 'auto';
    root.style.colorScheme = forced ? (dark ? 'only dark' : 'only light') : (dark ? 'dark' : 'light');
    let meta = document.querySelector('meta[name=color-scheme]');
    if (!meta) { meta = document.createElement('meta'); meta.name = 'color-scheme'; document.head.appendChild(meta); }
    meta.content = forced ? (dark ? 'only dark' : 'only light') : 'light dark';
    document.querySelectorAll('meta[name=theme-color]').forEach(m => m.setAttribute('content', pal.vars['--side']));
    return { mode, dark, pal };
  }
  mq.addEventListener ? mq.addEventListener('change', apply) : mq.addListener(apply);
  return { apply };
})();
Appearance.apply();
