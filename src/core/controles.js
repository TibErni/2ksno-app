'use strict';
/*
 * Le contrôle des vraies données, en LECTURE SEULE : une connexion à part, qui ne peut rien écrire.
 *
 *   controlerDonnees({ fichier, maintenant, complet }) → [{ code, nom, ok, detail? }]
 *     complet:false : la version légère, faite au calme après les écritures (sans relire tout le fichier)
 *
 * Aucun pseudo ni texte ne sort d'ici : un artiste est « artiste-12 », 12 étant son numéro dans la base.
 */
const { DatabaseSync } = require('node:sqlite');
const C = require('./calculs');
const D = require('./dates');
const { ouvrirBase } = require('./base');
const { ETAPES, REGLAGES } = require('./defauts');
const R = require('./regles');

const EN_AVANCE = 75; // minutes tolérées dans le futur, comme dans le service
const DOUBLON_MIN = 20; // en dessous (« yo », « ok »), deux messages pareils sont souvent vrais
const MONTRES = 5;

const DATES = { // colonnes de dates : 'jour', 'heure' (avec l'heure) ou 'deux' (l'un ou l'autre)
  artistes: { du_date: 'jour', date_annoncee: 'jour', reprise_le: 'jour', action_date: 'jour', trie_le: 'heure', action_notee_le: 'heure', cree_le: 'heure', maj_le: 'heure' },
  messages: { date: 'heure' },
  propositions: { cree_le: 'heure', valide_le: 'heure', envoye_le: 'heure' },
  prods: { date: 'jour', payee_le: 'jour' },
  taches: { date: 'jour', fait_le: 'deux' },
  corrections: { date: 'jour' },
  routines_faites: { date: 'jour' },
};
const dateBonne = { jour: D.estDate, heure: D.estDateHeure, deux: (t) => D.estDate(t) || D.estDateHeure(t) };

/** Une base neuve, pour comparer sa structure. */
function structure(db) {
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  return tables.map(({ name }) => `${name}(${db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name).sort().join(',')})`);
}

const lireJson = (t) => { try { return JSON.parse(t); } catch { return undefined; } };
const artiste = (id) => `artiste-${id}`;

