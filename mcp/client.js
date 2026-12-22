'use strict';
/*
 * Parle au pont de l'application. Relit pont.json à chaque appel : l'application peut se fermer et se rouvrir.
 * Fermée sous Windows : on la lance et on attend. On ne rejoue une demande que si elle n'est sûrement pas partie.
 * La connexion reste ouverte entre deux demandes. Si elle a été fermée juste à ce moment-là, la demande repart une fois avec
 * le même numéro : l'application ne la fait pas deux fois.
 *
 *   const appeler = creerClient();  await appeler(outil, args) → texte
 *   await appeler.accueil() → { outils, consignes, liste }, ou null si l'application est fermée (elle n'est jamais lancée pour ça)
 *   appeler.liste → le numéro de la liste d'outils de l'application, vu à la dernière réponse
 */
const fs = require('node:fs');
const crypto = require('node:crypto');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chemins, lireJson } = require('../src/main/chemins');

const FERMEE = Symbol('fermée');
const gardees = new http.Agent({ keepAlive: true, maxSockets: 4 });
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

function vivant(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM'; // il existe, mais on n'a pas le droit d'y toucher
  }
}

/** Une demande. Rend FERMEE si l'application n'a rien pu recevoir, sinon sa réponse. */
function demander({ port, jeton }, corps, delai, agent = gardees) {
  return new Promise((resoudre, rejeter) => {
    const doute = () => rejeter(new Error("2KSNO n'a pas répondu jusqu'au bout. Vérifie avec voir ce qui a été enregistré avant de recommencer."));
    let connecte = false;
    let repond = false;
    const requete = http.request({
      host: '127.0.0.1', port, path: '/rpc', method: 'POST', agent, timeout: delai,
      headers: { Authorization: `Bearer ${jeton}`, 'Content-Type': 'application/json', 'Content-Length': corps.length },
    }, (reponse) => {
      repond = true;
      const morceaux = [];
      reponse.on('data', (m) => morceaux.push(m));
      reponse.on('error', doute);
      reponse.on('end', () => {
        let r = null;
        try { r = JSON.parse(Buffer.concat(morceaux).toString('utf8')); } catch { /* pas notre application */ }
        const bonne = r?.ok === true ? typeof r.texte === 'string' : r?.ok === false && typeof r.erreur === 'string';
        // Un autre programme a repris le port, ou le jeton n'est plus le bon : notre demande n'a pas été traitée.
        resoudre(bonne && ![401, 403, 503].includes(reponse.statusCode) ? r : FERMEE);
      });
    });
    requete.on('socket', (s) => { if (s.connecting) s.once('connect', () => { connecte = true; }); else connecte = true; });
    requete.on('timeout', () => requete.destroy(new Error('trop long')));
    requete.on('error', (e) => {
      if (!connecte) resoudre(FERMEE);
      else if (requete.reusedSocket && !repond && ['ECONNRESET', 'EPIPE'].includes(e.code)) demander({ port, jeton }, corps, delai, false).then((r) => (r === FERMEE ? doute() : resoudre(r)), rejeter);
      else doute();
    });
    requete.end(corps);
  });
}

/** Le chemin de l'application installée, vérifié avant de le lancer. */
function lireExe(fichier) {
  try {
    const exe = fs.readFileSync(fichier, 'utf8').trim();
    return /^[a-z]:\\[^"\n]*\\2KSNO\.exe$/i.test(exe) && fs.existsSync(exe) ? exe : null;
  } catch {
    return null;
  }
}

/** Par l'explorateur : l'application ne dépend alors ni de Claude ni de son bac à sable. */
function lancerWindows(exe) {
  const explorateur = path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe');
  const { ELECTRON_RUN_AS_NODE, ...env } = process.env; // sinon l'application se prendrait pour Node
  const p = spawn(explorateur, [exe], { detached: true, stdio: 'ignore', env });
  p.on('error', () => {});
  p.unref();
}

/** Les options ne servent qu'aux tests. */
function creerClient({ dossier, plateforme = process.platform, trouverExe = lireExe, lancer = lancerWindows, delaiOuverture = 20000, delaiReponse = 20000 } = {}) {
  const fichiers = chemins(dossier);
  let ouverture = null;

  async function essayer(corps, delai = delaiReponse) {
    const info = lireJson(fichiers.pont);
    if (!Number.isInteger(info?.port) || info.port < 1 || info.port > 65535 || typeof info.jeton !== 'string' || !vivant(info.pid)) return FERMEE;
    return demander(info, corps, delai);
  }

  /** Lance l'application, une seule fois même si plusieurs demandes arrivent ensemble. */
  function ouvrir() {
    if (plateforme !== 'win32') throw new Error("L'application 2KSNO est fermée. Demande à Sno de l'ouvrir, puis recommence. Rien n'a été lu ni enregistré.");
    const exe = trouverExe(fichiers.exe);
    if (!exe) throw new Error("L'application 2KSNO est fermée et je ne la trouve pas. Demande à Sno de l'ouvrir une fois, puis recommence. Rien n'a été lu ni enregistré.");
    ouverture ??= { fin: Date.now() + delaiOuverture };
    if (!ouverture.lancee) { ouverture.lancee = true; lancer(exe); }
    return ouverture;
  }

  async function appeler(outil, args = {}) {
    const corps = Buffer.from(JSON.stringify({ outil, args, v: 2, id: crypto.randomUUID() }));
    let r = await essayer(corps);
    if (r === FERMEE) {
      const o = ouvrir();
      while (r === FERMEE && Date.now() < o.fin) {
        await pause(300);
        r = await essayer(corps);
      }
      if (ouverture === o) ouverture = null;
      if (r === FERMEE) throw new Error(`J'ai lancé 2KSNO mais elle ne répond pas après ${Math.round(delaiOuverture / 1000)} secondes. Demande à Sno de regarder si elle affiche un message, puis recommence. Rien n'a été lu ni enregistré.`);
    }
    if (typeof r.liste === 'string') appeler.liste = r.liste;
    if (!r.ok) throw new Error(r.erreur);
    return r.texte;
  }

  appeler.liste = null;
  appeler.accueil = async () => {
    try {
      const r = await essayer(Buffer.from(JSON.stringify({ outil: 'accueil', v: 2 })), 1500);
      const x = r === FERMEE || !r.ok ? null : JSON.parse(r.texte);
      return Array.isArray(x?.outils) && x.outils.length && typeof x.consignes === 'string' ? x : null; // sinon : une application plus ancienne
    } catch { return null; }
  };
  return appeler;
}

module.exports = { creerClient, lireExe };
