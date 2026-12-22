'use strict';
// Point d'entrée : une seule instance, la fenêtre, l'icône près de l'horloge, le pont pour Claude, les sauvegardes et la console.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, powerMonitor, protocol, screen, session, Tray } = require('electron');
const D = require('../core/dates');
const { ErreurMetier } = require('../core/base');
const { chemins: lireChemins, ecrireFichier, lireJson } = require('./chemins');
const { creerSauvegardes } = require('./sauvegardes');
const { ouvrirAvecSecours } = require('./ouverture');
const { creerPont } = require('./pont');
const { creerClaude } = require('./claude');
const { creerApi, METHODES } = require('./api');
const { creerConsole } = require('./console');
const { reprendreAuDemarrage } = require('./regles');
const { placeFenetre } = require('./liens');
const { creerMaj } = require('./maj');
const { lireVerification, creerVerification } = require('./verifier');

// --verifier : la même application, avec des données temporaires. À lire avant de choisir le dossier de données.
const essai = lireVerification();
if (essai) process.env.DEUXKSNO_DONNEES = essai.donnees;
const chemins = lireChemins();
const WINDOWS = process.platform === 'win32';
const ICONE = path.join(__dirname, 'icones', WINDOWS ? 'icone.ico' : 'icone.png');
const RACINE = path.join(__dirname, '..', '..');
// En essai seulement : une autre page à la place de l'interface.
const INTERFACE = path.resolve((!app.isPackaged && process.env.DEUXKSNO_INTERFACE) || path.join(__dirname, '..', 'renderer'));
const PAGE = 'app://2ksno/index.html';
const LIVRES = app.isPackaged
  ? { mcp: path.join(process.resourcesPath, 'mcp', 'index.js'), mcpb: path.join(process.resourcesPath, '2KSNO-Claude.mcpb') }
  : { mcp: path.join(RACINE, 'mcp', 'dist', 'index.js'), mcpb: path.join(RACINE, 'dist', '2KSNO-Claude.mcpb') };
// Le fichier de règles, seulement dans l'installateur remis à Sno. En développement : au choix, jamais tout seul.
const REGLES = app.isPackaged ? path.join(process.resourcesPath, 'regles-sno.json') : process.env.DEUXKSNO_REGLES || null;
const CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:",
  "media-src 'self' data: blob:", "connect-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

const surveillance = creerConsole({
  chemins, version: app.getVersion(), methodes: METHODES, livres: LIVRES,
  systeme: () => {
    if (!app.isReady()) return '';
    const { size, scaleFactor } = screen.getPrimaryDisplay();
    return `Electron ${process.versions.electron} · écran ${size.width}×${size.height} à ${Math.round(scaleFactor * 100)} %`;
  },
  surEtat: (x) => envoyer('console', x),
});

let service = null;
let sauvegardes = null;
let pont = null;
let claude = null; // les réponses écrites par Claude, si Sno a donné sa clé
let maj = null; // les mises à jour à distance
let fenetre = null;
let zone = null; // l'icône près de l'horloge
let quitte = false;
const verification = essai && creerVerification(essai, { version: app.getVersion(), dehors: (code) => { fermerProprement(); app.exit(code); } });
let etat = {}; // place de la fenêtre, explication déjà donnée, dernier appel de Claude

/** Garde une trace des erreurs dans erreurs.txt (1 Mo au plus, jamais montré), et dans la console, anonyme. */
function noterErreur(e, contexte) {
  console.error(e);
  try { surveillance.erreur(e, contexte); } catch (x) { console.error(x); }
  try {
    if (fs.existsSync(chemins.erreurs) && fs.statSync(chemins.erreurs).size > 1024 * 1024) fs.rmSync(chemins.erreurs);
    fs.appendFileSync(chemins.erreurs, `${D.maintenant()} ${e?.stack ?? e}\n`);
  } catch { /* le disque ne veut pas : tant pis pour la trace */ }
}
process.on('uncaughtException', (e) => noterErreur(e));
process.on('unhandledRejection', (e) => noterErreur(e));

function garderEtat(ajout) {
  etat = { ...etat, ...ajout };
  try { ecrireFichier(chemins.etat, JSON.stringify(etat)); } catch (e) { noterErreur(e); }
}

// ---------- Interface ----------

