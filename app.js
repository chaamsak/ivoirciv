/* IvoirCiv · carte de civilisation de la Côte d'Ivoire à partir de données publiques */
'use strict';
const $ = s => document.querySelector(s);
const fmt = (x, d = 0) => x == null || Number.isNaN(x) ? '—' : Number(x).toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: d });
const fmtK = x => x == null ? '—' : x >= 1e6 ? fmt(x / 1e6, 2) + ' M' : x >= 1e4 ? fmt(x / 1e3, 0) + ' k' : fmt(x);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const S = { hex: [], regions: {}, outlines: {}, cities: [], assets: [], wonders: [], lines: {}, deps: [], meta: {},
  lens: 'terrain', layers: { cities: true, wonders: true, assets: false, rivers: true, roads: false, borders: true, yields: false },
  view: { x: 0, y: 0, k: 1 }, sel: null, hl: null };

const BIOME = { foret: ['Forêt dense humide', '#2f6b34'], mosaique: ['Mosaïque forêt-savane', '#6d8b3c'], savane: ['Savane guinéenne', '#b3a256'], soudan: ['Savane soudanienne', '#c9a467'] };
const RELIEF = { plaine: 'Plaine', colline: 'Collines', montagne: 'Montagnes' };
const YIELD = [['yF', '🌾', 'Nourriture'], ['yP', '⚙️', 'Production'], ['yG', '💰', 'Or'], ['yS', '🔬', 'Science'], ['yC', '🎭', 'Culture']];
const ASSET_ICON = { power: '⚡', mine: '⛏️', uni: '🎓', park: '🌳', port: '⚓', chu: '🏥', airport: '✈️' };
const DISTRICT_ICON = { 'Campus': '🎓', 'Port': '⚓', 'Pôle hospitalier': '🏥', 'Centre financier': '🏦', 'Zone industrielle': '🏭', 'Centrale': '⚡', 'Mine': '⛏️',
  'Plantations de cacao': '🍫', 'Hévéaculture': '🌳', 'Vergers d’anacarde': '🥜', 'Champs de coton': '☁️', 'Rizières': '🌾', 'Ranch': '🐄', 'Réserve naturelle': '🦛', 'Aéroport': '✈️' };

