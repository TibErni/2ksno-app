'use strict';
// Réglages et textes de départ, neutres : ce code est public. Les vraies règles sont un fichier à part, voir regles.js.

const ETAPES = ['À contacter', 'Pack envoyé', 'Écoute OK', 'Maquette reçue', 'Payé / livré', 'Pause', 'Abandonné'];

const REGLAGES = {
  objectif_mois: 0, // 0 : pas d'objectif
  contacts_par_jour: 4,
  delai_relance: 3,
  delai_abandon: 3,
  jours_tries: 7,
  ancre_contenu: '2026-12-22', // jour 0 de ce qui revient un jour sur deux
  prix_autorises: [], // vide : aucun prix n'est accepté sans l'accord de Sno
  comptes_interdits: [],
  noms_interdits: [],
  derniere_connexion: null,
  copie_dossier: null,
  copie_derniere: null,
  lancer_au_demarrage: false,
  theme: {
    nom: 'nuit',
    accent: null,
    // null = la couleur du thème choisi
    couleurs: { a_trier: null, trie: null, suite: null, relance: null, nouveau: null, sno: null, lead: null },
    taille: 'normale',
    densite: 'confort',
    fond: null,
  },
};

const TEXTES = {
  dm: `# Le style des messages

Court, simple et poli. Répondre d'abord à ce que la personne vient de dire.`,

  vente: `# La vente

Aucun prix n'est réglé : ne jamais en donner un. Demander à Sno.`,

  propositions: `# Les réponses

Claude propose trois réponses, A, B et C. Sno choisit ou change le texte. Sans son accord, aucun message ne part.
Ce qui manque se met entre [crochets].`,

  instagram: `# Instagram

Relever les nouveaux messages, les ranger dans 2KSNO, puis fermer. Envoyer seulement un texte que Sno a validé, au bon compte, et le noter ensuite.`,

  journee: `# La journée

Aucune routine n'est réglée.`,
};

module.exports = { ETAPES, REGLAGES, TEXTES };
