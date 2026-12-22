// Tout ce qui sort de l'interface passe ici, par window.api.
const cache = new Map();

/** L'apostrophe courbe, partout la même : le cœur de l'application écrit la droite. */
export const joli = (t) => (typeof t === 'string' ? t.replace(/(?<=\p{L})'(?=\p{L})/gu, '’') : t);
/** Electron ajoute parfois un préfixe technique au message : on ne garde que la phrase. */
export function phrase(e) {
  return joli(String(e?.message ?? e ?? 'Erreur inconnue'))
    .replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^(?:\w*Error|ErreurMetier):\s*/, '').trim();
}

// Les erreurs rendues par l'application : elle les a déjà notées elle-même. Les autres sont des bugs de l'interface.
const connues = new WeakSet();
export const vientDeLApplication = (e) => typeof e === 'object' && e !== null && connues.has(e);

/** Un refus normal fait par l'interface elle-même (une case mal remplie) : pas un bug non plus. */
export const refus = (texte) => { const e = new Error(texte); connues.add(e); return e; };

async function demander(fn) {
  try { return await fn(); } catch (e) { if (e instanceof Error) connues.add(e); throw e; }
}
/** Une méthode du service. */
export const appel = (nom, args) => demander(() => window.api.appel(nom, args ?? {}));
/** window.api[nom](args) : dossiers, sauvegardes, presse-papiers… */
export const systeme = (nom, args) => demander(() => window.api[nom](args));
/** window.api.console[nom](args) : la console de contrôle. */
export const controle = (nom, args) => demander(() => window.api.console[nom](args));
/** window.api.claude[nom](args) : les réponses écrites par Claude. */
export const claudeApi = (nom, args) => demander(() => window.api.claude[nom](args));
/** window.api.maj[nom](args) : les mises à jour. */
export const majApi = (nom, args) => demander(() => window.api.maj[nom](args));
/** Remet l'état d'avant un geste. `r` : ce que le geste a rendu, avec son identifiant `annulation`. */
export const defaire = (r) => appel('annulerAction', { annulation: r.annulation });

/** Lecture gardée jusqu'au prochain changement : deux parties de l'écran ne demandent pas deux fois la même chose. */
export function lire(nom, args) {
  const cle = `${nom} ${JSON.stringify(args ?? {})}`;
  if (!cache.has(cle)) {
    const p = appel(nom, args);
    cache.set(cle, p);
    p.catch(() => cache.get(cle) === p && cache.delete(cle));
  }
  return cache.get(cle);
}
export const oublierLectures = () => cache.clear();

let rafraichir = () => {};
export const brancherRafraichir = (fn) => { rafraichir = fn; };
/** À appeler après une écriture, ou pour redemander les données. */
export function toutRafraichir() {
  oublierLectures();
  return rafraichir();
}