/* ---------------- color ramps ---------------- */
const RAMPS = {
  viridis: ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725'],
  heat: ['#1a1a2e', '#5b2a86', '#b5338a', '#f2652d', '#fbd54a'],
  rain: ['#f3e4b5', '#a9d18e', '#4fae8f', '#2a7ab0', '#173f8a'],
  red: ['#fff1e0', '#fdc58f', '#f58d4e', '#d84a2b', '#8c1d18'],
  green: ['#f7fcb9', '#addd8e', '#41ab5d', '#1d7a3e', '#0b4224'],
  gold: ['#2b2312', '#6b5121', '#b4862f', '#e0b24a', '#fff0b0'],
  cocoa: ['#f6eadf', '#d9b48f', '#a8723e', '#6b3d1c', '#3a1d0b'],
  blue: ['#eef5ff', '#b6d4f0', '#6aa6d8', '#2f6fb0', '#123e78'],
  purple: ['#f3e9f7', '#d1b3e3', '#a274c7', '#6c3fa0', '#3c1b66'],
  div: ['#2166ac', '#92c5de', '#f7f7f7', '#f4a582', '#b2182b'],
};
function hex2rgb(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
function ramp(name, t) {
  const c = RAMPS[name]; t = Math.max(0, Math.min(1, t)); const f = t * (c.length - 1); const i = Math.min(c.length - 2, Math.floor(f)); const u = f - i;
  const a = hex2rgb(c[i]), b = hex2rgb(c[i + 1]);
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * u)},${Math.round(a[1] + (b[1] - a[1]) * u)},${Math.round(a[2] + (b[2] - a[2]) * u)})`;
}
const rampCss = n => `linear-gradient(90deg,${RAMPS[n].join(',')})`;

/* ---------------- lenses ---------------- */
// hex lenses read a hex field; region lenses read regions[key][field]
const SRC = {
  rgph: 'RGPH 2021 (INS/ANStat), via RDS Côte d\'Ivoire',
  era5: 'ERA5 1991-2020 (Copernicus), via RDS Côte d\'Ivoire',
  nasa: 'NASA POWER 1991-2020, via RDS Côte d\'Ivoire',
  cams: 'CAMS EAC4 2015-2024, via RDS Côte d\'Ivoire',
  ehcvm: 'EHCVM 2021 (2018 si non publié), INS/ANStat',
  portail: 'Profils régionaux, Ministère de l\'Économie (economie-ivoirienne.ci)',
  agri: 'MEMINADERPV/ADERIZ, production 2024 provisoire (profils régionaux)',
  mena: 'MENA 2023-2024 (profils régionaux)',
  sante: 'MSHPCMU 2022 (profils régionaux)',
  artci: 'ARTCI 2025 (profils régionaux)',
  topo: 'ETOPO/Fatiando 10′ (relief lissé)',
};
const LENSES = [
  { id: 'terrain', g: 'Carte', name: 'Terrain', icon: '🗺️', desc: 'Biomes et relief' },
  { id: 'yields', g: 'Carte', name: 'Rendements', icon: '🌾', desc: 'Ressource dominante par case' },
  { id: 'elev', g: 'Carte', name: 'Altitude', icon: '⛰️', f: 'elev', ramp: 'gold', unit: 'm', src: SRC.topo, hex: true },
  { id: 'pop', g: 'Population', name: 'Densité de population', icon: '👥', f: 'pop', ramp: 'heat', unit: 'hab./case', log: true, src: SRC.rgph + ' + localités Wikidata', hex: true },
  { id: 'density', g: 'Population', name: 'Densité régionale', icon: '🏘️', f: 'density', ramp: 'heat', unit: 'hab./km²', log: true, src: SRC.rgph },
  { id: 'poverty', g: 'Société', name: 'Pauvreté', icon: '🪙', f: 'poverty', ramp: 'red', unit: '%', src: SRC.ehcvm },
  { id: 'compl1', g: 'Société', name: 'Achèvement collège', icon: '📘', f: 'compl1', ramp: 'blue', unit: '%', src: SRC.mena },
  { id: 'compl2', g: 'Société', name: 'Achèvement lycée', icon: '🎓', f: 'compl2', ramp: 'blue', unit: '%', src: SRC.mena },
  { id: 'espc', g: 'Société', name: 'Centres de santé', icon: '🏥', f: 'espc_10k', ramp: 'green', unit: 'ESPC / 10 000 hab.', src: SRC.sante },
  { id: 'banks', g: 'Société', name: 'Banques', icon: '🏦', f: 'banks_100k', ramp: 'gold', unit: 'agences* / 100 000 hab.', src: SRC.portail },
  { id: 'mobile', g: 'Société', name: 'Couverture mobile', icon: '📶', f: 'mobile', ramp: 'purple', unit: '% pop.', src: SRC.artci },
  { id: 'cacao', g: 'Agriculture', name: 'Cacao', icon: '🍫', f: 'cacao', ramp: 'cocoa', unit: 't', src: SRC.agri },
  { id: 'hevea', g: 'Agriculture', name: 'Hévéa', icon: '🌳', f: 'hevea', ramp: 'green', unit: 't', src: SRC.agri },
  { id: 'anacarde', g: 'Agriculture', name: 'Anacarde', icon: '🥜', f: 'anacarde', ramp: 'gold', unit: 't', src: SRC.agri },
  { id: 'coton', g: 'Agriculture', name: 'Coton', icon: '☁️', f: 'coton', ramp: 'blue', unit: 't', src: SRC.agri },
  { id: 'riz', g: 'Agriculture', name: 'Riz', icon: '🍚', f: 'riz', ramp: 'green', unit: 't', src: SRC.agri },
  { id: 'igname', g: 'Agriculture', name: 'Igname', icon: '🍠', f: 'igname', ramp: 'cocoa', unit: 't', src: SRC.agri },
  { id: 'cash', g: 'Agriculture', name: 'Valeur bord champ', icon: '💰', f: 'cash_md', ramp: 'gold', unit: 'Md FCFA', src: 'Cacao 2 800, café 1 700, anacarde 425 FCFA/kg × production' },
  { id: 'bovins', g: 'Agriculture', name: 'Élevage bovin', icon: '🐄', f: 'bovins', ramp: 'cocoa', unit: 'têtes', src: 'MIRAH, estimation 2022' },
  { id: 'rain', g: 'Climat', name: 'Pluie', icon: '🌧️', f: 'rain', ramp: 'rain', unit: 'mm/an', src: SRC.era5, hex: true },
  { id: 'temp', g: 'Climat', name: 'Température', icon: '🌡️', f: 'temp', ramp: 'heat', unit: '°C', src: SRC.era5, hex: true },
  { id: 'ghi', g: 'Climat', name: 'Potentiel solaire', icon: '☀️', f: 'ghi', ramp: 'heat', unit: 'kWh/m²/j', src: SRC.nasa, hex: true },
  { id: 'pm25', g: 'Climat', name: 'Particules PM2.5', icon: '🌫️', f: 'pm25', ramp: 'red', unit: 'µg/m³', src: SRC.cams, hex: true },
  { id: 'dt', g: 'Climat', name: 'Réchauffement', icon: '🔥', f: 'dt', ramp: 'red', unit: '°C (2011-25 vs 1991-05)', src: SRC.era5, hex: true },
  { id: 'drain', g: 'Climat', name: 'Évolution des pluies', icon: '💧', f: 'drain', ramp: 'div', unit: '% (2011-25 vs 1991-05)', src: SRC.era5, hex: true, diverge: true, invert: true },
  { id: 'energy', g: 'Énergie et mines', name: 'Énergie et mines', icon: '⚡', desc: 'Centrales (MW) et mines sur la carte' },
];
const LBY = Object.fromEntries(LENSES.map(l => [l.id, l]));

/* ---------------- geometry ---------------- */
let SP, R; const SQ3 = Math.sqrt(3);
const hexXY = (q, r) => [SP * (q + r / 2), -1.5 * R * r];
const llXY = (lon, lat) => [lon * S.meta.kx, -lat * S.meta.ky];
const canvas = $('#map'); const ctx = canvas.getContext('2d');
let W = 0, Hh = 0, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2.5);
  W = canvas.clientWidth; Hh = canvas.clientHeight; canvas.width = W * DPR; canvas.height = Hh * DPR; draw();
}
function fitView() {
  const land = S.hex.filter(h => h.t === 'land');
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const h of land) { const [x, y] = hexXY(h.q, h.r); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const k = Math.min(W / (x1 - x0 + 30), Hh / (y1 - y0 + 30));
  S.view = { k, x: W / 2 - k * (x0 + x1) / 2, y: Hh / 2 - k * (y0 + y1) / 2 };
}
const toScreen = (x, y) => [x * S.view.k + S.view.x, y * S.view.k + S.view.y];
const toWorld = (sx, sy) => [(sx - S.view.x) / S.view.k, (sy - S.view.y) / S.view.k];
function hexAt(sx, sy) {
  const [x, y] = toWorld(sx, sy);
  const r = -y / (1.5 * R), q = x / SP - r / 2;
  let rq = Math.round(q), rr = Math.round(r), rs = Math.round(-q - r);
  const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs - (-q - r));
  if (dq > dr && dq > ds) rq = -rr - rs; else if (dr > ds) rr = -rq - rs;
  return S.H.get(rq + ',' + rr);
}

/* ---------------- lens values ---------------- */
let LV = null; // {get(h)->color, legend}
function quantScale(vals, log) {
  const v = vals.filter(x => x != null && !Number.isNaN(x) && (!log || x > 0)).map(x => log ? Math.log10(x) : x).sort((a, b) => a - b);
  const lo = v[Math.floor(v.length * 0.02)], hi = v[Math.floor(v.length * 0.98) - 1] ?? v[v.length - 1];
  return x => { if (x == null || (log && x <= 0)) return null; const z = log ? Math.log10(x) : x; return (z - lo) / ((hi - lo) || 1); };
}
function buildLens() {
  const L = LBY[S.lens]; const lg = $('#legend');
  $('#lensName').textContent = L.name; $('#lensIcon').textContent = L.icon;
  if (L.id === 'terrain') {
    LV = null;
    lg.innerHTML = `<div class="lt">Terrain</div>` + Object.values(BIOME).map(([n, c]) => `<span class="sw"><i style="background:${c}"></i>${n}</span>`).join('') +
      `<span class="sw"><i style="background:#8a7a68"></i>Montagnes</span><div class="src">Biomes déduits des pluies ERA5 et de la latitude</div>`;
    lg.classList.remove('hidden'); return;
  }
  if (L.id === 'yields') {
    LV = { color: h => { if (h.t !== 'land') return null; const m = YIELD.map(y => [y[0], h[y[0]] || 0]).sort((a, b) => b[1] - a[1])[0];
      const col = { yF: '#7cc35b', yP: '#c9783a', yG: '#e8c547', yS: '#4aa3df', yC: '#c06bd6' }[m[0]]; return shade(col, 0.45 + 0.1 * m[1]); } };
    lg.innerHTML = `<div class="lt">Rendement dominant</div>` + YIELD.map(([f, i, n]) => `<span class="sw">${i} ${n}</span>`).join('') + `<div class="src">Plus la couleur est vive, plus le rendement est élevé (1 à 6)</div>`;
    lg.classList.remove('hidden'); return;
  }
  if (L.id === 'energy') {
    LV = { color: h => h.t === 'land' ? '#3b4a3f' : null };
    S.layers.assets = true; syncToggles();
    lg.innerHTML = `<div class="lt">Énergie et mines</div><span class="sw">⚡ Centrale</span><span class="sw">⛏️ Mine</span><span class="sw">⚓ Port</span><div class="src">Parc 2024 : 991 MW hydro, 1 998 MW thermique, 30 MW solaire (Ministère de l'Économie) + Atinkou 2026</div>`;
    lg.classList.remove('hidden'); return;
  }
  let vals, getv;
  if (L.hex) { getv = h => h.t === 'land' ? h[L.f] : null; vals = S.hex.map(getv); }
  else { getv = h => h.t === 'land' && h.reg ? S.regions[h.reg][L.f] : null; vals = Object.values(S.regions).map(r => r[L.f]); }
  let sc;
  if (L.diverge) { const m = Math.max(...vals.filter(v => v != null).map(Math.abs)); sc = x => x == null ? null : 0.5 + (L.invert ? -1 : 1) * x / (2 * m); }
  else sc = quantScale(vals, L.log);
  LV = { color: h => { const v = getv(h); const t = sc(v); return t == null ? (h.t === 'land' ? '#333' : null) : ramp(L.ramp, t); }, get: getv };
  const vv = vals.filter(v => v != null); const mn = Math.min(...vv), mx = Math.max(...vv);
  lg.innerHTML = `<div class="lt">${L.icon} ${L.name}</div><div class="bar" style="background:${L.invert ? `linear-gradient(90deg,${[...RAMPS[L.ramp]].reverse().join(',')})` : rampCss(L.ramp)}"></div>
    <div class="ends"><span>${fmtNum(mn)}</span><span>${L.unit}</span><span>${fmtNum(mx)}</span></div><div class="src">Source : ${esc(L.src)}${L.hex ? '' : ' · valeur régionale'}</div>`;
  lg.classList.remove('hidden');
}
const fmtNum = v => Math.abs(v) >= 1e5 ? fmtK(v) : Math.abs(v) >= 100 ? fmt(v) : fmt(v, Math.abs(v) < 10 ? 1 : 0);
function shade(hex, f) { const [r, g, b] = hex2rgb(hex); const m = x => Math.round(Math.min(255, x * f + 25 * (1 - f))); return `rgb(${m(r)},${m(g)},${m(b)})`; }