function envoyer(canal, info) {
  if (fenetre && !fenetre.isDestroyed()) fenetre.webContents.send(canal, info);
}

/** Prévient l'interface. Plusieurs changements d'affilée ne font qu'un signal. */
let signal = null;
function prevenir(raison) {
  if (raison === 'donnees' && signal) return;
  if (raison !== 'donnees') envoyer('changement', { raison });
  else signal = setTimeout(() => { signal = null; envoyer('changement', { raison }); }, 40);
}

/** Sert les fichiers de l'interface, et rien d'autre. */
function servirInterface() {
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json' };
  protocol.handle('app', async (requete) => {
    const url = new URL(requete.url);
    let fichier;
    try { fichier = path.resolve(INTERFACE, `.${path.posix.normalize(decodeURIComponent(url.pathname))}`); } catch { return new Response(null, { status: 400 }); }
    const type = TYPES[path.extname(fichier).toLowerCase()];
    if (url.host !== '2ksno' || !fichier.startsWith(INTERFACE + path.sep) || !type) return new Response(null, { status: 404 });
    try {
      return new Response(await fs.promises.readFile(fichier), {
        headers: { 'Content-Type': `${type}; charset=utf-8`, 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

/** Rien ne sort et rien n'entre : pas de réseau, pas de permission, pas de téléchargement. */
function verrouiller() {
  const s = session.defaultSession;
  s.setSpellCheckerLanguages([]); // d'abord vider : sinon Chromium télécharge un dictionnaire chez Google, sans passer par webRequest
  s.setSpellCheckerEnabled(false);
  s.setPermissionRequestHandler((_contenu, _permission, repondre) => repondre(false));
  s.setPermissionCheckHandler(() => false);
  s.on('will-download', (e) => e.preventDefault());
  s.webRequest.onBeforeRequest((d, repondre) => repondre({ cancel: !/^(app:\/\/2ksno\/|data:|blob:|devtools:)/.test(d.url) }));
  app.on('web-contents-created', (_e, contenu) => {
    contenu.setWindowOpenHandler(() => ({ action: 'deny' }));
    contenu.on('will-navigate', (e) => { if (e.url !== PAGE) e.preventDefault(); });
    contenu.on('will-attach-webview', (e) => e.preventDefault());
  });
}

function montrer() {
  if (!fenetre) return;
  if (fenetre.isMinimized()) fenetre.restore();
  fenetre.show();
  fenetre.focus();
}

/** La couleur de la fenêtre avant que la page soit prête : celle du thème, pour ne pas voir d'éclair. Comme dans renderer/js/theme.js. */
function fondDepart() {
  const { nom } = service.reglages().theme;
  const clair = nom === 'systeme' ? !nativeTheme.shouldUseDarkColors : ['clair', 'jour'].includes(nom);
  return clair ? '#ffffff' : '#000000';
}

function creerFenetre({ cachee }) {
  fenetre = new BrowserWindow({
    ...placeFenetre(etat.fenetre, screen.getAllDisplays()),
    minWidth: 720, minHeight: 500, show: false, title: '2KSNO', icon: ICONE, backgroundColor: fondDepart(), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, webviewTag: false },
  });
  if (etat.fenetre?.maximisee && !cachee) fenetre.maximize();
  if (!cachee) fenetre.once('ready-to-show', montrer);

  const memoriser = () => { if (!fenetre.isMinimized()) garderEtat({ fenetre: { ...fenetre.getNormalBounds(), maximisee: fenetre.isMaximized() } }); };
  let attente = null;
  for (const evenement of ['resize', 'move', 'maximize', 'unmaximize']) {
    fenetre.on(evenement, () => { clearTimeout(attente); attente = setTimeout(() => { if (!fenetre.isDestroyed()) memoriser(); }, 400); });
  }
  fenetre.on('close', (e) => {
    memoriser();
    if (quitte || !zone) return;
    e.preventDefault();
    fenetre.hide();
    expliquerFermeture().catch(noterErreur);
  });
  fenetre.on('closed', () => { clearTimeout(attente); fenetre = null; if (!zone) quitter(); });
  fenetre.on('session-end', fermerProprement); // Windows s'éteint
  fenetre.webContents.on('render-process-gone', (_e, d) => {
    if (!quitte && d.reason !== 'clean-exit') noterErreur(new Error(`Interface arrêtée : ${d.reason}`), { origine: 'page' });
    if (!quitte && d.reason !== 'clean-exit') fenetre.loadURL(PAGE).catch(noterErreur);
  });
  fenetre.on('unresponsive', () => { if (!quitte) noterErreur(new Error("L'interface ne répond plus"), { origine: 'page' }); });
  fenetre.webContents.on('preload-error', (_e, _fichier, x) => noterErreur(x, { origine: 'page' }));
  // Même si l'interface n'a pas pu se charger, ses erreurs arrivent ici.
  fenetre.webContents.on('console-message', (m) => { if (m.level === 'error') surveillance.messageDePage(m); });
  fenetre.webContents.on('context-menu', (_e, p) => {
    if (!p.isEditable && !p.selectionText) return;
    Menu.buildFromTemplate([
      ...(p.isEditable ? [{ role: 'cut', label: 'Couper' }] : []),
      { role: 'copy', label: 'Copier' },
      ...(p.isEditable ? [{ role: 'paste', label: 'Coller' }] : []),
      { type: 'separator' },
      { role: 'selectAll', label: 'Tout sélectionner' },
    ]).popup({ window: fenetre });
  });
  fenetre.loadURL(PAGE).catch(noterErreur);
}

/** Une seule fois : fermer la fenêtre ne ferme pas 2KSNO. */
async function expliquerFermeture() {
  if (etat.fermeture_expliquee) return;
  garderEtat({ fermeture_expliquee: true });
  const { response } = await dialog.showMessageBox({
    type: 'info', title: '2KSNO', icon: ICONE, message: '2KSNO reste ouvert en arrière-plan',
    detail: 'Comme ça, Claude peut toujours lire et ranger tes messages.\n\nPour revenir : clique sur la lune près de l\'horloge, en bas à droite (peut-être cachée derrière la petite flèche).\nPour tout fermer : clic droit dessus, puis « Quitter ».',
    buttons: ['OK', 'Quitter maintenant'], defaultId: 0, cancelId: 0, noLink: true,
  });
  if (response === 1) quitter();
}

function creerZone() {
  try {
    const image = nativeImage.createFromPath(ICONE);
    zone = new Tray(image.isEmpty() ? nativeImage.createFromPath(path.join(__dirname, 'icones', 'icone.png')).resize({ width: 32 }) : image);
    zone.setToolTip('2KSNO');
    zone.setContextMenu(Menu.buildFromTemplate([
      { label: 'Ouvrir 2KSNO', click: montrer },
      { type: 'separator' },
      { label: 'Quitter', click: quitter },
    ]));
    zone.on('click', montrer);
  } catch (e) {
    zone = null; // sans icône, fermer la fenêtre quitte vraiment
    noterErreur(e);
  }
}

function creerMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Fichier', submenu: [{ label: 'Quitter', accelerator: 'CmdOrCtrl+Q', click: quitter }] },
    {
      label: 'Édition',
      submenu: [
        { role: 'undo', label: 'Annuler' }, { role: 'redo', label: 'Rétablir' }, { type: 'separator' },
        { role: 'cut', label: 'Couper' }, { role: 'copy', label: 'Copier' }, { role: 'paste', label: 'Coller' },
        { role: 'pasteAndMatchStyle', label: 'Coller sans mise en forme' }, { role: 'selectAll', label: 'Tout sélectionner' },
      ],
    },
    {
      label: 'Affichage',
      submenu: [
        { role: 'reload', label: 'Recharger' }, { type: 'separator' },
        { role: 'zoomIn', label: 'Agrandir', accelerator: 'CmdOrCtrl+Plus' }, { role: 'zoomIn', visible: false, accelerator: 'CmdOrCtrl+=' },
        { role: 'zoomOut', label: 'Réduire' }, { role: 'resetZoom', label: 'Taille normale' }, { type: 'separator' },
        { role: 'togglefullscreen', label: 'Plein écran' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools', label: 'Outils de développement' }]),
      ],
    },
  ]));
}

// ---------- Vie de l'application ----------

/** Libère tout, tout de suite. Peut être appelé plusieurs fois. */
function fermerProprement() {
  surveillance.arreter().catch(() => {});
  for (const objet of [maj, claude, pont, service]) {
    try { objet?.fermer(); } catch (e) { noterErreur(e); }
  }
  pont = null;
}

function quitter() {
  quitte = true;
  app.quit();
}

/** Plus rien ne touche à la base : pour la remplacer. À suivre d'un `relancer`. */
async function arreter() {
  quitte = true;
  await surveillance.arreter(); // un contrôle en cours lit la base
  fermerProprement();
}

/** Ferme et rouvre l'application, fenêtre visible. Un court délai laisse la réponse arriver à l'interface. */
function relancer() {
  app.relaunch({ args: process.argv.slice(1).filter((a) => a !== '--discret') });
  setTimeout(quitter, 150);
}

function lancerAuDemarrage({ lancer_au_demarrage: oui }) {
  if (!WINDOWS || !app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: Boolean(oui), name: '2KSNO', path: process.execPath, args: ['--discret'] });
}

/** L'installateur téléchargé et vérifié. Il ferme l'application, la remplace et la rouvre. Rend la main dès qu'il tourne. */
function lancerInstallateur(fichier, args) {
  if (!WINDOWS) fs.chmodSync(fichier, 0o700); // en essai
  return new Promise((resoudre, rejeter) => {
    // Pas dans le dossier de l'application : il ne pourrait pas être remplacé.
    const p = spawn(fichier, args, { detached: true, stdio: 'ignore', cwd: os.tmpdir() });
    p.once('error', rejeter);
    p.once('spawn', () => { p.unref(); resoudre(); });
  });
}

function brancherMaj() {
  const depot = require('../../package.json').maj?.depot ?? '';
  return creerMaj({
    version: app.getVersion(), chemins, depot: app.isPackaged && !verification ? depot : '',
    // En essai seulement : un faux serveur à la place de GitHub.
    adresse: (!app.isPackaged && process.env.DEUXKSNO_MAJ) || null,
    lancer: lancerInstallateur, avantInstaller: () => { if (!service.estVide()) sauvegardes.manuelle(); },
    quitter: () => { setTimeout(quitter, 150); }, // le temps que la réponse arrive à l'interface
    surEtat: (x) => envoyer('maj', x), surErreur: (e) => noterErreur(e, { origine: 'principal' }),
  });
}

/** Une question avant que la fenêtre existe. Rend le texte du bouton choisi. */
async function demander({ message, detail, choix }) {
  const { response } = await dialog.showMessageBox({
    type: 'warning', title: '2KSNO', icon: ICONE, message, detail, buttons: choix, defaultId: 0, cancelId: choix.length - 1, noLink: true,
  });
  return choix[response];
}

/** Surveille le passage de minuit (et la sortie de veille), et retente les copies toutes les heures. */
function veiller() {
  let jour = D.jourDe(D.maintenant());
  const copies = () => { if (quitte) return undefined; sauvegardes.quotidienne(); return sauvegardes.copier().catch(noterErreur); };
  const verifier = () => {
    const vu = D.jourDe(D.maintenant());
    if (vu === jour) return;
    jour = vu;
    prevenir('minuit');
    copies();
    surveillance.quotidien();
  };
  setInterval(verifier, 15000);
  setInterval(copies, 3600000);
  powerMonitor.on('resume', verifier);
  copies();
}

function brancherInterface(api) {
  ipcMain.handle('2ksno', async (e, action, args) => {
    const permis = fenetre && e.senderFrame === fenetre.webContents.mainFrame && e.senderFrame.url.startsWith('app://2ksno/');
    if (!permis || !Object.hasOwn(api, action)) return { ok: false, erreur: 'Action refusée.' };
    if (quitte) return { ok: false, erreur: '2KSNO se ferme.' };
    const debut = performance.now();
    const [nom, recu] = action === 'appel' ? [args?.nom, args?.args] : [action, args];
    const fini = (comment, message) => { if (!action.startsWith('console')) surveillance.action({ nom, ms: performance.now() - debut, etat: comment, message }); };
    try {
      const valeur = await api[action](args);
      fini('ok');
      return { ok: true, valeur };
    } catch (x) {
      const refus = x instanceof ErreurMetier; // « Quelle version ? » n'est pas un bug
      if (!refus) noterErreur(x, { origine: 'action', args: recu });
      fini(refus ? 'refus' : 'bug', x?.message);
      return { ok: false, erreur: x?.message || 'Erreur inconnue.' };
    }
  });
}

async function demarrer() {
  await app.whenReady();
  etat = lireJson(chemins.etat) ?? {};
  creerMenu();
  verrouiller();
  servirInterface();

  service = await ouvrirAvecSecours({ chemins, demander, surErreur: noterErreur });
  if (!service) return quitter();
  reprendreAuDemarrage({ service, chemins, livrees: REGLES, surErreur: noterErreur });
  service.surChangement(() => { prevenir('donnees'); claude?.surDonnees(); });
  sauvegardes = creerSauvegardes({ service, chemins, surErreur: noterErreur });

  claude = creerClaude({
    service, chemins, coffre: require('./coffre'), surEtat: (x) => envoyer('claude', x),
    surErreur: (e) => noterErreur(e, { origine: 'claude' }),
    // En essai seulement : un faux serveur à la place du vrai.
    adresse: (!app.isPackaged && process.env.DEUXKSNO_CLAUDE) || undefined,
  });
  await claude.ouvrir();

  // Pour que le serveur MCP sache quoi relancer. Seulement la vraie application installée.
  if (app.isPackaged) {
    try { ecrireFichier(chemins.exe, process.execPath); } catch (e) { noterErreur(e); }
  }
  try {
    pont = await creerPont({
      service, dossier: chemins.donnees, exe: process.execPath, version: app.getVersion(), redige: () => claude.redige(),
      surErreur: (e, demande) => noterErreur(e, { origine: 'claude', args: demande?.args }),
      surDemande: ({ outil, ms, etat: comment }) => surveillance.action({ nom: outil, ms, etat: comment, source: 'claude' }),
      surAppel: (quand) => {
        const premier = !etat.dernier_appel;
        if (quand !== etat.dernier_appel) garderEtat({ dernier_appel: quand });
        if (premier) prevenir('donnees'); // « À relier » devient « Relié »
      },
    });
  } catch (e) {
    noterErreur(e); // l'application marche sans Claude, et infosClaude() le dit
  }

  maj = brancherMaj();
  brancherInterface(creerApi({
    maj, service, chemins, sauvegardes, livres: LIVRES, fenetre: () => fenetre, pont: () => pont,
    dernierAppel: () => etat.dernier_appel ?? null, surReglages: lancerAuDemarrage,
    arreter, relancer, surErreur: noterErreur, surveillance, claude,
  }));
  surveillance.brancher({ service, sauvegardes, pont: () => pont, claude: () => claude, dernierAppel: () => etat.dernier_appel ?? null });
  creerZone();
  creerFenetre({ cachee: Boolean(zone) && process.argv.includes('--discret') });
  veiller();
  if (verification) {
    await verification.lancer({
      surveillance,
      page: async () => {
        for (let n = 0; n < 60; n++) {
          await new Promise((r) => { setTimeout(r, 500); });
          if (await fenetre.webContents.executeJavaScript('Boolean(window.api && document.querySelector("nav, main, form"))').catch(() => false)) return true;
        }
        return false;
      },
    });
    return;
  }
  await maj.demarrer();
}

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.commandLine.appendSwitch('lang', 'fr');
app.commandLine.appendSwitch('disable-component-update');

let pret = true;
try {
  fs.mkdirSync(chemins.navigateur, { recursive: true });
} catch (e) {
  pret = false;
  app.whenReady().then(() => {
    dialog.showErrorBox('2KSNO', `Impossible de créer le dossier ${chemins.donnees}.\n${e.message}`);
    app.exit(1);
  });
}

if (pret) {
  app.setPath('userData', chemins.navigateur); // avant le verrou : une seule instance par dossier de données
  if (!app.requestSingleInstanceLock() || process.argv.includes('--quitter')) app.exit(0);
  else {
    // --quitter : l'installateur demande à l'application ouverte de se fermer.
    app.on('second-instance', (_e, argv) => (argv.includes('--quitter') ? quitter() : montrer()));
    app.on('activate', montrer);
    app.on('before-quit', () => { quitte = true; });
    app.on('window-all-closed', () => { if (!zone) quitter(); });
    app.on('will-quit', fermerProprement);
    demarrer().catch((e) => {
      noterErreur(e);
      if (verification) { verification.echouer(e); return; }
      dialog.showErrorBox('2KSNO', `2KSNO n'a pas pu démarrer.\n${e.message}`);
      quitter();
    });
  }
}
