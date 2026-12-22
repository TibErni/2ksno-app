// Les compartiments réglables : le rail, la liste et la fiche. On tire leur bord, on les replie en tirant jusqu'au bout,
// par double-clic ou avec Entrée. Tout est gardé d'une ouverture à l'autre.
import { h } from './dom.js';
import { icone } from './icones.js';

const CLE = '2ksno-panneaux-2'; // les places de la 1.1 n'allaient pas avec ces proportions
const PANNEAUX = {
  rail: { nom: 'le menu', replie: 72, min: 200, max: 320, largeur: 244, ferme: true, id: 'rail' },
  liste: { nom: 'la liste', replie: 103, min: 280, max: 480, largeur: 397, ferme: false, id: 'volet-liste' },
  fiche: { nom: 'la fiche', replie: 0, min: 288, max: 480, largeur: 360, ferme: true, droite: true, id: 'volet-fiche' },
};
const CONVERSATION = 340; // elle garde toujours au moins ça
const PETIT = 800; // en dessous : un compartiment à la fois, comme sur un téléphone
const ETROIT = 1000; // en dessous : Paramètres montre la liste, puis la page ; dans Messages, la liste ne garde que les photos

const borner = (x, min, max) => Math.min(Math.max(Math.round(x), min), max);
const etat = lire();
const effectif = {}; // ce qui est vraiment à l'écran : { rail: {largeur, ferme}, … }
const poignees = new Map();
let surChangement = () => {};
let deplie = false; // fenêtre étroite : Sno a rouvert la liste

function lire() {
  let garde = {};
  try { garde = JSON.parse(localStorage.getItem(CLE)) ?? {}; } catch { /* rien, ou abîmé : on repart du départ */ }
  return Object.fromEntries(Object.entries(PANNEAUX).map(([cle, p]) => {
    const g = garde[cle] ?? {};
    return [cle, { largeur: Number.isFinite(g.largeur) ? borner(g.largeur, p.min, p.max) : p.largeur, ferme: typeof g.ferme === 'boolean' ? g.ferme : p.ferme }];
  }));
}
function garder() {
  try { localStorage.setItem(CLE, JSON.stringify(etat)); } catch { /* pas grave : seulement la place des panneaux */ }
}

export const petiteFenetre = () => window.innerWidth < PETIT;
export const fenetreEtroite = () => window.innerWidth < ETROIT;
export const estFerme = (cle) => effectif[cle]?.ferme ?? etat[cle].ferme;

/** Calcule les largeurs, sans jamais écraser la conversation : ce qui dépasse se resserre, puis se replie. */
export function disposer() {
  const petit = petiteFenetre();
  const avecMessages = document.body.classList.contains('ecran-messages');
  if (!fenetreEtroite()) deplie = false;
  for (const [cle, p] of Object.entries(PANNEAUX)) {
    const ferme = cle === 'liste' && fenetreEtroite() ? !deplie : etat[cle].ferme;
    effectif[cle] = { ferme, largeur: ferme ? p.replie : etat[cle].largeur };
  }
  let trop = avecMessages && !petit ? effectif.rail.largeur + effectif.liste.largeur + effectif.fiche.largeur + CONVERSATION - window.innerWidth : 0;
  for (const cle of ['liste', 'fiche', 'rail']) {
    if (trop <= 0 || effectif[cle].ferme) continue;
    const pris = Math.min(trop, effectif[cle].largeur - PANNEAUX[cle].min);
    effectif[cle].largeur -= pris;
    trop -= pris;
  }
  for (const cle of ['rail', 'liste']) {
    if (trop <= 0 || effectif[cle].ferme) continue;
    trop -= effectif[cle].largeur - PANNEAUX[cle].replie;
    effectif[cle] = { ferme: true, largeur: PANNEAUX[cle].replie };
  }
  const { style } = document.documentElement;
  document.body.classList.toggle('petit', petit);
  document.body.classList.toggle('etroit', fenetreEtroite());
  for (const [cle, e] of Object.entries(effectif)) {
    style.setProperty(`--${cle}`, `${e.largeur}px`);
    document.body.classList.toggle(`${cle}-replie`, e.ferme && !petit);
    const poignee = poignees.get(cle);
    poignee?.setAttribute('aria-valuenow', e.largeur);
    poignee?.setAttribute('aria-valuetext', e.ferme ? 'replié' : `${e.largeur} pixels`);
  }
}