/* ---------------- drawing ---------------- */
const HEXPATH = (() => { const p = []; for (let i = 0; i < 6; i++) { const a = Math.PI / 180 * (60 * i - 30); p.push([Math.cos(a), Math.sin(a)]); } return p; })();
function terrainColor(h) {
  switch (h.t) {
    case 'ocean': return '#123a55';
    case 'lagoon': return '#2a7f95';
    case 'lake': return '#2a6f8f';
    case 'foreign': return '#2a2c27';
  }
  let c = BIOME[h.biome]?.[1] || '#777';
  if (h.relief === 'montagne') c = '#8a7a68';
  const e = Math.min(1, Math.max(0, (h.elev - 50) / 600));
  return shade(c, 0.82 + 0.3 * e);
}
function draw() {
  if (!S.hex.length) return;
  const { k, x: ox, y: oy } = S.view;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.fillStyle = '#0c2230'; ctx.fillRect(0, 0, W, Hh);
  const rs = R * k; const pad = rs * 2;
  const gap = rs > 6 ? 0.94 : 1.0;
  for (const h of S.hex) {
    const sx = h.X * k + ox, sy = h.Y * k + oy;
    if (sx < -pad || sy < -pad || sx > W + pad || sy > Hh + pad) continue;
    let col = LV && h.t === 'land' ? LV.color(h) : terrainColor(h);
    if (!col) col = terrainColor(h);
    if (LV && h.t === 'foreign') col = '#1d1f1b';
    ctx.beginPath();
    for (let i = 0; i < 6; i++) { const px = sx + HEXPATH[i][0] * rs * gap, py = sy + HEXPATH[i][1] * rs * gap; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
    ctx.closePath(); ctx.fillStyle = col; ctx.fill();
    if (!LV && h.t === 'land') {
      if (h.relief === 'colline' && rs > 5) { ctx.strokeStyle = 'rgba(0,0,0,.18)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(sx, sy + rs * .25, rs * .45, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke(); }
      if (h.relief === 'montagne' && rs > 4) { ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.beginPath(); ctx.moveTo(sx - rs * .5, sy + rs * .35); ctx.lineTo(sx, sy - rs * .45); ctx.lineTo(sx + rs * .5, sy + rs * .35); ctx.closePath(); ctx.fill(); }
      if (h.biome === 'foret' && rs > 9) { ctx.fillStyle = 'rgba(10,40,15,.45)'; for (const [dx, dy] of [[-.35, .1], [.3, -.15], [.05, .4]]) { ctx.beginPath(); ctx.arc(sx + dx * rs, sy + dy * rs, rs * .17, 0, 7); ctx.fill(); } }
    }
  }
  // region borders
  if (S.layers.borders) {
    ctx.strokeStyle = LV ? 'rgba(255,255,255,.45)' : 'rgba(20,12,0,.55)'; ctx.lineWidth = Math.max(0.6, Math.min(1.6, k * 0.25));
    for (const polys of Object.values(S.outlines)) for (const p of polys) path(p, false);
  }
  // coast/national border
  ctx.strokeStyle = 'rgba(243,210,122,.8)'; ctx.lineWidth = Math.max(1, Math.min(2.5, k * .35));
  for (const p of S.lines.coast) path(p, false);
  if (S.layers.rivers) { ctx.strokeStyle = 'rgba(110,190,235,.85)'; for (const rv of S.lines.rivers) { ctx.lineWidth = Math.max(0.8, Math.min(3, k * (rv.s <= 4 ? .4 : .25))); path(rv.p, true); } }
  if (S.layers.roads) {
    ctx.setLineDash([]); ctx.strokeStyle = 'rgba(240,200,120,.75)'; ctx.lineWidth = Math.max(.6, Math.min(2, k * .2)); for (const rd of S.lines.roads) path(rd.p, true);
    ctx.setLineDash([4, 3]); ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = Math.max(1, Math.min(2.5, k * .25)); for (const rl of S.lines.rail) path(rl.p, true); ctx.setLineDash([]);
  }
  // yields overlay
  if (S.layers.yields && rs > 12) {
    ctx.font = `${Math.round(rs * .42)}px Inter`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const h of S.hex) { if (h.t !== 'land') continue; const sx = h.X * k + ox, sy = h.Y * k + oy; if (sx < -pad || sy < -pad || sx > W + pad || sy > Hh + pad) continue;
      const items = YIELD.filter(y => h[y[0]] >= 3).slice(0, 3); items.forEach((y, i) => ctx.fillText(y[1], sx + (i - (items.length - 1) / 2) * rs * .55, sy + rs * .15)); }
  }
  // selection
  if (S.sel) { const h = S.sel; const sx = h.X * k + ox, sy = h.Y * k + oy; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.beginPath(); for (let i = 0; i < 6; i++) { const px = sx + HEXPATH[i][0] * rs, py = sy + HEXPATH[i][1] * rs; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); } ctx.closePath(); ctx.stroke(); }
  if (S.hl) { ctx.strokeStyle = '#f3d27a'; ctx.lineWidth = 3; for (const p of S.outlines[S.hl] || []) path(p, false); }
  // assets
  if (S.layers.assets) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const a of S.assets) {
      if (!['power', 'mine', 'uni', 'port', 'chu'].includes(a.cat) && !(a.cat === 'airport' && a.kind !== 'small')) continue;
      if (a.cat === 'chu' && k < 8) continue;
      const [x, y] = llXY(a.lon, a.lat); const [sx, sy] = toScreen(x, y);
      let size = 13; if (a.cat === 'power') size = 11 + Math.sqrt(a.mw) * .55;
      ctx.font = `${size}px sans-serif`; ctx.fillText(ASSET_ICON[a.cat], sx, sy);
      if (k > 4.5 && a.cat !== 'airport') { ctx.font = '600 11px Inter'; ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.lineWidth = 3;
        const lbl = a.cat === 'power' ? `${a.name} ${fmt(a.mw)} MW` : a.name; ctx.strokeText(lbl, sx, sy + size * .9); ctx.fillText(lbl, sx, sy + size * .9); }
    }
  }
  if (S.layers.wonders) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const w of S.wonders) { const h = S.H.get(w.hex[0] + ',' + w.hex[1]); const sx = h.X * k + ox, sy = h.Y * k + oy;
      ctx.font = `${Math.max(12, Math.min(22, rs * .9))}px sans-serif`; ctx.fillStyle = '#ffd54a'; ctx.strokeStyle = '#3a2a00'; ctx.lineWidth = 3; ctx.strokeText('★', sx + rs * .45, sy - rs * .45); ctx.fillText('★', sx + rs * .45, sy - rs * .45);
      if (k > 6) { ctx.font = 'italic 600 11px Inter'; ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.strokeText(w.name, sx, sy - rs * 1.1); ctx.fillStyle = '#ffe28a'; ctx.fillText(w.name, sx, sy - rs * 1.1); } }
  }
  if (S.layers.cities) drawCities();
}
function path(p, open) {
  const { k, x: ox, y: oy } = S.view; ctx.beginPath();
  for (let i = 0; i < p.length; i++) { const sx = p[i][0] * S.meta.kx * k + ox, sy = -p[i][1] * S.meta.ky * k + oy; i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); }
  if (!open) ctx.closePath(); ctx.stroke();
}
function drawCities() {
  const { k } = S.view; const rs = R * k; const placed = [];
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const c of S.citiesByPop) {
    const minPop = k < 2 ? 400000 : k < 3.5 ? 200000 : k < 6 ? 60000 : 0;
    if (!c.capital && c.pop_dep < minPop) continue;
    if (k < 1.6 && !c.capital) continue;
    const h = S.H.get(c.hex[0] + ',' + c.hex[1]); const [sx, sy] = toScreen(h.X, h.Y);
    if (sx < -60 || sy < -40 || sx > W + 60 || sy > Hh + 40) continue;
    const big = c.econcap || c.natcap; const fs = big ? 14 : c.capital ? 12 : 11;
    ctx.font = `700 ${fs}px Inter`; const label = c.name; const tw = ctx.measureText(label).width + (c.capital ? 26 : 16);
    const bx = sx - tw / 2, by = sy - rs - fs - 6;
    if (placed.some(p => !(bx + tw < p[0] || bx > p[0] + p[2] || by + fs + 8 < p[1] || by > p[1] + p[3]))) continue;
    placed.push([bx, by, tw, fs + 8]);
    // city hex marker
    ctx.fillStyle = big ? '#f08a24' : c.capital ? '#e0b24a' : '#d8d2bf';
    ctx.beginPath(); ctx.arc(sx, sy, Math.max(3, Math.min(rs * .45, 3 + Math.sqrt(c.pop_dep) / 160)), 0, 7); ctx.fill();
    ctx.strokeStyle = '#1a1206'; ctx.lineWidth = 1.5; ctx.stroke();
    // banner
    ctx.fillStyle = big ? 'rgba(120,52,6,.92)' : c.capital ? 'rgba(52,40,14,.92)' : 'rgba(20,26,22,.85)';
    roundRect(bx, by, tw, fs + 8, 6); ctx.fill(); ctx.strokeStyle = big ? '#f3a13c' : c.capital ? '#8a6d2a' : '#3a463e'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = '#fff6dc';
    if (c.capital) { ctx.font = `700 ${fs - 2}px Inter`; ctx.fillStyle = '#f3d27a'; ctx.fillText(popTier(c.pop_dep), bx + 10, by + (fs + 8) / 2 + .5); ctx.fillStyle = '#fff6dc'; ctx.font = `700 ${fs}px Inter`; ctx.fillText(label, bx + tw / 2 + 6, by + (fs + 8) / 2 + .5); }
    else ctx.fillText(label, sx, by + (fs + 8) / 2 + .5);
  }
}
const popTier = p => String(Math.max(1, Math.round(Math.log2(p / 20000) * 2)));
function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
let raf = 0; const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };

