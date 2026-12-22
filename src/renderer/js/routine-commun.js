// La feuille d'une routine, pour la To-do et Paramètres.
import { h } from './dom.js';
import { appel } from './api.js';
import { formulaire } from './ui.js';

const JOURS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
export const NOMS_JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
export function joursEnMots(r) {
  const n = r.jours.length;
  const mots = n === 7 ? 'tous les jours' : n === 0 ? 'jamais' : n === 1 ? `le ${NOMS_JOURS[r.jours[0] - 1]}` : r.jours.map((j) => NOMS_JOURS[j - 1].slice(0, 3)).join(', ');
  return r.alternance === null ? mots : n === 7 ? 'un jour sur deux' : `${mots}, une fois sur deux`;
}

export function boiteRoutine(r) {
  let jours = [...r.jours];
  return formulaire('Routine', [
    { nom: 'titre', libelle: 'Titre', valeur: r.titre }, { nom: 'moment', libelle: 'Quand', valeur: r.moment },
    { nom: 'detail', libelle: 'Détail', type: 'texte', rangs: 2, valeur: r.detail }, { nom: 'actif', libelle: 'Active', type: 'coche', valeur: r.actif },
  ], 'OK', (v) => appel('modifierRoutine', { id: r.id, ...v, jours }), {
    lignes: () => h('div', { class: 'jours', role: 'group', 'aria-label': 'Jours' }, JOURS.map((j, i) => {
      const b = h('button', { type: 'button', 'aria-label': NOMS_JOURS[i], title: NOMS_JOURS[i], 'aria-pressed': String(jours.includes(i + 1)), onclick: () => {
        jours = jours.includes(i + 1) ? jours.filter((x) => x !== i + 1) : [...jours, i + 1].sort();
        b.setAttribute('aria-pressed', String(jours.includes(i + 1)));
      } }, j);
      return b;
    })),
  });
}
