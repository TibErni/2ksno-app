'use strict';
/*
 * Les mises à jour à distance. Sans Electron, donc testable.
 *
 *   creerMaj({ version, depot, chemins, adresse?, lancer(fichier, args), avantInstaller(), quitter(), surEtat(etat), surErreur(e) })
 *     → { demarrer(), etat(), chercher(), installer({ saisie? }), fermer() }
 *
 * L'application lit version.json sur la dernière publication GitHub du dépôt, télécharge l'installateur en arrière-plan
 * dans <donnees>/maj/, vérifie sa taille et son empreinte, et attend un clic. Rien ne s'installe tout seul.
 * Rien de personnel ne part : deux fichiers publics sont lus, c'est tout.
 * `adresse` : un faux serveur, pour les essais seulement. L'application installée ne la lit jamais (voir main.js).
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const D = require('../core/dates');
const { ErreurMetier } = require('../core/base');
const { ecrireFichier, lireJson } = require('./chemins');

const PREMIERE = 30 * 1000;
const ENSUITE = 6 * 3600 * 1000;
const SILENCE = 60 * 1000; // plus rien ne vient : la connexion est morte
const DERNIER_REGARD = 5 * 1000; // avant d'installer : le temps de voir si la version a été retirée
const REDIRECTIONS = 5;
const INFO_MAX = 64 * 1024;
const TAILLE_MAX = 300 * 1024 * 1024;
const MARGE = 100 * 1024 * 1024; // de la place en plus, pour l'installation

const deGithub = (hote) => hote === 'github.com' || hote.endsWith('.githubusercontent.com');
/** 1.10.0 > 1.9.3 */
function comparer(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}
const estVersion = (v) => typeof v === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v);

/** Vérifie version.json : il vient d'Internet, on n'en croit rien. */
function lireInfo(brut) {
  const { version, fichier, taille, sha256, notes = [] } = brut ?? {};
  const bon = estVersion(version) && typeof fichier === 'string' && /^[A-Za-z0-9][\w-]{0,80}\.exe$/.test(fichier)
    && Number.isInteger(taille) && taille > 0 && taille <= TAILLE_MAX && typeof sha256 === 'string' && /^[0-9a-f]{64}$/i.test(sha256);
  if (!bon) throw new Error('version.json illisible');
  const textes = Array.isArray(notes) ? notes.filter((n) => typeof n === 'string' && n.trim()).slice(0, 12).map((n) => n.trim().slice(0, 300)) : [];
  return { version, fichier, taille, sha256: sha256.toLowerCase(), notes: textes };
}

async function empreinte(fichier) {
  const h = crypto.createHash('sha256');
  for await (const morceau of fs.createReadStream(fichier)) h.update(morceau);
  return h.digest('hex');
}

/** Une phrase pour Sno. Le détail part dans la console de contrôle. */
function expliquer(e) {
  if (e instanceof ErreurMetier) return e.message;
  if (e.code === 'ENOSPC' || e.place) return 'Plus assez de place sur cet ordinateur pour la mise à jour. Libère un peu de place.';
  if (e.empreinte) return 'Le fichier reçu est abîmé. Il a été jeté, 2KSNO recommencera.';
  if (['EACCES', 'EPERM', 'EROFS', 'EEXIST', 'ENOENT', 'ENOTDIR', 'EBUSY'].includes(e.code)) return 'La mise à jour n\'a pas pu être rangée sur cet ordinateur. 2KSNO réessaiera.';
  if (e.statut || e.redirection || /illisible/.test(e.message)) return 'Les mises à jour ne répondent pas bien pour le moment. 2KSNO réessaiera.';
  return 'Pas de connexion pour chercher les mises à jour. 2KSNO réessaiera.';
}

