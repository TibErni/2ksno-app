'use strict';
/*
 * Le pont : la petite porte locale par laquelle le serveur MCP (donc Claude) parle à l'application.
 * Il n'écoute que sur 127.0.0.1, exige le jeton du jour et n'admet que les 5 outils ci-dessous.
 *
 *   const pont = await creerPont({ service, dossier, exe, version, surAppel, surDemande, surErreur })
 *   → { port, fermer(), dernierAppel() }        // fermer() est immédiat et supprime pont.json
 *   surDemande({ outil, ms, etat:'ok'|'refus'|'bug' }) après chaque demande ; surErreur(e, { outil, args }) si 2KSNO a planté
 *   redige() : vrai si l'application écrit elle-même les réponses ; Claude n'a alors qu'à ranger
 *
 * POST /rpc { outil, args } → { ok:true, texte } ou { ok:false, erreur }
 * L'extension d'aujourd'hui ajoute { v: 2, id } : réponses plus courtes, et `liste` (le numéro de la liste des outils).
 * Une demande renvoyée avec le même `id` (connexion perdue) rend la même réponse sans être refaite.
 * { outil: 'accueil' } → texte = { outils, consignes, liste } : ce que l'extension montre à Claude. L'extension 1.1 n'envoie
 * ni v ni id : elle reçoit ce qu'elle recevait, avec seulement PAS_REDIGER en plus si l'application rédige.
 */
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const D = require('../core/dates');
const { ErreurMetier } = require('../core/base');
const { uneLigne, normaliserPseudo } = require('../core/calculs');
const { PAS_REDIGER, RAPPEL } = require('../core/texte');
const { OUTILS: LISTE, INSTRUCTIONS } = require('../core/outils');
const { chemins, ecrireFichier, lireJson } = require('./chemins');

const CORPS_MAX = 2 * 1024 * 1024;
const CONNEXION_GARDEE = 60000; // entre deux demandes
const REPONSES_GARDEES = 50;
const FICHES_MAX = 8;

const NUMERO = crypto.createHash('sha256').update(JSON.stringify([LISTE, INSTRUCTIONS])).digest('hex').slice(0, 8);
const ACCUEIL = JSON.stringify({ outils: LISTE, consignes: INSTRUCTIONS, liste: NUMERO });

const lignes = (...l) => l.flat().filter(Boolean).join('\n');
const alertes = (l) => l.map((x) => `Attention, ${x}`);

/** Refuse tout argument inconnu, en le nommant. */
function seulement(args, cles) {
  const intrus = Object.keys(args).find((k) => !cles.includes(k));
  if (intrus) throw new ErreurMetier(`Champ inconnu « ${intrus} ». Possible : ${cles.join(', ')}.`);
  return args;
}

/** Sno dit non : la proposition s'efface, et une validation en attente est annulée. */
function refuser(service, pseudo) {
  const { proposition } = service.artiste({ pseudo });
  if (proposition?.statut === 'validee') service.annulerValidation({ pseudo });
  if (proposition?.statut !== 'validee' || proposition.versions) service.refuser({ pseudo });
  return 'Proposition effacée, rien ne part.';
}

/** Fait la même chose pour chaque élément. Un refus n'arrête pas les autres : chacun a sa réponse. */
function chacun(liste, fn) {
  if (!Array.isArray(liste) || !liste.length) throw new ErreurMetier('« lot » doit être une liste.');
  const rendus = liste.map((x) => {
    try {
      if (!x || typeof x !== 'object') throw new ErreurMetier('Il faut un objet.');
      return { texte: fn(x) };
    } catch (e) {
      if (!(e instanceof ErreurMetier)) throw e;
      return { refus: e.message };
    }
  });
  if (rendus.every((r) => r.refus)) throw new ErreurMetier(rendus.map((r) => r.refus).join('\n'));
  return rendus.map((r) => r.texte ?? `REFUSÉ : ${r.refus}`).join('\n\n');
}

function validerUn(service, args, { mince, court = false }) {
  const { pseudo, version, texte, id } = seulement(args, ['pseudo', 'version', 'texte', 'id']);
  if (String(version ?? '').trim().toLowerCase() === 'non') {
    if (texte) throw new ErreurMetier('« non » efface la proposition : pas de texte avec.');
    return refuser(service, pseudo);
  }
  const r = service.valider({ pseudo, version, texte, id });
  // Il vient de donner ce texte : le lui redire ne sert que s'il a changé en route.
  if (mince && texte && r.texte === texte) return lignes(`Validé. À envoyer à @${r.pseudo} : ton texte, mot pour mot.`, alertes(r.avertissements));
  if (court) return lignes(`@${r.pseudo}`, '---', r.texte, '---', alertes(r.avertissements));
  return lignes(`Validé. À envoyer à @${r.pseudo}, texte exact entre les lignes ---`, '---', r.texte, '---',
    version && !texte && !id && "Ne l'envoie que si c'est exactement le texte montré à Sno.", alertes(r.avertissements));
}