const CONTROLES = [
  ['DON-01', 'Le fichier de données est intact', ({ db }) => db.prepare('PRAGMA integrity_check(5)').all().map((l) => Object.values(l)[0]).filter((x) => x !== 'ok')
    .map(() => 'SQLite signale un fichier abîmé : remettre la dernière sauvegarde'), 'complet'],

  ['DON-02', 'Rien ne pointe dans le vide', ({ db }) => db.prepare('PRAGMA foreign_key_check').all().map((l) => `${l.table} ligne ${l.rowid} → ${l.parent}`)],

  ['DON-03', 'La structure de la base est à jour', ({ db }) => {
    const neuve = ouvrirBase(':memory:');
    try {
      const [ici, attendue] = [structure(db), structure(neuve)];
      return attendue.filter((t) => !ici.includes(t)).map((t) => `table ${t.split('(')[0]} différente`);
    } finally { neuve.close(); }
  }],

  ['DON-04', 'Chaque artiste a une étape connue', ({ artistes }) => artistes.filter((a) => !ETAPES.includes(a.etape) || (a.etape_avant && !ETAPES.includes(a.etape_avant))).map((a) => artiste(a.id))],

  ['DON-05', 'Chaque pseudo est valide', ({ artistes }) => artistes.filter((a) => C.normaliserPseudo(a.pseudo) !== a.pseudo).map((a) => artiste(a.id))],

  ['DON-06', 'Toutes les dates existent', ({ tous }) => Object.entries(DATES).flatMap(([table, colonnes]) => tous(`SELECT rowid AS n, ${Object.keys(colonnes).join(',')} FROM ${table}`)
    .flatMap((l) => Object.entries(colonnes).filter(([c, type]) => l[c] !== null && !dateBonne[type](l[c])).map(([c]) => `${table} ligne ${l.n}, ${c}`)))],

  ['DON-07', 'Aucun message vide, dans le futur ou trop ancien', ({ messages, maintenant }) => {
    const limite = D.ajouterMinutes(maintenant, EN_AVANCE);
    const cause = (m) => (!String(m.texte).trim() ? 'vide' : m.date > limite ? 'dans le futur' : m.date < '2010' ? 'trop ancien' : null);
    return messages.filter(cause).map((m) => `${artiste(m.artiste_id)}, message ${m.id} ${cause(m)}`);
  }],

  ['DON-08', 'Les relances sont bien comptées', ({ artistes }) => artistes.filter((a) => !Number.isInteger(a.relances) || a.relances < 0).map((a) => `${artiste(a.id)} : ${Number(a.relances)}`)],

  ['DON-09', 'Chaque message validé peut partir', ({ propositions, artistes }) => {
    const etapes = new Map(artistes.map((a) => [a.id, a.etape]));
    const derniere = new Map(propositions.map((p) => [p.artiste_id, p.id])); // triées par id
    const cause = (p) => (!String(p.texte_final ?? '').trim() ? 'sans texte' : !p.valide_le ? 'sans date de validation'
      : derniere.get(p.artiste_id) !== p.id ? 'caché par une proposition plus récente' : etapes.get(p.artiste_id) === 'Abandonné' ? "l'artiste est abandonné" : null);
    return propositions.filter((p) => p.statut === 'validee' && cause(p)).map((p) => `${artiste(p.artiste_id)}, proposition ${p.id} : ${cause(p)}`);
  }],

  ['DON-10', 'Chaque proposition a ses 3 versions', ({ propositions }) => propositions.filter((p) => {
    if (p.avertissements !== null && !Array.isArray(lireJson(p.avertissements))) return true;
    if (p.versions === null) return p.statut === 'proposee'; // texte dicté : pas de versions
    const v = lireJson(p.versions);
    return !['A', 'B', 'C'].every((x) => typeof v?.[x]?.texte === 'string');
  }).map((p) => `${artiste(p.artiste_id)}, proposition ${p.id}`)],

  ['DON-11', 'Chaque prod payée a un prix', ({ tous }) => tous('SELECT id, artiste_id, prix FROM prods WHERE payee=1 AND (prix IS NULL OR prix<=0)').map((p) => `${artiste(p.artiste_id)}, prod ${p.id}`)],

  ['DON-12', 'Aucun message en double', ({ messages }) => {
    const vus = new Map();
    const doubles = [];
    for (const m of messages) {
      const texte = C.normaliser(m.texte);
      if (texte.length < DOUBLON_MIN || !D.estDateHeure(m.date)) continue;
      const cle = `${m.artiste_id}|${m.auteur}|${texte}`;
      const avant = vus.get(cle);
      vus.set(cle, m);
      if (!avant) continue;
      const limite = avant.colle !== m.colle ? 1440 : 15; // « à recaler » : l'heure peut être loin de la vraie
      if (Math.abs(D.ecartMinutes(avant.date, m.date)) <= limite) doubles.push(`${artiste(m.artiste_id)}, messages ${avant.id} et ${m.id}`);
    }
    return doubles;
  }],

  ['DON-13', 'Chaque pause a une date de reprise', ({ artistes }) => artistes.filter((a) => a.etape === 'Pause' && !a.reprise_le).map((a) => artiste(a.id))],

  ['DON-14', 'Les réglages se lisent', ({ tous }) => tous('SELECT cle, valeur FROM reglages').filter(({ cle, valeur }) => {
    const v = lireJson(valeur);
    const d = REGLAGES[cle];
    return v === undefined || (d !== undefined && d !== null && v !== null && (typeof v !== typeof d || Array.isArray(v) !== Array.isArray(d)));
  }).map(({ cle }) => (Object.hasOwn(REGLAGES, cle) ? cle : 'autre'))],

  ['DON-15', 'La routine se lit', ({ tous }) => tous('SELECT id, jours, alternance FROM routines').filter((r) => {
    const j = lireJson(r.jours);
    return !Array.isArray(j) || j.some((x) => !Number.isInteger(x) || x < 1 || x > 7) || ![null, 0, 1].includes(r.alternance);
  }).map((r) => `routine ${r.id}`)],

  ['DON-16', "Les règles de Sno sont dans l'application", ({ tous }) => {
    const l = tous("SELECT valeur FROM reglages WHERE cle='regles'")[0];
    if (l) return lireJson(l.valeur)?.reglages ? [] : ['illisibles : reprendre le fichier de règles'];
    // Une base d'avant la 1.2 a toujours sa routine ; une base neuve sans règles n'en a pas.
    return tous('SELECT 1 FROM routines LIMIT 1').length ? ['absentes : Paramètres, Mes règles, « Reprendre un fichier de règles »'] : [];
  }],
];

