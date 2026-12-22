// Thèmes et couleurs. Les couleurs choisies par Sno sont rapprochées du blanc ou du noir s'il le faut,
// pour que tout reste lisible (contraste AA : 4,5 pour un texte, 3 pour un rond ou un anneau).

export const THEMES = {
  noir: {
    clair: false, accent: '#0095f6',
    fonctions: { a_trier: '#ff3040', trie: '#1cd14f', suite: '#a8a8a8', relance: '#fd8d32', nouveau: '#58c322', sno: '#2175d9', lead: '#262626' },
    fond: '#000000', piste: '#121212', haut: '#262626', trait: '#262626', texte: '#f5f5f5', second: '#a8a8a8', faible: '#a8a8a8',
    // Ce qui flotte au-dessus : menus et boîtes. `bord` : le tour des champs.
    carte: '#262626', survol: '#3c3c3c', filet: '#363636', bord: '#363636',
  },
  clair: {
    clair: true, accent: '#0095f6',
    fonctions: { a_trier: '#ff3040', trie: '#1a9e41', suite: '#737373', relance: '#c25700', nouveau: '#3b8212', sno: '#2175d9', lead: '#efefef' },
    fond: '#ffffff', piste: '#fafafa', haut: '#efefef', trait: '#dbdbdb', texte: '#000000', second: '#737373', faible: '#737373',
    carte: '#ffffff', survol: '#f2f2f2', filet: '#dbdbdb', bord: '#dbdbdb',
  },
};
/** « Système » suit Windows. */
export const CHOIX_THEME = [['noir', 'Noir'], ['clair', 'Clair'], ['systeme', 'Système']];
export const TAILLES = { petite: 13, normale: 14, grande: 16 };
export const COULEURS = {
  a_trier: 'À trier, à faire', trie: 'Trié, fait', suite: 'Suite de conversation', relance: 'Relance',
  nouveau: 'Nouveau contact', sno: 'Tes bulles', lead: 'Ses bulles',
};
const BULLES = ['sno', 'lead']; // ces deux-là sont des fonds, pas des textes

/** Un ancien thème de la 1.0 garde sa clarté : « Jour » devient Clair, les autres (et un nom abîmé) Noir. */
export const nomDeTheme = (nom) => (nom === 'jour' ? 'clair' : CHOIX_THEME.some(([n]) => n === nom) ? nom : 'noir');
/** Sno avait choisi un thème ou une image de fond de la 1.0. « nuit » était le thème de départ, pas un choix. */
export const themeDisparu = ({ nom, fond } = {}) => Boolean(fond) || ['jour', 'encre', 'bande', 'rack'].includes(nom);

// ---------- Contraste ----------

