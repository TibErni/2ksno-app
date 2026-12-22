'use strict';
/*
 * La console de contrôle (Paramètres > Console) : les tests livrés, le contrôle des données, la surveillance pendant
 * l'usage et le rapport que Sno colle à Claude. Sans Electron, donc testable. Rien ne part jamais sur le réseau.
 *
 *   const surveillance = creerConsole({ chemins, version, systeme, methodes, livres, surEtat })
 *   surveillance.brancher({ service, sauvegardes, pont })     // une fois la base ouverte
 *   surveillance.erreur(e, { origine, args })                 // un vrai bug ; jamais une ErreurMetier
 *   surveillance.action({ nom, ms, etat, source })            // après chaque action : 'ok', 'refus' ou 'bug'
 *   surveillance.etat(), lancer(), rapport({ note }), signaler({…}), effacer()   // ce que l'interface appelle
 *
 * Tout ce qui est gardé (console.json) ou montré est déjà anonyme : voir « Anonymat ».
 * Les tests et le contrôle tournent dans un autre fil (worker_threads) : ce fichier est aussi le programme de ce fil, tout en bas.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const D = require('../core/dates');
const C = require('../core/calculs');
const { lirePrive } = require('../core/controles');
const { ecrireFichier, lireJson } = require('./chemins');

const INCIDENTS_MAX = 50;
const ACTIONS_MAX = 30;
const RAPPORT_MAX = 12000;
const LENT = 2000; // ms
const DELAI_FIL = 180000;
const APRES_OUVERTURE = 20000;
const AU_CALME = 8000; // après la dernière écriture
const ENTRE_CONTROLES = 60000;
const RAFALE = 1500; // une même erreur de la page arrive par plusieurs chemins : elle ne compte qu'une fois
const REFUS_RENDU = 10000; // un refus que la page n'a pas rattrapé n'est pas un bug pour autant

const ORIGINES = ['principal', 'interface', 'action', 'claude', 'page', 'lenteur'];
/** Des lectures, refaites sans cesse par l'écran : elles noieraient les vraies actions. */
const LECTURES = new Set(['jour', 'todo', 'avenir', 'artistes', 'artiste', 'aEnvoyer', 'prods', 'voir', 'estVide', 'reglages', 'textes', 'corrections',
  'preferences', 'routines', 'verifierTexte', 'sauvegardes', 'infosClaude', 'version', 'claudeEtat']);
/** Elles attendent une réponse de Sno ou de Claude : leur durée ne dit rien. */
const ATTENDENT = new Set(['choisirDossier', 'remettreSauvegarde', 'choisirCopie', 'ouvrirDossier', 'ouvrirLien', 'installerClaude',
  'claudePoserCle', 'claudeProposer', 'claudeProposerTout']);

const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
const couper = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

// ====================================================================
// Anonymat. Dans le doute on masque : le code, l'endroit et le type d'erreur suffisent pour corriger.

const echapper = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MOT = /[\p{L}\p{N}]+/gu;
const mots = (t) => [...C.sansAccents(t).matchAll(MOT)].map((m) => m[0]);

const FICHIERS_CONNUS = /(?:2ksno(?:-[\d-]+)?\.db(?:-wal|-shm)?|(?:pont|console|etat|claude|cle-claude)\.json|exe\.txt|erreurs\.txt|(?:MEMOIRE|AUJOURDHUI)\.xlsx|(?:discussion|fiche)\.md)$/i;
const CODE = /.*(?:^|[\\/])src[\\/](core|main|renderer)[\\/]((?:[\w-]+[\\/])*[\w.-]+\.m?js)(?::(\d+))?/;
const PAGE = /app:\/\/2ksno\/((?:[\w-]+\/)*[\w.-]+\.(?:m?js|css|html))(?::(\d+))?/;
/** `src/core/service.js:812`, ou null si ce n'est pas notre code. */
function place(texte) {
  const code = CODE.exec(texte);
  if (code) return `src/${code[1]}/${code[2].replaceAll('\\', '/')}${code[3] ? `:${code[3]}` : ''}`;
  const page = PAGE.exec(texte);
  return page ? `src/renderer/${page[1]}${page[2] ? `:${page[2]}` : ''}` : null;
}

