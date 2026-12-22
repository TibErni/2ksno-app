'use strict';
/*
 * Le service : le seul endroit qui lit et écrit la base.
 *
 *   const s = ouvrir({ fichier, maintenant, regles })   // fichier ':memory:' permis, maintenant optionnel : () => 'YYYY-MM-DD HH:MM'
 *                                               // regles : un fichier de règles (regles.js), repris s'il ne l'a jamais été
 *   s.surChangement(cb) → fonction pour se désabonner ; s.fermer()
 *
 * Chaque méthode prend un seul objet. Toute écriture est une transaction : tout passe ou rien.
 * Les erreurs à montrer à Sno sont des ErreurMetier.
 *
 * ---- importerDonnees(donnees, options?) ----
 * donnees = {
 *   artistes:    [{ pseudo, ...champs }],    // mêmes champs que modifierArtiste, plus `trie` (bool) ou `trie_le`.
 *                                            // Un champ absent ou null = « inconnu ». `relances` vient du tableau.
 *   messages:    [{ pseudo, auteur:'lui'|'2ksno', texte, date:'YYYY-MM-DD HH:MM' (ou la date seule), colle? }],
 *   prods:       [{ pseudo, nom, date?, type?, validee?, prix?, payee?, payee_le?, lien? }],
 *   taches:      [{ titre, date?, detail?, pseudo?, fait_le? }],
 *   corrections: [{ avant, apres, date? }],
 *   textes:      { dm?, vente?, propositions?, journee? },
 *   derniere_connexion: 'YYYY-MM-DD HH:MM' | null
 * }                                          // toutes les listes sont facultatives
 * options = { tachesDocument?: bool }        // ajoute aussi les tâches datées du document
 * → { texte, artistes:{ajoutes,completes}, messages:{ajoutes,doublons}, prods:{ajoutes,completes},
 *     taches:{ajoutes,doublons}, corrections, textes:[clés reprises], avertissements:[…] }
 *
 * Règles : une valeur illisible est écartée et signalée, jamais avalée. Un pseudo cité seulement dans `messages`
 * ou `prods` crée l'artiste. Les comptes interdits sont écartés. Rejouer l'import n'ajoute rien.
 * L'import garde en mémoire ce qu'il a lu : au passage suivant, il ne reprend que ce qui a changé dans l'ancien
 * dossier ET que l'application n'a pas modifié depuis. Ce qui a été changé, vidé ou supprimé dans l'application gagne.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const D = require('./dates');
const C = require('./calculs');
const { ouvrirBase, ErreurMetier, NOMBRE_MAX } = require('./base');
const { verifier, aDesCrochets } = require('./verif');
const { ETAPES, REGLAGES, TEXTES } = require('./defauts');
const R = require('./regles');
const texteClaude = require('./texte');

const CORRECTIONS_MAX = 15;
const ANNULATIONS_MAX = 50;
const TOLERANCE_FUTUR = 75; // minutes : 15 de décalage, et l'heure qui se répète fin octobre
const REGLES_MANQUENT = 'Tes règles manquent (prix, comptes interdits, textes). Va dans Paramètres, Mes règles, « Reprendre un fichier de règles ».';
const erreur = (message) => { throw new ErreurMetier(message); };
const pluriel = (n, mot, mots = `${mot}s`) => `${n} ${n > 1 ? mots : mot}`;

// ---------- Lecture des champs reçus ----------

const vide = (v) => v === undefined || v === null || (typeof v === 'string' && !v.trim());

const LIRE = {
  texte: (v) => (['string', 'number'].includes(typeof v) ? C.propre(v).trim() : erreur('il faut du texte')),
  prix: (v) => {
    const lu = typeof v === 'number' ? null : /^(\d+(?:[.,]\d{1,2})?)\s*(?:€|euros?)?$/i.exec(String(v).replace(/[\s\u202f]+(?=\d{3})/g, '').trim());
    const n = lu ? Number(lu[1].replace(',', '.')) : v;
    return typeof n === 'number' && n >= 0 && n <= NOMBRE_MAX ? n : erreur('il faut un montant, par exemple 50');
  },
  libre: (v) => (typeof v === 'number' ? v : LIRE.texte(v)),
  entier: (v) => {
    const n = typeof v === 'string' && /\d/.test(v) ? Number(v.replace(/\s/g, '')) : v;
    if (!Number.isInteger(n) || n < 0) erreur('il faut un nombre entier, par exemple 3');
    return n <= NOMBRE_MAX ? n : erreur('ce nombre est trop grand');
  },
  ouiNon: (v) => {
    if ([true, 1, '1', 'oui', 'Oui', 'true'].includes(v)) return 1;
    if ([false, 0, '0', 'non', 'Non', 'false'].includes(v)) return 0;
    return erreur('il faut oui ou non');
  },
  date: (v) => D.lireDate(v) ?? erreur('il faut une date AAAA-MM-JJ, de 2000 à 2100'),
  dateHeure: (v) => D.lireDateHeure(v) ?? erreur('il faut une date AAAA-MM-JJ HH:MM'),
  etape: (v) => (ETAPES.includes(v) ? v : erreur(`étape inconnue « ${v} ». Étapes : ${ETAPES.join(', ')}`)),
};

const CHAMPS_ARTISTE = {
  nom: 'texte', style: 'texte', auditeurs: 'entier', etape: 'etape', invitation: 'ouiNon', demande: 'texte',
  du: 'texte', du_date: 'date', date_annoncee: 'date', reprise_le: 'date', action: 'texte', action_date: 'date',
  relances: 'entier', prix_donne: 'libre', particularites: 'texte', femme: 'ouiNon', lien_pack: 'texte', dossier: 'texte',
};
const CHAMPS_PROD = {
  nom: 'texte', date: 'date', type: 'texte', validee: 'ouiNon', prix: 'prix', payee: 'ouiNon', payee_le: 'date', lien: 'texte',
};
const CHAMPS_TACHE = { titre: 'texte', date: 'date', detail: 'texte' };
/** Les noms que Sno lit à l'écran : une erreur ne montre jamais un nom technique. */
const LIBELLES = {
  nom: 'Nom', style: 'Style', auditeurs: 'Auditeurs', etape: 'Étape', invitation: 'A accepté', demande: 'Sa demande',
  du: 'Tu lui dois', du_date: 'Tu lui dois, pour le', date_annoncee: 'Sa date', reprise_le: 'Reprendre le', action: 'Prochaine action',
  action_date: 'Prochaine action, le', relances: 'Relances', prix_donne: 'Prix donné', particularites: 'À savoir', femme: 'Artiste femme',
  lien_pack: 'Lien du pack', dossier: 'Dossier', date: 'Date', type: 'Type', validee: "Prise par l'artiste", prix: 'Prix', payee: 'Payée',
  payee_le: 'Payée le', lien: 'Lien ou fichier', titre: 'Titre', detail: 'Détail', moment: 'Moment', ordre: 'Ordre', actif: 'Active', alternance: 'Un jour sur deux',
  delai_relance: 'Relance après', delai_abandon: 'Abandon proposé après', contacts_par_jour: 'Nouveaux contacts', jours_tries: 'Triés visibles',
  objectif_mois: 'Objectif du mois', prix_autorises: 'Prix autorisés', comptes_interdits: 'Comptes interdits', noms_interdits: 'Noms interdits',
};
/** Le plus grand nombre permis pour chaque réglage : une faute de frappe ne doit pas tout décaler. */
const PLAFONDS = { delai_relance: 365, delai_abandon: 365, jours_tries: 365, contacts_par_jour: 100 };
const reglagePossible = (cle, v) => !Object.hasOwn(PLAFONDS, cle) || (Number.isInteger(v) && v >= 0 && v <= PLAFONDS[cle]);
/**
 * Ce qu'un message peut changer chez l'artiste. Chaque groupe se remet en entier, ou pas du tout.
 * En plus, `compte` : [avant, après] du compte des relances (voir etatRelances). `relances` : les messages de la 1.0.0.
 */
const EFFETS = [['etape', 'etape_avant', 'reprise_le'], ['action', 'action_date'], ['invitation'], ['trie_le'], ['relances']];
const HORS_JEU = ['Pause', 'Abandonné'];
const accord = (a) => (a.femme ? { Il: 'Elle', le: 'la', e: 'e', actif: 'active' } : { Il: 'Il', le: 'le', e: '', actif: 'actif' });
const NON_NULS = { etape: null, relances: 0, femme: 0, validee: 0, payee: 0 };

/** Lit les champs connus de `objet`. Champ inconnu ou valeur illisible → erreur qui le nomme. */
function lireChamps(objet, definition, ou, ignorer = []) {
  if (!objet || typeof objet !== 'object' || Array.isArray(objet)) erreur(`${ou} : il faut un objet.`);
  const lus = {};
  for (const [cle, valeur] of Object.entries(objet)) {
    if (ignorer.includes(cle) || valeur === undefined) continue;
    if (!Object.hasOwn(definition, cle)) erreur(`${ou} : champ inconnu « ${cle} ». Rien n'a été enregistré.`);
    if (vide(valeur)) lus[cle] = NON_NULS[cle] ?? null;
    else {
      try {
        lus[cle] = LIRE[definition[cle]](valeur);
      } catch (e) {
        erreur(`${ou} : « ${LIBELLES[cle] ?? cle} » illisible (${C.uneLigne(valeur).slice(0, 40)}), ${e.message}.`);
      }
    }
  }
  return lus;
}

/** Un oui/non facultatif : « non » ou « false » écrits en texte veulent bien dire non. Absent → null. */
function lireOuiNon(v, ou, nom) {
  if (vide(v)) return null;
  try { return LIRE.ouiNon(v) === 1; } catch (e) { return erreur(`${ou} : « ${nom} » illisible, ${e.message}. Rien n'a été enregistré.`); }
}

/** Un texte facultatif, nettoyé. Absent ou vide → null ; un objet est refusé, il s'écrirait « [object Object] ». */
function lireTexte(v, ou, nom) {
  if (vide(v)) return null;
  try { return LIRE.texte(v) || null; } catch (e) { return erreur(`${ou} : « ${nom} » illisible, ${e.message}. Rien n'a été enregistré.`); }
}

const estOui = (v) => [true, 1, '1', 'oui', 'Oui', 'x', 'X', 'trié', 'Trié'].includes(v);
const estObjet = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
/** Fusion des réglages : les objets se complètent, le reste se remplace. */
function fusionner(defaut, ajout) {
  const r = structuredClone(defaut);
  for (const [k, v] of Object.entries(ajout ?? {})) r[k] = estObjet(r[k]) && estObjet(v) ? fusionner(r[k], v) : v;
  return r;
}

// ====================================================================