const resumer = (l) => (l.length > MONTRES ? `${l.slice(0, MONTRES).join(' ; ')} ; et ${l.length - MONTRES} de plus` : l.join(' ; '));

function controlerDonnees({ fichier, maintenant = D.maintenant(), complet = true }) {
  let db;
  try {
    db = new DatabaseSync(fichier, { readOnly: true });
    db.exec('PRAGMA busy_timeout=3000');
    const tous = (sql) => db.prepare(sql).all();
    const donnees = {
      db, tous, maintenant,
      artistes: tous('SELECT * FROM artistes ORDER BY id'),
      messages: tous('SELECT id, artiste_id, auteur, texte, date, colle FROM messages ORDER BY artiste_id, date, id'),
      propositions: tous('SELECT * FROM propositions ORDER BY id'),
    };
    return CONTROLES.filter(([, , , besoin]) => complet || besoin !== 'complet').map(([code, nom, chercher]) => {
      let trouves;
      try { trouves = chercher(donnees); } catch (e) { trouves = [`contrôle impossible (${e.code ?? e.name})`]; }
      return { code, nom, ok: !trouves.length, ...(trouves.length && { detail: resumer(trouves) }) };
    });
  } catch (e) {
    // Même pas lisible : SQLite ne met ni texte ni pseudo dans ce message.
    return [{ code: 'DON-01', nom: 'Le fichier de données est intact', ok: false, detail: `illisible (${e.message})` }];
  } finally {
    if (db?.isOpen) db.close();
  }
}

/**
 * Ce qui ne doit jamais apparaître dans un rapport, pour pouvoir l'y chercher et le masquer.
 * → { identites: [[mot, remplaçant]], textes: [textes privés], nombres: { artistes, messages… } }
 */
function lirePrive({ fichier }) {
  const db = new DatabaseSync(fichier, { readOnly: true });
  try {
    const tous = (sql) => db.prepare(sql).all();
    const colonnes = (table, ...noms) => tous(`SELECT ${noms.join(',')} FROM ${table}`).flatMap((l) => Object.values(l));
    const garde = (cle) => lireJson(tous('SELECT cle, valeur FROM reglages').find((x) => x.cle === cle)?.valeur);
    const depart = R.reglagesDeDepart(garde('regles') ?? undefined);
    const reglage = (cle) => { const v = garde(cle); return Array.isArray(v) ? v : depart[cle]; };
    const artistes = tous('SELECT id, pseudo, nom FROM artistes');
    const mots = (nom) => [nom, ...String(nom).split(/\s+/).filter((m) => m.length > 3)];
    const identites = [
      ...artistes.map((a) => [a.pseudo, artiste(a.id)]),
      ...tous('SELECT id, pseudo FROM inconnus').map((i) => [i.pseudo, `inconnu-${i.id}`]),
      ...reglage('comptes_interdits').map((p, i) => [p, `compte-${i + 1}`]),
      ...artistes.filter((a) => a.nom?.length > 2).flatMap((a) => mots(a.nom).map((m) => [m, artiste(a.id)])),
      ...reglage('noms_interdits').map((n) => [n, '[nom]']),
    ];
    const versions = tous('SELECT versions FROM propositions WHERE versions IS NOT NULL').flatMap((p) => Object.values(lireJson(p.versions) ?? {}).flatMap((v) => [v?.texte, v?.vise]));
    const textes = [
      ...colonnes('messages', 'texte'), ...versions, ...colonnes('propositions', 'texte_final', 'remarque', 'raison'),
      ...colonnes('artistes', 'style', 'demande', 'du', 'action', 'particularites', 'prix_donne', 'lien_pack', 'dossier'),
      ...colonnes('prods', 'nom', 'type', 'lien'), ...colonnes('taches', 'titre', 'detail'), ...colonnes('corrections', 'avant', 'apres'), ...colonnes('journal', 'detail'),
    ].filter((x) => typeof x === 'string' && x.trim());
    const nombres = Object.fromEntries(['artistes', 'messages', 'propositions', 'prods', 'taches', 'corrections'].map((x) => [x, tous(`SELECT COUNT(*) AS n FROM ${x}`)[0].n]));
    return { identites, textes, nombres };
  } finally { db.close(); }
}

module.exports = { controlerDonnees, lirePrive };