/* ---------------- interaction ---------------- */
const ptrs = new Map(); let pinch = null, moved = 0, downAt = null;
canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.offsetX, e.offsetY]); moved = 0; downAt = [e.offsetX, e.offsetY];
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), k: S.view.k, cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2 }; }
  $('#hint').style.opacity = 0; });
canvas.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId)) return; const prev = ptrs.get(e.pointerId); const cur = [e.offsetX, e.offsetY]; ptrs.set(e.pointerId, cur);
  if (ptrs.size === 1) { S.view.x += cur[0] - prev[0]; S.view.y += cur[1] - prev[1]; moved += Math.abs(cur[0] - prev[0]) + Math.abs(cur[1] - prev[1]); redraw(); }
  else if (ptrs.size === 2 && pinch) { const [a, b] = [...ptrs.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
    zoomAt(pinch.cx, pinch.cy, pinch.k * d / pinch.d / S.view.k); S.view.x += cx - pinch.cx; S.view.y += cy - pinch.cy; pinch.cx = cx; pinch.cy = cy; moved = 99; redraw(); }
});
const up = e => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null;
  if (e.type === 'pointerup' && ptrs.size === 0 && moved < 8 && downAt) { const h = hexAt(e.offsetX, e.offsetY); if (h) select(h); } };
canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
canvas.addEventListener('wheel', e => { e.preventDefault(); zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015)); redraw(); }, { passive: false });
function zoomAt(sx, sy, f) { const k0 = S.view.k; const k1 = Math.max(S.kmin * 0.8, Math.min(60, k0 * f)); const r = k1 / k0; S.view.x = sx - (sx - S.view.x) * r; S.view.y = sy - (sy - S.view.y) * r; S.view.k = k1; }
$('#zin').onclick = () => { zoomAt(W / 2, Hh / 2, 1.6); redraw(); };
$('#zout').onclick = () => { zoomAt(W / 2, Hh / 2, 1 / 1.6); redraw(); };
function flyTo(lon, lat, k) { const [x, y] = llXY(lon, lat); const k1 = k || Math.max(S.view.k, 7); const yOff = W < 900 ? Hh * 0.22 : 0; S.view = { k: k1, x: W / 2 - x * k1, y: Hh / 2 - yOff - y * k1 }; redraw(); }

/* ---------------- hex info sheet ---------------- */
function select(h) {
  S.sel = h; redraw();
  if (h.t === 'ocean') return showSheet(`<h2>Golfe de Guinée</h2><p class="small">Océan Atlantique. Les champs pétroliers offshore (Baleine, Foxtrot, Espoir, Baobab) sont visibles avec la couche ⚡.</p>`);
  if (h.t === 'foreign') return showSheet(`<h2>${esc(h.country)}</h2><p class="small">Pays voisin, hors du périmètre des données.</p>`);
  if (h.t === 'lagoon') return showSheet(`<h2>Lagune</h2><p class="small">Système lagunaire côtier (Ébrié, Aby, Grand-Lahou).</p>`);
  const r = S.regions[h.reg]; const city = h.city && S.cities.find(c => c.name === h.city);
  const here = S.assets.filter(a => a.hex && a.hex[0] === h.q && a.hex[1] === h.r);
  const L = LBY[S.lens]; let lensLine = '';
  if (LV && LV.get) { const v = LV.get(h); lensLine = `<div class="tag">${L.icon} ${L.name} : <b>${fmtNum(v ?? NaN)}</b> ${L.unit}</div>`; }
  let html = `<h2>${h.t === 'lake' ? 'Lac de barrage' : esc(h.sp || h.dep || r.name)}</h2>
    <div class="small">${esc(h.dep ? 'Département de ' + h.dep + ' · ' : '')}Région ${esc(r.name)} · District ${esc(r.district)}</div>
    ${lensLine}
    <div class="yields">${YIELD.map(([f, i, n]) => `<span class="y">${i}<b>${h[f] || 0}</b><span class="small">${n}</span></span>`).join('')}</div>
    <div>${h.wonder ? `<span class="tag">★ ${esc(h.wonder)}</span>` : ''}${(h.feat || []).map(f => `<span class="tag g">${f}</span>`).join('')}</div>`;
  if (city) html += `<button class="btn gold" style="margin:8px 0" onclick="openCity('${esc(city.name)}')">🏙️ Ouvrir la vue de ${esc(city.name)}</button>`;
  if (here.length) html += `<h3>Sur cette case</h3>` + here.map(a => `<div>${ASSET_ICON[a.cat]} ${esc(a.name)}${a.mw ? ` · ${fmt(a.mw, 1)} MW (${a.type})` : ''}${a.kind && a.cat === 'mine' ? ` · ${a.kind}${a.op ? ' · ' + esc(a.op) : ''}` : ''}</div>`).join('');
  html += `<h3>Terrain et climat</h3><div class="kv">
    <span>Biome</span><span>${BIOME[h.biome]?.[0] || '—'}</span><span>Relief</span><span>${RELIEF[h.relief]} · ${fmt(h.elev)} m</span>
    <span>Population estimée</span><span>${fmt(h.pop)}</span>
    <span>Pluie (1991-2020)</span><span>${fmt(h.rain)} mm/an</span><span>Température</span><span>${fmt(h.temp, 1)} °C</span>
    <span>Ensoleillement</span><span>${fmt(h.ghi, 2)} kWh/m²/j</span><span>PM2.5</span><span>${fmt(h.pm25, 1)} µg/m³</span>
    <span>Réchauffement</span><span>+${fmt(h.dt, 2)} °C</span><span>Pluies 2011-25</span><span>${h.drain > 0 ? '+' : ''}${fmt(h.drain, 1)} %</span></div>`;
  html += regionBlock(r);
  showSheet(html);
}
function regionBlock(r) {
  const top = ['cacao', 'hevea', 'anacarde', 'coton', 'riz', 'igname', 'manioc', 'plantain', 'mais', 'palmier', 'cafe'].map(k => [k, r[k]]).filter(x => x[1]).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const CN = { cacao: 'Cacao', hevea: 'Hévéa', anacarde: 'Anacarde', coton: 'Coton', riz: 'Riz', igname: 'Igname', manioc: 'Manioc', plantain: 'Banane plantain', mais: 'Maïs', palmier: 'Palmier à huile', cafe: 'Café' };
  return `<h3>Région ${esc(r.name)}</h3><div class="kv">
    <span>Population (RGPH 2021)</span><span>${fmt(r.pop)}</span><span>Densité</span><span>${fmt(r.density)} hab./km²</span>
    <span>Pauvreté (${r.poverty_year})</span><span>${fmt(r.poverty, 1)} %</span>
    <span>Achèvement collège / lycée</span><span>${fmt(r.compl1, 0)} % / ${fmt(r.compl2, 0)} %</span>
    <span>Centres de santé (ESPC)</span><span>${fmt(r.espc)}</span><span>Banques</span><span>${fmt(r.banks)}</span>
    <span>Couverture mobile</span><span>${fmt(r.mobile, 1)} %</span><span>Capacité électrique</span><span>${fmt(r.mw, 1)} MW</span></div>
    <h3>Récoltes principales</h3><div class="kv">${top.map(([k, v]) => `<span>${CN[k]}</span><span>${fmt(v)} t</span>`).join('')}</div>
    ${r.mines_text ? `<p class="small">⛏️ ${esc(r.mines_text)}</p>` : ''}${r.tourism_text ? `<p class="small">🧭 ${esc(r.tourism_text)}</p>` : ''}${r.industry_text ? `<p class="small">🏭 ${esc(r.industry_text)}</p>` : ''}
    <button class="btn" onclick="openRegionCity('${r.key}')">🏙️ Chef-lieu : ${esc(r.capital)}</button>`;
}
function showSheet(html) { $('#sheetBody').innerHTML = html; $('#sheet').classList.remove('hidden'); $('#sheet').scrollTop = 0; }
window.openRegionCity = k => openCity(S.regions[k].capital);