function ouvrir({ fichier, maintenant = () => D.maintenant(), regles: fournies = null }) {
  const db = ouvrirBase(fichier);
  const requetes = new Map();
  const req = (sql) => requetes.get(sql) ?? requetes.set(sql, db.prepare(sql)).get(sql);
  const lier = (p) => p.map((x) => x ?? null); // un id absent ne trouve rien, au lieu de planter
  const un = (sql, ...p) => { const l = req(sql).get(...lier(p)); return l ? { ...l } : null; };
  const tous = (sql, ...p) => req(sql).all(...lier(p)).map((l) => ({ ...l }));
  const faire = (sql, ...p) => req(sql).run(...lier(p));

  const ecouteurs = new Set();
  let cache = null; // tableau calculé, jeté à chaque écriture
  let profondeur = 0;
  let reglesLues; // les règles de la base, relues seulement si elles changent

  /** Exécute `fn` dans une transaction, puis prévient l'interface. */
  function ecrire(fn) {
    if (profondeur) return fn();
    db.exec('BEGIN IMMEDIATE');
    profondeur++;
    let resultat;
    try {
      cache = null;
      resultat = fn();
      db.exec('COMMIT');
    } catch (e) {
      if (db.isTransaction) db.exec('ROLLBACK');
      reglesLues = undefined;
      throw e;
    } finally {
      profondeur--;
      cache = null;
    }
    for (const cb of ecouteurs) {
      try { cb(); } catch (e) { console.error('surChangement :', e); }
    }
    return resultat;
  }

  const aujourdhui = () => D.jourDe(maintenant());
  const noter = (pseudo, action, detail = null) =>
    faire('INSERT INTO journal (date,pseudo,action,detail) VALUES (?,?,?,?)', maintenant(), pseudo, action, detail);

  function inserer(table, champs) {
    const cles = Object.keys(champs);
    return Number(faire(`INSERT INTO ${table} (${cles.join(',')}) VALUES (${cles.map(() => '?').join(',')})`, ...Object.values(champs)).lastInsertRowid);
  }
  function mettreAJour(table, id, champs) {
    const cles = Object.keys(champs);
    if (cles.length) faire(`UPDATE ${table} SET ${cles.map((c) => `${c}=?`).join(',')} WHERE id=?`, ...Object.values(champs), id);
  }

  // ---------- Annuler une action ----------

  const annulations = new Map(); // identifiant → ce que l'action a changé ; en mémoire seulement
  const lignesPar = (table, colonne, ids) => ids.flatMap((id) => tous(`SELECT * FROM ${table} WHERE ${colonne}=?`, id));

  /** Les lignes que l'action peut toucher, rangées par « table:id ». */
  function photo({ artistes: ids = [], messages = false, tache = null }) {
    const tables = {
      artistes: lignesPar('artistes', 'id', ids),
      propositions: lignesPar('propositions', 'artiste_id', ids),
      messages: messages ? lignesPar('messages', 'artiste_id', ids) : [],
      taches: tache === null ? [] : lignesPar('taches', 'id', [tache]),
    };
    return new Map(Object.entries(tables).flatMap(([table, l]) => l.map((ligne) => [`${table}:${ligne.id}`, ligne])));
  }
  /** Le dernier message et la dernière proposition : s'ils changent, la conversation a bougé. */
  const reperes = (id) => un(`SELECT (SELECT MAX(id) FROM messages WHERE artiste_id=?1) AS message,
    (SELECT MAX(id) FROM propositions WHERE artiste_id=?1) AS proposition`, id);

  /** Fait une action en gardant de quoi l'annuler. Rend son résultat avec `annulation`. */
  function annulable(nom, cible, fn) {
    const avant = photo(cible);
    const resultat = fn();
    const apres = photo(cible);
    const changements = [];
    for (const [cle, ligne] of avant) {
      const [table, id] = cle.split(':');
      const nouvelle = apres.get(cle) ?? null;
      const champs = nouvelle && Object.keys(ligne).filter((c) => ligne[c] !== nouvelle[c]);
      if (!nouvelle || champs.length) changements.push({ table, id: Number(id), avant: ligne, apres: nouvelle, champs });
    }
    const annulation = crypto.randomUUID();
    annulations.set(annulation, { nom, changements, artistes: (cible.artistes ?? []).map((id) => ({ id, ...reperes(id) })) });
    if (annulations.size > ANNULATIONS_MAX) annulations.delete(annulations.keys().next().value);
    return { ...resultat, annulation };
  }

  /** Remet exactement l'état d'avant l'action. Si quelque chose a bougé depuis, rien n'est touché. */
  function annulerAction({ annulation } = {}) {
    const x = annulations.get(annulation) ?? erreur("Trop tard : cette action ne peut plus s'annuler toute seule. Corrige à la main.");
    const r = ecrire(() => {
      for (const { id, message, proposition } of x.artistes) {
        const { pseudo } = parId(id) ?? erreur("Cet artiste n'existe plus.");
        const nouveaux = tous('SELECT auteur FROM messages WHERE artiste_id=? AND id>?', id, message ?? 0);
        if (nouveaux.some((m) => m.auteur === 'lui')) erreur(`@${pseudo} a réécrit depuis : rien n'a été annulé.`);
        if (nouveaux.length || reperes(id).proposition !== proposition) erreur(`La conversation avec @${pseudo} a bougé depuis : rien n'a été annulé.`);
      }
      for (const { table, id, avant, apres, champs } of x.changements) {
        const actuelle = un(`SELECT * FROM ${table} WHERE id=?`, id);
        if (!apres) {
          // Ligne supprimée : elle revient, sous un autre numéro si le sien a été repris.
          const { id: ancien, ...sansId } = avant;
          const neuf = inserer(table, actuelle ? sansId : avant);
          if (table === 'messages' && neuf !== ancien) faire('UPDATE propositions SET perimee_par=? WHERE artiste_id=? AND perimee_par=?', neuf, avant.artiste_id, ancien);
          continue;
        }
        const bouge = !actuelle || champs.some((c) => c !== 'maj_le' && actuelle[c] !== apres[c]);
        if (bouge) erreur("Ça a changé depuis dans l'application : rien n'a été annulé.");
        mettreAJour(table, id, Object.fromEntries(champs.map((c) => [c, avant[c]])));
      }
      x.surAnnulation?.();
      for (const { id } of x.artistes) noter(parId(id).pseudo, 'annulation', x.nom);
      return { action: x.nom, pseudos: x.artistes.map(({ id }) => parId(id).pseudo) };
    });
    annulations.delete(annulation);
    return r;
  }

  // ---------- Réglages ----------

  const lireCle = (cle) => { const l = un('SELECT valeur FROM reglages WHERE cle=?', cle); return l ? JSON.parse(l.valeur) : undefined; };
  const ecrireCle = (cle, valeur) =>
    faire('INSERT INTO reglages (cle,valeur) VALUES (?,?) ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur', cle, JSON.stringify(valeur));

  // Les règles de Sno, reprises d'un fichier : { ...règles, deja:[numéros déjà repris], prises_le }.
  const regles = () => (reglesLues === undefined ? reglesLues = lireCle('regles') ?? null : reglesLues) ?? R.NEUTRES;
  /** « manquantes » : une base d'avant la 1.2 a toujours sa routine, écrite à sa création ; une base neuve sans règles n'en a pas. */
  function etatRegles() {
    const { prises_le = null } = regles();
    const etat = prises_le ? 'ok' : un('SELECT 1 FROM routines') ? 'manquantes' : 'neutres';
    return { etat, prises_le, message: etat === 'manquantes' ? REGLES_MANQUENT : null };
  }
  /** Sans les règles, les comptes interdits ne sont plus connus : on ne propose, n'ajoute et ne valide rien. */
  const exigerRegles = () => { if (etatRegles().etat === 'manquantes') erreur(REGLES_MANQUENT); };

  /**
   * Reprend un fichier de règles, pour toujours. Ce que Sno a changé lui-même gagne.
   * `nouvelles` : seulement s'il n'a jamais été repris (au démarrage) ; Sno a pu en choisir un autre depuis.
   */
  function reprendreRegles({ donnees, nouvelles = false } = {}) {
    const neuves = R.lireRegles(donnees);
    if (nouvelles && regles().deja?.includes(R.numero(neuves))) return etatRegles();
    return ecrire(() => {
      const { etat } = etatRegles();
      const avant = regles();
      // Une liste changée par Sno reste la sienne, plus ce que les nouvelles règles interdisent en plus.
      for (const cle of ['comptes_interdits', 'noms_interdits']) {
        const perso = lireCle(cle);
        if (!perso || etat === 'manquantes') continue; // sa liste partait déjà des règles complètes
        const nouveaux = neuves.reglages[cle].filter((x) => !(avant.reglages[cle] ?? []).includes(x) && !perso.includes(x));
        if (nouveaux.length) ecrireCle(cle, [...perso, ...nouveaux]);
      }
      reprendreRoutines(avant.routines, neuves.routines);
      // Les textes de départ d'avant : s'ils sont encore enregistrés tels quels, ils ne sont pas de Sno.
      const anciens = structuredClone(neuves.anciens_textes);
      for (const cle of Object.keys(TEXTES)) {
        const vus = [...(avant.anciens_textes[cle] ?? []), ...(avant.textes[cle] ? [R.empreinte(avant.textes[cle])] : [])];
        if (vus.length) anciens[cle] = [...new Set([...(anciens[cle] ?? []), ...vus])];
      }
      ecrireCle('regles', { ...neuves, anciens_textes: anciens, deja: [...new Set([...(avant.deja ?? []), ...(donnees.deja ?? []), R.numero(neuves)])], prises_le: maintenant() });
      reglesLues = undefined;
      for (const p of reglages().comptes_interdits) faire("UPDATE inconnus SET statut='ignore' WHERE pseudo=? AND statut='a_decider'", p);
      noter(null, 'regles');
      return etatRegles();
    });
  }
  /** La routine : ce que Sno n'a pas touché suit les nouvelles règles, le reste ne bouge pas. */
  function reprendreRoutines(avant, neuves) {
    const colonnes = (r, ordre) => ({ moment: r.moment, ordre, titre: r.titre, detail: r.detail, jours: JSON.stringify(r.jours), alternance: r.alternance });
    const intacte = (ligne, ordre) => {
      const r = ordre >= 0 && colonnes(avant[ordre], ordre);
      return r && ligne.actif === 1 && Object.keys(r).every((c) => ligne[c] === r[c]);
    };
    neuves.forEach((r, i) => {
      const ligne = un('SELECT * FROM routines WHERE cle=?', r.cle);
      if (!ligne) inserer('routines', { cle: r.cle, ...colonnes(r, i) });
      else if (intacte(ligne, avant.findIndex((x) => x.cle === r.cle))) mettreAJour('routines', ligne.id, colonnes(r, i));
    });
    avant.forEach((r, i) => {
      const ligne = neuves.some((x) => x.cle === r.cle) ? null : un('SELECT * FROM routines WHERE cle=?', r.cle);
      if (ligne && intacte(ligne, i)) mettreAJour('routines', ligne.id, { actif: 0 });
    });
  }

  function reglages() {
    const r = {};
    for (const cle of Object.keys(REGLAGES)) r[cle] = lireCle(cle);
    // Hors bornes (la 1.0.0 l'acceptait) : on reprend la valeur de départ, sinon plus aucun écran ne s'ouvre.
    return fusionner(R.reglagesDeDepart(regles()), Object.fromEntries(Object.entries(r).filter(([cle, v]) => v !== undefined && reglagePossible(cle, v))));
  }

  function lireReglage(cle, valeur, lire) {
    try { return lire(valeur ?? ''); } catch (e) { return erreur(`${LIBELLES[cle]} : ${vide(valeur) ? 'la case est vide' : `« ${C.uneLigne(valeur)} » ne va pas`}, ${e.message}.`); }
  }

  function changerReglages(partiel = {}) {
    return ecrire(() => {
      for (const [cle, valeur] of Object.entries(partiel)) {
        if (!Object.hasOwn(REGLAGES, cle)) erreur(`Réglage inconnu « ${cle} ».`);
        if (Object.hasOwn(R.REGLAGES_PERMIS, cle)) exigerRegles(); // changé maintenant, il cacherait celui des règles
        let v = valeur;
        if (typeof REGLAGES[cle] === 'number') {
          v = lireReglage(cle, v, (x) => {
            const n = cle === 'objectif_mois' ? LIRE.prix(x) : LIRE.entier(x);
            return reglagePossible(cle, n) ? n : erreur(`${PLAFONDS[cle]} au plus`);
          });
        } else if (cle === 'comptes_interdits') {
          v = [...new Set(liste(v, cle).map(lirePseudo))];
        } else if (cle === 'prix_autorises') {
          v = liste(v, cle).map((x) => lireReglage(cle, x, LIRE.prix));
        } else if (cle === 'noms_interdits') {
          v = liste(v, cle).map((x) => String(x).trim()).filter(Boolean);
        } else if (cle === 'ancre_contenu') {
          v = D.lireDate(v) ?? erreur('Jour du réel : il faut une date AAAA-MM-JJ.');
        } else if (cle === 'derniere_connexion' && v !== null) {
          v = D.lireDateHeure(v) ?? erreur('Dernière connexion : il faut une date AAAA-MM-JJ HH:MM.');
        } else if (cle === 'theme') {
          if (!estObjet(v)) erreur('Thème illisible.');
          v = fusionner(lireCle('theme') ?? {}, v);
        }
        ecrireCle(cle, v);
      }
      return reglages();
    });
  }

  const estTexteDeDepart = (cle, t) => R.estTexteDeDepart(cle, t, regles());
  /** Les textes que Sno a changés. Un ancien texte de départ gardé tel quel n'en est pas un : il suit le nouveau. */
  const textesPerso = () => Object.fromEntries(Object.entries(lireCle('textes') ?? {}).filter(([cle, t]) => !estTexteDeDepart(cle, t)));
  const textes = () => ({ ...R.textesDeDepart(regles()), ...textesPerso() });
  /** Un texte vide remet celui de départ : celui des règles reprises. */
  function changerTexte({ cle, texte } = {}) {
    if (!Object.hasOwn(TEXTES, cle)) erreur(`Texte inconnu « ${cle} ».`);
    exigerRegles();
    return ecrire(() => {
      const perso = textesPerso();
      if (vide(texte) || estTexteDeDepart(cle, texte)) delete perso[cle];
      else perso[cle] = String(texte);
      ecrireCle('textes', perso);
      return textes();
    });
  }

  // ---------- Pseudos et artistes ----------

  const lirePseudo = (x) => C.normaliserPseudo(x)
    ?? erreur(`« ${x ?? ''} » n'est pas un pseudo Instagram valide (lettres, chiffres, point et _).`);
  const estInterdit = (pseudo) => reglages().comptes_interdits.includes(pseudo);
  function pseudoPermis(x) {
    const p = lirePseudo(x);
    if (estInterdit(p)) erreur(`@${p} est un compte interdit : on n'y touche pas.`);
    return p;
  }
  const chercher = (pseudo) => un('SELECT * FROM artistes WHERE pseudo=?', pseudo);
  const parId = (id) => un('SELECT * FROM artistes WHERE id=?', id);
  /** L'artiste suivi, ou une erreur claire. */
  function trouver(x) {
    const p = lirePseudo(x);
    return chercher(p) ?? erreur(`@${p} n'est pas suivi. Ajoute-le d'abord.`);
  }
  function trouverPermis(x) {
    pseudoPermis(x);
    return trouver(x);
  }
  const messagesDe = (id) => tous('SELECT * FROM messages WHERE artiste_id=? ORDER BY date,id', id);
  const majArtiste = (id, champs) => mettreAJour('artistes', id, { ...champs, maj_le: maintenant() });

  const lireProposition = (l) => l && {
    ...l, versions: JSON.parse(l.versions ?? 'null'), avertissements: JSON.parse(l.avertissements ?? '[]'),
  };
  const derniereProposition = (id) => lireProposition(un('SELECT * FROM propositions WHERE artiste_id=? ORDER BY id DESC LIMIT 1', id));
  const enCours = (p) => ['proposee', 'validee'].includes(p?.statut);
  /** La proposition en cours, ou celle qui vient de périmer parce que l'artiste a réécrit. */
  function propositionVisible(p, messages) {
    if (enCours(p)) return p;
    return p?.statut === 'perimee' && C.dernierDe(messages)?.auteur === 'lui' ? p : null;
  }
  function vueProposition(p) {
    if (!p) return null;
    const { artiste_id, valide_le, envoye_le, perimee_par, correction_id, ...reste } = p;
    return { ...reste, valide_le };
  }
  /** `par` : le message qui l'a rendue inutile. S'il est retiré, la proposition revient. */
  const perimer = (id, par = null) =>
    faire("UPDATE propositions SET statut='perimee', perimee_par=? WHERE artiste_id=? AND statut IN ('proposee','validee')", par, id);

  /** Change d'étape, avec tout ce que ça entraîne. */
  function changerEtape(a, etape, { reprise_le } = {}) {
    if (etape === a.etape && !(etape === 'Pause' && reprise_le && reprise_le !== a.reprise_le)) return;
    const champs = { etape };
    if (HORS_JEU.includes(etape)) champs.etape_avant = HORS_JEU.includes(a.etape) ? a.etape_avant : a.etape;
    else champs.etape_avant = null;
    if (etape === 'Pause') {
      champs.reprise_le = reprise_le ?? a.reprise_le;
      if (!champs.reprise_le || champs.reprise_le <= aujourdhui()) erreur(`@${a.pseudo} : donne une date de reprise à venir pour la pause.`);
      champs.trie_le = heureTri(a); // plus rien avant la reprise, sauf s'il écrit
    } else if (HORS_JEU.includes(a.etape)) {
      // Il revient : on repart de zéro, et il doit se voir.
      Object.assign(champs, { relances: 0, reprise_le: null });
      if (etape !== 'Abandonné') champs.trie_le = null;
    }
    if (etape === 'Abandonné') perimer(a.id);
    majArtiste(a.id, champs);
    const action = etape === 'Abandonné' ? 'abandon' : a.etape === 'Abandonné' ? 'reactivation' : 'etape';
    noter(a.pseudo, action, `${a.etape} → ${etape}${etape === 'Pause' ? ` jusqu'au ${D.court(champs.reprise_le)}` : ''}`);
  }

  /** Maintenant, ou l'heure du dernier message s'il est un peu en avance sur l'ordinateur : ce qu'on fait passe après lui. */
  function heureIci(artisteId) {
    const dernier = C.dernierDe(messagesDe(artisteId));
    return dernier && dernier.date > maintenant() ? dernier.date : maintenant();
  }
  /** L'heure d'un tri. Jamais demain : ça cacherait aussi les promesses et les relances de demain. */
  const heureTri = (a) => [heureIci(a.id), `${aujourdhui()} 23:59`].sort()[0];
  /** Le tri d'avant cette date, pour que ce qui est dû ce jour-là se voie. Null si rien à changer. */
  const triAvant = (a, date) => (a.trie_le && date && D.jourDe(a.trie_le) >= date ? `${D.ajouterJours(date, -1)} 23:59` : null);

  function modifierChamps(a, objet, ou = `@${a.pseudo}`) {
    const champs = lireChamps(objet, CHAMPS_ARTISTE, ou, ['pseudo', 'nouveau', 'trie']);
    const { etape, ...reste } = champs;
    const jour = aujourdhui();
    // Une promesse sans date se montre dès aujourd'hui, sinon elle se perdrait. Promesse tenue : sa date part avec.
    if ('du' in reste && !('du_date' in reste)) reste.du_date = reste.du ? (a.du_date ?? jour) : null;
    if ('action' in reste && !reste.action && !('action_date' in reste)) reste.action_date = null;
    // Une promesse ou une action nouvelle doit se voir, même si l'artiste a déjà été trié.
    const change = (c) => c in reste && reste[c] !== a[c];
    const restePause = a.etape === 'Pause' && (!etape || etape === 'Pause') && change('reprise_le');
    if (restePause && !reste.reprise_le) erreur(`${ou} : en pause, il faut une date de reprise. Donne une date, ou réactive-${accord(a).le}.`);
    const nouvelles = [
      restePause && reste.reprise_le <= jour ? reste.reprise_le : null, // la pause est finie : il remonte
      change('du') || change('du_date') ? reste.du_date ?? a.du_date : null,
      change('action') || change('action_date') ? reste.action_date ?? a.action_date : null,
    ].filter(Boolean).sort();
    // Notée maintenant : seul un message parti après la fera passer.
    if (change('action') || change('action_date')) {
      const sno = C.dernierDe(messagesDe(a.id), '2ksno');
      reste.action_notee_le = sno && sno.date >= maintenant() ? D.ajouterMinutes(sno.date, 1) : maintenant();
    }
    const recule = triAvant(a, nouvelles[0]);
    if (recule) reste.trie_le = recule;
    if (reste.invitation === 1 && a.invitation !== 1) reste.trie_le = null; // les relances reprennent
    if (Object.keys(reste).length) majArtiste(a.id, reste);
    if (etape) changerEtape(parId(a.id), etape, reste);
    const trie = lireOuiNon(objet.trie, ou, 'trie');
    if (trie !== null) majArtiste(a.id, { trie_le: trie ? heureTri(a) : null });
  }

  function creer(pseudo, objet = {}) {
    if (chercher(pseudo)) erreur(`@${pseudo} est déjà suivi.`);
    const etape = vide(objet.etape) ? 'À contacter' : LIRE.etape(objet.etape);
    const m = maintenant();
    const depart = HORS_JEU.includes(etape) ? 'Pack envoyé' : etape;
    const id = inserer('artistes', { pseudo, etape: depart, cree_le: m, maj_le: m });
    noter(pseudo, 'creation', depart);
    modifierChamps(parId(id), objet);
    faire("UPDATE inconnus SET statut='ajoute' WHERE pseudo=?", pseudo);
    return parId(id);
  }

  // ---------- Messages ----------

  /**
   * Le dernier envoi a été noté sans l'heure de la bulle, donc peut-être bien après être parti. Une réponse arrivée
   * entre la validation et cette heure passe après lui, sinon elle resterait invisible.
   */
  function reculerEnvoi(artisteId, date) {
    const envoi = C.dernierDe(messagesDe(artisteId));
    if (envoi?.auteur !== '2ksno' || !envoi.colle || envoi.date <= date) return;
    const p = un("SELECT valide_le FROM propositions WHERE artiste_id=? AND statut='envoyee' AND envoye_le=?", artisteId, envoi.date);
    if (p?.valide_le && p.valide_le <= date) mettreAJour('messages', envoi.id, { date });
  }

  // Le compte des relances : un nombre chez l'artiste, et une marque sur les messages qui en sont.

  const marquees = (artisteId) => tous('SELECT * FROM messages WHERE artiste_id=? AND relance=1 ORDER BY date,id', artisteId);
  /** Le compte et ses marques en un texte : « 1:57 » = une relance, le message 57. */
  const etatRelances = (artisteId) => `${parId(artisteId).relances}:${marquees(artisteId).map((m) => m.id)}`;
  function poserRelances(artisteId, etat) {
    const [relances, ids] = etat.split(':');
    faire('UPDATE messages SET relance=0 WHERE artiste_id=? AND relance=1', artisteId);
    for (const id of ids.split(',')) faire('UPDATE messages SET relance=1 WHERE artiste_id=? AND id=?', artisteId, id);
    majArtiste(artisteId, { relances: Number(relances) });
  }
  /** Refait le compte depuis le dernier message de l'artiste. Les marques d'avant restent. */
  function recompterRelances(artisteId) {
    const messages = messagesDe(artisteId);
    const debut = messages.findLastIndex((m) => m.auteur === 'lui') + 1;
    const avant = messages.slice(0, debut).filter((m) => m.relance).map((m) => m.id);
    const ids = C.recompter(parId(artisteId), messages, reglages());
    poserRelances(artisteId, `${ids.length}:${[...avant, ...ids]}`);
  }
  /** Le compte vient-il bien des marques ? Non après une pause (remis à zéro) ou un import (repris du tableau) : on n'y touche pas. */
  function compteFiable(a, messages) {
    const debut = messages.findLastIndex((m) => m.auteur === 'lui') + 1;
    return C.RELANCABLES.includes(a.etape) && messages.slice(debut).filter((m) => m.relance).length === a.relances;
  }

  /** Enregistre un message nouveau, avec ce qu'il a changé chez l'artiste : le retirer pourra le remettre. */
  function insererMessage(artisteId, m, options) {
    if (options.historique) return appliquerMessage(artisteId, m, options);
    const avant = parId(artisteId);
    const compte = etatRelances(artisteId);
    const id = appliquerMessage(artisteId, m, options);
    const apres = parId(artisteId);
    const effets = Object.fromEntries(EFFETS.flat().filter((c) => c !== 'relances' && avant[c] !== apres[c]).map((c) => [c, [avant[c], apres[c]]]));
    effets.compte = [compte, etatRelances(artisteId)]; // toujours : sans lui, on ne saurait pas que rien n'avait changé
    mettreAJour('messages', id, { effets: JSON.stringify(effets) });
    return id;
  }

  /** Les conséquences d'un message nouveau. `historique` : import, on range sans rien déclencher. */
  function appliquerMessage(artisteId, m, { historique = false } = {}) {
    if (historique) {
      if (m.auteur === 'lui') faire('UPDATE artistes SET invitation=1 WHERE id=?', artisteId);
      return inserer('messages', { artiste_id: artisteId, auteur: m.auteur, texte: m.texte, date: m.date, colle: m.colle ? 1 : 0, cree_le: maintenant() });
    }
    const a = parId(artisteId);
    if (m.auteur === 'lui') reculerEnvoi(a.id, m.date);
    const avant = messagesDe(a.id);
    const dernier = C.dernierDe(avant);
    const dernierLui = C.dernierDe(avant, 'lui');
    const ligne = { artiste_id: a.id, auteur: m.auteur, texte: m.texte, date: m.date, colle: m.colle ? 1 : 0, cree_le: maintenant() };

    if (m.auteur === 'lui') {
      const id = inserer('messages', ligne);
      const champs = { invitation: 1 };
      let recompter = false;
      const nouveau = !dernierLui || m.date >= dernierLui.date;
      if (a.action === C.A_LIRE) Object.assign(champs, { action: null, action_date: null }); // c'est fait
      if (nouveau) {
        perimer(a.id, id);
        if (!dernier || m.date >= dernier.date) {
          champs.relances = 0;
          // Trié avant d'avoir vu ce message : il doit réapparaître.
          if (a.trie_le && a.trie_le >= m.date) champs.trie_le = D.ajouterMinutes(m.date, -1);
          if (a.etape === 'Abandonné') {
            champs.etape = a.etape_avant ?? 'Pack envoyé';
            champs.etape_avant = null;
            noter(a.pseudo, 'reactivation', `${accord(a).Il} a réécrit : ${a.etape} → ${champs.etape}`);
          }
        } else recompter = true; // il avait écrit avant notre dernier message, qui n'était peut-être pas une relance
      }
      majArtiste(a.id, champs);
      if (recompter) recompterRelances(a.id);
      return id;
    }

    const suivi = avant.some((x) => x.auteur === 'lui' && x.date > m.date);
    const enRetard = !suivi && avant.some((x) => x.date > m.date);
    const relance = !suivi && C.estRelance(a, avant.filter((x) => x.date <= m.date), m.date, reglages());
    const id = inserer('messages', { ...ligne, relance: relance ? 1 : 0 });
    if (relance) majArtiste(a.id, { relances: a.relances + 1 });
    if (a.etape === 'À contacter') changerEtape(a, 'Pack envoyé');
    else if (a.etape === 'Pause' && a.reprise_le && a.reprise_le <= D.jourDe(m.date)) changerEtape(a, a.etape_avant ?? 'Pack envoyé');
    if (enRetard && compteFiable(a, avant)) recompterRelances(a.id); // c'est peut-être lui, ou le suivant, la relance
    suivreEnvoi(a, { ...m, id });
    return id;
  }

  /** Un message de Sno est parti. Le texte validé : on ne le renverra pas. Un autre : la proposition ne sert plus. */
  function suivreEnvoi(a, m) {
    const p = derniereProposition(a.id);
    if (!enCours(p)) return;
    const cEstLui = p.statut === 'validee' && C.normaliser(p.texte_final) === C.normaliser(m.texte) && m.date >= D.ajouterMinutes(p.valide_le, -15);
    if (cEstLui) {
      mettreAJour('propositions', p.id, { statut: 'envoyee', envoye_le: m.date });
      noter(a.pseudo, 'envoi', m.texte);
    } else if (m.date > (p.valide_le ?? p.cree_le)) perimer(a.id, m.id);
  }

  /** Un message noté sans son heure est retrouvé à la vraie : une relance n'en est peut-être plus une. */
  function daterMessage(artisteId, id, date) {
    const fiable = compteFiable(parId(artisteId), messagesDe(artisteId));
    mettreAJour('messages', id, { date, colle: 0 });
    if (fiable) recompterRelances(artisteId);
  }

  /** Range un lot de messages d'un artiste, sans doublon. `supprimes` : retirés par Sno, à ne pas ramener. */
  function rangerMessages(artisteId, entrants, options = {}) {
    const supprimes = [...(options.supprimes ?? [])];
    const bilan = { ajoutes: 0, doublons: 0, ids: [], nouveaux: [], collesConnus: [] };
    for (const { message, action, existant } of C.dedoublonner(messagesDe(artisteId), entrants)) {
      if (action === 'ajouter') {
        const i = supprimes.findIndex((x) => x.auteur === message.auteur && x.texte === C.normaliser(message.texte)
          && (C.memeMoment(x.date, message.date) || (message.colle && C.peutEtreColle(x.auteur, x.date, message.date))));
        if (i >= 0) { supprimes.splice(i, 1); bilan.doublons++; continue; }
        const id = insererMessage(artisteId, message, options);
        bilan.ids.push(id);
        bilan.nouveaux.push(id);
        bilan.ajoutes++;
      } else {
        if (action === 'ignorer' && message.colle) bilan.collesConnus.push(existant);
        if (action === 'dater') daterMessage(artisteId, existant.id, message.date);
        bilan.ids.push(existant.id);
        bilan.doublons++;
      }
    }
    return bilan;
  }

  /** Vérifie un message reçu. Une date dans le futur est une erreur de conversion (« Dim 18:19 »). `ici` : l'heure d'un message collé sans date. */
  function lireMessage(m, ou, ici = maintenant()) {
    const auteur = m.auteur === 'lui' || m.auteur === '2ksno' ? m.auteur : erreur(`${ou} : auteur « lui » ou « 2ksno » attendu.`);
    const texte = typeof m.texte === 'string' ? C.propre(m.texte).trim() : '';
    if (!texte) erreur(`${ou} : le texte du message est vide.`);
    const colle = lireOuiNon(m.colle, ou, 'colle') ?? false;
    if (vide(m.date)) return colle ? { auteur, texte, date: ici, colle } : erreur(`${ou} : la date du message manque (AAAA-MM-JJ HH:MM).`);
    const date = D.lireDateHeure(m.date) ?? erreur(`${ou} : date illisible « ${m.date} » (AAAA-MM-JJ HH:MM).`);
    if (date > D.ajouterMinutes(maintenant(), TOLERANCE_FUTUR)) erreur(`${ou} : le message est daté dans le futur (${date}). Vérifie la date.`);
    return { auteur, texte, date, colle };
  }

  // ---------- Tableau calculé ----------

  function tableau() {
    const m = maintenant();
    if (cache && cache.maintenant === m) return cache;
    const r = reglages();
    const parArtiste = new Map();
    for (const x of tous('SELECT * FROM messages ORDER BY date,id')) {
      if (!parArtiste.has(x.artiste_id)) parArtiste.set(x.artiste_id, []);
      parArtiste.get(x.artiste_id).push(x);
    }
    const props = new Map(tous('SELECT * FROM propositions WHERE id IN (SELECT MAX(id) FROM propositions GROUP BY artiste_id)')
      .map((p) => [p.artiste_id, lireProposition(p)]));
    const fiches = tous('SELECT * FROM artistes ORDER BY id').map((artiste) => {
      const messages = parArtiste.get(artiste.id) ?? [];
      return { artiste, messages, proposition: propositionVisible(props.get(artiste.id), messages), interdit: r.comptes_interdits.includes(artiste.pseudo) };
    });
    const contacts = C.contactsDuJour(fiches.filter((f) => !f.interdit), m, r);
    for (const f of fiches) {
      f.calculs = C.calculer(f.artiste, f.messages, m, r, { proposition: f.proposition, contact: contacts.has(f.artiste.id) });
    }
    const resultat = { maintenant: m, reglages: r, fiches };
    if (!profondeur) cache = resultat;
    return resultat;
  }

  const vueMessage = ({ id, auteur, texte, date }) => ({ id, auteur, texte, date });

  /** `citer` : comment écrire ce qui vient d'un DM ou d'une note (pour Claude, entre « »). */
  function remarqueDe({ artiste, proposition, calculs }, citer = (t) => t) {
    const r = [];
    const { Il, e } = accord(artiste);
    const types = calculs.raisons.map((x) => x.type);
    if (artiste.du) r.push(`Tu lui dois : ${citer(artiste.du)}`);
    if (types.includes('abandon')) r.push(`Déjà relancé${e} une fois, toujours rien : on abandonne ?`);
    if (types.includes('pause')) r.push('La pause est finie');
    if (types.includes('action') && artiste.action && artiste.action_date <= aujourdhui()) r.push(citer(artiste.action === C.A_LIRE ? artiste.action.replace(/^Il/, Il) : artiste.action));
    if (proposition?.statut === 'perimee') r.push(`${Il} a réécrit : il faut une nouvelle proposition`);
    else if (proposition?.remarque) r.push(citer(proposition.remarque));
    return r.join(' · ') || null;
  }

  function jour({ citer } = {}) {
    const { fiches, reglages: r } = tableau();
    const visibles = fiches.filter((f) => !f.interdit);
    const aTrier = visibles.filter((f) => f.calculs.a_trier)
      .sort((a, b) => C.comparerUrgence(a.calculs, b.calculs) || a.artiste.id - b.artiste.id);
    const tries = visibles.filter((f) => f.calculs.trie)
      .sort((a, b) => (a.calculs.dernier_tri < b.calculs.dernier_tri ? 1 : -1));
    const ligne = (f, i) => ({
      numero: f.calculs.a_trier ? i + 1 : null,
      pseudo: f.artiste.pseudo,
      pseudo_court: C.pseudoCourt(f.artiste.pseudo),
      nom: f.artiste.nom,
      femme: f.artiste.femme,
      etape: f.artiste.etape,
      statut: f.calculs.statut,
      a_trier: f.calculs.a_trier,
      raisons: f.calculs.raisons,
      remarque: remarqueDe(f, citer),
      messages: f.messages.slice(-5).map(vueMessage),
      proposition: vueProposition(f.proposition),
    });
    return {
      date: aujourdhui(),
      derniere_connexion: r.derniere_connexion,
      a_trier: aTrier.length,
      tries: tries.length,
      lignes: [...aTrier, ...tries].map(ligne),
      // Sans ses règles, un compte interdit pourrait s'y glisser : on ne montre personne en attendant.
      inconnus: etatRegles().etat === 'manquantes' ? [] : tous("SELECT id,pseudo,vu_le FROM inconnus WHERE statut='a_decider' ORDER BY vu_le,id"),
      prets: aEnvoyer().length,
    };
  }

  const FILTRES = {
    tous: () => true,
    actifs: (f) => f.artiste.etape !== 'Abandonné',
    attente: (f) => f.calculs.en_attente,
    a_trier: (f) => f.calculs.a_trier && !f.interdit,
    abandonnes: (f) => f.artiste.etape === 'Abandonné',
  };

  function artistes({ recherche = '', etape = null, filtre = 'tous' } = {}) {
    if (!Object.hasOwn(FILTRES, filtre ?? 'tous')) erreur(`Filtre inconnu « ${filtre} ».`);
    const mots = C.sansAccents(recherche).replace(/^@/, '');
    return tableau().fiches
      .filter(FILTRES[filtre ?? 'tous'])
      .filter((f) => !etape || f.artiste.etape === etape)
      .filter((f) => !mots || [f.artiste.pseudo, f.artiste.nom, f.artiste.style].some((x) => C.sansAccents(x).includes(mots)))
      .sort((a, b) => b.calculs.a_trier - a.calculs.a_trier
        || String(b.calculs.dernier_message_le ?? '').localeCompare(String(a.calculs.dernier_message_le ?? ''))
        || a.artiste.id - b.artiste.id)
      .map(({ artiste: a, messages, calculs: c }) => ({
        pseudo: a.pseudo, nom: a.nom, style: a.style, auditeurs: a.auditeurs, etape: a.etape,
        statut: c.statut, a_trier: c.a_trier, en_attente: c.en_attente,
        dernier_a_parler: c.dernier_a_parler, dernier_message_le: c.dernier_message_le,
        apercu: C.debut(C.dernierDe(messages)?.texte, 100) || null, relance_le: c.relance_le, du: a.du,
      }));
  }

  function artiste({ pseudo } = {}) {
    const { id } = trouver(pseudo);
    const f = tableau().fiches.find((x) => x.artiste.id === id);
    return {
      ...f.artiste,
      ...f.calculs,
      remarque: remarqueDe(f),
      messages: f.messages.map(({ artiste_id, effets, ...m }) => m),
      prods: lignesProds(id),
      proposition: vueProposition(f.proposition),
      historique: tous('SELECT id,date,action,detail FROM journal WHERE pseudo=? ORDER BY id DESC', f.artiste.pseudo),
    };
  }

  // ---------- Actions sur un artiste ----------

  const creerArtiste = ({ pseudo, ...champs } = {}) => ecrire(() => { exigerRegles(); creer(pseudoPermis(pseudo), champs); return artiste({ pseudo }); });
  const modifierArtiste = ({ pseudo, ...champs } = {}) => ecrire(() => { modifierChamps(trouverPermis(pseudo), champs); return artiste({ pseudo }); });
  const surArtiste = (fn) => (args = {}) => ecrire(() => { const a = trouver(args.pseudo); fn(a, args); return { pseudo: a.pseudo }; });

  const detrier = surArtiste((a) => majArtiste(a.id, { trie_le: null }));
  const accepter = surArtiste((a) => { majArtiste(a.id, { invitation: 1, trie_le: null }); noter(a.pseudo, 'invitation', 'Acceptée'); });
  const annulableSur = (nom, fn) => (args = {}) => ecrire(() => {
    const a = trouver(args.pseudo);
    return annulable(nom, { artistes: [a.id] }, () => { fn(a, args); return { pseudo: a.pseudo }; });
  });
  const trier = annulableSur('Tri annulé', (a) => majArtiste(a.id, { trie_le: heureTri(a) }));
  const reactiver = annulableSur('Retour annulé', (a) => {
    if (!HORS_JEU.includes(a.etape)) erreur(`@${a.pseudo} est déjà ${accord(a).actif}.`);
    changerEtape(a, a.etape_avant ?? 'Pack envoyé');
  });
  const mettreEnPause = annulableSur('Pause annulée', (a, { reprise_le }) => {
    changerEtape(a, 'Pause', { reprise_le: D.lireDate(reprise_le) ?? erreur('Donne la date de reprise (AAAA-MM-JJ).') });
  });
  /**
   * `sauf_si_ecrit_depuis` : { pseudo: id du dernier message affiché, ou null }. Un artiste qui a écrit après ce
   * message est gardé, et rendu dans `gardes`.
   */
  const abandonner = ({ pseudos, sauf_si_ecrit_depuis: vus = {} } = {}) => ecrire(() => {
    const choisis = liste(pseudos, 'pseudos').map(trouver);
    if (!choisis.length) erreur('Choisis au moins un artiste à abandonner.');
    const connus = new Map(Object.entries(vus ?? {}).map(([p, id]) => [lirePseudo(p), id]));
    const gardes = choisis.filter((a) => connus.has(a.pseudo) && aEcritDepuis(a.id, connus.get(a.pseudo)));
    const trouves = choisis.filter((a) => !gardes.includes(a));
    const resultat = { pseudos: trouves.map((a) => a.pseudo), gardes: gardes.map((a) => a.pseudo) };
    if (!trouves.length) return { ...resultat, annulation: null };
    return annulable('Abandon annulé', { artistes: [...new Set(trouves.map((a) => a.id))] }, () => {
      for (const a of trouves) changerEtape(parId(a.id), 'Abandonné');
      return resultat;
    });
  });
  /** L'artiste a-t-il un message placé après celui-là dans la discussion ? */
  function aEcritDepuis(id, messageId) {
    const messages = messagesDe(id);
    const vu = messages.findIndex((m) => m.id === messageId);
    if (vu < 0) return messages.some((m) => m.auteur === 'lui' && m.id > (messageId ?? 0)); // aucun, ou retiré depuis
    return messages.slice(vu + 1).some((m) => m.auteur === 'lui');
  }

  /** Sans date, l'heure est approximative : le message est « collé », et sera recalé au prochain relevé. */
  function ajouterMessage({ pseudo, auteur, texte, date, colle } = {}) {
    return ecrire(() => {
      const a = trouverPermis(pseudo);
      const m = lireMessage({ auteur, texte, date, colle: colle ?? vide(date) }, `@${a.pseudo}`, heureIci(a.id));
      const b = rangerMessages(a.id, [m]);
      return { id: b.ids[0], ajoute: b.ajoutes === 1 };
    });
  }

  function supprimerMessage({ id } = {}) {
    return ecrire(() => {
      const m = un('SELECT * FROM messages WHERE id=?', id) ?? erreur("Ce message n'existe plus.");
      const a = parId(m.artiste_id);
      const r = annulable('Message remis', { artistes: [a.id], messages: true }, () => {
        const compte = { etat: etatRelances(a.id), fiable: compteFiable(a, messagesDe(a.id)) };
        faire('DELETE FROM messages WHERE id=?', m.id);
        remettreEffets(a, m);
        remettreCompte(a, m, compte);
        noter(a.pseudo, 'message_supprime', `${m.date} ${m.auteur} : ${m.texte}`);
        rendreProposition(a, m.id);
        rendreEnvoi(a, m);
        return { id: m.id };
      });
      // L'import ne doit pas le ramener. S'il est remis, on l'oublie.
      const trace = { id: r.annulation, pseudo: a.pseudo, auteur: m.auteur, texte: C.normaliser(m.texte), date: m.date };
      ecrireCle('messages_supprimes', [...messagesSupprimes(), trace]);
      annulations.get(r.annulation).surAnnulation = () => ecrireCle('messages_supprimes', messagesSupprimes().filter((x) => x.id !== trace.id));
      return r;
    });
  }
  const messagesSupprimes = () => lireCle('messages_supprimes') ?? [];

  /**
   * Un message est retiré : ce qu'il avait changé chez l'artiste revient, si personne n'y a touché depuis.
   * S'il reste un message du même auteur arrivé après, il aurait eu le même effet : c'est lui qui en hérite.
   */
  function remettreEffets(a, m) {
    const effets = JSON.parse(m.effets ?? '{}');
    if (!Object.keys(effets).length) return;
    const suivant = un('SELECT id,effets FROM messages WHERE artiste_id=? AND auteur=? AND id>? ORDER BY id LIMIT 1', a.id, m.auteur, m.id);
    if (suivant) {
      const siens = JSON.parse(suivant.effets ?? '{}');
      for (const [c, [avant, apres]] of Object.entries(effets)) {
        if (!siens[c]) siens[c] = [avant, apres];
        else if (siens[c][0] === apres) siens[c][0] = avant;
      }
      mettreAJour('messages', suivant.id, { effets: JSON.stringify(siens) });
      return;
    }
    const champs = {};
    for (const groupe of EFFETS) {
      const touches = groupe.filter((c) => effets[c]);
      if (touches.every((c) => a[c] === effets[c][1])) for (const c of touches) champs[c] = effets[c][0];
    }
    if (!Object.keys(champs).length) return;
    majArtiste(a.id, champs);
    if (!champs.etape) return;
    if (champs.etape === 'Abandonné') perimer(a.id);
    noter(a.pseudo, 'etape', `${a.etape} → ${champs.etape} (message retiré)`);
  }

  /** Un message est retiré : le compte des relances d'avant revient. S'il a bougé depuis, on le refait dans la discussion. */
  function remettreCompte(a, m, { etat, fiable }) {
    const [avant, apres] = JSON.parse(m.effets ?? '{}').compte ?? [];
    const suivant = un('SELECT id FROM messages WHERE artiste_id=? AND auteur=? AND id>?', a.id, m.auteur, m.id);
    if (!suivant && etat === apres) { poserRelances(a.id, avant); return; }
    const ilASuivi = messagesDe(a.id).some((x) => x.auteur === 'lui' && (x.date > m.date || (x.date === m.date && x.id > m.id)));
    if (ilASuivi) return; // le compte ne regarde que ce qui vient après son dernier message
    // Message importé ou de la 1.0.0 : on n'enlève une relance que si c'était lui.
    const enTrop = C.RELANCABLES.includes(a.etape) && C.recompter(parId(a.id), messagesDe(a.id), reglages()).length > a.relances;
    if (fiable && (avant || (m.auteur === 'lui' && enTrop))) recompterRelances(a.id);
    else if (m.relance) majArtiste(a.id, { relances: Math.max(0, a.relances - 1) });
  }

  /** Noté « envoyé » par erreur, puis retiré : le texte validé redevient prêt, sauf si un autre message est arrivé après. */
  function rendreEnvoi(a, m) {
    const p = derniereProposition(a.id);
    if (m.auteur !== '2ksno' || p?.statut !== 'envoyee' || !p.valide_le || p.envoye_le !== m.date || parId(a.id).etape === 'Abandonné') return;
    if (C.normaliser(p.texte_final) !== C.normaliser(m.texte)) return;
    if (un('SELECT id FROM messages WHERE artiste_id=? AND id>?', a.id, m.id)) return;
    mettreAJour('propositions', p.id, { statut: p.perimee_par ? 'perimee' : 'validee', envoye_le: null }); // périmée avant l'envoi : elle le reste
  }

  /** Le message qui avait périmé la proposition est retiré : elle revient, sauf si un autre message est arrivé après. */
  function rendreProposition(a, messageId) {
    const p = derniereProposition(a.id);
    if (p?.statut !== 'perimee' || p.perimee_par !== messageId) return;
    const suivant = un('SELECT MIN(id) AS id FROM messages WHERE artiste_id=? AND id>?', a.id, messageId).id;
    mettreAJour('propositions', p.id, suivant ? { perimee_par: suivant } : { statut: p.valide_le ? 'validee' : 'proposee', perimee_par: null });
  }

  // ---------- Propositions, validation, envoi ----------

  function verifierPour(a, texte) {
    return verifier(texte, { artiste: a, reglages: reglages(), dernier_lui: C.dernierDe(messagesDe(a.id), 'lui')?.texte, phrases: regles().phrases_interdites });
  }

  /** La relecture d'un texte que Sno est en train d'écrire. Ne change rien. */
  function verifierTexte({ pseudo, texte } = {}) {
    const a = trouver(pseudo);
    const { erreurs, avertissements } = verifierPour(a, texte);
    return { erreurs, avertissements: [...avertissements, ...avertissementsSituation(a)] };
  }

  /** Écrire maintenant à quelqu'un qui n'a pas répondu : les règles de relance, en avertissement. */
  function avertissementsSituation(a) {
    const messages = messagesDe(a.id);
    const jour = aujourdhui();
    const prevu = (texte, date) => texte && date && date <= jour;
    if (!C.RELANCABLES.includes(a.etape) || C.dernierDe(messages)?.auteur !== '2ksno') return [];
    if (prevu(a.du, a.du_date) || prevu(a.action, a.action_date)) return [];
    if (a.invitation !== 1 && !C.dernierDe(messages, 'lui')) return ['jamais répondu : pas de relance, on attend'];
    if (a.relances >= 1) return [`déjà relancé${accord(a).e} une fois : pas de deuxième relance`];
    const { type, date } = C.echeance(a, messages, reglages()) ?? {};
    return type === 'relance' && date > jour ? [`relance prévue le ${D.court(date, jour)}, pas avant`] : [];
  }

  function refuserAbandonne(a) {
    if (a.etape === 'Abandonné') erreur(`@${a.pseudo} est abandonné${accord(a).e} : réactive-${accord(a).le} d'abord.`);
  }

  /**
   * version seule = son texte exact ; version + texte = le texte de Sno ; texte seul = dicté.
   * `id` (facultatif) : la proposition affichée, pour refuser si elle a été remplacée entre-temps.
   */
  function valider({ pseudo, version, texte, id } = {}) {
    return ecrire(() => {
      exigerRegles();
      const a = trouverPermis(pseudo);
      const v = vide(version) ? null : String(version).trim().toUpperCase();
      const libre = C.propre(texte).trim() || null;
      if (!v && !libre) erreur('Quelle version : A, B ou C ?');
      if (v && !['A', 'B', 'C'].includes(v)) erreur(`Version « ${version} » inconnue. Quelle version : A, B ou C ?`);
      refuserAbandonne(a);

      const p = derniereProposition(a.id);
      let final = libre;
      let avant = null;
      if (v) {
        if (p?.statut === 'perimee') erreur(`@${a.pseudo} : cette proposition est périmée, la conversation a bougé depuis. Il faut un nouveau texte.`);
        if (!enCours(p) || !p.versions) erreur(`@${a.pseudo} n'a pas de proposition en cours.`);
        if (!vide(id) && Number(id) !== p.id) erreur(`@${a.pseudo} : la proposition a changé depuis l'affichage. Relis-la avant de valider.`);
        avant = p.versions[v].texte;
        final = libre ?? avant;
      }
      if (aDesCrochets(final)) erreur(`@${a.pseudo} : remplis d'abord ce qui est entre [crochets], ce texte ne peut pas partir comme ça.`);

      const { erreurs, avertissements } = verifierTexte({ pseudo: a.pseudo, texte: final });
      if (p?.statut === 'validee') oublierCorrection(p); // il change d'avis
      const m = maintenant();
      const champs = {
        statut: 'validee', version_choisie: v, texte_final: final, valide_le: m,
        avertissements: JSON.stringify([...erreurs, ...avertissements]),
        correction_id: avant !== null && final !== avant ? noterCorrection(avant, final) : null,
      };
      // Un texte dicté garde les versions de côté : annuler les fait revenir.
      if (enCours(p)) mettreAJour('propositions', p.id, champs);
      else inserer('propositions', { artiste_id: a.id, cree_le: m, ...champs });
      noter(a.pseudo, 'validation', v ? `Version ${v}${final === avant ? '' : ' modifiée'}` : 'Texte dicté');
      return { pseudo: a.pseudo, texte: final, avertissements: [...erreurs, ...avertissements] };
    });
  }

  /** Rend le texte de Sno et sa version (null si dicté), pour le remettre dans l'éditeur. */
  const annulerValidation = ({ pseudo } = {}) => ecrire(() => {
    const a = trouver(pseudo);
    const p = derniereProposition(a.id);
    if (p?.statut !== 'validee') erreur(`@${a.pseudo} n'a pas de message validé en attente.`);
    oublierCorrection(p);
    if (!p.versions) mettreAJour('propositions', p.id, { statut: 'refusee', valide_le: null });
    else {
      mettreAJour('propositions', p.id, {
        statut: 'proposee', version_choisie: null, texte_final: null, valide_le: null, correction_id: null,
        avertissements: JSON.stringify([...avertissementsVersions(a, p.versions), ...avertissementsSituation(a)]),
      });
    }
    return { pseudo: a.pseudo, texte: p.texte_final, version: p.version_choisie };
  });

  const refuser = surArtiste((a) => {
    const p = derniereProposition(a.id);
    if (!enCours(p) && p?.statut !== 'perimee') erreur(`@${a.pseudo} n'a pas de proposition en cours.`);
    if (p.statut === 'validee') oublierCorrection(p);
    mettreAJour('propositions', p.id, { statut: 'refusee', correction_id: null });
  });

  function aEnvoyer() {
    const { comptes_interdits: interdits } = reglages();
    return tous(`SELECT a.pseudo, p.texte_final AS texte, p.valide_le FROM propositions p JOIN artistes a ON a.id=p.artiste_id
      WHERE p.statut='validee' AND a.etape<>'Abandonné' ORDER BY p.valide_le, p.id`).filter((x) => !interdits.includes(x.pseudo));
  }

  /**
   * `date` : l'heure de la bulle. Sans elle, l'heure est approximative : le message est « collé », et le prochain
   * relevé le mettra à sa vraie place. `reste` : ce qui est encore noté pour lui, à vider si ce message le règle.
   */
  function envoye({ pseudo, date } = {}) {
    return ecrire(() => {
      const a = trouver(pseudo);
      // Périmée après validation : le message est quand même parti, on le range.
      const p = un(`SELECT * FROM propositions WHERE artiste_id=? AND texte_final IS NOT NULL AND valide_le IS NOT NULL
        AND statut IN ('validee','perimee')
        AND id > (SELECT COALESCE(MAX(id),0) FROM propositions WHERE artiste_id=? AND statut IN ('envoyee','refusee'))
        ORDER BY statut='validee' DESC, id DESC LIMIT 1`, a.id, a.id)
        ?? erreur(`@${a.pseudo} n'a pas de message validé : rien à noter comme envoyé.`);
      const m = lireMessage({ auteur: '2ksno', texte: p.texte_final, date: vide(date) ? maintenant() : date }, `@${a.pseudo}`);
      // Encore validée : il n'a rien écrit depuis, donc l'envoi passe après son message, même daté en avance.
      if (vide(date) && p.statut === 'validee') m.date = heureIci(a.id);
      const lui = C.dernierDe(messagesDe(a.id), 'lui');
      mettreAJour('propositions', p.id, { statut: 'envoyee', envoye_le: m.date });
      const { nouveaux } = rangerMessages(a.id, [m]);
      if (vide(date)) for (const id of nouveaux) mettreAJour('messages', id, { colle: 1 });
      noter(a.pseudo, 'envoi', m.texte);
      const avertissements = p.statut === 'perimee' && lui && lui.date >= p.valide_le
        ? [`@${a.pseudo} avait réécrit avant l'envoi : relis son dernier message.`] : [];
      const reste = { du: a.du, action: a.action && a.action_date && a.action_date <= D.jourDe(m.date) ? a.action : null };
      return { pseudo: a.pseudo, texte: m.texte, date: m.date, etape: parId(a.id).etape, avertissements, reste };
    });
  }

  /** Les avertissements d'une proposition, chacun précédé de sa version. Un défaut toléré en fait partie, en premier. */
  function avertissementsVersions(a, versions) {
    return Object.entries(versions).flatMap(([v, x]) => {
      const { erreurs, avertissements } = verifierPour(a, x.texte);
      return [...erreurs, ...avertissements].map((t) => `${v} : ${t}`);
    });
  }

  // ---------- Corrections ----------

  const corrections = () => tous('SELECT * FROM corrections ORDER BY epingle DESC, date DESC, id DESC');
  /** Rend l'id de la correction ajoutée, ou null si elle était déjà notée. */
  function noterCorrection(avant, apres, date = aujourdhui()) {
    const cle = C.normaliser(avant) + '\n' + C.normaliser(apres);
    if (corrections().some((c) => C.normaliser(c.avant) + '\n' + C.normaliser(c.apres) === cle)) return null;
    const id = inserer('corrections', { avant, apres, date });
    for (const c of corrections().slice(CORRECTIONS_MAX)) faire('DELETE FROM corrections WHERE id=?', c.id);
    return id;
  }
  /** Sno a annulé ce texte : la correction que sa validation avait notée ne vaut plus. Épinglée, elle reste. */
  const oublierCorrection = (p) =>
    faire('DELETE FROM corrections WHERE id=? AND apres=? AND epingle=0', p.correction_id, p.texte_final);
  const supprimerCorrection = ({ id } = {}) => ecrire(() => { faire('DELETE FROM corrections WHERE id=?', id); return { id }; });
  const epinglerCorrection = ({ id, epingle } = {}) => ecrire(() => { mettreAJour('corrections', id, { epingle: epingle ? 1 : 0 }); return { id }; });

  // ---------- Prods ----------

  const lignesProds = (artisteId = null) => tous(`SELECT p.id, a.pseudo, p.nom, p.date, p.type, p.validee, p.prix, p.payee, p.payee_le, p.lien
    FROM prods p JOIN artistes a ON a.id=p.artiste_id WHERE ?1 IS NULL OR p.artiste_id=?1 ORDER BY p.date DESC, p.id DESC`, artisteId);

  function prods({ pseudo } = {}) {
    const lignes = lignesProds(vide(pseudo) ? null : trouver(pseudo).id);
    const j = aujourdhui();
    const somme = (filtre) => lignes.filter(filtre).reduce((t, p) => t + (p.prix ?? 0), 0);
    const payeEn = (debut) => (p) => p.payee && (p.payee_le ?? p.date ?? '').startsWith(debut);
    return {
      lignes,
      mois: { encaisse: somme(payeEn(j.slice(0, 7))), objectif: reglages().objectif_mois },
      total_annee: somme(payeEn(j.slice(0, 4))),
      a_encaisser: somme((p) => p.validee && !p.payee),
    };
  }

  /** Crée une prod, ou change celle qui est donnée. */
  function rangerProd(a, champs, connue = null) {
    if (!connue && !champs.nom) erreur(`@${a.pseudo} : donne un nom à la prod.`);
    if (connue && 'nom' in champs && !champs.nom) erreur(`@${a.pseudo} : la prod doit garder un nom.`);
    const c = { ...champs };
    // payee_le: null donné exprès (un « Annuler ») : la vente garde sa date inconnue.
    if (c.payee === 1 && !connue?.payee && !('payee_le' in c)) c.payee_le = aujourdhui();
    if (c.payee === 0) c.payee_le = null;
    const idProd = connue?.id ?? inserer('prods', { artiste_id: a.id, date: aujourdhui(), ...c });
    if (connue) mettreAJour('prods', connue.id, { ...c, artiste_id: a.id });
    const p = un('SELECT * FROM prods WHERE id=?', idProd);
    if (p.payee && !connue?.payee) noter(a.pseudo, 'vente', `${p.nom}${p.prix ? ` : ${p.prix} €` : ''}`);
    else if (!connue) noter(a.pseudo, 'prod', p.nom);
    return { id: idProd };
  }

  /**
   * La prod dont Claude parle, retrouvée par son nom. Une prod payée ne change jamais : elle se complète, sans plus.
   * Rend null s'il s'agit d'une autre prod (un deuxième mix, par exemple).
   */
  function prodCitee(a, champs) {
    const memes = tous('SELECT * FROM prods WHERE artiste_id=? ORDER BY id DESC', a.id).filter((p) => C.normaliser(p.nom) === C.normaliser(champs.nom));
    const differe = (p, cle) => !vide(champs[cle]) && !vide(p[cle]) && champs[cle] !== p[cle];
    const compatible = (p) => !['date', 'type', 'prix', 'payee_le', 'lien'].some((c) => differe(p, c)) && !(p.payee && champs.payee === 0);
    const libres = memes.filter((p) => !p.payee);
    return libres.find(compatible) ?? memes.find((p) => p.payee && compatible(p))
      ?? libres.find((p) => !(differe(p, 'date') && differe(p, 'prix'))) ?? null;
  }
  /** Sans id : toujours une nouvelle prod, même si une autre porte ce nom. */
  const enregistrerProd = ({ id, pseudo, ...champs } = {}) => ecrire(() => {
    const connue = vide(id) ? null : un('SELECT * FROM prods WHERE id=?', id) ?? erreur("Cette prod n'existe plus.");
    const a = trouverPermis(pseudo ?? parId(connue?.artiste_id)?.pseudo);
    return rangerProd(a, lireChamps(champs, CHAMPS_PROD, `Prod de @${a.pseudo}`), connue);
  });
  const supprimerProd = ({ id } = {}) => ecrire(() => { faire('DELETE FROM prods WHERE id=?', id); return { id }; });

  // ---------- To-do ----------

  const vueTache = (t, jourVu) => {
    const enRetard = !t.fait_le && Boolean(t.date) && t.date < aujourdhui();
    const quand = enRetard ? 'En retard' : !t.date ? 'Sans date' : t.date === aujourdhui() ? "Aujourd'hui" : D.court(t.date, jourVu);
    return { type: 'tache', id: t.id, quand, titre: t.titre, detail: t.detail, pseudo: t.pseudo, fait: Boolean(t.fait_le), en_retard: enRetard, date: t.date };
  };

  function todo({ date } = {}) {
    const auj = aujourdhui();
    const jourVu = vide(date) ? auj : D.lireDate(date) ?? erreur('Il faut une date AAAA-MM-JJ.');
    const datees = tous('SELECT * FROM taches ORDER BY date IS NULL, date, id').filter((t) => {
      if (t.fait_le) return D.jourDe(t.fait_le) === jourVu;
      return jourVu === auj ? !t.date || t.date <= auj : t.date === jourVu;
    }).map((t) => vueTache(t, jourVu));
    const faites = new Set(tous('SELECT routine_id FROM routines_faites WHERE date=?', jourVu).map((x) => x.routine_id));
    const ancre = reglages().ancre_contenu;
    const duJour = routines().filter((r) => C.routinePrevue(r, jourVu, ancre)).map((r) => ({
      type: 'routine', id: r.id, cle: r.cle, quand: r.moment, titre: r.titre, detail: r.detail, pseudo: null, fait: faites.has(r.id), en_retard: false, date: jourVu,
    }));
    const taches = [...datees, ...duJour];
    return { date: jourVu, taches, faites: taches.filter((t) => t.fait).length, total: taches.length };
  }

  function avenir({ jours } = {}) {
    const auj = aujourdhui();
    const fin = vide(jours) ? '9999-12-31' : D.ajouterJours(auj, LIRE.entier(jours));
    return tous('SELECT * FROM taches WHERE fait_le IS NULL AND date>? AND date<=? ORDER BY date,id', auj, fin).map((t) => vueTache(t, auj));
  }

  function cocher({ type, id, fait = true, date } = {}) {
    return ecrire(() => {
      const quand = vide(date) ? null : D.lireDate(date) ?? erreur('Il faut une date AAAA-MM-JJ.');
      if (type === 'tache') {
        if (!un('SELECT id FROM taches WHERE id=?', id)) erreur("Cette tâche n'existe plus.");
        mettreAJour('taches', id, { fait_le: fait ? quand ?? maintenant() : null });
      } else if (type === 'routine') {
        if (!un('SELECT id FROM routines WHERE id=?', id)) erreur("Cette routine n'existe plus.");
        if (fait) faire('INSERT OR IGNORE INTO routines_faites (routine_id,date) VALUES (?,?)', id, quand ?? aujourdhui());
        else faire('DELETE FROM routines_faites WHERE routine_id=? AND date=?', id, quand ?? aujourdhui());
      } else erreur('Il faut le type « tache » ou « routine ».');
      return { type, id, fait: Boolean(fait) };
    });
  }

  function lireTache({ pseudo, ...objet }, ou = 'Tâche') {
    const t = lireChamps(objet, CHAMPS_TACHE, ou);
    if (pseudo !== undefined) t.pseudo = vide(pseudo) ? null : pseudoPermis(pseudo);
    return t;
  }
  /** Ajoute une tâche, sauf si la même (titre, date, artiste) est déjà notée et pas encore faite : son détail se complète. */
  function rangerTache(objet) {
    const t = lireTache(objet);
    if (!t.titre) erreur('Écris ce que tu dois faire.');
    const deja = tous('SELECT * FROM taches WHERE fait_le IS NULL AND date IS ?', t.date ?? null).find((x) => C.tacheIdentique(x, t));
    if (!deja) return { id: inserer('taches', { ...t, cree_le: maintenant() }), ajoute: true };
    if (t.detail && !deja.detail) mettreAJour('taches', deja.id, { detail: t.detail });
    return { id: deja.id, ajoute: false, detail: deja.detail };
  }
  const ajouterTache = (t = {}) => ecrire(() => rangerTache(t));
  const modifierTache = ({ id, ...champs } = {}) => ecrire(() => {
    if (!un('SELECT id FROM taches WHERE id=?', id)) erreur("Cette tâche n'existe plus.");
    const t = lireTache(champs);
    if ('titre' in t && !t.titre) erreur('Écris ce que tu dois faire.');
    mettreAJour('taches', id, t);
    return { id };
  });
  const supprimerTache = ({ id } = {}) => ecrire(() =>
    annulable('Tâche remise', { tache: id ?? null }, () => { faire('DELETE FROM taches WHERE id=?', id); return { id }; }));

  const routines = () => tous('SELECT * FROM routines ORDER BY ordre,id').map((r) => ({ ...r, jours: JSON.parse(r.jours) }));
  const modifierRoutine = ({ id, ...champs } = {}) => ecrire(() => {
    const r = routines().find((x) => x.id === id) ?? erreur("Cette routine n'existe plus.");
    const c = lireChamps(champs, { moment: 'texte', titre: 'texte', detail: 'texte', ordre: 'entier', actif: 'ouiNon', jours: 'jours', alternance: 'entier' },
      `Routine « ${r.titre} »`, ['jours', 'cle']);
    if ('titre' in c && !c.titre) erreur("Une routine a besoin d'un titre.");
    if (c.alternance > 1) erreur("Alternance : 0 (jour du réel), 1 (l'autre jour) ou rien.");
    if (champs.jours !== undefined) {
      const jours = [...new Set(liste(champs.jours, 'jours').map(Number))].sort();
      if (jours.some((j) => !Number.isInteger(j) || j < 1 || j > 7)) erreur('Jours : de 1 (lundi) à 7 (dimanche).');
      c.jours = JSON.stringify(jours);
    }
    mettreAJour('routines', id, c);
    return routines().find((x) => x.id === id);
  });

  /** « j'ai fait X » : clé ou titre exact, sinon un morceau du titre s'il ne désigne qu'une chose. */
  function cocherParNom(nom, date) {
    const cle = C.sansAccents(nom);
    if (!cle) erreur('Dis ce qui est fait.');
    const taches = todo().taches.filter((t) => t.type === 'tache');
    const prevues = [...taches, ...todo({ date }).taches.filter((t) => !taches.some((x) => x.type === t.type && x.id === t.id))];
    const possibles = [
      ...prevues.map((t) => ({ ...t, rang: 0 })),
      ...avenir().map((t) => ({ ...t, rang: 1 })),
      ...routines().filter((r) => r.actif && !prevues.some((t) => t.type === 'routine' && t.id === r.id)).map((r) => ({ ...r, type: 'routine', rang: 2 })),
    ];
    const exacte = (t) => C.sansAccents(t.titre) === cle || t.cle === cle;
    const partielle = (t) => C.sansAccents(t.titre).includes(cle) || t.cle?.startsWith(cle);
    for (const test of [exacte, partielle]) {
      for (const rang of [0, 1, 2]) {
        const trouvees = possibles.filter((t) => t.rang === rang && test(t));
        const restantes = trouvees.filter((t) => !t.fait);
        if (trouvees.length && !restantes.length) return trouvees[0].titre; // déjà cochée
        if (restantes.length === 1 || (restantes.length && test === exacte)) {
          cocher({ type: restantes[0].type, id: restantes[0].id, fait: true, date: date === aujourdhui() ? null : date });
          return restantes[0].titre;
        }
        if (restantes.length > 1) erreur(`« ${nom} » peut être : ${restantes.map((t) => t.titre).join(' / ')}. Précise lequel.`);
      }
    }
    return erreur(`« ${nom} » n'est pas dans la to-do. À faire : ${prevues.filter((t) => !t.fait).map((t) => t.titre).join(' / ') || 'rien'}.`);
  }

  // ---------- Inconnus ----------

  function deciderInconnu({ pseudo, choix } = {}) {
    return ecrire(() => {
      const p = lirePseudo(pseudo);
      if (choix === 'ajouter') {
        exigerRegles();
        pseudoPermis(p);
        if (!chercher(p)) creer(p, { invitation: 1, action: C.A_LIRE, action_date: aujourdhui() }); // c'est lui qui a écrit
        noterInconnu(p, 'ajoute');
      } else if (choix === 'ignorer') noterInconnu(p, 'ignore');
      else if (choix === 'personnel') {
        noterInconnu(p, 'ignore');
        changerReglages({ comptes_interdits: [...reglages().comptes_interdits, p] });
      } else erreur('Choix possible : ajouter, ignorer ou personnel.');
      return { pseudo: p, choix };
    });
  }
  const noterInconnu = (pseudo, statut) =>
    faire('INSERT INTO inconnus (pseudo,vu_le,statut) VALUES (?,?,?) ON CONFLICT(pseudo) DO UPDATE SET statut=excluded.statut', pseudo, maintenant(), statut);

  // ---------- Le lot de Claude ----------

  const liste = (v, nom) => (Array.isArray(v) ? v : erreur(`« ${LIBELLES[nom] ?? nom} » doit être une liste.`));
  const CLES_LOT = ['connexion', 'messages', 'artistes', 'propositions', 'prods', 'taches', 'faits', 'inconnus', 'inconnus_decides', 'corrections'];
  /** Refuse tout champ hors de la liste, en le nommant. */
  function seulement(objet, cles, ou) {
    if (!estObjet(objet)) erreur(`${ou} : il faut un objet.`);
    const intrus = Object.keys(objet).find((k) => !cles.includes(k));
    if (intrus) erreur(`${ou} : champ inconnu « ${intrus} ». Rien n'a été enregistré.`);
  }

  /**
   * `tolerer` : un défaut de texte (prix hors grille, deux questions…) devient un avertissement au lieu d'un refus.
   * Seulement pour l'application, quand Claude a déjà corrigé une fois : Sno voit le défaut et décide.
   */
  function rangerProposition(p, { tolerer = false } = {}) {
    seulement(p, ['pseudo', 'remarque', 'preferee', 'raison', 'versions'], 'Proposition');
    exigerRegles();
    const a = trouverPermis(p.pseudo);
    const ou = `@${a.pseudo}`;
    refuserAbandonne(a);
    const actuelle = derniereProposition(a.id);
    if (actuelle?.statut === 'validee') erreur(`${ou} : un message validé par Sno attend d'être envoyé. Envoie-le ou annule la validation avant d'en proposer un autre.`);
    seulement(p.versions, ['A', 'B', 'C'], `${ou}, versions`);
    const versions = {};
    const fautes = [];
    for (const v of ['A', 'B', 'C']) {
      if (!p.versions[v]) erreur(`${ou} : il faut toujours 3 versions, la ${v} manque.`);
      seulement(p.versions[v], ['vise', 'texte'], `${ou} version ${v}`);
      if (typeof p.versions[v].texte !== 'string') erreur(`${ou} version ${v} : le texte manque.`);
      versions[v] = { vise: lireTexte(p.versions[v].vise, `${ou} version ${v}`, 'vise') ?? '', texte: C.propre(p.versions[v].texte).trim() };
      if (!versions[v].vise) fautes.push(`${v} : dire en deux ou trois mots ce qu'elle vise`);
      if (!tolerer || !versions[v].texte) fautes.push(...verifierPour(a, versions[v].texte).erreurs.map((e) => `${v} : ${e}`));
    }
    if (new Set(Object.values(versions).map((x) => C.normaliser(x.texte))).size < 3) fautes.push('A, B et C doivent être différentes');
    if (!['A', 'B', 'C'].includes(p.preferee)) fautes.push('« preferee » doit être A, B ou C');
    const raison = lireTexte(p.raison, ou, 'raison');
    if (!raison) fautes.push('« raison » manque : pourquoi cette version');
    if (fautes.length) throw Object.assign(new ErreurMetier(`${ou} refusé. ${fautes.join(' ; ')}. Rien n'a été enregistré.`), { fautes });

    const avertissements = [...avertissementsVersions(a, versions), ...avertissementsSituation(a)];
    perimer(a.id);
    const id = inserer('propositions', {
      artiste_id: a.id, statut: 'proposee', remarque: lireTexte(p.remarque, ou, 'remarque'), preferee: p.preferee,
      raison, versions: JSON.stringify(versions), avertissements: JSON.stringify(avertissements), cree_le: maintenant(),
    });
    return { pseudo: a.pseudo, id, alertes: avertissements.map((t) => `${ou} ${t}`) };
  }

  function noterConnexion(quand) {
    const actuelle = reglages().derniere_connexion;
    if (!actuelle || quand > actuelle) ecrireCle('derniere_connexion', quand);
  }

  function enregistrer(maj = {}, options = {}) {
    seulement(maj, [...CLES_LOT, 'faits_le'], 'Enregistrement');
    if (!vide(maj.faits_le) && vide(maj.faits?.[0])) erreur("« faits_le » dit le jour de ce qui est fait : donne aussi « faits ». Rien n'a été enregistré.");
    const lot = Object.fromEntries(CLES_LOT.slice(1).map((c) => [c, vide(maj[c]) ? [] : liste(maj[c], c)]));
    return ecrire(() => {
      const bilan = [];
      const alertes = [];
      const dire = (n, mot, mots, suite = '') => { if (n) bilan.push(pluriel(n, mot, mots) + suite); };

      if (maj.connexion) {
        const quand = maj.connexion === true ? maintenant() : D.lireDateHeure(maj.connexion) ?? erreur(`Connexion : date illisible « ${maj.connexion} » (AAAA-MM-JJ HH:MM).`);
        if (quand > D.ajouterMinutes(maintenant(), TOLERANCE_FUTUR)) erreur('Connexion : la date est dans le futur.');
        noterConnexion(quand);
        bilan.push('connexion notée');
      }

      for (const x of lot.inconnus_decides) {
        seulement(x, ['pseudo', 'choix'], 'Inconnu décidé');
        deciderInconnu(x);
      }
      dire(lot.inconnus_decides.length, 'inconnu décidé', 'inconnus décidés');

      // Les nouveaux d'abord, pour que leurs messages trouvent leur fiche. Les autres après leurs messages.
      const modifies = [];
      let nouveaux = 0;
      for (const x of lot.artistes) {
        seulement(x, ['pseudo', 'nouveau', 'trie', ...Object.keys(CHAMPS_ARTISTE)], 'Artiste');
        const p = pseudoPermis(x.pseudo);
        if (!lireOuiNon(x.nouveau, `@${p}`, 'nouveau')) modifies.push(x);
        else if (chercher(p)) alertes.push(`@${p} est déjà suivi${accord(chercher(p)).e} : sa fiche n'a pas changé`);
        else {
          exigerRegles();
          const { pseudo, nouveau, ...champs } = x;
          creer(p, champs);
          nouveaux++;
        }
      }
      dire(nouveaux, 'artiste ajouté', 'artistes ajoutés');

      const parArtiste = new Map();
      for (const m of lot.messages) {
        seulement(m, ['pseudo', 'auteur', 'texte', 'date', 'colle'], 'Message');
        const a = trouverPermis(m.pseudo);
        if (!parArtiste.has(a.id)) parArtiste.set(a.id, []);
        parArtiste.get(a.id).push(lireMessage(m, `@${a.pseudo}`, heureIci(a.id)));
      }
      let ajoutes = 0;
      let doublons = 0;
      for (const [id, messages] of parArtiste) {
        const b = rangerMessages(id, messages);
        for (const x of b.collesConnus) alertes.push(`@${parId(id).pseudo} : ce message collé est déjà rangé (${D.courtHeure(x.date, maintenant())}). S'il est nouveau, redonne-le avec son heure, sans colle`);
        ajoutes += b.ajoutes;
        doublons += b.doublons;
      }
      dire(ajoutes, 'message ajouté', 'messages ajoutés');
      dire(doublons, 'doublon ignoré', 'doublons ignorés');

      for (const x of modifies) modifierChamps(trouverPermis(x.pseudo), x);
      dire(modifies.length, 'fiche mise à jour', 'fiches mises à jour');

      const numeros = [];
      const proposes = new Set();
      for (const p of lot.propositions) {
        const pseudo = C.normaliserPseudo(p?.pseudo);
        if (proposes.has(pseudo)) erreur(`@${pseudo} : une seule proposition par artiste.`);
        proposes.add(pseudo);
        const r = rangerProposition(p, options);
        alertes.push(...r.alertes);
        numeros.push(`@${r.pseudo} id ${r.id}`);
      }
      dire(lot.propositions.length, 'proposition enregistrée', 'propositions enregistrées', ` (${numeros.join(', ')})`);

      let completees = 0;
      for (const x of lot.prods) {
        seulement(x, ['pseudo', ...Object.keys(CHAMPS_PROD)], 'Prod');
        const { pseudo, ...champs } = x;
        const a = trouverPermis(pseudo);
        const c = lireChamps(champs, CHAMPS_PROD, `Prod de @${a.pseudo}`);
        if (!c.nom) erreur(`Prod de @${a.pseudo} : donne son nom.`);
        const connue = prodCitee(a, c);
        const payee = !connue && tous('SELECT * FROM prods WHERE artiste_id=? AND payee=1 ORDER BY id DESC', a.id).find((p) => C.normaliser(p.nom) === C.normaliser(c.nom));
        if (payee) alertes.push(`@${a.pseudo} a déjà « ${C.uneLigne(payee.nom)} » payée${payee.prix ? ` (${payee.prix} €)` : ''} : elle n'a pas bougé, une autre prod est créée`);
        // Payée : on remplit ce qui manque, rien d'autre.
        const garder = ([cle, v]) => !connue?.payee || (v && (vide(connue[cle]) || connue[cle] === 0));
        rangerProd(a, Object.fromEntries(Object.entries(c).filter(garder)), connue);
        if (connue) completees++;
      }
      dire(lot.prods.length - completees, 'prod notée', 'prods notées');
      dire(completees, 'prod complétée', 'prods complétées');

      const jours = []; // le jour de chaque tâche ajoutée, redit pour qu'une date oubliée se voie
      for (const t of lot.taches) {
        seulement(t, ['titre', 'date', 'detail', 'pseudo'], 'Tâche');
        const { ajoute, detail } = rangerTache(t);
        const autre = !ajoute && detail && !vide(t.detail) && C.normaliser(detail) !== C.normaliser(t.detail);
        if (ajoute) jours.push(vide(t.date) ? 'sans date' : D.court(D.lireDate(t.date), maintenant()));
        else alertes.push(`« ${C.uneLigne(t.titre)} » était déjà dans la to-do${autre ? `, avec un autre détail gardé tel quel (« ${C.uneLigne(detail)} »)` : ''}`);
      }
      dire(jours.length, 'tâche ajoutée', 'tâches ajoutées', ` (${[...new Set(jours)].join(', ')})`);
      if (lot.faits.length) {
        const auj = aujourdhui();
        const jourFait = vide(maj.faits_le) ? auj : D.lireDate(maj.faits_le) ?? erreur(`Date illisible « ${maj.faits_le} » (AAAA-MM-JJ).`);
        if (jourFait > auj) erreur('On ne coche pas un jour à venir.');
        // Après minuit, « j'ai fait… » parle souvent de la veille.
        const nuit = vide(maj.faits_le) && maintenant().slice(11) < '05:00';
        bilan.push(`coché${nuit || jourFait !== auj ? ` pour le ${D.court(jourFait)}` : ''} : ${lot.faits.map((x) => C.uneLigne(cocherParNom(x, jourFait))).join(', ')}`);
        if (nuit) alertes.push(`il est minuit passé : coché pour le ${D.court(auj)}. Si c'était pour la veille, redonne-le avec la date ${D.ajouterJours(auj, -1)}, et Sno décoche le ${D.court(auj)} dans l'application`);
      }

      let inconnus = 0;
      const sansRegles = etatRegles().etat === 'manquantes';
      if (sansRegles && lot.inconnus.length) alertes.push('les règles de Sno manquent : les inconnus ne sont pas notés');
      for (const x of sansRegles ? [] : lot.inconnus) {
        const p = lirePseudo(x);
        if (estInterdit(p) || lot.inconnus_decides.some((d) => C.normaliserPseudo(d.pseudo) === p)) continue;
        const suivi = chercher(p);
        if (suivi) {
          alertes.push(`@${p} est déjà suivi${accord(suivi).e} (${suivi.etape}) : ouvre sa conversation et enregistre son message`);
          continue;
        }
        const connu = un('SELECT * FROM inconnus WHERE pseudo=?', p);
        if (!connu) { noterInconnu(p, 'a_decider'); inconnus++; } else mettreAJour('inconnus', connu.id, { vu_le: maintenant() });
      }
      dire(inconnus, 'inconnu à décider', 'inconnus à décider');

      let notees = 0;
      for (const c of lot.corrections) {
        seulement(c, ['avant', 'apres'], 'Correction');
        const [avant, apres] = ['avant', 'apres'].map((x) => lireTexte(c[x], 'Correction', x));
        if (!avant || !apres) erreur('Correction : il faut « avant » et « apres ».');
        if (noterCorrection(avant, apres)) notees++;
      }
      dire(notees, 'correction notée', 'corrections notées');

      const resume = bilan.length ? `${bilan.join(', ')}.` : 'Rien de nouveau.';
      return { texte: [resume[0].toUpperCase() + resume.slice(1), ...alertes.map((x) => `Attention, ${x}.`)].join('\n') };
    });
  }

  // ---------- Import de l'ancien dossier ----------

  function importerDonnees(donnees = {}, options = {}) {
    const { tachesDocument = false } = options?.options ?? options ?? {};
    exigerRegles();
    return ecrire(() => {
      const r = {
        artistes: { ajoutes: 0, completes: 0 }, messages: { ajoutes: 0, doublons: 0 }, prods: { ajoutes: 0, completes: 0 },
        taches: { ajoutes: 0, doublons: 0 }, corrections: 0, textes: [], avertissements: [],
      };
      const signaler = (t) => { if (!r.avertissements.includes(t)) r.avertissements.push(t); };
      // Ce que l'import précédent avait lu : sert à savoir qui, du dossier ou de l'application, a changé.
      const supprimes = messagesSupprimes();
      const memoire = { artistes: {}, prods: {}, taches: [], corrections: [], textes: {}, ...lireCle('import_memoire') };

      /** Garde les champs lisibles, signale les autres. */
      const lire = (objet, definition, ou) => {
        const lus = {};
        for (const [cle, type] of Object.entries(definition)) {
          if (vide(objet[cle])) continue;
          try { lus[cle] = LIRE[type](objet[cle]); } catch (e) { signaler(`${ou} : « ${cle} » illisible (${objet[cle]}), laissé de côté`); }
        }
        return lus;
      };
      /** Ce qu'on peut reprendre sans écraser l'application. `lu` = import précédent (undefined si aucun). */
      const aReprendre = (neuf, lu, actuel) => Object.fromEntries(Object.entries(neuf).filter(([cle, v]) => {
        if (v === actuel[cle]) return false;
        if (!lu) return actuel[cle] === null || actuel[cle] === undefined;
        return v !== lu[cle] && (actuel[cle] ?? null) === (lu[cle] ?? null);
      }));
      const pseudoImport = (x) => {
        const p = C.normaliserPseudo(x);
        if (!p) signaler(`pseudo illisible « ${x ?? ''} », ligne laissée de côté`);
        else if (estInterdit(p)) signaler(`@${p} est un compte interdit, laissé de côté`);
        else return p;
        return null;
      };

      // Messages regroupés par artiste
      const parPseudo = new Map();
      for (const m of donnees.messages ?? []) {
        const p = pseudoImport(m.pseudo);
        if (!p) continue;
        const date = D.lireDateHeure(m.date) ?? (D.lireDate(m.date) ? `${D.lireDate(m.date)} 00:00` : null);
        const texte = C.propre(m.texte).trim();
        if (!date || !texte || !['lui', '2ksno'].includes(m.auteur)) {
          signaler(`@${p} : message illisible laissé de côté (${m.date ?? 'sans date'} : ${C.debut(texte, 40)})`);
          continue;
        }
        if (!parPseudo.has(p)) parPseudo.set(p, []);
        parPseudo.get(p).push({ auteur: m.auteur, texte, date, colle: Boolean(m.colle) });
      }

      // Une fiche par pseudo, même s'il n'apparaît que dans les messages ou les prods
      const fiches = new Map();
      for (const x of donnees.artistes ?? []) {
        const p = pseudoImport(x.pseudo);
        if (p) fiches.set(p, { ...fiches.get(p), ...Object.fromEntries(Object.entries(x).filter(([, v]) => !vide(v))) });
      }
      for (const p of parPseudo.keys()) if (!fiches.has(p)) fiches.set(p, {});
      for (const x of donnees.prods ?? []) { const p = pseudoImport(x.pseudo); if (p && !fiches.has(p)) fiches.set(p, {}); }

      for (const [pseudo, brut] of fiches) {
        const champs = lire(brut, CHAMPS_ARTISTE, `@${pseudo}`);
        const messages = parPseudo.get(pseudo) ?? [];
        const actuel = chercher(pseudo);
        const m = maintenant();
        if (!actuel) {
          champs.etape ??= messages.length ? 'Pack envoyé' : 'À contacter';
          if (champs.du) champs.du_date ??= aujourdhui();
          const id = inserer('artistes', { pseudo, cree_le: m, maj_le: m, ...champs });
          if (HORS_JEU.includes(champs.etape)) mettreAJour('artistes', id, { etape_avant: 'Pack envoyé' });
          const b = rangerMessages(id, messages, { historique: true });
          r.messages.ajoutes += b.ajoutes;
          r.messages.doublons += b.doublons;
          reprendreRelances(id, champs.relances);
          const dernier = C.dernierDe(messagesDe(id));
          // « Trié » vaut pour ce qui était connu au dernier message, pas pour une relance arrivée depuis.
          const trie = D.lireDateHeure(brut.trie_le) ?? (D.estDate(brut.trie_le) ? `${brut.trie_le} 00:00` : null)
            ?? (estOui(brut.trie) ? dernier?.date ?? m : null);
          if (trie) mettreAJour('artistes', id, { trie_le: trie });
          faire("UPDATE inconnus SET statut='ajoute' WHERE pseudo=?", pseudo);
          noter(pseudo, 'import', champs.etape);
          r.artistes.ajoutes++;
        } else {
          const reprises = aReprendre(champs, memoire.artistes[pseudo], actuel);
          if (reprises.du && !champs.du_date && !actuel.du_date) reprises.du_date = aujourdhui();
          // Il sort du jeu : son étape d'avant est gardée, pour la reprise. Il y revient : elle ne sert plus.
          if (reprises.etape && HORS_JEU.includes(reprises.etape) !== HORS_JEU.includes(actuel.etape)) {
            reprises.etape_avant = HORS_JEU.includes(reprises.etape) ? actuel.etape : null;
          }
          const enPause = (reprises.etape ?? actuel.etape) === 'Pause';
          const recule = triAvant(actuel, [reprises.du_date, reprises.action_date, enPause ? reprises.reprise_le : null].filter(Boolean).sort()[0]);
          if (recule) reprises.trie_le = recule;
          if (Object.keys(reprises).length) {
            majArtiste(actuel.id, reprises);
            if (reprises.etape) noter(pseudo, 'etape', `${actuel.etape} → ${reprises.etape} (import)`);
            r.artistes.completes++;
          }
          const dernierLui = C.dernierDe(messagesDe(actuel.id), 'lui');
          const historique = Boolean(reprises.etape);
          const b = rangerMessages(actuel.id, messages, { historique, supprimes: supprimes.filter((x) => x.pseudo === pseudo) });
          if (historique) reprendreReponse(actuel.id, b.nouveaux, dernierLui);
          r.messages.ajoutes += b.ajoutes;
          r.messages.doublons += b.doublons;
        }
        memoire.artistes[pseudo] = { ...memoire.artistes[pseudo], ...champs };
      }

      const lues = []; // les prods du dossier, dans l'ordre
      for (const x of donnees.prods ?? []) {
        const p = pseudoImport(x.pseudo);
        if (!p) continue;
        const champs = lire(x, CHAMPS_PROD, `prod de @${p}`);
        if (!champs.nom) { signaler(`@${p} : une prod sans nom, laissée de côté`); continue; }
        lues.push({ champs, artisteId: chercher(p).id, cle: `${p}|${C.normaliser(champs.nom)}|${champs.date ?? ''}` });
      }
      // Deux ventes du même nom, le même jour, restent deux ventes : chacune trouve la sienne.
      const dejaLues = [...new Set(lues.map((x) => x.cle))].flatMap((cle) => [memoire.prods[cle] ?? []].flat().map((champs) => ({ champs, cle })));
      const enMemoire = apparierProds(lues, dejaLues, (x, y) => x.cle === y.cle);
      const existantes = [...new Set(lues.map((x) => x.artisteId))]
        .flatMap((id) => tous('SELECT * FROM prods WHERE artiste_id=? ORDER BY id', id)).map((champs) => ({ champs }));
      const enBase = apparierProds(lues, existantes, (x, { champs: y }) => x.artisteId === y.artiste_id
        && C.normaliser(x.champs.nom) === C.normaliser(y.nom) && (!x.champs.date || !y.date || x.champs.date === y.date));
      for (const x of lues) {
        const lu = enMemoire.get(x)?.champs;
        const connue = enBase.get(x)?.champs;
        if (connue) {
          const reprises = aReprendre(x.champs, lu, connue);
          if (Object.keys(reprises).length) { mettreAJour('prods', connue.id, reprises); r.prods.completes++; }
        } else if (!lu) { // sinon : supprimée dans l'application
          inserer('prods', { artiste_id: x.artisteId, ...x.champs });
          r.prods.ajoutes++;
        }
      }
      const oubliees = dejaLues.filter((y) => ![...enMemoire.values()].includes(y)); // plus dans le dossier
      for (const { cle } of lues) memoire.prods[cle] = [...lues, ...oubliees].filter((y) => y.cle === cle).map((y) => y.champs);

      // Le document et le dossier disent la même chose avec d'autres mots. Dans le dossier, deux tâches restent deux tâches.
      const { taches: proposees } = regles();
      const duDocument = (y) => proposees.some((d) => C.tacheIdentique(d, y));
      const taches = [...(donnees.taches ?? []), ...(tachesDocument ? proposees : [])];
      for (const x of taches) {
        const t = lire(x, { ...CHAMPS_TACHE }, `tâche « ${x.titre ?? ''} »`);
        if (!t.titre) { signaler('une tâche sans titre, laissée de côté'); continue; }
        t.pseudo = vide(x.pseudo) ? null : C.normaliserPseudo(x.pseudo);
        if (!vide(x.fait_le)) t.fait_le = D.lireDateHeure(x.fait_le) ?? D.lireDate(x.fait_le) ?? aujourdhui();
        const connue = [...tous('SELECT * FROM taches'), ...memoire.taches].find((y) => C.tacheIdentique(t, y) || (duDocument(t) !== duDocument(y) && C.memeTache(t, y)));
        if (connue) {
          r.taches.doublons++;
          if (C.normaliser(connue.titre) !== C.normaliser(t.titre)) signaler(`tâche « ${t.titre} » pas ajoutée : « ${connue.titre} » existe déjà ce jour-là`);
          continue;
        }
        inserer('taches', { ...t, cree_le: maintenant() });
        memoire.taches.push({ titre: t.titre, date: t.date ?? null, pseudo: t.pseudo });
        r.taches.ajoutes++;
      }

      for (const x of donnees.corrections ?? []) {
        if (vide(x.avant) || vide(x.apres)) { signaler('une correction incomplète, laissée de côté'); continue; }
        const cle = `${C.normaliser(x.avant)}\n${C.normaliser(x.apres)}`;
        if (memoire.corrections.includes(cle)) continue;
        memoire.corrections.push(cle);
        if (noterCorrection(String(x.avant).trim(), String(x.apres).trim(), D.lireDate(x.date) ?? aujourdhui())) r.corrections++;
      }

      for (const [cle, texte] of Object.entries(donnees.textes ?? {})) {
        if (vide(texte) || !Object.hasOwn(TEXTES, cle) || estTexteDeDepart(cle, texte)) continue;
        const perso = textesPerso()[cle];
        if (perso === undefined ? memoire.textes[cle] === undefined : perso === memoire.textes[cle] && perso !== texte) {
          changerTexte({ cle, texte });
          r.textes.push(cle);
        } else if (perso !== texte) signaler(`règles « ${cle} » : ton texte de l'application est gardé`);
        memoire.textes[cle] = texte;
      }

      if (!vide(donnees.derniere_connexion)) {
        const c = D.lireDateHeure(donnees.derniere_connexion);
        if (c) noterConnexion(c);
        else signaler(`dernière connexion illisible (${donnees.derniere_connexion})`);
      }

      ecrireCle('import_memoire', memoire);
      r.texte = `${pluriel(r.artistes.ajoutes, 'artiste ajouté', 'artistes ajoutés')}, ${pluriel(r.messages.ajoutes, 'message', 'messages')}, `
        + `${pluriel(r.prods.ajoutes, 'prod')}, ${pluriel(r.taches.ajoutes, 'tâche')}`
        + `${r.artistes.completes ? `, ${pluriel(r.artistes.completes, 'fiche complétée', 'fiches complétées')}` : ''}.`;
      noter(null, 'import', r.texte);
      return r;
    });
  }

  /**
   * Chaque prod lue trouve celle qui lui correspond, et chacune ne sert qu'une fois : la même en tout d'abord,
   * puis même date et même prix, puis même prix, puis n'importe quelle `possible`. Rend une Map lue → trouvée.
   */
  function apparierProds(lues, connues, possible) {
    const pareil = (cles) => (x, y) => cles.every((c) => (x.champs[c] ?? NON_NULS[c] ?? null) === (y.champs[c] ?? NON_NULS[c] ?? null));
    const paires = new Map();
    const prises = new Set();
    for (const convient of [pareil(Object.keys(CHAMPS_PROD)), pareil(['date', 'prix']), pareil(['prix']), () => true]) {
      for (const x of lues) {
        if (paires.has(x)) continue;
        const y = connues.find((z) => !prises.has(z) && possible(x, z) && convient(x, z));
        if (y) { paires.set(x, y); prises.add(y); }
      }
    }
    return paires;
  }

  /** L'import apporte un message : s'il est déjà parti ou si l'artiste a répondu, ce qui était prêt ne part plus. */
  function reprendreReponse(id, nouveaux, dernierLui) {
    const messages = messagesDe(id);
    for (const m of messages) if (m.auteur === '2ksno' && nouveaux.includes(m.id)) suivreEnvoi(parId(id), m);
    const reponse = messages.findLast((m) => m.auteur === 'lui' && nouveaux.includes(m.id) && (!dernierLui || m.date >= dernierLui.date));
    if (!reponse) return;
    perimer(id, reponse.id);
    if (C.dernierDe(messages).auteur !== 'lui') return;
    const { trie_le: trie } = parId(id);
    majArtiste(id, { relances: 0, ...(trie && trie >= reponse.date && { trie_le: D.ajouterMinutes(reponse.date, -1) }) });
  }

  /** Relances d'un artiste importé : celles du tableau, sinon recomptées dans la discussion. */
  function reprendreRelances(id, duTableau) {
    const a = parId(id);
    const messages = messagesDe(id);
    if (!messages.length) return;
    let ids;
    if (C.dernierDe(messages).auteur === 'lui') ids = [];
    else if (duTableau === undefined) ids = C.recompter(a, messages, reglages());
    else ids = duTableau ? [C.dernierDe(messages).id] : [];
    for (const x of ids) mettreAJour('messages', x, { relance: 1 });
    mettreAJour('artistes', id, { relances: ids.length ? duTableau ?? ids.length : 0 });
  }

  // ---------- Divers ----------

  const estVide = () => un('SELECT (SELECT COUNT(*) FROM artistes) + (SELECT COUNT(*) FROM taches) AS n').n === 0;

  /** Copie propre de la base, écrite à côté puis renommée : jamais de copie à moitié faite. */
  function sauvegarder({ destination } = {}) {
    if (vide(destination)) erreur('Choisis où enregistrer la copie.');
    const provisoire = `${destination}.partiel`;
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.rmSync(provisoire, { force: true });
    db.prepare('VACUUM INTO ?').run(provisoire);
    fs.renameSync(provisoire, destination);
    return { destination };
  }

  /** Quelles versions Sno choisit, sur tout ce qu'il a validé. */
  function preferences() {
    const p = { A: 0, B: 0, C: 0 };
    for (const l of tous("SELECT version_choisie AS v, COUNT(*) AS n FROM propositions WHERE version_choisie IS NOT NULL AND valide_le IS NOT NULL GROUP BY v")) p[l.v] = l.n;
    return p;
  }

  const service = {
    jour, todo, avenir, cocher, ajouterTache, modifierTache, supprimerTache,
    artistes, artiste, creerArtiste, modifierArtiste, trier, detrier, accepter, abandonner, reactiver, mettreEnPause,
    ajouterMessage, supprimerMessage, annulerAction, verifierTexte, valider, annulerValidation, refuser, aEnvoyer, envoye,
    prods, enregistrerProd, supprimerProd, deciderInconnu,
    reglages, changerReglages, textes, changerTexte, corrections, supprimerCorrection, epinglerCorrection, preferences,
    regles, etatRegles, reprendreRegles, routines, modifierRoutine, enregistrer, estVide, sauvegarder, importerDonnees,
    voir: (args = {}, options = {}) => texteClaude.voir(service, args, maintenant(), options),
    surChangement: (cb) => { ecouteurs.add(cb); return () => ecouteurs.delete(cb); },
    fermer: () => { requetes.clear(); if (db.isOpen) db.close(); },
  };
  try {
    if (fournies) reprendreRegles({ donnees: fournies, nouvelles: true });
  } catch (e) { service.fermer(); throw e; }
  return service;
}

module.exports = { ouvrir, ErreurMetier };
