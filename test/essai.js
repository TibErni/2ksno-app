'use strict';
// Le service avec des règles inventées (src/core/regles-essai.json), pour les tests. Les vraies ne sont jamais dans le code public.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Service = require('../src/core/service');
const { reglagesDeDepart, textesDeDepart, lireRegles } = require('../src/core/regles');
const FICHIER = require('../src/core/regles-essai.json');

const REGLES = lireRegles(FICHIER);

/** Efface un dossier d'essai. Windows refuse si un fichier dedans est encore ouvert : on refuse aussi sous Linux, pour le voir ici. */
function vider(dossier) {
  let ouverts = [];
  try { ouverts = fs.readdirSync('/proc/self/fd').map((n) => { try { return fs.readlinkSync(`/proc/self/fd/${n}`); } catch { return ''; } }); } catch { /* pas sous Linux */ }
  const reste = ouverts.filter((f) => f.startsWith(dossier + path.sep) && !f.endsWith(' (deleted)'));
  // Un programme qui vient de sortir garde ses fichiers un instant : on réessaie un peu.
  fs.rmSync(dossier, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  if (reste.length) throw new Error(`encore ouvert, Windows refuserait de l'effacer : ${reste.join(', ')}`);
}

/**
 * Un dossier d'essai, effacé à la fin du test : { dossier, fermer }. Les t.after passent dans l'ordre où ils sont écrits ;
 * ce qui ouvre un fichier du dossier se donne donc à fermer(fn), qui passe avant l'effacement.
 */
function dossierTemp(t) {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-essai-'));
  const aFermer = [];
  t.after(async () => {
    try { for (const fn of aFermer.reverse()) await fn(); } finally { vider(dossier); }
  });
  return { dossier, fermer: (fn) => { aFermer.push(fn); } };
}

module.exports = {
  ...Service, dossierTemp, vider, FICHIER, REGLES, REGLAGES: reglagesDeDepart(REGLES), TEXTES: textesDeDepart(REGLES),
  ouvrir: (options) => Service.ouvrir({ regles: FICHIER, ...options }),
};