/* ---------------- modals ---------------- */
function openModal(id) { document.querySelectorAll('.modal').forEach(m => m.id !== id && m.id !== 'splash' && m.classList.add('hidden')); $('#' + id).classList.remove('hidden'); }
function closeModal(id) { $('#' + id).classList.add('hidden'); if (id === 'sheet') { S.sel = null; redraw(); } }
document.addEventListener('click', e => { const c = e.target.closest('[data-close]'); if (c) closeModal(c.dataset.close);
  if (e.target.classList.contains('modal') && e.target.id !== 'splash') e.target.classList.add('hidden'); });

function renderLensMenu() {
  const groups = [...new Set(LENSES.map(l => l.g))];
  $('#lensList').innerHTML = groups.map(g => `<div class="grp"><div class="grp-t">${g}</div><div class="items">${LENSES.filter(l => l.g === g).map(l =>
    `<button class="lensItem ${l.id === S.lens ? 'on' : ''}" data-lens="${l.id}">${l.icon} ${l.name}<small>${l.desc || l.unit}</small></button>`).join('')}</div></div>`).join('');
}
$('#btnLens').onclick = () => { renderLensMenu(); openModal('lensMenu'); };
$('#lensList').onclick = e => { const b = e.target.closest('[data-lens]'); if (!b) return; setLens(b.dataset.lens); closeModal('lensMenu'); };
function setLens(id) { S.lens = id; buildLens(); if (S.sel) select(S.sel); redraw(); }
window.setLens = setLens;
function syncToggles() { document.querySelectorAll('.tog').forEach(t => t.classList.toggle('on', !!S.layers[t.dataset.layer])); }
document.querySelectorAll('.tog').forEach(t => t.onclick = () => { S.layers[t.dataset.layer] = !S.layers[t.dataset.layer]; syncToggles(); redraw(); });

/* ---------------- cities ---------------- */
function renderCityList(q = '') {
  const n = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); const qq = n(q);
  const list = S.citiesByPop.filter(c => !qq || n(c.name + ' ' + c.region).includes(qq));
  $('#cityList').innerHTML = list.map(c => `<div class="cityRow" data-city="${esc(c.name)}"><div class="badge">${popTier(c.pop_dep)}</div>
    <div><div class="nm">${c.econcap ? '🌆 ' : c.natcap ? '🏛️ ' : c.capital ? '◆ ' : ''}${esc(c.name)}</div><div class="meta">${esc(c.region)}${c.titles.length ? ' · ' + esc(c.titles[0]) : ''}</div></div>
    <div class="pop">${fmtK(c.pop_dep)}<div class="meta">département</div></div></div>`).join('');
}
$('#btnCities').onclick = () => { renderCityList($('#citySearch').value); openModal('citiesModal'); };
$('#citySearch').oninput = e => renderCityList(e.target.value);
$('#cityList').onclick = e => { const r = e.target.closest('[data-city]'); if (r) openCity(r.dataset.city); };
function ringHexes(h, n) { const out = []; for (let dq = -n; dq <= n; dq++) for (let dr = Math.max(-n, -dq - n); dr <= Math.min(n, -dq + n); dr++) { const x = S.H.get((h.q + dq) + ',' + (h.r + dr)); if (x) out.push(x); } return out; }
const MED = {};
function median(f) { if (MED[f] != null) return MED[f]; const v = Object.values(S.regions).map(r => r[f]).filter(x => x != null).sort((a, b) => a - b); return MED[f] = v[Math.floor(v.length / 2)]; }
window.openCity = name => {
  const c = S.cities.find(x => x.name === name); if (!c) return; const r = S.regions[c.reg]; const h = S.H.get(c.hex[0] + ',' + c.hex[1]);
  const ring = ringHexes(h, 2).filter(x => x.t === 'land'); const sum = f => ring.reduce((a, x) => a + (x[f] || 0), 0);
  const nCit = Math.max(1, Math.round(c.pop_dep / 50000));
  const cmpRows = [['Pauvreté', 'poverty', '%', true], ['Achèvement collège', 'compl1', '%'], ['Achèvement lycée', 'compl2', '%'], ['Centres de santé / 10k hab.', 'espc_10k', ''], ['Banques / 100k hab.', 'banks_100k', ''], ['Couverture mobile', 'mobile', '%']];
  const mx = f => Math.max(...Object.values(S.regions).map(x => x[f] || 0));
  $('#cvTitle').textContent = c.name;
  $('#cvBody').innerHTML = `<div class="cv-hero">
      <div class="small">${c.econcap ? 'Capitale économique · ' : c.natcap ? 'Capitale politique · ' : c.capital ? 'Chef-lieu de région · ' : 'Chef-lieu de département · '}${esc(c.region)} · District ${esc(c.district)}</div>
      <div class="big">${fmt(c.pop_dep)} <span class="small">habitants dans le département (RGPH 2021)</span></div>
      ${c.pop_town ? `<div class="small">Ville : ${fmt(c.pop_town)} hab. (Wikidata)</div>` : ''}
      <div style="margin-top:6px">${c.titles.map(t => `<span class="tag">👑 ${esc(t)}</span>`).join('')}${c.wonders.map(w => `<span class="tag">★ ${esc(w)}</span>`).join('')}</div>
    </div>
    <h3>Rendements du territoire (rayon de 2 cases)</h3>
    <div class="yields">${YIELD.map(([f, i, n]) => `<span class="y">${i}<b>${sum(f)}</b><span class="small">${n}</span></span>`).join('')}</div>
    <h3>Citoyens <span class="small">(1 = 50 000 habitants)</span></h3><div class="citizens">${'🧑🏾'.repeat(Math.min(nCit, 130))}${nCit > 130 ? ` +${nCit - 130}` : ''}</div>
    <h3>Quartiers</h3>
    <div class="cv-grid">${c.districts.length ? c.districts.map(([d, t]) => `<div class="dcard"><div class="dt">${DISTRICT_ICON[d] || '🏛️'} ${esc(d)}</div><div class="dd">${esc(t)}</div></div>`).join('') : '<div class="small">Aucun quartier spécialisé selon les règles (voir ?).</div>'}</div>
    <h3>Comparé aux 33 régions</h3><div class="cmp">${cmpRows.map(([n, f, u, bad]) => { const v = r[f]; const M = mx(f) || 1;
      const good = bad ? v <= median(f) : v >= median(f);
      return `<span>${n}</span><span class="barw"><i style="width:${(v || 0) / M * 100}%;background:${good ? '#2f9e5b' : '#d9534f'}"></i><u style="left:${median(f) / M * 100}%"></u></span><span style="text-align:right">${fmt(v, 1)}${u}</span>`; }).join('')}</div>
    <div class="small" style="margin-top:4px">Trait blanc : médiane des régions. Vert : meilleur que la médiane.</div>
    <h3>Climat</h3><div class="kv"><span>Pluie</span><span>${fmt(c.rain)} mm/an</span><span>Température</span><span>${fmt(c.temp, 1)} °C</span><span>Ensoleillement</span><span>${fmt(c.ghi, 2)} kWh/m²/j</span><span>PM2.5</span><span>${fmt(c.pm25, 1)} µg/m³</span><span>Biome</span><span>${BIOME[c.biome]?.[0] || ''}</span></div>
    <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap"><button class="btn gold" id="cvGo">📍 Voir sur la carte</button></div>`;
  $('#cvGo').onclick = () => { closeModal('cityView'); closeModal('citiesModal'); flyTo(c.lon, c.lat, Math.max(S.view.k, 9)); select(h); };
  openModal('cityView');
};

