'use strict';
/*
 * Les copies de sécurité. Sans Electron, donc testable.
 *  - une par jour dans sauvegardes/, les 14 dernières gardées (celles faites à la main à part, 14 aussi) ;
 *  - une avant chaque import et avant chaque remise d'une sauvegarde : jamais effacées ;
 *  - une par semaine vers le dossier choisi (disque externe), avec les fichiers des artistes.
 * Une sauvegarde n'en remplace jamais une autre. Une base vide ne se copie pas toute seule.
 * Disque débranché : ce n'est pas une erreur, on réessaie plus tard et on le dit.
 */
const fs = require('node:fs');
const path = require('node:path');
const D = require('../core/dates');
const { ErreurMetier } = require('../core/base');
const { ouvrir } = require('../core/service');

const GARDEES = 14;
const JOURS_ENTRE_COPIES = 7;
// « 2ksno-2026-12-21.db » : automatique. Avec l'heure : à la main, ou « avant import », « avant remise ». (2), (3)… si le nom est pris.
const NOM = /^2ksno-(\d{4}-\d{2}-\d{2})(?: (\d{2}h\d{2})(?: avant (import|remise))?(?: \((\d+)\))?)?\.db$/;
const SUITES = ['', '-wal', '-shm']; // les fichiers qui vont avec une base

const existant = (dossier) => { try { return fs.readdirSync(dossier); } catch { return []; } }; // pas encore de dossier
/** Le jour, l'heure et le numéro du nom, pour comparer deux sauvegardes. */
const rang = (nom) => { const [, jour, heure = '', , n = '1'] = NOM.exec(nom); return `${jour} ${heure.padEnd(5)} ${n.padStart(4, '0')}`; };
const parNom = (a, b) => (rang(a.nom) < rang(b.nom) ? 1 : -1);

/** Les sauvegardes d'un dossier, la plus récente d'abord. */
function lister(dossier) {
  return existant(dossier).filter((n) => NOM.test(n)).map((nom) => {
    const { size, mtime } = fs.statSync(path.join(dossier, nom));
    const [, , heure, avant] = NOM.exec(nom);
    return { nom, date: D.maintenant(mtime), taille: size, auto: !heure, avant_import: avant === 'import', avant_remise: avant === 'remise' };
  }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : parNom(a, b)));
}

function nettoyer(dossier) {
  for (const auto of [true, false]) {
    const trop = lister(dossier).filter((s) => s.auto === auto && !s.avant_import && !s.avant_remise).sort(parNom).slice(GARDEES);
    for (const s of trop) fs.rmSync(path.join(dossier, s.nom), { force: true });
  }
}

/** `debut` + `fin`, ou « debut (2) », « debut (3) »… si c'est déjà pris. */
function cheminLibre(debut, fin = '') {
  for (let n = 1; ; n++) {
    const chemin = `${debut}${n > 1 ? ` (${n})` : ''}${fin}`;
    if (!fs.existsSync(chemin)) return chemin;
  }
}
const heureFichier = (m) => m.replace(':', 'h');

/** Range les sauvegardes d'un dossier dans un sous-dossier que rien ne nettoie : une nouvelle base ne les chassera pas. */
function mettreDeCote(dossier, maintenant = D.maintenant()) {
  const anciennes = lister(dossier);
  if (!anciennes.length) return null;
  const cible = cheminLibre(path.join(dossier, `anciennes ${heureFichier(maintenant)}`));
  fs.mkdirSync(cible);
  for (const { nom } of anciennes) fs.renameSync(path.join(dossier, nom), path.join(cible, nom));
  return cible;
}

/** Copie un dossier sans refaire ce qui y est déjà (même taille, pas plus ancien). Ne supprime jamais rien. */
async function copierDossier(source, destination) {
  if (!fs.existsSync(source)) return;
  await fs.promises.cp(source, destination, {
    recursive: true,
    preserveTimestamps: true,
    filter: async (de, vers) => {
      const [a, b] = await Promise.all([fs.promises.stat(de), fs.promises.stat(vers).catch(() => null)]);
      return a.isDirectory() || !b || a.size !== b.size || a.mtimeMs - b.mtimeMs > 2000;
    },
  });
}

