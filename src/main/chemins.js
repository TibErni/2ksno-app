'use strict';
// Où vivent les données et les fichiers livrés. Sans Electron : le serveur MCP s'en sert aussi.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** Le dossier de données, volontairement hors de AppData (l'application Claude peut y voir une copie virtuelle). */
const dossierDonnees = () => (process.env.DEUXKSNO_DONNEES ? path.resolve(process.env.DEUXKSNO_DONNEES) : path.join(os.homedir(), '2KSNO-App'));

function chemins(dossier = dossierDonnees()) {
  const dans = (...x) => path.join(dossier, ...x);
  return {
    donnees: dossier,
    base: dans('2ksno.db'),
    pont: dans('pont.json'),
    exe: dans('exe.txt'),
    erreurs: dans('erreurs.txt'),
    console: dans('console.json'),
    regles: dans('regles.json'),
    claude: dans('claude.json'), // choix et dépenses du mois
    cleClaude: dans('cle-claude.json'), // la clé, chiffrée
    maj: dans('maj'),
    sauvegardes: dans('sauvegardes'),
    exports: dans('exports'),
    artistes: dans('artistes'),
    navigateur: dans('navigateur'),
    etat: dans('navigateur', 'etat.json'),
  };
}

/** Écrit à côté puis renomme : un lecteur ne voit jamais un fichier à moitié écrit. */
function ecrireFichier(fichier, contenu) {
  fs.mkdirSync(path.dirname(fichier), { recursive: true });
  const provisoire = `${fichier}.partiel`;
  try {
    fs.writeFileSync(provisoire, contenu, { mode: 0o600 });
    fs.renameSync(provisoire, fichier);
  } catch (e) {
    try { fs.rmSync(provisoire, { force: true }); } catch { /* tant pis, il sera réécrit */ }
    throw e;
  }
}

/** Le contenu d'un fichier JSON, ou null s'il manque ou est illisible. */
function lireJson(fichier) {
  try {
    return JSON.parse(fs.readFileSync(fichier, 'utf8'));
  } catch {
    return null;
  }
}

module.exports = { dossierDonnees, chemins, ecrireFichier, lireJson };