/* ---------------- advisors ---------------- */
const RL = () => Object.values(S.regions);
const topR = (f, n = 5, asc = false) => RL().filter(r => r[f] != null).sort((a, b) => asc ? a[f] - b[f] : b[f] - a[f]).slice(0, n);
const total = f => RL().reduce((a, r) => a + (r[f] || 0), 0);
function rankList(f, unit, n = 6, asc = false) { const t = topR(f, n, asc); const m = Math.max(...t.map(r => r[f])); return t.map((r, i) => `<div class="rankrow"><span>${i + 1}</span><span>${esc(r.name)}</span><span class="barw"><i style="width:${r[f] / m * 100}%"></i></span><span style="text-align:right">${fmtNum(r[f])} ${unit}</span></div>`).join(''); }
function share(f, n) { return Math.round(topR(f, n).reduce((a, r) => a + r[f], 0) / total(f) * 100); }
const ADVISORS = [
  { id: 'agri', face: '👩🏾‍🌾', name: 'Agriculture', lens: 'cacao', body: () => {
    const c = topR('cacao', 1)[0], a = topR('anacarde', 1)[0], co = topR('coton', 1)[0];
    return `<div class="quote">« Le cacao fait vivre l'Ouest et le Sud-Ouest : ${esc(c.name)} est en tête avec ${fmt(c.cacao)} t, et les 5 premières régions font ${share('cacao', 5)} % de la récolte recensée. Au Nord, c'est l'anacarde et le coton. »</div>
    <ul><li>Cacao recensé : <b>${fmt(total('cacao'))} t</b> dans les profils régionaux (2023-2024).</li>
    <li>Anacarde : ${esc(a.name)} domine (${fmt(a.anacarde)} t). Coton : ${esc(co.name)} (${fmt(co.coton)} t).</li>
    <li>Valeur bord champ estimée des trois cultures à prix garanti : <b>${fmt(total('cash_md'))} Md FCFA</b>.</li></ul>${rankList('cacao', 't')}`; } },
  { id: 'energie', face: '👨🏾‍🔧', name: 'Énergie', lens: 'energy', body: () => {
    const p = S.assets.filter(a => a.cat === 'power' && !a.planned); const mw = t => p.filter(a => a.type === t).reduce((s, a) => s + a.mw, 0);
    return `<div class="quote">« ${fmt(mw('gaz'))} MW au gaz autour d'Abidjan, ${fmt(mw('hydro'))} MW de barrages sur le Bandama, le Sassandra et la Bia, ${fmt(mw('solaire'), 1)} MW de solaire à Boundiali. Le Nord reçoit pourtant le plus de soleil. »</div>
    <ul><li>Capacité recensée : <b>${fmt(mw('gaz') + mw('hydro') + mw('solaire'))} MW</b> (le gouvernement annonce 3 337 MW après Atinkou, nov. 2026).</li>
    <li>Plus grande centrale : Azito (713 MW). Plus grand barrage : Soubré (275 MW).</li>
    <li>Ensoleillement le plus fort : ${esc(topR('ghi', 1)[0].name)} (${fmt(topR('ghi', 1)[0].ghi, 2)} kWh/m²/j) contre ${esc(topR('ghi', 1, true)[0].name)} (${fmt(topR('ghi', 1, true)[0].ghi, 2)}).</li></ul>${rankList('ghi', 'kWh/m²/j')}`; } },
  { id: 'mines', face: '👷🏾', name: 'Mines', lens: 'energy', body: () => {
    const m = S.assets.filter(a => a.cat === 'mine' && a.kind === 'or');
    return `<div class="quote">« ${m.length} mines d'or recensées sur la carte, de Ity à l'Ouest à Lafigué au Nord-Est. Koné, inaugurée le 12 novembre 2026, est la plus grande par capacité de traitement. »</div>
    <ul><li>Production nationale : environ 58 t en 2024, objectif 62 t en 2025 (Groupement des miniers).</li><li>Autres ressources : manganèse (Lauzoua, Bondoukou, Kaniasso), bauxite (Bénéné), nickel (Sipilou), pétrole offshore (Baleine).</li></ul>
    ${m.map(a => `<div>⛏️ <b>${esc(a.name)}</b> · ${esc(a.op)} ${a.note ? '· <span class="small">' + esc(a.note) + '</span>' : ''}</div>`).join('')}`; } },
  { id: 'edu', face: '👩🏾‍🏫', name: 'Éducation', lens: 'compl1', body: () => {
    const lo = topR('compl1', 3, true), hi = topR('compl1', 3);
    return `<div class="quote">« À Abidjan, presque tous les élèves finissent le collège. Dans ${esc(lo[0].name)}, seuls ${fmt(lo[0].compl1)} % y arrivent. Le fossé Nord-Sud de l'éducation est le plus grand défi du pays. »</div>
    <ul><li>Achèvement du 1er cycle le plus faible : ${lo.map(r => `${esc(r.name)} (${fmt(r.compl1)} %)`).join(', ')}.</li>
    <li>Le plus élevé : ${hi.map(r => `${esc(r.name)} (${fmt(r.compl1)} %)`).join(', ')}.</li><li>Moyenne nationale publiée : 81,1 % (cycle 1) et 46,2 % (cycle 2).</li></ul>${rankList('compl2', '%', 6, true)}`; } },
  { id: 'sante', face: '👨🏾‍⚕️', name: 'Santé', lens: 'espc', body: () => `<div class="quote">« Les 4 CHU d'Abidjan et celui de Bouaké concentrent les soins spécialisés. Ailleurs, le centre de santé de proximité (ESPC) est la porte d'entrée. »</div>
    <ul><li>${fmt(total('espc'))} établissements de premier contact recensés.</li><li>Moins bien dotées par habitant : ${topR('espc_10k', 3, true).map(r => esc(r.name) + ' (' + fmt(r.espc_10k, 2) + ')').join(', ')}.</li></ul>${rankList('espc_10k', '/10k', 6)}` },
  { id: 'eco', face: '👩🏾‍💼', name: 'Économie', lens: 'poverty', body: () => { const p = topR('poverty', 4);
    return `<div class="quote">« La pauvreté nationale est passée de 39,4 % (2018) à 37,5 % (2021), mais elle reste au-dessus de 60 % dans ${esc(p[0].name)}, ${esc(p[1].name)}, ${esc(p[2].name)} et ${esc(p[3].name)}. »</div>
    <ul><li>Abidjan : ${fmt(S.regions.abidjan.poverty, 1)} % de pauvreté, ${fmt(S.regions.abidjan.banks)} banques, 22 % de la population.</li><li>Le Hambol a connu la plus forte baisse entre 2018 et 2021 (≈ 25 points).</li></ul>${rankList('poverty', '%', 8)}`; } },
  { id: 'climat', face: '🧑🏾‍🔬', name: 'Climat', lens: 'dt', body: () => `<div class="quote">« Le pays s'est réchauffé d'environ ${fmt(total('dt') / RL().length, 2)} °C entre 1991-2005 et 2011-2025 selon ERA5. Le Sud reçoit deux fois plus de pluie que le Nord-Est. »</div>
    <ul><li>Région la plus arrosée : ${esc(topR('rain', 1)[0].name)} (${fmt(topR('rain', 1)[0].rain)} mm/an). La plus sèche : ${esc(topR('rain', 1, true)[0].name)} (${fmt(topR('rain', 1, true)[0].rain)} mm/an).</li>
    <li>Air le plus chargé en PM2.5 : ${esc(topR('pm25', 1)[0].name)} (${fmt(topR('pm25', 1)[0].pm25, 1)} µg/m³), en partie à cause de l'harmattan.</li></ul>${rankList('dt', '°C')}` },
  { id: 'infra', face: '👷🏾‍♀️', name: 'Infrastructures', lens: 'mobile', body: () => `<div class="quote">« Deux ports, Abidjan et San-Pédro, portent le commerce extérieur. Le chemin de fer Abidjan-Ouagadougou relie le Sud au Sahel. »</div>
    <ul><li>Couverture mobile la plus faible : ${topR('mobile', 3, true).map(r => esc(r.name) + ' (' + fmt(r.mobile, 1) + ' %)').join(', ')}.</li>
    <li>${S.assets.filter(a => a.cat === 'airport' && a.kind !== 'small').length} aéroports principaux, dont Félix-Houphouët-Boigny.</li><li>Activez la couche 🛣️ pour voir routes et rail.</li></ul>${rankList('mobile', '%', 6, true)}` },
  { id: 'culture', face: '🧑🏾‍🎨', name: 'Culture', lens: 'terrain', body: () => `<div class="quote">« Cinq biens au patrimoine mondial : Taï, Comoé, le mont Nimba, Grand-Bassam et les mosquées soudanaises du Nord. »</div>
    ${S.wonders.map(w => `<div style="margin:4px 0">★ <b>${esc(w.name)}</b> <span class="small">· ${esc(w.rule)}</span></div>`).join('')}` },
];
function renderAdvisors(id) {
  const a = ADVISORS.find(x => x.id === id) || ADVISORS[0];
  $('#advisorTabs').innerHTML = ADVISORS.map(x => `<button class="atab ${x.id === a.id ? 'on' : ''}" data-adv="${x.id}"><span class="face">${x.face}</span>${x.name}</button>`).join('') +
    `<button class="atab" data-explorer="1"><span class="face">🧭</span>Explorateur</button>`;
  $('#advisorBody').innerHTML = `<div class="adv">${a.body()}<div style="margin-top:10px"><button class="btn gold" data-showlens="${a.lens}">${LBY[a.lens].icon} Voir sur la carte</button></div></div>`;
}
$('#btnAdvisors').onclick = () => { renderAdvisors('agri'); openModal('advisorsModal'); };
$('#advisorTabs').onclick = e => { const b = e.target.closest('[data-adv]'); if (b) renderAdvisors(b.dataset.adv); if (e.target.closest('[data-explorer]')) openExplorer(); };
$('#advisorBody').onclick = e => { const b = e.target.closest('[data-showlens]'); if (b) { setLens(b.dataset.showlens); closeModal('advisorsModal'); } };

