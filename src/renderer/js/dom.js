// Fabrique d'éléments. Toute donnée passe par un nœud texte : jamais de HTML interprété.
const SVG = 'http://www.w3.org/2000/svg';

/** h('button', {class, data:{…}, onclick, 'aria-…'}, ...enfants). null et false sont ignorés. */
export function h(type, props, ...enfants) {
  const el = document.createElement(type);
  for (const [cle, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (cle === 'class') el.className = v;
    else if (cle === 'data') Object.assign(el.dataset, v);
    else if (cle === 'vars') for (const [nom, val] of Object.entries(v)) el.style.setProperty(nom, val);
    else if (typeof v === 'function') el.addEventListener(cle.slice(2), v);
    else el.setAttribute(cle, v === true ? '' : v);
  }
  el.append(...enfants.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

export function svg(type, attributs, ...enfants) {
  const el = document.createElementNS(SVG, type);
  for (const [cle, v] of Object.entries(attributs ?? {})) el.setAttribute(cle, v);
  el.append(...enfants.flat());
  return el;
}

// ---------- Redessin sans rien casser ----------

let enComposition = false; // dictée vocale ou accent en cours de frappe
document.addEventListener('compositionstart', () => { enComposition = true; });
document.addEventListener('compositionend', () => { enComposition = false; });
export const saisieOccupee = () => enComposition;

/**
 * Accorde les enfants de `parent` à `items`. Un bloc dont la signature n'a pas changé garde son nœud,
 * donc son défilement, sa sélection et ses champs.
 */
export function accorder(parent, items, { cle, signature = JSON.stringify, creer }) {
  const avant = parent.blocs ?? new Map();
  const apres = new Map();
  for (const item of items) {
    const k = String(cle(item));
    const s = signature(item);
    const connu = avant.get(k);
    if (connu && connu.s === s) apres.set(k, connu);
    else {
      const n = creer(item);
      connu?.n.replaceWith(n);
      apres.set(k, { s, n });
    }
  }
  for (const [k, b] of avant) if (!apres.has(k)) b.n.remove();
  let ref = parent.firstChild;
  for (const { n } of apres.values()) {
    if (n === ref) ref = ref.nextSibling;
    else parent.insertBefore(n, ref);
  }
  parent.blocs = apres;
}

const visible = (el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + 8, r.top + 8)); };
/** Redessine, puis rend le focus et le curseur au champ (retrouvé par data-cle). S'il était visible, il le reste. */
export function garderFocus(fn) {
  const actif = document.activeElement;
  const cle = actif?.dataset?.cle;
  const vu = Boolean(cle) && visible(actif);
  let sel = null;
  try { if (cle && actif.selectionStart !== null) sel = [actif.selectionStart, actif.selectionEnd, actif.scrollTop]; } catch { /* champ sans curseur */ }
  fn();
  if (!cle || (document.activeElement === actif && actif.isConnected)) return;
  const neuf = document.querySelector(`[data-cle="${CSS.escape(cle)}"]`);
  if (!neuf) return;
  neuf.focus({ preventScroll: true });
  if (vu && !visible(neuf)) neuf.scrollIntoView({ block: 'center' });
  try { if (sel) { neuf.setSelectionRange(sel[0], sel[1]); neuf.scrollTop = sel[2]; } } catch { /* idem */ }
}

// ---------- Brouillons : ce qui est tapé survit aux redessins et aux changements d'écran ----------

const brouillons = new Map();
export const brouillon = {
  lire: (cle) => brouillons.get(cle),
  noter: (cle, v) => brouillons.set(cle, v),
  oublier: (cle) => brouillons.delete(cle),
  existe: (cle) => brouillons.has(cle),
  /** Les textes pas encore enregistrés. La recherche ne compte pas. */
  cles: () => [...brouillons.keys()].filter((cle) => !['recherche', 'console-note'].includes(cle)),
};