function regler(cle, { largeur = etat[cle].largeur, ferme = estFerme(cle) }, { ecrire = true } = {}) {
  const p = PANNEAUX[cle];
  const avant = estFerme(cle);
  const etroite = cle === 'liste' && fenetreEtroite(); // provisoire : ce qui est gardé vaut pour une grande fenêtre
  if (etroite) deplie = !ferme;
  etat[cle] = { largeur: borner(largeur, p.min, p.max), ferme: etroite ? etat[cle].ferme : ferme };
  disposer();
  if (ecrire) garder();
  if (estFerme(cle) !== avant) surChangement(cle);
}
export const basculer = (cle, ferme = !estFerme(cle)) => regler(cle, { ferme });
/** Fenêtre étroite : la liste ouverte le temps d'une recherche se replie. */
export const rangerListe = () => { if (deplie && !petiteFenetre()) basculer('liste', true); };
/** `cb(cle)` : ce panneau vient de s'ouvrir ou de se replier. */
export const surPanneau = (cb) => { surChangement = cb; };

/** Le bord d'un panneau, à tirer. */
export function poignee(cle) {
  const p = PANNEAUX[cle];
  const sens = p.droite ? -1 : 1;
  let depart = null;
  let ouvertLe = 0;

  const viser = (largeur) => {
    // La place que les autres panneaux laissent en ce moment
    const autres = Object.entries(effectif).reduce((n, [c, e]) => n + (c === cle ? 0 : e.largeur), 0);
    const libre = document.body.classList.contains('ecran-messages') ? window.innerWidth - autres - CONVERSATION : p.max;
    // Repliée en tirant : elle se rouvrira à la largeur qu'elle avait avant le geste.
    if (largeur < (p.replie + p.min) / 2) regler(cle, { ferme: true, ...(depart && !depart.ferme ? { largeur: depart.largeur } : {}) }, { ecrire: false });
    else regler(cle, { ferme: false, largeur: Math.min(largeur, Math.max(p.min, libre)) }, { ecrire: false });
  };

  const el = h('div', {
    class: `poignee poignee-${cle}`, role: 'separator', tabindex: 0, 'aria-orientation': 'vertical', 'aria-label': `Largeur : ${p.nom}`,
    'aria-controls': p.id, 'aria-valuemin': p.replie, 'aria-valuemax': p.max, title: 'Tire pour changer la largeur, double-clique pour replier', data: { cle: `poignee-${cle}` },
    onmousedown: (e) => e.preventDefault(), // sinon le double-clic sélectionne du texte
    onpointerdown: (e) => {
      if (e.button) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      depart = { x: e.clientX, largeur: effectif[cle].largeur, bouge: false, ferme: estFerme(cle) };
    },
    onpointermove: (e) => {
      if (!depart) return;
      const ecart = (e.clientX - depart.x) * sens;
      if (!depart.bouge && Math.abs(ecart) < 4) return;
      depart.bouge = true;
      document.body.classList.add('tirage');
      viser(depart.largeur + ecart);
    },
    onpointerup: (e) => {
      const d = depart;
      finir();
      // Un simple clic rouvre ; sur le chevron, il replie aussi.
      if (d && !d.bouge && (d.ferme || document.elementsFromPoint(e.clientX, e.clientY).some((x) => x.classList?.contains('chevron') && el.contains(x)))) {
        ouvertLe = Date.now();
        basculer(cle);
        document.body.classList.add('panneau-bascule');
        setTimeout(() => document.body.classList.remove('panneau-bascule'), 350);
      }
    },
    onpointercancel: finir,
    ondblclick: () => { if (Date.now() - ouvertLe > 600) basculer(cle); },
    onkeydown: (e) => {
      const pas = { ArrowLeft: -24, ArrowRight: 24 }[e.key];
      if (pas) {
        const ecart = pas * sens;
        if (estFerme(cle)) { if (ecart > 0) basculer(cle, false); } else if (effectif[cle].largeur + ecart < p.min) basculer(cle, true); else viser(effectif[cle].largeur + ecart);
      } else if (e.key === 'Home') basculer(cle, true);
      else if (e.key === 'End') viser(p.max);
      else if (e.key === 'Enter' || e.key === ' ') basculer(cle);
      else return;
      e.preventDefault();
      e.stopPropagation();
      garder();
    },
  }, h('span', { class: 'chevron', 'aria-hidden': 'true' }, icone(p.droite ? 'avant' : 'retour', 14)));
  function finir() {
    if (depart?.bouge) garder();
    depart = null;
    document.body.classList.remove('tirage');
  }
  poignees.set(cle, el);
  return el;
}