/* ---------------- explorer ---------------- */
const COLS = {
  reg: [['pop', 'Population 2021'], ['density', 'Densité (hab./km²)'], ['poverty', 'Pauvreté (%)'], ['compl1', 'Achèvement collège (%)'], ['compl2', 'Achèvement lycée (%)'],
    ['ger', 'Scolarisation primaire brute (%)'], ['espc_10k', 'ESPC / 10k hab.'], ['banks_100k', 'Banques / 100k hab.'], ['mobile', 'Couverture mobile (%)'],
    ['cacao', 'Cacao (t)'], ['hevea', 'Hévéa (t)'], ['anacarde', 'Anacarde (t)'], ['coton', 'Coton (t)'], ['riz', 'Riz (t)'], ['igname', 'Igname (t)'], ['manioc', 'Manioc (t)'],
    ['cash_md', 'Valeur bord champ (Md FCFA)'], ['food_t', 'Vivriers (t)'], ['bovins', 'Bovins'], ['mw', 'Capacité électrique (MW)'], ['n_mines', 'Mines'],
    ['rain', 'Pluie (mm/an)'], ['temp', 'Température (°C)'], ['ghi', 'Ensoleillement (kWh/m²/j)'], ['pm25', 'PM2.5 (µg/m³)'], ['dt', 'Réchauffement (°C)'], ['drain', 'Évol. pluies (%)'], ['elev_mean', 'Altitude moyenne (m)']],
  dep: [['pop', 'Population 2021'], ['rain', 'Pluie (mm/an)'], ['temp', 'Température (°C)'], ['ghi', 'Ensoleillement (kWh/m²/j)'], ['pm25', 'PM2.5 (µg/m³)'], ['rh', 'Humidité (%)'],
    ['wind', 'Vent 10 m (m/s)'], ['dt', 'Réchauffement (°C)'], ['drain', 'Évol. pluies (%)'], ['lat', 'Latitude']],
};
let EX = { level: 'reg', x: 'compl1', y: 'poverty', sort: null, hl: null };
function exRows() { return EX.level === 'reg' ? RL().map(r => ({ name: r.name, key: r.key, ...r })) : S.deps.map(d => ({ ...d, key: d.reg })); }
function openExplorer() { openModal('explorerModal'); renderExplorer(); }
$('#btnExplorer').onclick = openExplorer;
function fillSel() { const c = COLS[EX.level]; const o = c.map(([k, n]) => `<option value="${k}">${n}</option>`).join(''); $('#exX').innerHTML = o; $('#exY').innerHTML = o;
  if (!c.find(x => x[0] === EX.x)) EX.x = c[1][0]; if (!c.find(x => x[0] === EX.y)) EX.y = c[2][0]; $('#exX').value = EX.x; $('#exY').value = EX.y; $('#exLevel').value = EX.level; }