/** Après un relevé : de quoi rédiger tout de suite, sans redonner les messages que Claude vient d'envoyer. */
function suite(service, args, avant) {
  if (service.etatRegles().etat === 'manquantes') return null; // sans les règles de Sno, on ne rédige rien
  const aRediger = [...avant].map(([pseudo, connus]) => ({ a: service.artiste({ pseudo }), connus }))
    .filter(({ a, connus }) => a.raisons.some((r) => r.type === 'repondre') && !['proposee', 'validee'].includes(a.proposition?.statut) && a.messages.some((m) => !connus.has(m.id)));
  if (!aRediger.length) return null;
  return lignes(
    '\nÀ rédiger. Leur fiche et ce qui précède les messages que tu viens de ranger :',
    RAPPEL,
    aRediger.slice(0, FICHES_MAX).map(({ a, connus }) => service.voir({ quoi: 'artiste', pseudo: a.pseudo }, { sauf: new Set(a.messages.filter((m) => !connus.has(m.id)).map((m) => m.id)) })),
    aRediger.length > FICHES_MAX && `Et aussi, avec voir artiste : ${aRediger.slice(FICHES_MAX).map(({ a }) => `@${a.pseudo}`).join(', ')}`,
  );
}
/** Les messages déjà connus de chaque artiste qui a écrit dans ce lot : pseudo → numéros. */
function dejaConnus(service, messages) {
  const connus = new Map();
  for (const m of Array.isArray(messages) ? messages : []) {
    const p = m?.auteur === 'lui' && normaliserPseudo(m.pseudo);
    if (!p || connus.has(p)) continue;
    let ids = [];
    try { ids = service.artiste({ pseudo: p }).messages.map((x) => x.id); } catch { /* ajouté par ce même lot */ }
    connus.set(p, new Set(ids));
  }
  return connus;
}

/** Chaque outil reçoit (service, args, { mince, redige }). */
const OUTILS = {
  voir(service, args, { mince, redige }) {
    if (!mince) return service.voir(seulement(args, ['quoi', 'pseudo', 'n']));
    const a = seulement(args, ['quoi', 'pseudo', 'n', 'connu']);
    const plusieurs = (a.quoi ?? 'artiste') === 'artiste' && typeof a.pseudo === 'string' ? a.pseudo.split(/[\s,]+/).filter(Boolean) : [];
    if (plusieurs.length > 1) return chacun(plusieurs.map((pseudo) => ({ ...a, pseudo })), (x) => service.voir(x));
    return service.voir(a, { mince, redige });
  },

  enregistrer(service, args, { mince, redige }) {
    const avant = mince || redige ? dejaConnus(service, args.messages) : new Map();
    const { texte } = service.enregistrer(args);
    if (redige) return lignes(texte, avant.size > 0 && !args.propositions?.length && PAS_REDIGER);
    return lignes(texte, mince && suite(service, args, avant));
  },

  valider(service, args, { mince }) {
    if (args.lot !== undefined && mince) {
      return lignes('Validé, sauf REFUSÉ. À envoyer : le texte exact entre les lignes ---, seulement si c\'est celui montré à Sno.',
        chacun(seulement(args, ['lot']).lot, (x) => validerUn(service, x, { mince, court: true })));
    }
    return validerUn(service, args, { mince });
  },

  envoye(service, args) {
    const { pseudo, date } = seulement(args, ['pseudo', 'date']);
    if (!date) throw new ErreurMetier("Donne la date et l'heure lues sur la bulle (AAAA-MM-JJ HH:MM). Rien n'a été noté.");
    const r = service.envoye({ pseudo, date });
    const { du, action } = r.reste;
    const reste = [du && `Sno lui doit « ${uneLigne(du)} »`, action && `action « ${uneLigne(action)} »`].filter(Boolean).join(', ');
    return lignes(`Envoi à @${r.pseudo} noté le ${D.courtHeure(r.date)}. Étape : ${r.etape}.`,
      reste && `Encore noté : ${reste}. À vider si c'est fait.`, alertes(r.avertissements));
  },

  todo(service, args) {
    const { ajouter, fait, date } = seulement(args, ['ajouter', 'fait', 'date']);
    for (const [nom, v] of [['ajouter', ajouter], ['fait', fait]]) {
      if (v !== undefined && v !== null && !Array.isArray(v)) throw new ErreurMetier(`« ${nom} » doit être une liste. Rien n'a été enregistré.`);
    }
    if (!ajouter?.length && !fait?.length) return service.voir({ quoi: 'todo', date });
    if (fait?.length) return service.enregistrer({ taches: ajouter, faits: fait, faits_le: date }).texte;
    // Rien à cocher : la date donnée à côté est celle des tâches qui n'en ont pas.
    const dater = (t) => (date && t && typeof t === 'object' && !t.date ? { ...t, date } : t);
    return service.enregistrer({ taches: ajouter.map(dater) }).texte;
  },
};

const empreinte = (x) => crypto.createHash('sha256').update(String(x ?? '')).digest();
const pareil = (a, b) => crypto.timingSafeEqual(empreinte(a), empreinte(b));