const HEX = /^#[0-9a-f]{6}$/i;
export const estCouleur = (c) => HEX.test(c ?? '');
const rvb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const versHex = (t) => `#${t.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`;
export function luminance(hex) {
  const [r, v, b] = rvb(hex).map((x) => { const c = x / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * v + 0.0722 * b;
}
export function contraste(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
export const melanger = (a, b, part) => { const [x, y] = [rvb(a), rvb(b)]; return versHex(x.map((v, i) => v + (y[i] - v) * part)); };
/** La couleur la plus proche de `c` qui se lit sur tous les fonds donnés. */
export function lisible(c, fonds, minimum, clair) {
  for (let part = 0; part <= 1; part += 0.04) {
    const essai = melanger(c, clair ? '#000000' : '#ffffff', part);
    if (fonds.every((f) => contraste(essai, f) >= minimum)) return essai;
  }
  return clair ? '#000000' : '#ffffff';
}

/** Un fond plein et le texte posé dessus : blanc si un léger assombrissement suffit, sinon noir. */
function plein(couleur) {
  for (let part = 0; part <= 0.4; part += 0.04) {
    const essai = melanger(couleur, '#000000', part);
    if (contraste('#ffffff', essai) >= 4.5) return [essai, '#ffffff'];
  }
  return [lisible(couleur, ['#0c0c0c'], 4.5, false), '#0c0c0c'];
}

/** Toutes les variables CSS d'un réglage de thème. Fonction pure, testée. `sombre` : ce que dit Windows, pour « Système ». */
export function variables(reglage = {}, sombre = true) {
  const nom = nomDeTheme(reglage.nom);
  const t = THEMES[nom === 'systeme' ? (sombre ? 'noir' : 'clair') : nom];
  const fonds = [t.fond, t.piste, t.haut];
  const choisie = (cle) => (estCouleur(reglage.couleurs?.[cle]) ? reglage.couleurs[cle] : null);
  const v = {};
  for (const cle of ['fond', 'piste', 'haut', 'trait', 'carte', 'survol', 'filet', 'bord']) v[`--${cle}`] = t[cle];
  for (const cle of ['texte', 'second', 'faible']) v[`--${cle}`] = lisible(t[cle], fonds, 4.5, t.clair);
  for (const cle of Object.keys(COULEURS).filter((x) => !BULLES.includes(x))) {
    const base = choisie(cle) ?? t.fonctions[cle];
    v[`--${cle.replace('_', '-')}`] = lisible(base, fonds, 4.5, t.clair);
    v[`--rond-${cle.replace('_', '-')}`] = lisible(base, fonds, 3, t.clair);
  }
  [v['--pastille'], v['--sur-pastille']] = plein(v['--rond-a-trier']);
  // Ses bulles : la surface du thème, ou une teinte de la couleur choisie, jamais au point de gêner le texte.
  v['--bulle-lead'] = t.haut;
  for (let part = 0.24; choisie('lead') && part > 0; part -= 0.02) {
    const essai = melanger(t.haut, choisie('lead'), part);
    if (contraste(v['--texte'], essai) >= 7) { v['--bulle-lead'] = essai; break; }
  }
  [v['--bulle-sno'], v['--sur-bulle-sno']] = plein(choisie('sno') ?? t.fonctions.sno);
  // La même en transparence : validée, pas encore envoyée.
  v['--bulle-prete'] = melanger(t.fond, v['--bulle-sno'], 0.26);
  const accent = estCouleur(reglage.accent) ? reglage.accent : t.accent;
  v['--accent'] = lisible(accent, fonds, 4.5, t.clair);
  v['--point'] = lisible(accent, fonds, 3, t.clair); // un point n'a pas besoin d'autant de contraste qu'un mot
  // Le mot bleu ou rouge d'un menu ou d'une boîte, quand la souris passe dessus.
  v['--accent-survol'] = lisible(v['--accent'], [t.survol], 4.5, t.clair);
  v['--a-trier-survol'] = lisible(v['--a-trier'], [t.survol], 4.5, t.clair);
  [v['--plein'], v['--sur-plein']] = plein(accent);
  v['--plein-survol'] = melanger(v['--plein'], v['--sur-plein'] === '#ffffff' ? '#000000' : '#ffffff', 0.12); // s'éloigne du texte : jamais moins lisible
  return v;
}

const windowsSombre = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
let actuel = {};
windowsSombre?.addEventListener('change', () => { if (actuel.nom === 'systeme') appliquerTheme(actuel); });

export function appliquerTheme(reglage = {}) {
  actuel = reglage;
  const racine = document.documentElement;
  const v = variables(reglage, windowsSombre?.matches);
  for (const [cle, val] of Object.entries(v)) racine.style.setProperty(cle, val);
  racine.style.setProperty('--corps', `${TAILLES[reglage.taille] ?? TAILLES.normale}px`);
  const clair = v['--fond'] === THEMES.clair.fond;
  racine.style.setProperty('color-scheme', clair ? 'light' : 'dark');
  racine.dataset.clarte = clair ? 'clair' : 'sombre';
  racine.dataset.densite = reglage.densite === 'compact' ? 'compact' : 'confort';
}
