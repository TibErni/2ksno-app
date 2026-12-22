// Claude : le lien avec l'extension (relevés Instagram), et les réponses écrites dans l'application.
import { claudeApi, phrase, systeme, toutRafraichir } from './api.js';
import { signaler } from './surveillance.js';
import { formulaire, irA, rater } from './ui.js';

// ---------- L'extension ----------

export async function infosClaude() {
  try { return await systeme('infosClaude'); } catch (e) { return { pont: false, erreur: phrase(e) }; }
}
export const etatClaude = (i) => (!i?.pont ? 'coupe' : i.dernier_appel ? 'relie' : 'attente');
export const MOTS_CLAUDE = { relie: 'Relié', attente: 'Pas encore relié', coupe: 'Lien coupé' };

// ---------- Les réponses ----------

let etat = null; // null : cette version ne sait pas appeler Claude
const abonnes = new Set();
export const reponses = () => etat;
/** Une clé est posée : l'application demande elle-même. Sinon, elle donne l'ordre à copier. */
export const peutProposer = () => Boolean(etat?.cle);
/** Ce que Claude écrit en ce moment pour cet artiste : { depuis, partiel }, ou null. */
export const enCours = (pseudo) => etat?.en_cours?.find((x) => x.pseudo === pseudo) ?? null;
/** `cb()` à chaque changement, plusieurs fois par seconde pendant que Claude écrit. Rend une fonction pour arrêter. */
export function surReponses(cb) { abonnes.add(cb); return () => abonnes.delete(cb); }

function recevoir(neuf) {
  if (!neuf || typeof neuf !== 'object') return;
  etat = neuf;
  for (const cb of [...abonnes]) try { cb(); } catch (e) { signaler(e); }
}
export async function brancherReponses() {
  if (!window.api.claude) return;
  window.api.claude.surEtat((e) => (e?.en_cours ? recevoir(e) : relireReponses()));
  await relireReponses();
}
export async function relireReponses() {
  if (!window.api.claude) return;
  try { recevoir(await claudeApi('etat')); } catch (e) { signaler(e); }
}

const REGLABLES = ['cle', 'credit', 'plafond']; // ce qui se règle dans Paramètres > Claude
const demandes = new Set(); // ceux pour qui Sno a demandé des réponses sans en recevoir
/** L'erreur à montrer dans la discussion de cet artiste. Celle qui vaut pour tous (clé, plafond, internet) se dit là où il manque des réponses. */
export function fauteDe(pseudo, ilEnManque) {
  const e = etat?.erreur;
  return e && (e.pseudo ? e.pseudo === pseudo : ilEnManque || demandes.has(pseudo)) ? e : null;
}
export const seRegle = (faute) => REGLABLES.includes(faute?.type);

/** Demande trois réponses. L'erreur de Claude s'affiche dans la conversation (etat.erreur) ; les autres, dans un petit message. */
export async function proposer(pseudo, consigne) {
  demandes.add(pseudo);
  try {
    await claudeApi('proposer', consigne ? { pseudo, consigne } : { pseudo });
    demandes.delete(pseudo);
  } catch (e) {
    await relireReponses();
    if (etat?.erreur?.texte !== phrase(e)) rater(e);
  }
}

const REPONDRE = ['repondre', 'promesse', 'action', 'relance', 'contact'];
/** Ceux à qui il manque des réponses, et pour qui Claude peut en écrire. */
export const aPreparer = (jour) => (peutProposer() ? jour.lignes : []).filter((l) => l.a_trier && l.etape !== 'Pause' && !['proposee', 'validee'].includes(l.proposition?.statut) && !enCours(l.pseudo)
  && l.raisons.some((r) => REPONDRE.includes(r.type) && (l.messages.length || r.type !== 'action'))); // ajouté depuis les demandes : son message n'est pas encore lu
export async function toutPreparer() {
  try { await claudeApi('proposerTout'); toutRafraichir(); } catch (e) {
    await relireReponses();
    rater(e, seRegle(etat?.erreur) ? { libelle: 'Réglages', annuler: () => irA('parametres', { page: 'claude' }) } : {});
  }
}
export async function arreter(pseudo) {
  try { await claudeApi('annuler', pseudo ? { pseudo } : {}); } catch (e) { rater(e); }
}
export const CONSIGNES = ['Plus court', 'Plus direct', 'Plus chaleureux'];
export const autreConsigne = (pseudo) => formulaire('Refaire', [
  { nom: 'consigne', libelle: 'Ce que tu veux', type: 'texte', rangs: 3, seul: true, premier: true, exemple: 'Dis à Claude ce que tu veux. Par exemple : parle du mix' },
], 'Demander', ({ consigne }, avertir) => {
  if (!consigne) return avertir('Dis à Claude ce que tu veux.', 'consigne');
  proposer(pseudo, consigne); // la feuille se ferme, le texte s'écrit dans la conversation
  return true;
});
/** Le texte d'une version qui s'écrit : l'application donne le texte, ou { vise, texte }. */
export const texteDe = (x) => (typeof x === 'string' ? x : x?.texte ?? '');
export const viseDe = (x) => (typeof x === 'object' && x?.vise) || null;