/** Lit le corps, ou rend null s'il est trop gros (le reste est jeté sans être gardé). */
function lireCorps(requete) {
  return new Promise((resoudre, rejeter) => {
    let morceaux = [];
    let taille = 0;
    requete.on('data', (m) => {
      taille += m.length;
      if (taille > CORPS_MAX) morceaux = [];
      else morceaux.push(m);
    });
    requete.on('end', () => resoudre(taille > CORPS_MAX ? null : Buffer.concat(morceaux).toString('utf8')));
    requete.on('error', rejeter);
  });
}

function creerPont({ service, dossier, exe = process.execPath, version = '', redige = () => false, surAppel = () => {}, surDemande = () => {}, surErreur = console.error }) {
  const jeton = crypto.randomBytes(32).toString('hex');
  const fichier = chemins(dossier).pont;
  let port = 0;
  let dernier = null;
  let ouvert = true;
  const rendues = new Map(); // id → réponse déjà donnée

  /** Rend [code HTTP, réponse]. */
  async function traiter(requete) {
    if (requete.headers.origin !== undefined || requete.headers.host !== `127.0.0.1:${port}`) return [403, 'Refusé.'];
    if (!pareil(requete.headers.authorization, `Bearer ${jeton}`)) return [401, 'Jeton refusé.'];
    if (requete.method !== 'POST' || requete.url !== '/rpc') return [404, 'Adresse inconnue.'];
    const corps = await lireCorps(requete);
    if (corps === null) return [413, 'Trop de données d\'un coup (2 Mo au plus) : envoie-les en plusieurs fois. Rien n\'a été enregistré.'];

    let demande;
    try {
      demande = JSON.parse(corps);
    } catch {
      return [400, 'Demande illisible. Rien n\'a été enregistré.'];
    }
    const { outil, args = {}, v, id } = demande ?? {};
    if (outil === 'accueil') return [200, { ok: true, texte: ACCUEIL }];
    if (typeof outil !== 'string' || !Object.hasOwn(OUTILS, outil)) return [404, `Outil inconnu « ${outil} ».`];
    if (!args || typeof args !== 'object' || Array.isArray(args)) return [400, 'Les arguments doivent être un objet.'];
    if (!ouvert) return [503, '2KSNO est en train de se fermer. Rien n\'a été enregistré.'];

    const mince = v === 2;
    const cle = mince && typeof id === 'string' && id.length <= 64 ? id : null;
    if (cle && rendues.has(cle)) return rendues.get(cle);
    const rendre = (code, r) => {
      if (cle) {
        rendues.set(cle, [code, r]);
        if (rendues.size > REPONSES_GARDEES) rendues.delete(rendues.keys().next().value);
      }
      return [code, r];
    };

    dernier = D.maintenant();
    try { surAppel(dernier); } catch (e) { surErreur(e); }
    const debut = performance.now();
    const fini = (etat) => { try { surDemande({ outil, ms: performance.now() - debut, etat }); } catch (e) { surErreur(e); } };
    try {
      const texte = OUTILS[outil](service, args, { mince, redige: Boolean(redige()) });
      fini('ok');
      return rendre(200, { ok: true, texte, ...(mince && { liste: NUMERO }) });
    } catch (e) {
      if (e instanceof ErreurMetier) { fini('refus'); return rendre(200, e.message); }
      surErreur(e, { outil, args });
      fini('bug');
      return rendre(500, `Erreur dans 2KSNO, rien n'a été enregistré : ${e.message}`);
    }
  }

  const serveur = http.createServer((requete, reponse) => {
    traiter(requete)
      .catch((e) => { surErreur(e); return [500, 'Erreur dans 2KSNO.']; })
      .then(([code, r]) => {
        const corps = JSON.stringify(typeof r === 'string' ? { ok: false, erreur: r } : r);
        requete.resume(); // jette un corps qu'on n'a pas lu
        reponse.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(corps) });
        reponse.end(corps);
      });
  });
  serveur.requestTimeout = 20000;
  serveur.keepAliveTimeout = CONNEXION_GARDEE; // l'extension 1.1 demande elle-même à fermer après chaque réponse

  function fermer() {
    if (!ouvert) return;
    ouvert = false;
    // Seulement notre fichier : une autre instance a pu écrire le sien depuis.
    if (lireJson(fichier)?.jeton === jeton) fs.rmSync(fichier, { force: true });
    serveur.close();
    serveur.closeAllConnections();
  }

  return new Promise((resoudre, rejeter) => {
    serveur.once('error', rejeter);
    serveur.listen(0, '127.0.0.1', () => {
      serveur.off('error', rejeter);
      serveur.on('error', surErreur);
      port = serveur.address().port;
      try {
        ecrireFichier(fichier, JSON.stringify({ port, jeton, pid: process.pid, exe, version }));
      } catch (e) {
        fermer();
        rejeter(e);
        return;
      }
      resoudre({ port, fermer, dernierAppel: () => dernier });
    });
  });
}

module.exports = { creerPont };