function creerSauvegardes({ service, chemins, maintenant = () => D.maintenant(), surErreur = console.error }) {
  let probleme = null; // dernière sauvegarde du jour ratée
  let copie = { etat: null, message: null };
  let copieEnCours = null;

  function ecrire(fichier) {
    service.sauvegarder({ destination: fichier });
    nettoyer(chemins.sauvegardes);
    return lister(chemins.sauvegardes).find((s) => s.nom === path.basename(fichier));
  }

  /** La sauvegarde du jour, une seule fois. Une base vide ne chasse pas les anciennes. */
  function quotidienne() {
    const fichier = path.join(chemins.sauvegardes, `2ksno-${D.jourDe(maintenant())}.db`);
    if (fs.existsSync(fichier)) return null;
    try {
      if (service.estVide()) return null;
      const s = ecrire(fichier);
      probleme = null;
      return s;
    } catch (e) {
      surErreur(e);
      probleme = `La sauvegarde du jour a échoué : ${e.message}`;
      return null;
    }
  }

  const horodatee = (suite) => ecrire(cheminLibre(path.join(chemins.sauvegardes, `2ksno-${heureFichier(maintenant())}${suite}`), '.db'));
  const manuelle = () => horodatee('');
  const avantImport = () => horodatee(' avant import');
  const avantRemise = () => horodatee(' avant remise');

  async function faireCopie(dossier) {
    const m = maintenant();
    if (!fs.existsSync(dossier)) {
      return { etat: 'absent', message: `Le dossier ${dossier} n'est pas là (disque débranché ?). La copie se fera dès qu'il revient.` };
    }
    if (service.estVide()) return { etat: 'vide', message: 'Rien à copier pour le moment : 2KSNO est encore vide.' };
    try {
      const cible = path.join(dossier, '2KSNO-copie');
      const duJour = path.join(cible, `2ksno-${D.jourDe(m)}.db`);
      service.sauvegarder({ destination: fs.existsSync(duJour) ? cheminLibre(path.join(cible, `2ksno-${heureFichier(m)}`), '.db') : duJour });
      nettoyer(cible);
      await copierDossier(chemins.artistes, path.join(cible, 'artistes'));
      service.changerReglages({ copie_derniere: m });
      return { etat: 'ok', message: null };
    } catch (e) {
      surErreur(e);
      return { etat: 'erreur', message: `La copie vers ${dossier} a échoué : ${e.message}. Nouvel essai dans une heure.` };
    }
  }

  /** La copie de la semaine, si elle est due (ou tout de suite avec `force`). */
  function copier({ force = false } = {}) {
    if (copieEnCours) return copieEnCours;
    const { copie_dossier: dossier, copie_derniere: derniere } = service.reglages();
    const due = force || !derniere || D.ecartJours(derniere, maintenant()) >= JOURS_ENTRE_COPIES;
    if (!dossier || !due) return Promise.resolve(copie);
    copieEnCours = faireCopie(dossier).then((r) => { copie = r; return r; }).finally(() => { copieEnCours = null; });
    return copieEnCours;
  }

  /** Choisit le dossier de la copie hebdomadaire et la fait tout de suite. */
  async function choisirCopie(dossier) {
    const relatif = path.relative(chemins.donnees, dossier);
    if (!relatif || (!relatif.startsWith('..') && !path.isAbsolute(relatif))) {
      throw new ErreurMetier('Choisis un dossier ailleurs que dans les données de 2KSNO, par exemple sur un disque externe.');
    }
    service.changerReglages({ copie_dossier: dossier, copie_derniere: null });
    await copieEnCours;
    await copier({ force: true });
    return etat();
  }

  /** Le chemin d'une sauvegarde de la liste. */
  function trouver(nom) {
    if (!lister(chemins.sauvegardes).some((s) => s.nom === nom)) throw new ErreurMetier('Cette sauvegarde n\'est plus là. Choisis-en une autre.');
    return path.join(chemins.sauvegardes, nom);
  }

  /** Ce que l'interface affiche. */
  function etat() {
    const { copie_dossier: dossier, copie_derniere: derniere } = service.reglages();
    return {
      dossier: chemins.sauvegardes,
      liste: lister(chemins.sauvegardes),
      probleme,
      copie: { dossier, derniere, ...(dossier ? copie : { etat: null, message: null }) },
    };
  }

  return { quotidienne, manuelle, avantImport, avantRemise, copier, choisirCopie, trouver, etat };
}

