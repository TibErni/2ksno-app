'use strict';
/*
 * Les règles de Sno : un fichier à part, jamais dans le code public. Reprises une fois, elles restent dans la base.
 *
 *   { format: '2ksno-regles', version: 1,
 *     reglages: { objectif_mois, contacts_par_jour, delai_relance, delai_abandon, jours_tries, ancre_contenu,
 *                 prix_autorises, comptes_interdits, noms_interdits },
 *     textes: { dm, vente, propositions, instagram, journee },
 *     routines: [{ cle, moment, titre, detail, jours:[1…7], alternance: null|0|1 }],
 *     taches: [{ titre, date?, detail?, pseudo? }],        // proposées à l'import, jamais insérées d'office
 *     phrases_interdites: [{ motif, message }],            // facultatif : une expression régulière, et ce qu'on dit à Sno
 *     anciens_textes: { cle: [empreintes] } }              // les textes de départ d'avant : gardés tels quels, ils suivent les nouveaux
 */
const crypto = require('node:crypto');
const C = require('./calculs');
const D = require('./dates');
const { ErreurMetier } = require('./base');
const { REGLAGES, TEXTES } = require('./defauts');

const FORMAT = '2ksno-regles';
const NEUTRES = { reglages: {}, textes: {}, routines: [], taches: [], phrases_interdites: [], anciens_textes: {} };

const estObjet = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const texte = (v) => typeof v === 'string' && Boolean(v.trim());
const listeDe = (test) => (v) => Array.isArray(v) && v.every(test);
const entier = (max) => (v) => Number.isInteger(v) && v >= 0 && v <= max;
const montant = (v) => typeof v === 'number' && v >= 0 && v <= 1e9;
const REGLAGES_PERMIS = {
  objectif_mois: montant, contacts_par_jour: entier(100), delai_relance: entier(365), delai_abandon: entier(365), jours_tries: entier(365),
  ancre_contenu: D.estDate, prix_autorises: listeDe(montant), comptes_interdits: listeDe((p) => texte(p) && C.normaliserPseudo(p) === p), noms_interdits: listeDe(texte),
};

/** Une phrase à éviter : le motif doit se lire, et ne pas tout interdire. */
function estPhrase(x) {
  if (!estObjet(x) || !texte(x.motif) || x.motif.length > 2000 || !texte(x.message)) return false;
  try { return !new RegExp(x.motif, 'iu').test(''); } catch { return false; }
}

const empreinte = (t) => crypto.createHash('sha256').update(C.normaliser(t)).digest('hex').slice(0, 16);

/** Vérifie un fichier de règles et n'en garde que ce qui est connu. Le moindre doute : tout est refusé. */
function lireRegles(brut) {
  const non = (quoi) => { throw new ErreurMetier(`Ce n'est pas un bon fichier de règles 2KSNO (${quoi}). Rien n'a changé.`); };
  if (!estObjet(brut) || brut.format !== FORMAT) non('format inconnu');
  if (brut.version !== 1) throw new ErreurMetier("Ce fichier de règles vient d'une version plus récente de 2KSNO. Mets l'application à jour.");
  const { reglages, textes, routines, taches = [], phrases_interdites: phrases = [], anciens_textes: anciens = {} } = brut;
  if (!estObjet(reglages)) non('réglages');
  for (const [cle, bon] of Object.entries(REGLAGES_PERMIS)) if (!bon(reglages[cle])) non(cle);
  if (!estObjet(textes)) non('textes');
  for (const cle of Object.keys(TEXTES)) if (!texte(textes[cle])) non(`texte ${cle}`);
  const jours = listeDe((j) => Number.isInteger(j) && j >= 1 && j <= 7);
  if (!listeDe((r) => estObjet(r) && texte(r.cle) && texte(r.titre) && jours(r.jours) && [null, 0, 1].includes(r.alternance ?? null))(routines)
    || new Set(routines.map((r) => r.cle)).size !== routines.length) non('routine');
  if (!listeDe((t) => estObjet(t) && texte(t.titre) && (t.date === undefined || D.estDate(t.date)))(taches)) non('tâches');
  if (!listeDe(estPhrase)(phrases)) non('phrases interdites');
  if (!estObjet(anciens) || !Object.values(anciens).every(listeDe(texte))) non('anciens textes');
  const garder = (o, cles) => Object.fromEntries(cles.filter((c) => o[c] !== undefined).map((c) => [c, o[c]]));
  return {
    reglages: garder(reglages, Object.keys(REGLAGES_PERMIS)),
    textes: garder(textes, Object.keys(TEXTES)),
    routines: routines.map((r) => ({ cle: r.cle, moment: r.moment ?? null, titre: r.titre, detail: r.detail ?? null, jours: r.jours, alternance: r.alternance ?? null })),
    taches: taches.map((t) => garder(t, ['titre', 'date', 'detail', 'pseudo'])),
    phrases_interdites: phrases.map((x) => garder(x, ['motif', 'message'])),
    anciens_textes: garder(anciens, Object.keys(TEXTES)),
  };
}

/** Pour reconnaître des règles déjà reprises. */
const numero = (regles) => crypto.createHash('sha256').update(JSON.stringify(regles)).digest('hex').slice(0, 16);

const reglagesDeDepart = (regles = NEUTRES) => ({ ...REGLAGES, ...regles.reglages });
const textesDeDepart = (regles = NEUTRES) => ({ ...TEXTES, ...regles.textes });
/** Vrai si ce texte est celui de départ, d'aujourd'hui ou d'avant : Sno ne l'a pas écrit. */
function estTexteDeDepart(cle, t, regles = NEUTRES) {
  const pareil = (x) => x !== undefined && C.normaliser(t) === C.normaliser(x);
  return pareil(TEXTES[cle]) || pareil(regles.textes[cle]) || Boolean(regles.anciens_textes[cle]?.includes(empreinte(t)));
}

module.exports = { FORMAT, NEUTRES, REGLAGES_PERMIS, lireRegles, numero, empreinte, reglagesDeDepart, textesDeDepart, estTexteDeDepart };
