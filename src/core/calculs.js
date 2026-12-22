'use strict';
// Règles de calcul. Fonctions pures : aucune base, aucune horloge, tout est en paramètre.
// `messages` : messages d'UN artiste, triés par date puis id.
const D = require('./dates');

const RELANCABLES = ['Pack envoyé', 'Écoute OK', 'Maquette reçue'];
const PRIORITE = ['repondre', 'promesse', 'action', 'relance', 'pause', 'abandon', 'contact'];
const STATUTS = {
  repondre: 'Suite de conversation', promesse: 'Suite de conversation', action: 'Suite de conversation',
  relance: 'Relance', pause: 'Relance', abandon: 'Relance', contact: 'Nouveau contact',
};

const dernierDe = (messages, auteur) => messages.findLast((m) => !auteur || m.auteur === auteur) ?? null;

// ---------- Textes et pseudos ----------

/** Pour comparer deux textes : casse, espaces, apostrophes et formes Unicode ignorées. */
function normaliser(texte) {
  return String(texte ?? '').normalize('NFC').toLowerCase()
    .replace(/[’‘ʼ`´]/g, "'").replace(/[\s\u200b-\u200d\u2060\ufeff]+/g, ' ').trim();
}

/** Un texte libre sur une seule ligne : il ne peut pas se faire passer pour une ligne de l'application. */
const uneLigne = (t) => String(t ?? '').replace(/[\p{Cc}\u2028\u2029\s]+/gu, ' ').trim();

/** Un caractère nul couperait le texte dans la base, une moitié d'emoji se relirait autrement. */
const propre = (t) => String(t ?? '').toWellFormed().replaceAll('\u0000', '');

/** Les `n` premiers signes, sans couper un emoji en deux. */
const debut = (t, n) => [...String(t ?? '').slice(0, 2 * n)].slice(0, n).join('');

/** Pour chercher : en plus, sans accents. */
const sansAccents = (t) => normaliser(t).normalize('NFD').replace(/\p{M}/gu, '');

const PAGES = ['p', 'reel', 'reels', 'stories', 'explore', 'direct', 'accounts', 'tv'];
/** « @Nom », « nom » ou un lien instagram.com/nom → `nom`. Null si ce n'est pas un pseudo. */
function normaliserPseudo(x) {
  let p = String(x ?? '').trim().toLowerCase();
  const url = /^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\/(?:_u\/)?([^/?#\s]+)/.exec(p);
  if (url) p = PAGES.includes(url[1]) ? '' : url[1];
  p = p.replace(/^@+/, '').trim();
  return /^[a-z0-9._]{1,30}$/.test(p) ? p : null;
}

const pseudoCourt = (p) => (p.length > 16 ? `${p.slice(0, 15)}…` : p);

// ---------- Relances ----------

/** La date donnée par l'artiste tient-elle encore ? */
function dateAnnonceeValable(artiste, messages) {
  const d = artiste.date_annoncee;
  if (!d) return false;
  const lui = dernierDe(messages, 'lui');
  const sno = dernierDe(messages, '2ksno');
  return (!lui || d >= D.jourDe(lui.date)) && (!sno || D.jourDe(sno.date) <= d);
}

/** Prochaine échéance `{type:'relance'|'abandon', date}` (passée ou à venir), ou null si on ne relance pas. */
function echeance(artiste, messages, reglages) {
  if (!RELANCABLES.includes(artiste.etape)) return null;
  if (!dernierDe(messages, 'lui') && artiste.invitation !== 1) return null;
  const annoncee = dateAnnonceeValable(artiste, messages);
  if (dernierDe(messages)?.auteur !== '2ksno' && !annoncee) return null;
  const sno = dernierDe(messages, '2ksno');
  const lendemain = annoncee ? D.ajouterJours(artiste.date_annoncee, 1) : null;

  if (artiste.relances >= 1) {
    if (!sno) return null;
    const date = D.ajouterJours(sno.date, reglages.delai_abandon);
    return { type: 'abandon', date: lendemain && lendemain > date ? lendemain : date };
  }
  return { type: 'relance', date: lendemain ?? D.ajouterJours(sno.date, reglages.delai_relance) };
}

/** Un message de Sno parti à `date` serait-il la relance attendue ? `messages` = ceux d'avant. */
function estRelance(artiste, messages, date, reglages) {
  const dernier = dernierDe(messages);
  // Il a parlé en dernier : c'est une réponse. Sauf si Sno l'avait trié, en attendant la date annoncée.
  if (dernier?.auteur === 'lui' && !(masquee(artiste, dernier.date) && artiste.trie_le <= date)) return false;
  const e = echeance(artiste, messages, reglages);
  return e?.type === 'relance' && e.date <= D.jourDe(date);
}

/** Recompte les relances depuis le dernier message de l'artiste. Rend les id des messages de relance. */
function recompter(artiste, messages, reglages) {
  const debut = messages.findLastIndex((m) => m.auteur === 'lui') + 1;
  const ids = [];
  for (let i = debut; i < messages.length; i++) {
    if (estRelance({ ...artiste, relances: ids.length }, messages.slice(0, i), messages[i].date, reglages)) ids.push(messages[i].id);
  }
  return ids;
}

// ---------- À trier, trié, statut ----------

/** Vrai si Sno a trié l'artiste après l'apparition de la raison. */
function masquee(artiste, depuis) {
  if (!artiste.trie_le) return false;
  return (depuis.length === 10 ? D.jourDe(artiste.trie_le) : artiste.trie_le) >= depuis;
}

/** L'action d'un inconnu ajouté : il a écrit, on n'a pas encore lu son message. */
const A_LIRE = "Il t'a écrit : lire son message au prochain relevé";
/** Jamais contacté. S'il a écrit le premier et qu'on doit lire son message, ce n'est plus un contact à froid. */
const attendContact = (artiste, messages) => artiste.etape === 'À contacter' && !messages.length && artiste.action !== A_LIRE;
/** Sno lui a écrit le jour de l'action ou après, depuis qu'elle est notée : elle ne le fait plus remonter. */
function actionPassee(artiste, sno) {
  if (!sno || D.jourDe(sno.date) < artiste.action_date) return false;
  return sno.date >= (artiste.action_notee_le ?? `${artiste.action_date} 23:59`);
}
const contactDepuis = (artiste) => artiste.action_date ?? D.jourDe(artiste.cree_le);

/**
 * Tout ce qui se déduit d'un artiste.
 * options.proposition : la proposition en cours ; options.contact : retenu parmi les nouveaux contacts du jour.
 */
function calculer(artiste, messages, maintenant, reglages, { proposition = null, contact = false } = {}) {
  const jour = D.jourDe(maintenant);
  const dernier = dernierDe(messages);
  const sno = dernierDe(messages, '2ksno');
  const lui = dernierDe(messages, 'lui');
  const aRepondre = dernier?.auteur === 'lui' && !masquee(artiste, dernier.date);
  const ech = aRepondre ? null : echeance(artiste, messages, reglages); // lui répondre d'abord
  const { etape } = artiste;
  const pause = etape === 'Pause';
  const raisons = [];
  const ajouter = (type, depuis) => { if (!masquee(artiste, depuis)) raisons.push({ type, depuis }); };

  if (etape !== 'Abandonné') {
    if (dernier?.auteur === 'lui') ajouter('repondre', dernier.date);
    if (!pause && artiste.du && artiste.du_date && artiste.du_date <= jour) ajouter('promesse', artiste.du_date);
    if (!pause && artiste.action_date && artiste.action_date <= jour && !attendContact(artiste, messages) && !actionPassee(artiste, sno)) ajouter('action', artiste.action_date);
    if (ech && ech.date <= jour) ajouter(ech.type, ech.date);
    if (pause && artiste.reprise_le && artiste.reprise_le <= jour) ajouter('pause', artiste.reprise_le);
    if (contact) ajouter('contact', contactDepuis(artiste));
    // Un texte attend Sno alors qu'aucune règle ne remonte l'artiste : il doit quand même le voir.
    if (!raisons.length && ['proposee', 'validee'].includes(proposition?.statut)) ajouter('action', proposition.cree_le);
  }
  raisons.sort((a, b) => PRIORITE.indexOf(a.type) - PRIORITE.indexOf(b.type));

  const dernierTri = [artiste.trie_le, sno?.date].filter(Boolean).sort().at(-1) ?? null;
  const a_trier = raisons.length > 0;
  return {
    dernier_a_parler: dernier?.auteur ?? null,
    dernier_message_le: dernier?.date ?? null,
    a_ecrit: Boolean(lui),
    en_attente: RELANCABLES.includes(etape) && !lui && artiste.invitation !== 1,
    relance_le: ech?.type === 'relance' ? ech.date : null,
    abandon_le: ech?.type === 'abandon' ? ech.date : null,
    raisons,
    a_trier,
    statut: a_trier ? STATUTS[raisons[0].type] : null,
    trie: !a_trier && etape !== 'Abandonné' && dernierTri !== null && D.ecartJours(dernierTri, jour) < reglages.jours_tries,
    dernier_tri: dernierTri,
  };
}

/** Les nouveaux contacts à montrer aujourd'hui. `fiches` : [{artiste, messages, proposition}]. Rend un Set d'id. */
function contactsDuJour(fiches, maintenant, reglages) {
  const jour = D.jourDe(maintenant);
  const retenus = new Set();
  const file = [];
  let envoyes = 0;
  for (const { artiste, messages, proposition } of fiches) {
    if (messages[0]?.auteur === '2ksno' && D.jourDe(messages[0].date) === jour) envoyes++;
    if (!attendContact(artiste, messages) || masquee(artiste, contactDepuis(artiste))) continue;
    const prevu = artiste.action_date && artiste.action_date <= jour;
    if (prevu || ['proposee', 'validee'].includes(proposition?.statut)) retenus.add(artiste.id);
    else if (!artiste.action_date) file.push(artiste); // une date à venir se respecte
  }
  if (D.jourSemaine(jour) <= 5) {
    const places = Math.max(0, reglages.contacts_par_jour - envoyes - retenus.size);
    file.sort((a, b) => (a.cree_le < b.cree_le ? -1 : a.cree_le > b.cree_le ? 1 : a.id - b.id));
    for (const a of file.slice(0, places)) retenus.add(a.id);
  }
  return retenus;
}

/** Ordre d'affichage : la raison la plus urgente, puis la plus ancienne. */
function comparerUrgence(a, b) {
  const [x, y] = [a.raisons[0], b.raisons[0]];
  return PRIORITE.indexOf(x.type) - PRIORITE.indexOf(y.type) || (x.depuis < y.depuis ? -1 : x.depuis > y.depuis ? 1 : 0);
}

// ---------- Doublons ----------

const ECART_MIN = 15;
const COLLE_AVANT = 14 * 1440;
const COLLE_APRES = 1440;
/** Un message daté `vraie` peut-il être celui noté à l'heure approximative `collee` ? Un envoi n'est jamais parti après avoir été noté. */
function peutEtreColle(auteur, vraie, collee) {
  const ecart = D.ecartMinutes(collee, vraie);
  return ecart >= -COLLE_AVANT && ecart <= (auteur === '2ksno' ? ECART_MIN : COLLE_APRES);
}
/** Le même moment, à l'heure approximative d'Instagram près. */
const memeMoment = (a, b) => Math.abs(D.ecartMinutes(a, b)) <= ECART_MIN;

/**
 * Compare un lot entrant aux messages déjà connus d'un artiste. Chaque message connu ne sert qu'une fois par lot,
 * donc deux « yo » réels sont gardés et rejouer un lot n'ajoute rien.
 * Rend, dans l'ordre des dates : [{message, action:'ajouter'|'ignorer'|'dater', existant}].
 */
function dedoublonner(existants, entrants) {
  const pris = new Set();
  const tries = entrants.map((m, i) => ({ m, i })).sort((a, b) => (a.m.date < b.m.date ? -1 : a.m.date > b.m.date ? 1 : a.i - b.i));
  return tries.map(({ m: message }) => {
    const cle = normaliser(message.texte);
    const memes = existants.filter((e) => e.auteur === message.auteur && normaliser(e.texte) === cle);
    const libres = memes.filter((e) => !pris.has(e.id));
    const prendre = (existant, action) => { pris.add(existant.id); return { message, action, existant }; };

    // Le plus ancien compatible d'abord : c'est l'appariement qui en retrouve le plus.
    const proche = libres.find((e) => (!e.colle || message.colle) && memeMoment(e.date, message.date));
    if (proche) return prendre(proche, 'ignorer');

    if (message.colle) {
      // Déjà relevé à sa vraie heure.
      const releve = libres.find((e) => peutEtreColle(e.auteur, e.date, message.date));
      if (releve) return prendre(releve, 'ignorer');
      // Plus ancien : c'est le même seulement si l'autre n'a pas répondu depuis.
      if (dernierDe(existants)?.auteur !== message.auteur) return { message, action: 'ajouter', existant: null };
      const fin = existants.findLastIndex((e) => e.auteur === message.auteur);
      const debut = existants.slice(0, fin + 1).findLastIndex((e) => e.auteur !== message.auteur) + 1;
      const connu = existants.slice(debut, fin + 1).find((e) => memes.includes(e));
      return connu ? prendre(connu, 'ignorer') : { message, action: 'ajouter', existant: null };
    }

    const colle = libres.find((e) => e.colle && peutEtreColle(e.auteur, message.date, e.date));
    return colle ? prendre(colle, 'dater') : { message, action: 'ajouter', existant: null };
  });
}

// ---------- To-do ----------

/** La routine est-elle prévue ce jour-là ? */
function routinePrevue(routine, date, ancre) {
  if (!routine.actif || !routine.jours.includes(D.jourSemaine(date))) return false;
  if (routine.alternance === null) return true;
  return Math.abs(D.ecartJours(ancre, date)) % 2 === routine.alternance;
}

/** Les comptes cités dans une tâche, triés, en texte ('' si aucun). */
function comptesDeTache({ titre, pseudo }) {
  const cites = [...String(titre ?? '').toLowerCase().matchAll(/@([a-z0-9._]*[a-z0-9_])/g)].map((m) => m[1]);
  return [...new Set([...cites, ...(pseudo ? [pseudo] : [])])].sort().join(',');
}

/** Exactement la même tâche : titre, date et artiste. */
const tacheIdentique = (a, b) => (a.date ?? null) === (b.date ?? null) && (a.pseudo ?? null) === (b.pseudo ?? null)
  && normaliser(a.titre) === normaliser(b.titre);

/** Même date, et même titre ou mêmes comptes : la même chose dite autrement par le document et par le dossier. */
function memeTache(a, b) {
  if ((a.date ?? null) !== (b.date ?? null)) return false;
  if (normaliser(a.titre) === normaliser(b.titre)) return true;
  return Boolean(a.date) && ((Boolean(a.pseudo) && a.pseudo === b.pseudo)
    || (comptesDeTache(a) !== '' && comptesDeTache(a) === comptesDeTache(b)));
}

module.exports = {
  RELANCABLES, PRIORITE, STATUTS, A_LIRE, dernierDe, normaliser, uneLigne, propre, debut, sansAccents, normaliserPseudo, pseudoCourt,
  dateAnnonceeValable, echeance, estRelance, recompter, masquee, calculer, contactsDuJour, comparerUrgence,
  dedoublonner, peutEtreColle, memeMoment, routinePrevue, tacheIdentique, memeTache,
};