$('#exLevel').onchange = e => { EX.level = e.target.value; if (EX.level === 'dep') { EX.x = 'lat'; EX.y = 'rain'; } else { EX.x = 'compl1'; EX.y = 'poverty'; } renderExplorer(); };
$('#exX').onchange = e => { EX.x = e.target.value; renderExplorer(); };
$('#exY').onchange = e => { EX.y = e.target.value; renderExplorer(); };
function corr(a, b) { const n = a.length; const ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n; let sab = 0, sa = 0, sb = 0; for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); sa += (a[i] - ma) ** 2; sb += (b[i] - mb) ** 2; } return sab / Math.sqrt(sa * sb); }
function renderExplorer() {
  fillSel(); const rows = exRows(); const lab = Object.fromEntries(COLS[EX.level]);
  const pts = rows.filter(r => r[EX.x] != null && r[EX.y] != null);
  const xs = pts.map(r => r[EX.x]), ys = pts.map(r => r[EX.y]);
  const rr = corr(xs, ys);
  $('#exStats').innerHTML = `${pts.length} points · corrélation r = <b style="color:var(--gold2)">${fmt(rr, 2)}</b>${Math.abs(rr) > .5 ? ' (forte)' : Math.abs(rr) > .3 ? ' (modérée)' : ' (faible)'} · touchez un point pour le voir sur la carte`;
  const svg = $('#exPlot'); const Wp = 640, Hp = 380, m = { l: 56, r: 14, t: 14, b: 40 };
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const X = v => m.l + (v - x0) / ((x1 - x0) || 1) * (Wp - m.l - m.r), Y = v => Hp - m.b - (v - y0) / ((y1 - y0) || 1) * (Hp - m.t - m.b);
  let g = '';
  for (let i = 0; i <= 4; i++) { const vx = x0 + (x1 - x0) * i / 4, vy = y0 + (y1 - y0) * i / 4;
    g += `<line x1="${X(vx)}" x2="${X(vx)}" y1="${m.t}" y2="${Hp - m.b}" stroke="#25302a"/><text x="${X(vx)}" y="${Hp - m.b + 16}" text-anchor="middle">${fmtNum(vx)}</text>`;
    g += `<line x1="${m.l}" x2="${Wp - m.r}" y1="${Y(vy)}" y2="${Y(vy)}" stroke="#25302a"/><text x="${m.l - 6}" y="${Y(vy) + 4}" text-anchor="end">${fmtNum(vy)}</text>`; }
  // regression
  const n = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n; let sxy = 0, sxx = 0; for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  const bb = sxy / sxx, aa = my - bb * mx; g += `<line x1="${X(x0)}" y1="${Y(aa + bb * x0)}" x2="${X(x1)}" y2="${Y(aa + bb * x1)}" stroke="#f08a24" stroke-dasharray="5 4" opacity=".7"/>`;
  g += pts.map((r, i) => `<circle class="pt" data-i="${i}" cx="${X(r[EX.x])}" cy="${Y(r[EX.y])}" r="${EX.level === 'reg' ? 6 : 4.5}" fill="${r.name === EX.hl ? '#fff' : '#e0b24a'}" fill-opacity=".85" stroke="#1a1206"/>`).join('');
  if (EX.level === 'reg') g += pts.map(r => `<text x="${X(r[EX.x]) + 8}" y="${Y(r[EX.y]) + 4}" font-size="10">${esc(r.name)}</text>`).join('');
  g += `<text x="${(Wp + m.l) / 2}" y="${Hp - 6}" text-anchor="middle" style="fill:#f3d27a">${esc(lab[EX.x])}</text><text transform="translate(14 ${(Hp - m.b) / 2}) rotate(-90)" text-anchor="middle" style="fill:#f3d27a">${esc(lab[EX.y])}</text>`;
  svg.innerHTML = g;
  svg.onclick = e => { const c = e.target.closest('.pt'); if (!c) return; exGo(pts[+c.dataset.i]); };
  // table
  const cols = COLS[EX.level]; let tr = [...rows]; if (EX.sort) tr.sort((a, b) => ((b[EX.sort.k] ?? -1e18) - (a[EX.sort.k] ?? -1e18)) * EX.sort.d);
  $('#exTable').innerHTML = `<table><thead><tr><th>Nom</th>${cols.map(([k, n]) => `<th data-k="${k}">${esc(n)}</th>`).join('')}</tr></thead><tbody>${tr.map((r, i) =>
    `<tr data-name="${esc(r.name)}" class="${r.name === EX.hl ? 'hl' : ''}"><td>${esc(r.name)}${EX.level === 'dep' ? ` <span class="small">${esc(r.region)}</span>` : ''}</td>${cols.map(([k]) => `<td>${fmtNum(r[k] ?? NaN)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  $('#exTable thead').onclick = e => { const k = e.target.dataset.k; if (!k) return; EX.sort = { k, d: EX.sort && EX.sort.k === k ? -EX.sort.d : 1 }; renderExplorer(); };
  $('#exTable tbody').onclick = e => { const row = e.target.closest('tr'); if (row) exGo(rows.find(r => r.name === row.dataset.name)); };
}
function exGo(r) {
  EX.hl = r.name; closeModal('explorerModal');
  if (EX.level === 'reg') { const c = S.cities.find(x => x.name === r.capital); S.hl = r.key; if (c) flyTo(c.lon, c.lat, Math.max(S.view.k, 4.5)); showSheet(regionBlock(r)); setTimeout(() => { S.hl = null; redraw(); }, 6000); }
  else { flyTo(r.lon, r.lat, Math.max(S.view.k, 7)); const h = hexAt(...toScreen(...llXY(r.lon, r.lat))); if (h) select(h); }
}

/* ---------------- help ---------------- */
function renderHelp() {
  $('#helpBody').innerHTML = `
  <p>IvoirCiv traduit des données publiques sur la Côte d'Ivoire dans le langage d'un jeu de civilisation. Chaque case fait <b>10 km</b> de large (${fmt(S.hex.filter(h => h.t === 'land').length)} cases terrestres). Projet ouvert : <a href="https://github.com/chaamsak/ivoirciv" target="_blank" rel="noopener">github.com/chaamsak/ivoirciv</a>.</p>
  <h3>Traduction en langage Civ</h3><ul>
  <li><b>🌾 Nourriture</b> : production vivrière régionale (igname, manioc, plantain, maïs, riz, mil, sorgho, arachide, taro, patate), répartie sur les cases de la région.</li>
  <li><b>⚙️ Production</b> : centrales (MW), mines, ports, zones industrielles et population.</li>
  <li><b>💰 Or</b> : valeur bord champ du cacao (2 800 FCFA/kg), du café (1 700) et de l'anacarde (425), plus ports et banques.</li>
  <li><b>🔬 Science</b> : écoles primaires, établissements secondaires (×5) et universités publiques.</li>
  <li><b>🎭 Culture</b> : sites UNESCO, parcs nationaux et merveilles.</li>
  <li>Les rendements de 1 à 6 sont des quantiles entre cases terrestres.</li>
  <li><b>Quartiers</b> : attribués par règles publiques (université à moins de 15 km = Campus ; ≥ 100 000 t de cacao dans la région = Plantations ; centrale à moins de 45 km = Centrale ; ≥ 8 banques au chef-lieu = Centre financier ; etc.).</li>
  <li><b>Titres</b> (« Capitale du cacao ») : le chef-lieu de la région n°1 pour chaque culture.</li>
  <li><b>Merveilles</b> : règles publiées (plus grande centrale, plus grand barrage, 1re mine par chiffre d'affaires, sites UNESCO…).</li>
  <li><b>Citoyens</b> : 1 citoyen = 50 000 habitants du département.</li></ul>
  <h3>Sources (${17})</h3><ol>
  <li>geoBoundaries (wmgeolab) : frontières des 33 régions et 510 sous-préfectures.</li>
  <li>RGPH 2021 (INS/ANStat) : populations des régions et des 111 départements, via le Référentiel de Données Solaires de la Côte d'Ivoire (Kalivogui, 2026, CC BY 4.0).</li>
  <li>ERA5 (Copernicus) : pluie, température, humidité 1991-2025, via RDS.</li>
  <li>NASA POWER : ensoleillement et vent, via RDS.</li>
  <li>CAMS EAC4 : particules PM2.5 2015-2024, via RDS.</li>
  <li>Profils des 33 pôles compétitifs, Ministère de l'Économie (economie-ivoirienne.ci) : écoles (MENA 2023-24), santé (MSHPCMU 2022), banques, ARTCI 2025, récoltes (MEMINADERPV/ADERIZ 2024 provisoire), élevage (MIRAH 2022), mines, tourisme, industrie.</li>
  <li>EHCVM 2018 et 2021 (INS/ANStat) : pauvreté par région (PND 2026-2030, profil de pauvreté DGP).</li>
  <li>WRI Global Power Plant Database + presse officielle (Atinkou, Boundiali) : centrales.</li>
  <li>Ministère de l'Économie : parc électrique 2024, production d'or.</li>
  <li>OurAirports : aéroports.</li>
  <li>Natural Earth : fleuves, lacs, routes, rail, pays voisins.</li>
  <li>Fatiando/ETOPO 10′ : altitude (lissée : le mont Nimba culmine à 1 752 m mais une case de 18 km l'aplatit).</li>
  <li>Geomelon / Wikidata : populations des villes (années variables).</li>
  <li>Prix bord champ officiels 2025-2026 : cacao, café, anacarde.</li>
  <li>Sika Finance, Montage Gold, Endeavour : classement et statut des mines.</li>
  <li>UNESCO : biens du patrimoine mondial.</li>
  <li>Listes établies à la main (universités publiques, CHU, parcs, merveilles), coordonnées approximatives.</li></ol>
  <h3>Limites</h3><ul>
  <li>Les données agricoles, scolaires et de santé sont <b>régionales</b> : toutes les cases d'une région portent la même valeur.</li>
  <li>Les biomes sont <b>déduits</b> des pluies et de la latitude, pas d'une carte satellite d'occupation des sols.</li>
  <li>La population par case est une répartition : population du département, concentrée sur les villes connues.</li>
  <li>Pauvreté : 2021 pour 9 régions publiées, 2018 pour les autres.</li>
  <li>Certaines données d'élevage du portail étaient dupliquées entre régions ; elles ont été retirées.</li></ul>
  <p class="small">Inspiré de « USA Civ » d'Andrej Karpathy (karpathy.ai/usaciv). Construit avec Claude.</p>`;
}
$('#btnHelp').onclick = () => { renderHelp(); openModal('helpModal'); };
$('#btnHome').onclick = () => { fitView(); redraw(); };

/* ---------------- load ---------------- */
async function load() {
  const j = p => fetch('data/' + p).then(r => r.json());
  const [hx, rg, ct, as, ln, dp, mt] = await Promise.all(['hexes.json', 'regions.json', 'cities.json', 'assets.json', 'lines.json', 'departements.json', 'meta.json'].map(j));
  S.meta = mt; SP = mt.sp; R = mt.R;
  const F = hx.fields, n = hx.cols.q.length;
  for (let i = 0; i < n; i++) { const h = {}; for (const f of F) h[f] = hx.cols[f][i]; const [X, Y] = hexXY(h.q, h.r); h.X = X; h.Y = Y; S.hex.push(h); }
  S.H = new Map(S.hex.map(h => [h.q + ',' + h.r, h]));
  S.regions = rg.regions; S.outlines = rg.outlines; S.cities = ct; S.citiesByPop = [...ct].sort((a, b) => (b.econcap - a.econcap) || (b.natcap - a.natcap) || (b.capital - a.capital) || b.pop_dep - a.pop_dep);
  S.assets = as.assets; S.wonders = as.wonders; S.lines = ln; S.deps = dp;
  $('#loading').remove();
  W = canvas.clientWidth; Hh = canvas.clientHeight; fitView(); S.kmin = S.view.k; resize(); buildLens();
  $('#splashStats').innerHTML = `<div><b>${fmt(mt.national.pop / 1e6, 1)} M</b><span>habitants (RGPH 2021)</span></div><div><b>33</b><span>régions et districts</span></div><div><b>${fmt(S.hex.filter(h => h.t === 'land').length)}</b><span>cases de 10 km</span></div>
    <div><b>${S.cities.length}</b><span>villes chefs-lieux</span></div><div><b>${S.wonders.length}</b><span>merveilles</span></div><div><b>${LENSES.length}</b><span>lentilles</span></div>`;
  const p = new URLSearchParams(location.hash.slice(1)); if (p.get('lens') && LBY[p.get('lens')]) setLens(p.get('lens'));
}
$('#btnStart').onclick = () => { $('#splash').classList.add('hidden'); setTimeout(() => $('#hint').style.opacity = 0, 4000); };
window.addEventListener('resize', () => { const k = S.view.k; resize(); });
load().catch(e => { $('#loading').textContent = 'Erreur de chargement : ' + e.message; });
