// Icônes maison : 24 × 24, au trait, bouts ronds. Une seule famille. Les entrées du rail ont aussi une forme pleine, pour l'écran ouvert.
import { svg } from './dom.js';

/** Un engrenage à huit dents, calculé plutôt que dessiné à la main. */
function engrenage() {
  const points = [];
  for (let i = 0; i < 8; i += 1) {
    for (const [ecart, rayon] of [[-0.25, 7.2], [-0.15, 9.6], [0.15, 9.6], [0.25, 7.2]]) {
      const angle = ((i + ecart) * Math.PI) / 4;
      points.push(`${(12 + rayon * Math.sin(angle)).toFixed(2)} ${(12 - rayon * Math.cos(angle)).toFixed(2)}`);
    }
  }
  return `M${points.join('L')}z`;
}
const BULLE = 'M12 3.2c5.1 0 9 3.6 9 8.2s-3.9 8.2-9 8.2c-1.1 0-2.2-.2-3.2-.5L4.6 21l.6-4.1A7.9 7.9 0 0 1 3 11.4c0-4.6 3.9-8.2 9-8.2z';
const CARRE = 'M7.5 3h9A4.5 4.5 0 0 1 21 7.5v9a4.5 4.5 0 0 1-4.5 4.5h-9A4.5 4.5 0 0 1 3 16.5v-9A4.5 4.5 0 0 1 7.5 3z';
const COCHE = 'M7.7 12.4l3 3 5.7-6.2';
const ROND = 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z';

// Un tracé est un chemin, ou [chemin, attributs] quand il n'est pas au trait simple.
const FOND = { stroke: 'var(--fond)' };
const PLEIN = { fill: 'currentColor' };
const TRACES = {
  // Écrans
  messages: [BULLE, 'M8.3 11.4h7.4'],
  todo: [CARRE, COCHE],
  prods: ['M4 10v4', 'M8 6.5v11', 'M12 3.5v17', 'M16 7.5v9', 'M20 10v4'],
  parametres: [engrenage(), 'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z'],
  // Pages des paramètres
  apparence: [ROND, ['M12 3a9 9 0 0 1 0 18z', PLEIN]],
  regles: ['M6 3h9l4 4v14H6a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 6 3z', 'M8.5 10.5h7', 'M8.5 14h7', 'M8.5 17.5h4'],
  routine: ['M4.5 11a7.6 7.6 0 0 1 13.7-3.7l1.8 2.2', 'M20 4.5v5h-5', 'M19.5 13a7.6 7.6 0 0 1-13.7 3.7L4 14.5', 'M4 19.5v-5h5'],
  claude: ['M11 4c.8 4.9 2.6 6.7 7.5 7.5-4.9.8-6.7 2.6-7.5 7.5-.8-4.9-2.6-6.7-7.5-7.5C8.4 10.7 10.2 8.9 11 4z', 'M19 3v4', 'M17 5h4', 'M19.5 17.5v3', 'M18 19h3'],
  donnees: ['M12 9.2c4.4 0 8-1.4 8-3.1S16.4 3 12 3 4 4.4 4 6.1s3.6 3.1 8 3.1z', 'M4 6.1v11.8C4 19.6 7.6 21 12 21s8-1.4 8-3.1V6.1', 'M4 12c0 1.7 3.6 3.1 8 3.1s8-1.4 8-3.1'],
  console: ['M5.5 4h13A2.5 2.5 0 0 1 21 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-11A2.5 2.5 0 0 1 5.5 4z', 'M7.5 9l3 3-3 3', 'M13 15.2h3.5'],
  apropos: [ROND, 'M12 11.2v5', ['M12 7.7v.1', { 'stroke-width': 2.6 }]],
  demande: ['M12 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4.5 20.5c.6-3.6 3.6-5.8 7.5-5.8s6.9 2.2 7.5 5.8'],
  // Gestes
  points: ['M5.5 12h.01', 'M12 12h.01', 'M18.5 12h.01'],
  plus: ['M12 4v16', 'M4 12h16'],
  ajout: [ROND, 'M12 8v8', 'M8 12h8'],
  fait: ['M4.5 12.5l5 5L19.5 7'],
  trie: [ROND, COCHE],
  retour: ['M15.5 4l-8 8 8 8'],
  avant: ['M9 4.5l7.5 7.5L9 19.5'],
  bas: ['M5 8.5l7 7 7-7'],
  fermer: ['M5 5l14 14', 'M19 5L5 19'],
  chercher: ['M10.7 18a7.3 7.3 0 1 0 0-14.6 7.3 7.3 0 0 0 0 14.6z', 'M16 16l5 5'],
  crayon: ['M4 20l1-4.5L16.2 4.3a1.8 1.8 0 0 1 2.6 0l.9.9a1.8 1.8 0 0 1 0 2.6L8.5 19z', 'M14 6.5l3.5 3.5'],
  corbeille: ['M4 6.5h16', 'M9 6.5V4h6v2.5', 'M6 6.5l.9 14h10.2l.9-14'],
  lien: ['M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4', 'M14 4h6v6', 'M20 4l-9 9'],
  envoi: ['M21 3.5L3 10.2l7.2 3.6L14 21z', 'M21 3.5L10.2 13.8'],
  nouveaute: ['M12 3.5v11.5', 'M6.8 10.2L12 15.4l5.2-5.2', 'M4 20.5h16'],
  alerte: ['M12 3.5L22 20.5H2z', 'M12 10v4.5', ['M12 17.5v.1', { 'stroke-width': 2.6 }]],
};
const PLEINES = {
  messages: [[BULLE, PLEIN], ['M8.3 11.4h7.4', FOND]],
  todo: [[CARRE, PLEIN], [COCHE, FOND]],
  prods: TRACES.prods.map((d) => [d, { 'stroke-width': 3.2 }]),
  parametres: [[engrenage(), PLEIN], ['M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', { fill: 'var(--fond)', stroke: 'var(--fond)' }]],
  apropos: [[ROND, PLEIN], ['M12 11.2v5', FOND], ['M12 7.7v.1', { ...FOND, 'stroke-width': 2.6 }]],
};
const EPAIS = { points: 3, fait: 2.4 };

export function icone(nom, taille = 24, { pleine = false } = {}) {
  const traces = (pleine && PLEINES[nom]) || TRACES[nom];
  return svg('svg', {
    viewBox: '0 0 24 24', width: taille, height: taille, fill: 'none', stroke: 'currentColor',
    'stroke-width': EPAIS[nom] ?? (taille < 20 ? 2.2 : 1.9), 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false', class: 'icone',
  }, traces.map((t) => (Array.isArray(t) ? svg('path', { d: t[0], ...t[1] }) : svg('path', { d: t }))));
}