const SUITE = "(?:[^\\n\\r\"'«»“”<>|*?`]|'(?=\\p{L}))*"; // un chemin peut contenir des espaces : on prend tout jusqu'au guillemet
const CHEMINS = new RegExp(`(?:file:/+|(?<![\\p{L}\\p{N}])[A-Z]:(?=[\\\\/])|\\\\\\\\(?=[\\w?.])|(?<![\\p{L}\\p{N}.:/])~?/(?:home|users|root|tmp|var|mnt|media|opt|run|private|volumes)(?=/))${SUITE}`, 'giu');
const RESTE = [
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[mail]'],
  [/\b(?:https?|ftp|wss?):\/\/\S+|\bwww\.\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|fr|net|io|stream|link|app|me|co|gg|be)\/\S*/gi, '[lien]'],
  [/\bBearer\s+\S+/gi, 'Bearer [jeton]'],
  [/\bsk-ant[\w-]*/gi, '[clé]'],
  [/\b(jeton|token|secret|key|password|mot de passe)\s*[:=]\s*["']?[^\s"',}]+/gi, '$1=[jeton]'],
  [/\b[0-9a-f]{20,}\b/gi, '[jeton]'],
  [/(?<![\w-])(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{24,}/gi, '[jeton]'],
  [/(?<![\w.:-])(?:\+|0)\d(?:[ .-]?\d){7,13}(?![\w:])/g, '[numéro]'],
];
const ALIAS = /^@?(?:(?:artiste|inconnu|compte)-\d+|\[[a-zé]+\]|<chemin>(?:\/[\w-]+\.\w+)?|src\/[\w/.-]+(?::\d+)?)$/; // déjà anonyme
/** Entre guillemets, on ne garde que les noms du code : « reading 'texte' » oui, « "yoo frérot" is not valid JSON » non. */
const TECHNIQUE = /(?:reading|setting|property|properties|execute|on|of|near|module|method|function|variable|attribute|event|named|element|outil|action)\s*$/i;
const GUILLEMETS = [/«([^»]*)»/g, /“([^”]*)”/g, /"([^"]*)"/g, /`([^`]*)`/g, /(?<![\p{L}\p{N}])'(.*?)'(?!\p{L})/gu];

function creerAnonymat({ chemins, personnels }) {
  const moi = [...new Set(personnels.filter((x) => x?.length > 2))];
  const regleMoi = moi.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${moi.sort((a, b) => b.length - a.length).map(echapper).join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null;
  let prive = null; // relu après chaque changement de la base, et seulement quand on en a besoin

  function lire() {
    if (prive) return prive;
    let lu = { identites: [], textes: [], nombres: null };
    try { if (fs.existsSync(chemins.base)) lu = lirePrive({ fichier: chemins.base }); } catch { /* base illisible : les règles générales suffisent */ }
    const alias = new Map();
    for (const [mot, remplacant] of lu.identites) if (!alias.has(C.normaliser(mot))) alias.set(C.normaliser(mot), remplacant);
    const tries = [...alias.keys()].filter(Boolean).sort((a, b) => b.length - a.length);
    // Un pseudo assez long se masque même collé à autre chose (« dossier_essai_lune »).
    const motif = (m) => (/^[a-z0-9._]{5,}$/.test(m) ? echapper(m) : `(?<![\\p{L}\\p{N}_])${echapper(m)}(?![\\p{L}\\p{N}_])`);
    prive = { ...lu, alias, regle: tries.length ? new RegExp(`@?(?:${tries.map(motif).join('|')})`, 'giu') : null, suites: new Map() };
    return prive;
  }

  /** Les suites de `n` mots de tous les textes privés, et les textes plus courts en entier. */
  function suites(n, textes) {
    const tout = new Set();
    for (const t of textes) {
      const m = mots(t);
      if (m.length < n) tout.add(m.join(' '));
      else for (let i = 0; i + n <= m.length; i++) tout.add(m.slice(i, i + n).join(' '));
    }
    return tout;
  }

  /** Masque tout morceau d'un texte privé, même coupé ou écrit autrement. */
  function masquerTextes(t, { n, court, args }) {
    const p = lire();
    if (!p.suites.has(n)) p.suites.set(n, suites(n, p.textes));
    const connues = [p.suites.get(n), suites(n, args)];
    const trouves = [...t.matchAll(MOT)];
    const cles = trouves.map((m) => C.sansAccents(m[0]));
    const masques = new Set();
    for (let i = 0; i < cles.length; i++) {
      for (let l = 1; l <= n && i + l <= cles.length; l++) {
        const suite = cles.slice(i, i + l).join(' ');
        if (suite.length < court || !connues.some((c) => c.has(suite))) continue;
        for (let j = i; j < i + l; j++) masques.add(j);
      }
    }
    let sortie = '';
    let fin = 0;
    trouves.forEach((m, i) => {
      if (!masques.has(i) || masques.has(i - 1)) return;
      let j = i;
      while (masques.has(j + 1)) j++;
      sortie += `${t.slice(fin, m.index)}[texte]`;
      fin = trouves[j].index + trouves[j][0].length;
    });
    return sortie + t.slice(fin);
  }

  const chemin = (t) => {
    const code = place(t);
    if (code) return code;
    const connu = FICHIERS_CONNUS.exec(t.trim());
    return `<chemin>${connu ? `/${connu[0]}` : ''}`;
  };

  /** Chemins, jetons, liens, pseudos, nom de l'ordinateur. Pour ce qui ne peut pas contenir de DM. */
  function leger(texte) {
    let t = String(texte ?? '').normalize('NFC');
    if (/%[0-9a-f]{2}/i.test(t)) t = t.replace(/(?:%[0-9a-f]{2})+/gi, (x) => { try { return decodeURIComponent(x); } catch { return '…'; } });
    t = t.replace(new RegExp(`${PAGE.source}`, 'g'), (x) => place(x));
    t = t.replace(CHEMINS, chemin);
    t = t.replace(/\\u([0-9a-f]{4})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))).replace(/\\[nrt]/g, ' ');
    for (const [motif, par] of RESTE) t = t.replace(motif, par);
    const { regle, alias } = lire();
    if (regle) t = t.replace(regle, (x) => alias.get(C.normaliser(x.replace(/^@/, ''))) ?? '[pseudo]');
    t = t.replace(/@(?!(?:artiste|inconnu|compte)-\d)[a-z0-9._]+/gi, '[pseudo]');
    if (regleMoi) t = t.replace(regleMoi, '[moi]');
    return t;
  }

  /** Un message d'erreur : en plus, rien entre guillemets et aucun morceau de texte connu. `args` : ce que l'action avait reçu. */
  function message(texte, args = []) {
    let t = leger(String(texte ?? '').slice(0, 3000));
    const garder = (avant, dedans) => ALIAS.test(dedans.trim()) || (/^[\w$./#-]{1,40}$/.test(dedans) && TECHNIQUE.test(avant));
    for (const g of GUILLEMETS) t = t.replace(g, (tout, dedans, position) => (garder(t.slice(0, position), dedans) ? tout : '« … »'));
    // Un guillemet ouvert et jamais refermé : tout ce qui suit est suspect.
    for (const g of ['"', '`']) if (t.split(g).length % 2 === 0) t = `${t.slice(0, t.lastIndexOf(g))}« … »`;
    t = t.replace(/“(?![^”]*”).*$/s, '« … »').replace(/«(?![^»]*»).*$/s, '« … »');
    t = masquerTextes(t, { n: 2, court: 3, args });
    return couper(t.replace(/\p{Extended_Pictographic}\uFE0F?/gu, '').replace(/\s+/g, ' ').trim(), 300);
  }

  /** Ce que Sno écrit lui-même : lisible, mais sans pseudo ni DM recopié. */
  const note = (texte) => masquerTextes(leger(couper(String(texte ?? '').trim(), 1000)), { n: 4, court: 8, args: [] });

  /** Les lignes de la pile qui sont dans notre code : [{ dans, ou }]. */
  const pile = (texte) => String(texte ?? '').slice(0, 8000).split('\n').map((l) => {
    const m = /^\s*at (?:(.*?) \()?(.+?)\)?$/.exec(l) ?? /^(.*?)@(.+)$/.exec(l);
    const ou = m && place(m[2]);
    return ou ? `${/^[\w$.<> ]{1,60}$/.test(m[1] ?? '') ? `${leger(m[1])} ` : ''}${ou}` : null;
  }).filter(Boolean).slice(0, 5);

  return { leger, message, note, pile, nombres: () => lire().nombres, oublier: () => { prive = null; } };
}

/** Tous les textes reçus par une action. */
function textesDe(x, profondeur = 0) {
  if (typeof x === 'string') return x.trim() ? [x] : [];
  return x && typeof x === 'object' && profondeur < 6 ? Object.values(x).flatMap((v) => textesDe(v, profondeur + 1)) : [];
}

// ====================================================================

function creerConsole({ chemins, version, systeme = () => '', methodes = [], livres = {}, surEtat = () => {}, maintenant = () => D.maintenant(),
  personnels = [utilisateur(), path.basename(os.homedir()), os.hostname()], delais = {} }) {
  const T = { ouverture: APRES_OUVERTURE, calme: AU_CALME, entre: ENTRE_CONTROLES, ...delais };
  const anonymat = creerAnonymat({ chemins, personnels });
  const garde = lireGarde();
  let { derniere, version_testee: versionTestee, tests, controles, incidents, actions, refus } = garde;
  let branche = {}; // service, sauvegardes, pont
  let enCours = null; // le lancement en cours
  let fil = null; // le fil qui travaille
  let file = Promise.resolve(); // le précédent d'abord
  let ferme = false;
  const minuteurs = new Map();

  /** Une seule attente par nom ; ne retient pas l'application ouverte. */
  function plusTard(nom, ms, fn) {
    clearTimeout(minuteurs.get(nom));
    if (ferme) return;
    minuteurs.set(nom, setTimeout(() => { minuteurs.delete(nom); fn(); }, ms).unref());
  }

  // ---------- Ce qui est gardé ----------

  function lireGarde() {
    const lu = lireJson(chemins.console) ?? {};
    const liste = (x, cle) => (Array.isArray(x) ? x.filter((y) => y && typeof y[cle] === 'string') : []);
    // Nouvelle version : ses bugs à elle, pas ceux qu'elle corrige.
    const memeVersion = lu.version === version;
    return {
      derniere: D.estDateHeure(lu.derniere) ? lu.derniere : null, version_testee: lu.version_testee ?? null,
      tests: liste(lu.tests, 'code'), controles: liste(lu.controles, 'code'), actions: liste(lu.actions, 'nom').slice(-ACTIONS_MAX),
      incidents: memeVersion ? liste(lu.incidents, 'code') : [], refus: memeVersion && lu.refus && typeof lu.refus === 'object' ? lu.refus : {},
    };
  }
  function garder() {
    clearTimeout(minuteurs.get('garder'));
    minuteurs.delete('garder');
    try {
      ecrireFichier(chemins.console, JSON.stringify({ version, derniere, version_testee: versionTestee, tests, controles, incidents, actions, refus }));
    } catch (e) { console.error('console.json :', e.message); } // surtout pas un incident : il se répéterait sans fin
  }
  /** Un changement à montrer. */
  function change({ toutDeSuite = false } = {}) {
    if (ferme) return;
    if (toutDeSuite) garder();
    else if (!minuteurs.has('garder')) plusTard('garder', 1000, garder);
    if (!minuteurs.has('prevenir')) plusTard('prevenir', 200, () => surEtat(etat()));
  }

  // ---------- Incidents ----------

  const vus = new Map(); // code → { canal, quand } du dernier signalement
  const rendus = new Map(); // message d'erreur déjà rendu à la page → quand
  const connus = new Map(); // texte brut → code : une erreur en boucle ne coûte presque rien

  const sansType = (m) => m.replace(/^\w*Error : /, ''); // la page ne donne pas toujours le type
  const enRafale = (i) => i.origine === 'interface' && Date.now() - (vus.get(i.code)?.quand ?? 0) < RAFALE;

  function noter({ origine, message, pile = '', args = [], canal = 'direct', ecran = null, ms = null }) {
    if (ferme) return null;
    const brut = `${origine}|${message}|${String(pile).slice(0, 500)}`;
    let x = incidents.find((i) => i.code === connus.get(brut));
    let nouveau = false;
    if (!x) {
      const lieux = anonymat.pile(pile);
      const texte = anonymat.message(message, args) || 'erreur sans message';
      const ou = lieux[0]?.split(' ').at(-1) ?? null;
      const code = `INC-${crypto.createHash('sha256').update(`${origine}|${sansType(texte)}|${ou}`).digest('hex').slice(0, 4).toUpperCase()}`;
      // La page et Electron ne donnent pas toujours le même endroit.
      const autreChemin = (i) => sansType(i.message) === sansType(texte) && i.origine === origine && vus.get(i.code)?.canal !== canal && enRafale(i);
      x = incidents.find((i) => i.code === code) ?? incidents.find(autreChemin);
      if (!x) {
        x = { code, origine, message: texte, fois: 0, premiere: maintenant(), derniere: maintenant(), ...(ou && { ou }), ...(lieux.length > 1 && { pile: lieux }) };
        incidents.push(x);
        nouveau = true;
      } else if (!x.pile && lieux.length > 1) Object.assign(x, { ou, pile: lieux });
      if (connus.size > 200) connus.clear();
      connus.set(brut, x.code);
    }
    if (!enRafale(x)) x.fois++;
    vus.set(x.code, { canal, quand: Date.now() });
    x.derniere = maintenant();
    if (ecran) x.ecran = ecran;
    if (ms !== null) x.ms = Math.max(x.ms ?? 0, Math.round(ms));
    if (incidents.length > INCIDENTS_MAX) incidents = incidents.sort((a, b) => (a.derniere < b.derniere ? -1 : 1)).slice(-INCIDENTS_MAX);
    change({ toutDeSuite: nouveau });
    return x.code;
  }

  /** Une erreur du programme. `args` : ce que l'action avait reçu, pour ne pas le laisser dans le message. */
  function erreur(e, { origine = 'principal', args = null, canal } = {}) {
    const code = typeof e?.code === 'string' && /^[A-Z][A-Z0-9_]+$/.test(e.code) ? ` (${e.code})` : '';
    const message = e instanceof Error || e?.stack ? `${e.name ?? 'Error'} : ${e.message}${code}` : String(e);
    // Le message est répété en tête de la pile : dehors.
    const pile = String(e?.stack ?? '').replace(String(e?.message ?? ''), '');
    return noter({ origine, message, pile, args: textesDe(args), canal });
  }

  /** Ce que l'interface signale elle-même. Tout est vérifié : la page peut être en vrac. */
  function signaler({ origine, message, pile, ecran } = {}) {
    const net = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
    const texte = sansPrefixe(net(message, 3000));
    const [type] = /^\w*Error(?=:)/.exec(net(pile, 100)) ?? [];
    noter({
      origine: ORIGINES.includes(origine) ? origine : 'interface', message: type && !/^\w*Error : /.test(texte) ? `${type} : ${texte}` : texte, pile: net(pile, 8000),
      canal: 'page', ecran: /^[\p{L}\d -]{1,30}$/u.test(ecran ?? '') ? anonymat.message(ecran) : null,
    });
    return true;
  }
  /** Ce qu'Electron voit dans la console de la page : marche même si l'interface n'a pas pu se charger. */
  function messageDePage({ message: brut, sourceId, lineNumber }) {
    const [message, ...suite] = sansPrefixe(brut ?? '').split(/\n(?=\s+at )/); // console.error(e) y met aussi la pile
    if (Date.now() - (rendus.get(sansType(message)) ?? 0) < REFUS_RENDU) return;
    noter({ origine: 'interface', message, pile: suite.length ? suite.join('\n') : sourceId ? `    at ${sourceId}:${lineNumber}` : '', canal: 'electron' });
  }
  const sansPrefixe = (m) => String(m).replace(/^Uncaught (?:\(in promise\) )?/, '').replace(/^(\w*Error): /, '$1 : ');

  // ---------- Actions ----------

  /** `message` : l'erreur rendue à la page, pour la reconnaître si elle revient par la console d'Electron. Jamais gardé. */
  function action({ nom, ms = 0, etat: fini = 'ok', source = 'interface', message = null }) {
    if (ferme) return;
    if (message) {
      if (rendus.size > 50) rendus.clear();
      rendus.set(message, Date.now());
    }
    const propre = /^[A-Za-z_]{1,40}$/.test(nom ?? '') ? nom : 'inconnue';
    const affiche = source === 'claude' ? `Claude : ${propre}` : propre;
    if (fini === 'refus') refus[affiche] = (refus[affiche] ?? 0) + 1;
    if (ms >= LENT && !ATTENDENT.has(propre)) noter({ origine: 'lenteur', message: `${affiche} a pris plus de ${LENT / 1000} s`, ms });
    if (LECTURES.has(propre) && source !== 'claude' && fini === 'ok') return;
    const derniereAction = actions.at(-1);
    const quand = `${maintenant()}:${String(new Date().getSeconds()).padStart(2, '0')}`;
    if (derniereAction?.nom === affiche && derniereAction.etat === fini) Object.assign(derniereAction, { quand, fois: (derniereAction.fois ?? 1) + 1 });
    else actions = [...actions, { quand, nom: affiche, etat: fini }].slice(-ACTIONS_MAX);
    if (!minuteurs.has('garder')) plusTard('garder', 1000, garder);
  }

  // ---------- Tests et contrôles ----------

  /** Fait un travail dans un autre fil : l'interface ne se fige pas. Un seul à la fois. */
  function dansUnFil(travail) {
    const suite = file.then(() => demarrerFil(travail));
    file = suite.catch(() => {});
    return suite;
  }
  function demarrerFil(travail) {
    return new Promise((resoudre, rejeter) => {
      if (ferme) throw new Error('2KSNO se ferme');
      const w = new Worker(__filename, { workerData: { console2ksno: true, ...travail }, stdout: true, stderr: true });
      fil = w;
      let recu = null;
      const limite = setTimeout(() => { rejeter(new Error(`pas fini après ${DELAI_FIL / 1000} s`)); w.terminate(); }, DELAI_FIL);
      w.on('message', (m) => { recu = m; });
      w.on('error', rejeter);
      w.on('exit', (code) => {
        clearTimeout(limite);
        if (fil === w) fil = null;
        if (recu) resoudre(recu);
        else rejeter(new Error(`arrêté avant la fin (code ${code})`));
      });
    });
  }

  /** Une ligne de contrôle. Une fonction qui plante est un contrôle raté, pas une panne de la console. */
  async function controler(code, nom, fn) {
    try {
      const [bon, detail] = await fn();
      return { code, nom, ok: bon, ...(detail && { detail }) };
    } catch (e) {
      return { code, nom, ok: false, detail: anonymat.message(e.message) };
    }
  }

  function controlerSysteme() {
    const { service, sauvegardes, pont } = branche;
    return Promise.all([
      controler('SYS-01', "L'application peut écrire dans son dossier", () => {
        const f = path.join(chemins.donnees, '.essai-ecriture');
        fs.writeFileSync(f, 'ok');
        fs.rmSync(f);
        return [true];
      }),
      controler('SYS-02', 'Une sauvegarde récente existe', () => {
        if (!service || service.estVide()) return [true, 'rien à sauvegarder pour le moment'];
        const { liste, probleme } = sauvegardes.etat();
        if (probleme) return [false, anonymat.message(probleme)];
        const recente = liste.length > 0 && D.ecartJours(liste[0].date, maintenant()) <= 2;
        const bientot = Date.now() - branche.depuis < 2 * 3600000; // elle se tente à l'ouverture, puis toutes les heures
        return [recente || bientot, liste.length ? `la dernière date du ${liste[0].date}` : 'aucune sauvegarde encore'];
      }),
      controler('SYS-03', 'La copie de la semaine se fait', () => {
        const { copie } = sauvegardes?.etat() ?? {};
        if (!copie?.dossier) return [true, 'pas de copie choisie'];
        const vieille = !copie.derniere || D.ecartJours(copie.derniere, maintenant()) > 21;
        return [copie.etat !== 'erreur' && !vieille, `dernière copie : ${copie.derniere ?? 'aucune'}${copie.etat ? ` (${copie.etat})` : ''}`];
      }),
      controler('SYS-04', 'Le lien avec Claude est ouvert', async () => {
        const ouvert = pont?.();
        if (!ouvert) return [false, "le pont ne s'est pas ouvert"];
        const code = await frapper(ouvert.port); // sans jeton : « refusé » prouve qu'il répond
        return [code === 401 && fs.existsSync(chemins.pont), `réponse ${code}, dernier appel : ${branche.dernierAppel?.() ?? 'jamais'}`];
      }),
      controler('SYS-05', "L'extension pour Claude est là", () => {
        const manque = Object.entries(livres).filter(([, f]) => !fs.existsSync(f)).map(([nom]) => nom);
        return [!manque.length, manque.length ? `il manque : ${manque.join(', ')}` : null];
      }),
      controler('SYS-06', 'Cette version de Windows convient', () => [process.platform !== 'win32' || Number(os.release().split('.')[2]) >= 17763, nomSysteme()]),
      controler('SYS-07', 'Il reste de la place sur le disque', () => {
        const { bavail, bsize } = fs.statfsSync(chemins.donnees);
        const go = (bavail * bsize) / 1e9;
        return [go > 0.5, `${go.toFixed(1)} Go libres`];
      }),
    ]);
  }
  const frapper = (port) => new Promise((resoudre, rejeter) => {
    const r = http.request({ host: '127.0.0.1', port, path: '/rpc', method: 'POST', agent: false, timeout: 5000 }, (rep) => { rep.resume(); resoudre(rep.statusCode); });
    r.on('timeout', () => r.destroy(new Error('pas de réponse')));
    r.on('error', rejeter);
    r.end();
  });

  /** Remplace les contrôles refaits, garde les autres. */
  const fusionner = (neufs) => {
    const par = new Map([...controles, ...neufs.map((c) => (c.detail ? { ...c, detail: anonymat.leger(c.detail) } : c))].map((c) => [c.code, c]));
    controles = [...par.values()].sort((a, b) => (a.code < b.code ? -1 : 1));
  };

  async function toutVerifier() {
    await null; // que `enCours` soit posé avant de prévenir
    surEtat(etat());
    const mcp = livres.mcp && fs.existsSync(livres.mcp) ? livres.mcp : null;
    const net = (t) => ({ ...t, ...Object.fromEntries(['attendu', 'obtenu', 'ou'].filter((c) => t[c]).map((c) => [c, couper(anonymat.leger(t[c]), 400)])) });
    try {
      const r = await dansUnFil({ quoi: 'tout', fichier: chemins.base, maintenant: maintenant(), methodes: [...methodes], mcp });
      tests = r.tests.map(net);
      fusionner(r.controles);
    } catch (e) {
      if (ferme) return;
      const [ou] = anonymat.pile(e.stack);
      tests = [{ code: 'TST-01', groupe: 'Console', nom: "Les tests vont jusqu'au bout", ok: false, ms: 0, attendu: "pas d'arrêt", obtenu: anonymat.message(e.message), ...(ou && { ou }) }];
    }
    fusionner(await controlerSysteme());
    derniere = maintenant();
    versionTestee = version;
  }

  /** Tout, à la demande ou une fois par jour. Deux demandes ensemble ne font qu'un lancement. */
  function lancer() {
    if (ferme) return Promise.resolve(etat());
    enCours ??= toutVerifier().finally(() => { enCours = null; change({ toutDeSuite: true }); }).then(etat);
    return enCours;
  }

  /** Une fois par jour, et après une mise à jour. */
  function quotidien() {
    if (!ferme && (versionTestee !== version || D.jourDe(derniere) !== D.jourDe(maintenant()))) lancer().catch((e) => erreur(e));
  }

  /** La base a changé : contrôle léger, au calme, jamais plus d'un par minute. */
  let dernierControle = 0;
  function donneesChangees() {
    anonymat.oublier();
    plusTard('controle', Math.max(T.calme, dernierControle + T.entre - Date.now()), async () => {
      if (enCours) { donneesChangees(); return; }
      dernierControle = Date.now();
      try {
        const avant = JSON.stringify(controles);
        const r = await dansUnFil({ quoi: 'controle', fichier: chemins.base, maintenant: maintenant() });
        if (ferme) return;
        fusionner(r.controles);
        if (JSON.stringify(controles) !== avant) change();
      } catch (e) { if (!ferme) erreur(e); }
    });
  }

  // ---------- Ce que l'interface lit ----------

  function etat() {
    const rates = tests.filter((t) => !t.ok).length;
    return {
      en_cours: Boolean(enCours), derniere, version, tests, controles,
      incidents: [...incidents].sort((a, b) => (a.derniere < b.derniere ? 1 : -1)),
      reussis: tests.length - rates, rates, problemes: rates + controles.filter((c) => !c.ok).length + incidents.length,
    };
  }

  function effacer() {
    incidents = [];
    refus = {};
    connus.clear();
    vus.clear();
    change({ toutDeSuite: true });
    return etat();
  }

  // ---------- Le rapport ----------

  /** Des blocs jusqu'à `max` caractères ; ceux qui ne tiennent pas sont comptés. */
  function borner(blocs, max) {
    const pris = [];
    let taille = 0;
    for (const b of blocs) {
      if (taille + b.length > max) return [...pris, `… et ${blocs.length - pris.length} de plus`];
      pris.push(b);
      taille += b.length + 1;
    }
    return pris;
  }

  /** Le réglage et la sorte de la dernière erreur, jamais la clé ni un texte. */
  function ligneClaude() {
    const c = branche.claude?.()?.resume();
    if (!c) return null;
    if (!c.cle) return `Réponses de Claude : pas de clé${c.erreur ? ` (${c.erreur})` : ''}`;
    return `Réponses de Claude : clé posée, ${c.modele}, ${c.auto ? 'automatique' : 'à la demande'}, ${c.depense} $ sur ${c.plafond} $ ce mois-ci${c.erreur ? `, dernière erreur : ${c.erreur}` : ''}`;
  }

  function rapport({ note } = {}) {
    const e = etat();
    const faux = e.tests.filter((t) => !t.ok);
    const mauvais = e.controles.filter((c) => !c.ok);
    const nombres = anonymat.nombres();
    const section = (titre, lignes) => (lignes.length ? ['', titre, ...lignes] : []);
    const totalRefus = Object.values(refus).reduce((a, b) => a + b, 0);
    const texteTest = (t) => [`${t.code} ${t.nom}`, `  attendu : ${t.attendu ?? '?'}`, `  obtenu : ${t.obtenu ?? '?'}`, t.ou && `  où : ${t.ou}`].filter(Boolean).join('\n');
    const texteIncident = (i) => [
      `${i.code} ×${i.fois}, ${i.origine}${i.ecran ? `, écran ${i.ecran}` : ''}, dernière fois ${i.derniere}`, `  ${i.message}${i.ms ? ` (jusqu'à ${(i.ms / 1000).toFixed(1)} s)` : ''}`,
      i.pile ? `  où : ${i.pile.join(' < ')}` : i.ou && `  où : ${i.ou}`,
    ].filter(Boolean).join('\n');
    const texteAction = (a) => `${a.quand.slice(5)} ${a.nom}${a.fois > 1 ? ` ×${a.fois}` : ''}${{ refus: ' (refusée)', bug: ' (BUG)' }[a.etat] ?? ''}`;
    const texte = [
      `RAPPORT 2KSNO ${version} · ${maintenant()}`,
      'Anonyme : ni pseudo, ni message, ni nom. Les artistes sont numérotés.',
      `Système : ${anonymat.leger([nomSysteme(), systeme()].filter(Boolean).join(' · '))}`,
      e.derniere ? `Tests du ${e.derniere} : ${pluriel(e.reussis, 'réussi')}, ${pluriel(e.rates, 'raté')}${versionTestee === version ? '' : ` (faits en ${versionTestee})`}` : 'Tests : jamais lancés',
      `Contrôles : ${pluriel(e.controles.length - mauvais.length, 'bon')}, ${mauvais.length} mauvais · Incidents : ${e.incidents.length}`,
      nombres && `Données : ${Object.entries(nombres).map(([nom, n]) => `${n} ${nom}`).join(', ')}`,
      ligneClaude(),
      ...section('CE QUE JE FAISAIS', note?.trim?.() ? [anonymat.note(note)] : []),
      ...section('TESTS RATÉS', borner(faux.map(texteTest), 4000)),
      ...section('INCIDENTS', borner(e.incidents.map(texteIncident), 3600)),
      ...section('CONTRÔLES', borner(mauvais.map((c) => `${c.code} ${c.nom} : ${c.detail ?? 'non'}`), 1200)),
      ...section('DERNIÈRES ACTIONS (la plus récente en haut)', borner([...actions].reverse().map(texteAction), 1300)),
      ...section('REFUS NORMAUX', totalRefus ? [couper(`${totalRefus} : ${Object.entries(refus).map(([nom, n]) => `${nom} ${n}`).join(', ')}`, 300)] : []),
      !faux.length && !mauvais.length && !e.incidents.length && '\nAucun problème trouvé.',
    ].filter((l) => typeof l === 'string').join('\n');
    return { texte: couper(texte, RAPPORT_MAX) };
  }

  // ---------- Vie ----------

  /** `{ service, sauvegardes, pont(), claude(), dernierAppel() }` : la base est ouverte, la surveillance commence. */
  function brancher(objets) {
    branche = { ...objets, depuis: Date.now() };
    anonymat.oublier();
    branche.service.surChangement(donneesChangees);
    plusTard('ouverture', T.ouverture, quotidien);
  }

  /** Plus aucun fil ne lit la base quand la promesse est tenue : elle peut être remplacée. */
  async function arreter() {
    if (!ferme) garder();
    ferme = true;
    for (const m of minuteurs.values()) clearTimeout(m);
    minuteurs.clear();
    await fil?.terminate();
  }

  return { brancher, erreur, action, signaler, messageDePage, etat, lancer, rapport, effacer, quotidien, arreter };
}

function utilisateur() {
  try { return os.userInfo().username; } catch { return null; }
}
/** « Windows 11 (10.0.26100) x64 ». Le nom de l'ordinateur n'y est pas. */
function nomSysteme() {
  const v = os.release();
  if (process.platform !== 'win32') return `${process.platform} ${v} ${process.arch}`;
  return `Windows ${Number(v.split('.')[2]) >= 22000 ? 11 : 10} (${v}) ${process.arch}`;
}

module.exports = { creerConsole, creerAnonymat };

// ====================================================================
// Le programme de l'autre fil : fait le travail demandé et répond une fois.

if (!isMainThread && workerData?.console2ksno) {
  const { controlerDonnees } = require('../core/controles');
  const { quoi, fichier, maintenant, methodes, mcp } = workerData;
  const controles = controlerDonnees({ fichier, maintenant, complet: quoi === 'tout' });
  if (quoi === 'controle') parentPort.postMessage({ controles });
  else require('../core/autotests').lancer({ methodes, mcp }).then(({ tests }) => parentPort.postMessage({ controles, tests }));
}
