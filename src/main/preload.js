'use strict';
// Le seul lien entre l'interface et l'application : window.api. Tourne dans le bac à sable.
const { contextBridge, ipcRenderer } = require('electron');

/** L'apostrophe courbe, comme dans le reste de l'interface. */
const joli = (t) => (typeof t === 'string' ? t.replace(/(?<=\p{L})'(?=\p{L})/gu, '’') : t);
/** Un état de claude ou de maj : son erreur se lit à l'écran. */
const joliEtat = (x) => (!x?.erreur ? x : { ...x, erreur: typeof x.erreur === 'string' ? joli(x.erreur) : { ...x.erreur, texte: joli(x.erreur.texte) } });

/** Appelle l'application. Les erreurs arrivent avec leur message français, sans le préfixe d'Electron. */
async function demander(action, args) {
  const r = await ipcRenderer.invoke('2ksno', action, args);
  if (!r.ok) throw new Error(joli(r.erreur));
  return r.valeur;
}
const action = (nom) => (args) => demander(nom, args);
const actionEtat = (nom) => (args) => demander(nom, args).then(joliEtat);

/** Appelle cb à chaque signal de l'application. Rend une fonction pour arrêter. */
const ecouterSignal = (canal, lire = (x) => x) => (cb) => {
  const ecouter = (_evenement, info) => cb(lire(info));
  ipcRenderer.on(canal, ecouter);
  return () => { ipcRenderer.off(canal, ecouter); };
};

contextBridge.exposeInMainWorld('api', {
  appel: (nom, args) => demander('appel', { nom, args }),
  /** cb({ raison }) : 'donnees' (quelque chose a changé) ou 'minuit' (nouveau jour). */
  surChangement: ecouterSignal('changement'),
  choisirDossier: action('choisirDossier'),
  analyserImport: action('analyserImport'),
  confirmerImport: action('confirmerImport'),
  exporter: action('exporter'),
  reprendreRegles: action('reprendreRegles'),
  sauvegardes: action('sauvegardes'),
  sauvegarderMaintenant: action('sauvegarderMaintenant'),
  remettreSauvegarde: action('remettreSauvegarde'),
  choisirCopie: action('choisirCopie'),
  ouvrirDossier: action('ouvrirDossier'),
  ouvrirLien: action('ouvrirLien'),
  copier: action('copier'),
  infosClaude: action('infosClaude'),
  installerClaude: action('installerClaude'),
  version: action('version'),
  /** Les réponses écrites par Claude. surEtat(cb) : cb(etat) à chaque changement, 10 fois par seconde au plus. */
  claude: {
    etat: actionEtat('claudeEtat'),
    poserCle: actionEtat('claudePoserCle'),
    retirerCle: actionEtat('claudeRetirerCle'),
    regler: actionEtat('claudeRegler'),
    proposer: action('claudeProposer'),
    proposerTout: action('claudeProposerTout'),
    annuler: action('claudeAnnuler'),
    surEtat: ecouterSignal('claude', joliEtat),
  },
  /** Les mises à jour à distance. surEtat(cb) : cb(etat) à chaque changement. */
  maj: {
    etat: actionEtat('majEtat'),
    chercher: actionEtat('majChercher'),
    installer: action('majInstaller'),
    surEtat: ecouterSignal('maj', joliEtat),
  },
  /** La console de contrôle. surEtat(cb) : cb(etat) quand les tests commencent ou finissent, et à chaque incident. */
  console: {
    etat: action('consoleEtat'),
    lancer: action('consoleLancer'),
    rapport: action('consoleRapport'),
    signaler: action('consoleSignaler'),
    effacer: action('consoleEffacer'),
    surEtat: ecouterSignal('console'),
  },
});