/**
 * Prépare la remise d'une sauvegarde : elle est copiée à côté de la base et ouverte pour de vrai. Rien n'est encore remplacé.
 * Rend { nom, date, artistes, remplacer(), jeter() }. `remplacer` se fait base fermée. L'ancien fichier est gardé à côté et son chemin rendu, sauf avec garder:false (déjà sauvegardé).
 */
function preparerRemise(chemins, fichier) {
  if (path.resolve(fichier) === path.resolve(chemins.base)) throw new ErreurMetier('C\'est déjà le fichier de données que tu utilises. Choisis une sauvegarde.');
  const essai = `${chemins.base}.restauration`;
  const jeter = () => SUITES.forEach((x) => fs.rmSync(essai + x, { force: true }));
  jeter();
  let artistes;
  let date;
  try {
    date = D.maintenant(fs.statSync(fichier).mtime);
    fs.mkdirSync(path.dirname(essai), { recursive: true });
    // Le -wal n'existe que si Sno prend la base d'un autre ordinateur, pas une sauvegarde : ses derniers changements sont dedans.
    for (const x of ['', '-wal']) {
      if (x && !fs.existsSync(fichier + x)) continue;
      fs.copyFileSync(fichier + x, essai + x);
      fs.chmodSync(essai + x, 0o600); // une copie en lecture seule ne s'ouvrirait pas
    }
    const s = ouvrir({ fichier: essai });
    try {
      s.jour(); // une base abîmée peut s'ouvrir et casser à la première lecture
      artistes = s.artistes({ filtre: 'tous' }).length;
      if (s.estVide()) throw new ErreurMetier('Cette sauvegarde est vide : ni artiste, ni tâche. Rien n\'a changé.');
    } finally { s.fermer(); }
  } catch (e) {
    jeter();
    if (/est vide|plus récente/.test(e.message)) throw e;
    throw new ErreurMetier('Cette sauvegarde ne s\'ouvre pas : elle est abîmée, ou ce n\'est pas une sauvegarde de 2KSNO. Choisis-en une autre. Rien n\'a changé.');
  }

  function remplacer({ maintenant = D.maintenant(), garder = true } = {}) {
    const ancien = cheminLibre(`${chemins.base.replace(/\.db$/, '')}-mis-de-cote-${maintenant.replace(/[ :]/g, '-')}`, '.db');
    let misDeCote = null;
    try {
      // Le -wal et le -shm partent avec l'ancienne base : laissés là, ils abîmeraient la nouvelle.
      for (const x of SUITES) {
        if (!fs.existsSync(chemins.base + x)) continue;
        fs.renameSync(chemins.base + x, ancien + x);
        misDeCote = ancien;
      }
      fs.renameSync(essai, chemins.base);
    } catch (e) {
      // On remet tout comme avant.
      for (const x of SUITES) if (fs.existsSync(ancien + x) && !fs.existsSync(chemins.base + x)) fs.renameSync(ancien + x, chemins.base + x);
      jeter();
      throw new ErreurMetier(`Impossible de remplacer le fichier de données (un autre programme l'utilise ?). Rien n'a changé. ${e.message}`);
    }
    if (garder || !misDeCote) return misDeCote;
    try { SUITES.forEach((x) => fs.rmSync(ancien + x, { force: true })); } catch { /* un fichier en trop ne gêne pas */ }
    return null;
  }

  return { nom: path.basename(fichier), date, artistes, remplacer, jeter };
}

/** La sauvegarde la plus récente qui s'ouvre vraiment et qui contient quelque chose, prête à être remise. Null s'il n'y en a pas. */
function derniereBonne(chemins) {
  for (const { nom } of lister(chemins.sauvegardes)) {
    try { return preparerRemise(chemins, path.join(chemins.sauvegardes, nom)); } catch { /* abîmée ou vide : la précédente */ }
  }
  return null;
}

/** Remet cette sauvegarde-là. Le fichier actuel n'est jamais effacé : il est mis de côté. Rend { nom, date, misDeCote }. */
function restaurer(chemins, options) {
  const bonne = derniereBonne(chemins);
  if (!bonne) throw new ErreurMetier('Aucune sauvegarde lisible dans le dossier « sauvegardes ». Rien n\'a changé.');
  return { nom: bonne.nom, date: bonne.date, misDeCote: bonne.remplacer(options) };
}

module.exports = { creerSauvegardes, preparerRemise, derniereBonne, restaurer, mettreDeCote, lister };
