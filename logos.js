// O Display Manager — logos fournis avec l'application (SVG).
'use strict';
const LOGOS = (() => {
  let n = 0;
  const gold = id => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F6D58A"/><stop offset=".5" stop-color="#E0B058"/><stop offset="1" stop-color="#B9822E"/></linearGradient>`;
  const ring = id => `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#EAD3A8"/><stop offset=".4" stop-color="#E6B65A"/><stop offset=".75" stop-color="#C9963A"/><stop offset="1" stop-color="#EAD3A8"/></linearGradient>`;
  function ticks(g) {
    let t = '';
    for (let i = 0; i < 24; i++) {
      const a = (i * 15 - 90) * Math.PI / 180, r2 = i % 6 === 0 ? 330 : 318;
      t += `<line x1="${(500 + 300 * Math.cos(a)).toFixed(0)}" y1="${(500 + 300 * Math.sin(a)).toFixed(0)}" x2="${(500 + r2 * Math.cos(a)).toFixed(0)}" y2="${(500 + r2 * Math.sin(a)).toFixed(0)}" stroke="${i >= 2 && i <= 7 ? `url(#${g})` : '#5A4626'}" stroke-width="${i % 6 === 0 ? 10 : 7}" stroke-linecap="round"/>`;
    }
    return t;
  }
  // Le « O » calligraphié avec le bouton lecture, centré sur (cx, cy), à l'échelle k (1 = icône 1000 px)
  const mark = (g, cx, cy, k, bg = '#050505') => `<g transform="translate(${cx} ${cy}) scale(${k}) translate(-500 -500)"><g transform="rotate(-14 500 500)"><ellipse cx="500" cy="500" rx="185" ry="232" fill="url(#${g})"/><ellipse cx="515" cy="491" rx="128" ry="198" fill="${bg}"/></g><path d="M466 420 L466 580 L594 500 Z" fill="url(#${g})" stroke="url(#${g})" stroke-width="12" stroke-linejoin="round"/></g>`;
  const icon = (withTicks = true, square = false) => { const g = 'odl' + (++n); return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000"><defs>${gold(g)}</defs>${square ? '<rect width="1000" height="1000" fill="#050505"/>' : '<rect x="40" y="40" width="920" height="920" rx="210" fill="#050505" stroke="#C9963A" stroke-width="10"/>'}${withTicks ? ticks(g) : ''}${mark(g, 500, 500, 1)}</svg>`; };
  const SCRIPT = "font-family=\"'Great Vibes', cursive\"", CAPS = 'font-family="Montserrat, Inter, sans-serif" font-weight="700"';
  const large = {
    horizontal: { name: 'Horizontal', svg() { const g = 'odl' + (++n); return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 200"><defs>${gold(g)}</defs><rect x="4" y="4" width="192" height="192" rx="44" fill="#050505" stroke="#C9963A" stroke-width="2"/>${mark(g, 100, 100, .19)}<text x="226" y="112" ${SCRIPT} font-size="96" fill="url(#${g})">O Display</text><text x="232" y="166" ${CAPS} font-size="30" letter-spacing="14" fill="url(#${g})">MANAGER</text></svg>`; } },
    medaillon: { name: 'Médaillon', svg() { const g = 'odl' + (++n), r = 'odr' + n; return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000"><defs>${gold(g)}${ring(r)}</defs><circle cx="500" cy="500" r="482" fill="#050505" stroke="url(#${r})" stroke-width="18"/>${mark(g, 300, 470, .82)}<text x="452" y="552" ${SCRIPT} font-size="152" fill="url(#${g})">Display</text><line x1="150" y1="690" x2="400" y2="690" stroke="url(#${g})" stroke-width="3"/><circle cx="430" cy="690" r="7" fill="url(#${g})"/><path d="M470 690 L500 674 L530 690 L500 706 Z" fill="url(#${g})"/><circle cx="570" cy="690" r="7" fill="url(#${g})"/><line x1="600" y1="690" x2="850" y2="690" stroke="url(#${g})" stroke-width="3"/><text x="500" y="790" text-anchor="middle" ${CAPS} font-size="58" letter-spacing="22" fill="url(#${g})">MANAGER</text></svg>`; } },
    ecran: { name: 'Écran doré', svg() { const g = 'odl' + (++n), r = 'odr' + n; return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 760"><defs>${gold(g)}${ring(r)}</defs><rect width="1000" height="760" rx="60" fill="#050505"/><rect x="230" y="70" width="540" height="340" rx="28" fill="#0E0C0A" stroke="url(#${r})" stroke-width="14"/><path d="M455 412 L440 468 L560 468 L545 412" fill="none" stroke="url(#${r})" stroke-width="12" stroke-linejoin="round"/><line x1="400" y1="474" x2="600" y2="474" stroke="url(#${r})" stroke-width="12" stroke-linecap="round"/>${mark(g, 500, 235, .5, '#0E0C0A')}<text x="500" y="630" text-anchor="middle" ${SCRIPT} font-size="140" fill="url(#${g})">O Display</text><text x="500" y="712" text-anchor="middle" ${CAPS} font-size="46" letter-spacing="20" fill="url(#${g})">MANAGER</text></svg>`; } },
    icone: { name: 'Icône à cadran', svg: () => icon(true) },
  };
  const small = {
    icone: { name: 'Icône à cadran', svg: () => icon(true) },
    simple: { name: 'O doré', svg: () => icon(false) },
    plein: { name: 'O doré, fond plein', svg: () => icon(false, true) },
  };
  const isBuiltin = v => typeof v === 'string' && v.startsWith('builtin:');
  const get = (kind, v) => (kind === 'small' ? small : large)[String(v).slice(8)] || null;
  const dataUrl = svg => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  return { large, small, isBuiltin, get, dataUrl };
})();