function creerMaj({ version, depot = '', chemins, adresse = null, lancer, avantInstaller = () => {}, quitter = () => {}, surEtat = () => {}, surErreur = console.error, delais = {} }) {
  const essai = adresse ? new URL(adresse) : null;
  const branchee = Boolean(essai) || /^[\w.-]+\/[\w.-]+$/.test(depot);
  const base = essai ? essai.href.replace(/\/?$/, '/') : `https://github.com/${depot}/releases/`;
  const { premiere = PREMIERE, ensuite = ENSUITE, silence = SILENCE, regard = DERNIER_REGARD } = delais;
  const suivi = path.join(chemins.maj, 'suivi.json'); // { version : la dernière ouverte, prete : version.json reçu, tentee }

  let etat = { version, phase: branchee ? 'a_jour' : 'debranchee' };
  let prete = null;
  let enCours = null;
  let installation = false;
  let regardee = false; // version.json lu au moins une fois depuis l'ouverture
  let minuteur = null;
  const arret = new AbortController();

  function changer(neuf) {
    etat = { version, ...(etat.derniere && { derniere: etat.derniere }), ...(etat.faite && { faite: etat.faite }), ...neuf };
    surEtat(etat);
  }
  const cheminDe = (info) => path.join(chemins.maj, `2KSNO-${info.version}-${info.sha256.slice(0, 12)}.exe`);
  const garder = (ajout) => ecrireFichier(suivi, JSON.stringify({ ...lireJson(suivi), version, ...ajout }));

  // ---------- Réseau ----------

  /** Suit les redirections une par une : https, et seulement chez GitHub. */
  async function demander(url, { headers = {}, signal } = {}) {
    let u = new URL(url);
    for (let n = 0; n <= REDIRECTIONS; n++) {
      const permis = essai ? u.origin === essai.origin : u.protocol === 'https:' && !u.port && !u.username && deGithub(u.hostname);
      if (!permis) throw Object.assign(new Error(`redirection refusée vers ${u.hostname}`), { redirection: true });
      const r = await fetch(u, { redirect: 'manual', signal, credentials: 'omit', cache: 'no-store', headers: { 'User-Agent': '2KSNO', Accept: '*/*', 'Accept-Encoding': 'identity', ...headers } });
      if (![301, 302, 303, 307, 308].includes(r.status)) {
        if (r.ok) return r;
        await r.body?.cancel();
        throw Object.assign(new Error(`réponse ${r.status}`), { statut: r.status });
      }
      await r.body?.cancel();
      u = new URL(r.headers.get('location') ?? '', u);
    }
    throw Object.assign(new Error('trop de redirections'), { redirection: true });
  }

  /** Lit la réponse morceau par morceau ; coupe si plus rien ne vient. */
  async function lire(url, options, recevoir) {
    const controle = new AbortController();
    const couper = () => controle.abort(new Error('plus rien ne vient'));
    arret.signal.addEventListener('abort', couper, { once: true });
    let garde = setTimeout(couper, silence);
    try {
      const r = await demander(url, { ...options, signal: controle.signal });
      const sortie = await recevoir(r, async function* morceaux() {
        for await (const m of r.body) {
          clearTimeout(garde);
          garde = setTimeout(couper, silence);
          yield m;
        }
      });
      return sortie;
    } finally {
      clearTimeout(garde);
      arret.signal.removeEventListener('abort', couper);
      controle.abort(); // ce qui n'a pas été lu ne se télécharge pas pour rien
    }
  }

  const lireVersion = () => lire(`${base}latest/download/version.json`, {}, async (_r, morceaux) => {
    const tout = [];
    let n = 0;
    for await (const m of morceaux()) {
      n += m.length;
      if (n > INFO_MAX) throw new Error('version.json illisible : trop gros');
      tout.push(m);
    }
    let brut;
    try { brut = JSON.parse(Buffer.concat(tout).toString('utf8')); } catch { throw new Error('version.json illisible'); }
    return lireInfo(brut);
  });

  // ---------- Téléchargement ----------

  async function bonFichier(info, fichier = cheminDe(info)) {
    try { return fs.statSync(fichier).size === info.taille && await empreinte(fichier) === info.sha256; } catch { return false; }
  }

  /** Ne garde que ce qui sert encore. Un installateur qui finit de tourner sera retiré la fois d'après. */
  function nettoyer(...garderNoms) {
    let noms = [];
    try { noms = fs.readdirSync(chemins.maj); } catch { return; }
    for (const nom of noms) {
      if (nom === path.basename(suivi) || garderNoms.includes(nom)) continue;
      try { fs.rmSync(path.join(chemins.maj, nom), { recursive: true, force: true }); } catch { /* encore utilisé */ }
    }
  }

  async function telecharger(info) {
    const fin = cheminDe(info);
    const partiel = `${fin}.partiel`;
    fs.mkdirSync(chemins.maj, { recursive: true });
    nettoyer(path.basename(partiel), prete ? path.basename(cheminDe(prete)) : ''); // la version déjà prête sert encore si celle-ci échoue
    let deja = 0;
    try { deja = fs.statSync(partiel).size; } catch { /* rien de commencé */ }
    if (deja > info.taille) { fs.rmSync(partiel); deja = 0; }
    const { bavail, bsize } = fs.statfsSync(chemins.maj);
    if (bavail * bsize < info.taille - deja + MARGE) throw Object.assign(new Error('disque plein'), { place: true });

    const avancer = (n) => {
      if (prete) return; // une version est déjà prête : la suivante arrive sans déranger
      const avancement = Math.min(1, Math.floor((n / info.taille) * 100) / 100);
      if (etat.phase !== 'telechargement' || etat.avancement !== avancement) changer({ phase: 'telechargement', nouvelle: info.version, avancement });
    };
    avancer(deja);
    if (deja < info.taille) {
      // L'adresse de cette version-là, pas « la dernière » : une publication faite entre-temps ne mélange rien.
      await lire(`${base}download/v${info.version}/${info.fichier}`, { headers: deja ? { Range: `bytes=${deja}-` } : {} }, async (r, morceaux) => {
        const suite = r.status === 206 && r.headers.get('content-range')?.startsWith(`bytes ${deja}-`);
        if (!suite) deja = 0; // le serveur renvoie tout : on recommence proprement
        const f = await fs.promises.open(partiel, suite ? 'a' : 'w', 0o600);
        try {
          for await (const m of morceaux()) {
            if (deja + m.length > info.taille) throw Object.assign(new Error('fichier trop gros'), { empreinte: true });
            for (let ecrit = 0; ecrit < m.length;) ecrit += (await f.write(m, ecrit)).bytesWritten;
            deja += m.length;
            avancer(deja);
          }
          await f.sync();
        } catch (e) {
          if (e.empreinte) { await f.close(); fs.rmSync(partiel, { force: true }); }
          throw e;
        } finally { await f.close().catch(() => {}); }
      });
    }
    if (deja < info.taille) throw new Error('téléchargement coupé'); // le début est gardé, on reprendra
    if (!await bonFichier(info, partiel)) {
      fs.rmSync(partiel, { force: true });
      throw Object.assign(new Error('mauvaise empreinte'), { empreinte: true });
    }
    fs.renameSync(partiel, fin);
  }

  function annoncerPrete(info, erreur) {
    prete = info;
    changer({ phase: 'prete', nouvelle: info.version, notes: info.notes, ...(erreur && { erreur }) });
  }

  // ---------- Chercher ----------

  async function passer() {
    if (!prete) changer({ phase: 'recherche' });
    try {
      const info = await lireVersion();
      regardee = true;
      etat = { ...etat, derniere: D.maintenant() };
      if (installation) return; // trop tard, elle s'installe
      if (prete && comparer(info.version, prete.version) < 0) { // celle qui attendait a été retirée : elle avait un problème
        prete = null;
        garder({ prete: null, tentee: null });
      }
      if (comparer(info.version, version) <= 0) { // jamais de retour en arrière
        nettoyer();
        changer({ phase: 'a_jour' });
        return;
      }
      if (prete?.version === info.version && prete.sha256 === info.sha256) { changer({ phase: 'prete', nouvelle: prete.version, notes: prete.notes }); return; }
      if (!await bonFichier(info)) await telecharger(info);
      if (installation) return; // l'autre est en train de s'installer
      garder({ prete: info, tentee: null });
      nettoyer(path.basename(cheminDe(info)));
      annoncerPrete(info);
    } catch (e) {
      if (arret.signal.aborted) return;
      const reseau = !e.code && !e.statut && !e.empreinte && !e.place && !e.redirection && !/illisible/.test(e.message);
      if (!reseau) surErreur(e); // hors ligne n'est pas un bug
      if (prete) changer({ phase: 'prete', nouvelle: prete.version, notes: prete.notes });
      else changer({ phase: 'erreur', erreur: expliquer(e) });
    }
  }
  /** Une seule recherche à la fois. Rend l'état une fois finie. */
  async function chercher() {
    if (!branchee || installation) return etat;
    enCours ??= passer().finally(() => { enCours = null; });
    await enCours;
    return etat;
  }

  // ---------- Installer ----------

  /** Vrai si la version prête a été retirée de GitHub. Hors ligne ou trop lent : on ne sait pas, donc non. */
  async function retiree(info) {
    if (regardee) return false;
    let garde;
    const trop = new Promise((fin) => { garde = setTimeout(fin, regard, null); });
    try {
      const derniere = await Promise.race([lireVersion().catch(() => null), trop]);
      return Boolean(derniere) && comparer(derniere.version, info.version) < 0;
    } finally { clearTimeout(garde); }
  }

  /** Sur un clic. Si quelque chose cloche, rien ne se ferme et l'application reste utilisable. */
  async function installer({ saisie = false } = {}) {
    if (saisie) throw new ErreurMetier('Finis d\'abord le texte que tu écris (valide-le ou efface-le). Ensuite, redémarre.');
    if (!prete) throw new ErreurMetier('Aucune mise à jour n\'est prête.');
    if (installation) throw new ErreurMetier('La mise à jour est déjà en train de s\'installer.');
    installation = true;
    const info = prete;
    try {
      const fichier = cheminDe(info);
      if (await retiree(info)) {
        setImmediate(() => { chercher().catch(surErreur); }); // elle sera oubliée proprement
        throw new ErreurMetier('Cette mise à jour a été retirée. 2KSNO reste comme avant.');
      }
      try { await avantInstaller(); } catch (e) {
        surErreur(e);
        throw new ErreurMetier('Tes données n\'ont pas pu être sauvegardées, donc rien n\'a été installé. Réessaie.');
      }
      if (!await bonFichier(info, fichier)) { // vérifié juste avant de lancer
        try { fs.rmSync(fichier, { force: true }); } catch { /* verrouillé : il sera refait à côté */ }
        prete = null;
        changer({ phase: 'erreur', erreur: 'Le fichier de mise à jour a disparu ou a changé. 2KSNO le reprend.' });
        setImmediate(() => { chercher().catch(surErreur); });
        throw new ErreurMetier('Le fichier de mise à jour a disparu ou a changé. 2KSNO le reprend, réessaie dans quelques minutes.');
      }
      try {
        garder({ tentee: info.version });
        await lancer(fichier, ['/S', '/RELANCE']);
      } catch (e) {
        surErreur(e);
        throw new ErreurMetier('La mise à jour n\'a pas pu démarrer (un antivirus la bloque peut-être). 2KSNO continue comme avant.');
      }
    } catch (e) {
      installation = false;
      throw e;
    }
    quitter();
    return { ok: true };
  }

  // ---------- Au démarrage ----------

  async function demarrer() {
    const garde = lireJson(suivi) ?? {};
    let info = null;
    try { info = garde.prete ? lireInfo(garde.prete) : null; } catch { /* abîmé : on refera */ }
    if (estVersion(garde.version) && comparer(version, garde.version) > 0) {
      etat = { ...etat, faite: { version, notes: info?.version === version ? info.notes : [] } };
    }
    if (info && branchee && comparer(info.version, version) > 0 && await bonFichier(info)) {
      annoncerPrete(info, garde.tentee === info.version ? 'La dernière fois, elle n\'a pas pu s\'installer. Tu peux réessayer.' : null);
    } else {
      info = null;
      surEtat(etat);
    }
    try { if (branchee || garde.version !== version) garder({ prete: info, tentee: null }); } catch (e) { surErreur(e); }
    if (!branchee || arret.signal.aborted) return;
    const boucle = (delai) => { minuteur = setTimeout(async () => { await chercher(); if (!arret.signal.aborted) boucle(ensuite); }, delai); };
    boucle(premiere);
  }

  function fermer() {
    clearTimeout(minuteur);
    arret.abort();
  }

  return { demarrer, etat: () => etat, chercher, installer, fermer };
}

module.exports = { creerMaj, comparer, lireInfo };
