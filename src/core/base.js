'use strict';
// Ouverture et création de la base SQLite. Seul src/core y touche.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

/** Erreur à montrer telle quelle à Sno : en français, avec quoi faire. */
class ErreurMetier extends Error {
  constructor(message) {
    super(message);
    this.name = 'ErreurMetier';
  }
}

// Une entrée par version de la base. On n'en modifie jamais une ancienne : on en ajoute.
const MIGRATIONS = [
  (db) => {
    db.exec(`
      CREATE TABLE artistes (
        id INTEGER PRIMARY KEY, pseudo TEXT NOT NULL UNIQUE, nom TEXT, style TEXT, auditeurs INTEGER,
        etape TEXT NOT NULL, etape_avant TEXT, invitation INTEGER, demande TEXT, du TEXT, du_date TEXT,
        date_annoncee TEXT, reprise_le TEXT, action TEXT, action_date TEXT, relances INTEGER NOT NULL DEFAULT 0,
        prix_donne, particularites TEXT, femme INTEGER NOT NULL DEFAULT 0, lien_pack TEXT, dossier TEXT,
        trie_le TEXT, cree_le TEXT NOT NULL, maj_le TEXT NOT NULL);
      CREATE TABLE messages (
        id INTEGER PRIMARY KEY, artiste_id INTEGER NOT NULL REFERENCES artistes(id),
        auteur TEXT NOT NULL CHECK (auteur IN ('lui','2ksno')), texte TEXT NOT NULL, date TEXT NOT NULL,
        colle INTEGER NOT NULL DEFAULT 0, relance INTEGER NOT NULL DEFAULT 0, cree_le TEXT NOT NULL);
      CREATE INDEX messages_ordre ON messages(artiste_id, date, id);
      CREATE TABLE propositions (
        id INTEGER PRIMARY KEY, artiste_id INTEGER NOT NULL REFERENCES artistes(id),
        statut TEXT NOT NULL CHECK (statut IN ('proposee','validee','envoyee','refusee','perimee')),
        remarque TEXT, preferee TEXT, raison TEXT, versions TEXT, version_choisie TEXT, texte_final TEXT,
        avertissements TEXT, cree_le TEXT NOT NULL, valide_le TEXT, envoye_le TEXT);
      CREATE INDEX propositions_artiste ON propositions(artiste_id, id);
      CREATE TABLE prods (
        id INTEGER PRIMARY KEY, artiste_id INTEGER NOT NULL REFERENCES artistes(id), nom TEXT NOT NULL, date TEXT,
        type TEXT, validee INTEGER NOT NULL DEFAULT 0, prix REAL, payee INTEGER NOT NULL DEFAULT 0, payee_le TEXT, lien TEXT);
      CREATE TABLE taches (
        id INTEGER PRIMARY KEY, titre TEXT NOT NULL, detail TEXT, date TEXT, pseudo TEXT, fait_le TEXT, cree_le TEXT NOT NULL);
      CREATE TABLE routines (
        id INTEGER PRIMARY KEY, cle TEXT NOT NULL UNIQUE, moment TEXT, ordre INTEGER NOT NULL, titre TEXT NOT NULL,
        detail TEXT, jours TEXT NOT NULL, alternance INTEGER, actif INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE routines_faites (
        routine_id INTEGER NOT NULL REFERENCES routines(id), date TEXT NOT NULL, UNIQUE(routine_id, date));
      CREATE TABLE inconnus (
        id INTEGER PRIMARY KEY, pseudo TEXT NOT NULL UNIQUE, vu_le TEXT NOT NULL,
        statut TEXT NOT NULL CHECK (statut IN ('a_decider','ajoute','ignore')));
      CREATE TABLE corrections (
        id INTEGER PRIMARY KEY, avant TEXT NOT NULL, apres TEXT NOT NULL, date TEXT NOT NULL, epingle INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE journal (id INTEGER PRIMARY KEY, date TEXT NOT NULL, pseudo TEXT, action TEXT NOT NULL, detail TEXT);
      CREATE INDEX journal_pseudo ON journal(pseudo, id);
      CREATE TABLE reglages (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL);
    `);
  },
  (db) => {
    db.exec(`
      ALTER TABLE artistes ADD COLUMN action_notee_le TEXT;
      ALTER TABLE propositions ADD COLUMN perimee_par INTEGER;
    `);
  },
  (db) => {
    db.exec(`
      ALTER TABLE messages ADD COLUMN effets TEXT;
      ALTER TABLE propositions ADD COLUMN correction_id INTEGER;
    `);
  },
];

/** Le plus grand nombre accepté. Au-delà de 2^53, SQLite le garde mais il ne se relit plus : toute l'application casse. */
const NOMBRE_MAX = 1_000_000_000;
/** La 1.0.0 laissait passer un nombre illisible : il est ramené au maximum pour que la base se rouvre. */
function ramenerNombres(db) {
  for (const [table, colonne] of [['artistes', 'auditeurs'], ['artistes', 'relances'], ['routines', 'ordre']]) {
    if (db.prepare(`SELECT 1 FROM ${table} WHERE ${colonne}>${NOMBRE_MAX}`).get()) {
      db.exec(`UPDATE ${table} SET ${colonne}=${NOMBRE_MAX} WHERE ${colonne}>${NOMBRE_MAX}`);
    }
  }
}

function ouvrirBase(fichier) {
  if (fichier !== ':memory:') fs.mkdirSync(path.dirname(fichier), { recursive: true });
  const db = new DatabaseSync(fichier);
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (version > MIGRATIONS.length) {
      throw new ErreurMetier("Ces données viennent d'une version plus récente de 2KSNO. Mets l'application à jour.");
    }
    for (let v = version; v < MIGRATIONS.length; v++) {
      db.exec('BEGIN IMMEDIATE');
      try {
        MIGRATIONS[v](db);
        db.exec(`PRAGMA user_version=${v + 1}; COMMIT`);
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    }
    ramenerNombres(db);
    return db;
  } catch (e) {
    db.close();
    if (/not a database|malformed/i.test(e.message)) {
      throw new ErreurMetier(`Le fichier de données est abîmé (${fichier}). Reprends la dernière copie du dossier « sauvegardes ».`);
    }
    throw e;
  }
}

module.exports = { ouvrirBase, ErreurMetier, NOMBRE_MAX };
