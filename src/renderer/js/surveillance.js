// Ce qui ne va pas : les bugs de l'interface partent à la console de contrôle, et Paramètres montre un point rouge.
import { appel, controle, phrase, systeme, vientDeLApplication } from './api.js';
import { infosClaude, reponses } from './claude.js';

let ecran = () => '';
let dernier = { texte: '', quand: 0 };

/** Signale un bug de l'interface. Une erreur rendue par l'application n'est pas renvoyée : elle l'a déjà notée. */
export function signaler(e, origine = 'interface') {
  if (vientDeLApplication(e)) return;
  const message = phrase(e);
  if (/^ResizeObserver loop/.test(message)) return; // simple remarque du navigateur
  if (message === dernier.texte && Date.now() - dernier.quand < 2000) return; // une erreur en rafale ne compte pas cent fois
  dernier = { texte: message, quand: Date.now() };
  controle('signaler', { origine, message, pile: e?.stack ?? null, ecran: ecran() }).catch(() => console.error(e)); // pas les deux : Electron lit aussi la console de la page
}

export function surveiller(nomEcran) {
  ecran = nomEcran;
  window.addEventListener('error', (e) => { signaler(e.error ?? e.message); });
  window.addEventListener('unhandledrejection', (e) => { signaler(e.reason, 'promesse'); });
}

// ---------- Les points rouges de Paramètres ----------

/** { claude, donnees, console, regles } : true quand il faut y regarder. `teste` : les tests de la console ont déjà tourné. */
export async function lireSante() {
  const [claude, sauvegardes, console, regles] = await Promise.all([
    infosClaude(), systeme('sauvegardes').catch((e) => ({ probleme: phrase(e) })), controle('etat').catch(() => null), appel('etatRegles').catch(() => null),
  ]);
  return {
    claude: !claude.pont || !claude.dernier_appel || Boolean(reponses()?.erreur && !reponses().erreur.pseudo),
    regles: regles?.etat === 'manquantes',
    donnees: Boolean(sauvegardes?.probleme || sauvegardes?.copie?.message),
    console: (console?.problemes ?? 0) > 0,
    teste: Boolean(console?.derniere),
  };
}
