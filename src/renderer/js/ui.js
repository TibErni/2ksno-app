// Petits éléments communs : boutons, menus, feuilles, messages, champs.
import { h, brouillon } from './dom.js';
import { icone } from './icones.js';
import { joli, phrase, systeme, toutRafraichir } from './api.js';
import { signaler } from './surveillance.js';
import { initiale, teinte } from './format.js';

// ---------- Petits messages ----------

/** annuler : fonction facultative, affichée comme un bouton. Un seul message à la fois : le nouveau remplace l'ancien. `champ` : la clé du champ refusé. */
export function toast(texte, { erreur = false, annuler, libelle = 'Annuler', champ: duChamp = null } = {}) {
  const zone = document.getElementById('toasts');
  let minuteur;
  const fermer = () => { clearTimeout(minuteur); el.remove(); };
  const armer = () => { clearTimeout(minuteur); minuteur = setTimeout(fermer, erreur || annuler ? 8000 : 3500); };
  const el = h('div', { class: `toast${erreur ? ' toast-erreur' : ''}`, role: erreur ? 'alert' : null, onpointerenter: () => clearTimeout(minuteur), onpointerleave: armer },
    erreur && icone('alerte', 18),
    h('span', { class: 'toast-texte' }, joli(texte)),
    annuler && h('button', { class: 'texte-bouton', type: 'button', onclick: () => { fermer(); annuler(); } }, libelle),
    erreur && h('button', { class: 'rond-bouton', type: 'button', 'aria-label': 'Fermer ce message', onclick: fermer }, icone('fermer', 16)));
  Object.assign(el, { fermer, duChamp, ne: Date.now() });
  for (const x of [...zone.children]) x.fermer();
  zone.append(el);
  if (zone.matches(':popover-open')) zone.hidePopover();
  zone.showPopover(); // repasse au-dessus des feuilles ouvertes
  armer();
}
/** Une erreur : la phrase à l'écran, et la console si c'est un bug de l'interface. */
export function rater(e, options = {}) {
  signaler(e);
  toast(phrase(e), { ...options, erreur: true });
}
const erreursVues = () => [...document.querySelectorAll('.toast-erreur')];
/** Le champ est corrigé : son erreur n'a plus rien à faire là. */
const oublierErreur = (cle) => erreursVues().filter((x) => x.duChamp === cle).forEach((x) => x.fermer());
/** On change d'écran : les messages restent derrière, sauf celui que ce geste vient de provoquer (un champ quitté en cliquant ailleurs). */
export const oublierMessages = () => [...document.querySelectorAll('.toast')].filter((x) => Date.now() - x.ne > 1000).forEach((x) => x.fermer());

/** Lance une écriture : erreur lisible si elle échoue, sinon message facultatif puis redessin. Rend le résultat, ou undefined. `annuler` reçoit ce résultat. */
export async function agir(fn, { ok, annuler, libelle } = {}) {
  try {
    const r = await fn();
    const texte = typeof ok === 'function' ? ok(r) : ok;
    erreursVues().filter((x) => !x.duChamp).forEach((x) => x.fermer()); // réussi : l'erreur d'avant n'est plus vraie
    if (texte) toast(texte, { annuler: annuler && (() => agir(() => annuler(r))), libelle });
    toutRafraichir();
    return r ?? true;
  } catch (e) {
    rater(e);
    return undefined;
  }
}

// ---------- Boutons ----------

/** genre : 'plein' (un seul par écran) | 'gris' | 'texte' | 'danger'. Se bloque pendant que l'action tourne. */
export function bouton(texte, action, { genre = 'gris', ic, cle, titre, class: classe = '', ...props } = {}) {
  const b = h('button', {
    type: 'button', class: `${genre === 'texte' ? 'texte-bouton' : `bouton ${genre}`} ${classe}`, title: titre, data: cle ? { cle } : null, ...props,
    onclick: async (e) => {
      if (b.getAttribute('aria-busy') === 'true') return;
      b.setAttribute('aria-busy', 'true');
      try { await action(e); } finally { b.removeAttribute('aria-busy'); }
    },
  }, ic && icone(ic, 20), h('span', {}, texte));
  return b;
}
export const boutonIcone = (nom, libelle, action, { cle, taille = 24, pleine = false, class: classe = '', ...props } = {}) =>
  h('button', { type: 'button', class: `rond-bouton ${classe}`, 'aria-label': libelle, title: libelle, data: cle ? { cle } : null, onclick: action, ...props }, icone(nom, taille, { pleine }));

export async function copier(texte, dit = 'Copié. Colle-le dans Claude.') {
  try { await systeme('copier', texte); toast(dit); return true; } catch (e) { rater(e); return false; }
}
/** Un ordre à dire à Claude, copié d'un geste. */
export const copierOrdre = (texte) => copier(texte, `« ${texte} » est copié. Colle-le dans Claude.`);
/** Ouvre un écran depuis n'importe où : app.js écoute. */
export const irA = (ecran, params) => document.dispatchEvent(new CustomEvent('aller', { detail: { ecran, params } }));
export const ouvrirLien = (url) => systeme('ouvrirLien', url).catch(rater);
export const ouvrirDossier = (args) => systeme('ouvrirDossier', args).catch(rater);

/**
 * La photo d'un artiste. anneau : 'pret' (trois réponses de Claude attendent) | 'ecrit' (Claude écrit) | null.
 * trie : le petit point vert, dans « Tous ». taille : 28, 44, 96, sinon celle de la liste.
 */
export const rond = (pseudo, { anneau, trie, taille, deuxieme } = {}) => h('span', { class: `rond${taille ? ` rond-${taille}` : ''}${anneau ? ` anneau-${anneau}` : ''}`, 'aria-hidden': 'true', vars: { '--teinte': teinte(pseudo) } },
  h('span', { class: deuxieme && 'deux' }, h('span', {}, initiale(pseudo), deuxieme && h('span', { class: 'lettre-2' }, deuxieme))), trie && h('i', { class: 'pastille' }));
export const troisPoints = () => h('span', { class: 'trois-points', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));

/** Choix parmi quelques options, une seule active : une seule commande, flèches pour changer. options : [[valeur, contenu, nom lu], …] */
export function segments(libelle, options, actif, choisir, { cle, class: classe = '' } = {}) {
  const connu = options.some(([v]) => v === actif);
  const bouger = (e) => {
    const pas = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!pas && e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    const i = options.findIndex(([v]) => `${cle}-${v}` === e.target.dataset.cle);
    const [v] = options[(i + (pas ?? 0) + options.length) % options.length];
    if (v === actif) return;
    choisir(v);
    document.querySelector(`[data-cle="${CSS.escape(`${cle}-${v}`)}"]`)?.focus();
  };
  return h('div', { class: `segments ${classe}`, role: 'radiogroup', 'aria-label': libelle, onkeydown: bouger }, options.map(([v, contenu, nom], i) =>
    h('span', { role: 'radio', class: 'segment', 'aria-checked': String(v === actif), 'aria-label': nom, tabindex: v === actif || (!connu && !i) ? 0 : -1, data: { cle: `${cle}-${v}` }, onclick: () => v !== actif && choisir(v) }, contenu)));
}

export const interrupteur = (libelle, actif, changer, { cle } = {}) =>
  h('button', { type: 'button', role: 'switch', class: 'interrupteur', 'aria-checked': String(Boolean(actif)), 'aria-label': libelle, title: libelle, data: cle ? { cle } : null, onclick: () => changer(!actif) }, h('i', { 'aria-hidden': 'true' }));

// ---------- Listes : un groupe arrondi, une ligne par chose ----------

export const groupe = (titre, ...lignes) => {
  const contenu = lignes.flat(Infinity).filter(Boolean);
  return contenu.length > 0 && h('section', { class: 'groupe' }, titre && h('h2', { class: 'groupe-titre' }, titre), h('div', { class: 'groupe-corps' }, contenu));
};
/** Une ligne à toucher. valeur : le mot gris à droite. chevron : elle ouvre quelque chose. */
export function ligne(texte, action, { valeur, detail, ic, chevron = false, danger = false, alerte = false, actif = false, cle, titre } = {}) {
  const contenu = [ic && icone(ic),
    h('span', { class: 'ligne-texte' }, h('span', { class: 'ligne-nom' }, texte), detail && h('span', { class: 'ligne-detail' }, detail)),
    alerte && h('span', { class: 'point-rouge', role: 'img', 'aria-label': 'à regarder' }),
    valeur && h('span', { class: 'ligne-valeur' }, valeur), chevron && icone('avant', 16)];
  if (!action) return h('div', { class: 'ligne' }, contenu);
  return h('button', { type: 'button', class: `ligne${danger ? ' ligne-danger' : ''}`, title: titre, 'aria-current': actif ? 'page' : null, data: cle ? { cle } : null, onclick: action }, contenu);
}

const ouverts = new Set(); // replis dépliés, gardés d'un redessin et d'une visite à l'autre
/** Un bloc replié. `surOuvrir` : appelé quand il s'ouvre. */
export const repli = (id, titre, compte, contenu, surOuvrir) => h('details', { class: 'repli', open: ouverts.has(id), ontoggle: (e) => { if (e.target.open) { ouverts.add(id); surOuvrir?.(); } else ouverts.delete(id); } },
  h('summary', { data: { cle: `repli-${id}` } }, h('span', {}, titre), compte !== null && h('span', { class: 'second' }, compte), icone('bas', 16)), contenu);
export const deplie = (id) => ouverts.has(id);

// ---------- Menu « ··· » ----------

/** items : [{ texte, action, danger, coche, valeur }], null pour un trait. Se ferme en touchant ailleurs ou avec Échap. */
export function menu(ancre, items, libelle = 'Options') {
  const deja = document.querySelector('.menu');
  if (deja) { deja.fermer(); if (deja.ancre === ancre) return; }
  const boutons = [];
  const m = h('div', {
    class: 'menu', role: 'menu', popover: 'auto', 'aria-label': libelle,
    ontoggle: (e) => { if (e.newState === 'closed') m.fermer(); },
    onkeydown: (e) => {
      const pas = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (e.key === 'Escape') { e.stopPropagation(); m.fermer(); ancre.focus({ preventScroll: true }); return; }
      if (e.key === 'Tab') { m.fermer(); return; }
      e.stopPropagation();
      if (!pas) return;
      e.preventDefault();
      boutons[(boutons.indexOf(document.activeElement) + pas + boutons.length) % boutons.length].focus();
    },
  }, items.filter((x) => x !== undefined && x !== false).map((x) => {
    if (x === null) return h('hr');
    const b = h('button', { type: 'button', role: x.coche === undefined ? 'menuitem' : 'menuitemradio', 'aria-checked': x.coche === undefined ? null : String(x.coche), class: x.danger ? 'danger' : '', onclick: () => { m.fermer(); ancre.focus({ preventScroll: true }); x.action(); } },
      h('span', {}, x.texte), x.valeur && h('span', { class: 'second' }, x.valeur), x.coche && icone('fait', 18));
    boutons.push(b);
    return b;
  }));
  m.ancre = ancre;
  m.fermer = () => { if (!m.isConnected) return; ancre.setAttribute('aria-expanded', 'false'); m.remove(); };
  document.body.append(m);
  m.showPopover();
  ancre.setAttribute('aria-expanded', 'true');
  if (!document.body.classList.contains('petit')) {
    const a = ancre.getBoundingClientRect();
    const { width, height } = m.getBoundingClientRect();
    const dessous = a.bottom + 6 + height <= window.innerHeight - 8;
    m.style.left = `${Math.max(8, Math.min(a.left + (a.left + width > window.innerWidth - 8 ? a.width - width : 0), window.innerWidth - width - 8))}px`;
    m.style.top = `${dessous ? a.bottom + 6 : Math.max(8, a.top - 6 - height)}px`;
  }
  boutons[0]?.focus({ preventScroll: true });
}
/** Le bouton « ··· ». `items()` est relu à chaque ouverture. */
export const boutonMenu = (libelle, items, { cle, ic = 'points' } = {}) =>
  boutonIcone(ic, libelle, (e) => menu(e.currentTarget, items(), libelle), { cle, 'aria-haspopup': 'menu', 'aria-expanded': 'false' });

// ---------- Champs ----------

const refus = new Map(); // cle → la phrase du refus

/**
 * Champ qui s'enregistre quand on le quitte. Ce qui est tapé reste en brouillon tant que ce n'est pas enregistré.
 * Une valeur refusée garde son cadre rouge, même quand le champ est recréé.
 * `maj(valeur)` met à jour l'affichage sans toucher à une saisie en cours.
 */
export function champ({ cle, valeur, type = 'text', multi = false, enregistrer, libelle, ...props }) {
  let connue = valeur ?? '';
  const el = h(multi ? 'textarea' : 'input', {
    class: `saisie${multi ? ' saisie-multi' : ''}`, type: multi ? null : type, 'aria-label': libelle, autocomplete: 'off', spellcheck: 'false', data: { cle }, ...props,
    oninput: () => { brouillon.noter(cle, el.value); montrerRefus(null); marquerVide(); },
    onkeydown: (e) => {
      if (e.key === 'Enter' && !e.isComposing && (!multi || e.ctrlKey)) { e.preventDefault(); el.blur(); }
      if (e.key === 'Escape' && brouillon.existe(cle)) { e.stopPropagation(); brouillon.oublier(cle); el.value = connue; montrerRefus(null); oublierErreur(cle); }
    },
    onchange: async () => {
      if (!el.isConnected) return;
      const v = el.value.trim();
      if (v === String(connue)) { brouillon.oublier(cle); montrerRefus(null); oublierErreur(cle); return; }
      try {
        await enregistrer(v === '' ? null : v);
        connue = v;
        oublierErreur(cle);
        if (brouillon.lire(cle)?.trim() === v) brouillon.oublier(cle);
        el.classList.add('enregistre');
        setTimeout(() => el.classList.remove('enregistre'), 1200);
        toutRafraichir();
      } catch (e) {
        montrerRefus(phrase(e));
        rater(e, { champ: cle });
      }
    },
  });
  const marquerVide = () => { if (type === 'date') el.toggleAttribute('data-vide', !el.value); };
  const aide = props.title ?? null;
  function montrerRefus(texte) {
    if (texte) { refus.set(cle, texte); el.setAttribute('aria-invalid', 'true'); el.title = `Pas enregistré. ${texte}`; } else {
      refus.delete(cle);
      el.removeAttribute('aria-invalid');
      if (aide) el.title = aide; else el.removeAttribute('title');
    }
  }
  el.value = brouillon.lire(cle) ?? connue;
  if (refus.has(cle)) montrerRefus(brouillon.existe(cle) ? refus.get(cle) : null);
  marquerVide();
  el.maj = (v) => {
    const neuve = v ?? '';
    if (String(neuve) === String(connue)) return;
    connue = neuve;
    if (!brouillon.existe(cle)) el.value = connue;
    marquerVide();
  };
  return el;
}

// ---------- Feuilles ----------

/** Ouvre une feuille. `construire(fermer)` rend son contenu. La promesse rend ce qui est passé à fermer(). `peutPartir()` : vrai si toucher à côté peut la fermer. */
export function feuille(titre, construire, { classe = '', peutPartir = () => true } = {}) {
  return new Promise((resoudre) => {
    let resultat;
    const retour = document.activeElement;
    const d = h('dialog', { class: `feuille ${classe}`, 'aria-label': titre,
      onpointerdown: (e) => { if (e.target === d && peutPartir()) d.close(); },
      onclose: () => {
        d.remove();
        if (retour?.isConnected) retour.focus({ preventScroll: true });
        else if (retour?.dataset?.cle) document.querySelector(`[data-cle="${CSS.escape(retour.dataset.cle)}"]`)?.focus({ preventScroll: true });
        resoudre(resultat);
      } });
    const fermer = (v) => { resultat = v; d.close(); };
    d.append(h('div', { class: 'feuille-corps' }, construire(fermer)));
    document.body.append(d);
    d.showModal();
  });
}
export const enTeteFeuille = (titre, gauche, droite) => h('header', { class: 'feuille-tete' }, h('div', {}, gauche), h('h2', {}, titre), h('div', {}, droite));

/** Une question, deux réponses. */
export const confirmer = (titre, texte, oui, { danger = false, non = 'Annuler' } = {}) => feuille(titre, (fermer) => [
  h('h2', { class: 'question' }, titre), texte && h('p', { class: 'question-texte' }, texte),
  h('div', { class: 'question-boutons' },
    h('button', { type: 'button', class: danger ? 'non-merci' : 'oui', onclick: () => fermer(true) }, oui),
    h('button', { type: 'button', autofocus: true, onclick: () => fermer(false) }, non)),
], { classe: 'feuille-question' });

/**
 * Formulaire en feuille. champs : [{nom, libelle, type, valeur, options, liste, raccourcis}] ; type 'texte' (plusieurs lignes), 'coche', 'choix', 'date'…
 * `surChange(nom, entrees, sortie)` : un champ vient de changer (ou d'être quitté, si `sortie`), `entrees` donne chaque élément par son nom.
 * `envoyer(valeurs, avertir)` peut échouer : la phrase s'affiche dans la feuille, rien de tapé n'est perdu.
 * `garde` : clé de brouillon, pour retrouver sa saisie en rouvrant. `lignes` : autres lignes, sous les champs.
 */
export function formulaire(titre, champs, oui, envoyer, options = {}) {
  const { intro, supprimer, surChange, garde, lignes = () => [], reprise } = options;
  const gardees = reprise ?? (garde && brouillon.lire(garde)) ?? {};
  let modifie = Boolean(reprise);
  let fini = false;
  const entrees = new Map();
  const valeurs = () => Object.fromEntries([...entrees].map(([nom, f]) => [nom, f()]));
  const noter = () => { modifie = true; if (garde) brouillon.noter(garde, valeurs()); };
  const promesse = feuille(titre, (fermer) => {
    const elements = {};
    const nomDe = (el) => Object.keys(elements).find((nom) => elements[nom] === el);
    const faute = h('p', { class: 'faute', role: 'alert', hidden: true });
    const dire = (texte) => { faute.textContent = texte ?? ''; faute.hidden = !texte; };
    const rangees = champs.filter(Boolean).map((c) => {
      const depart = c.nom in gardees ? gardees[c.nom] : c.valeur;
      let el;
      if (c.type === 'coche') {
        el = h('input', { type: 'checkbox', class: 'bascule', role: 'switch' });
        el.checked = Boolean(depart);
        entrees.set(c.nom, () => el.checked);
      } else if (c.type === 'choix') {
        let choisi = depart;
        const boite = h('div', { class: 'champ-choix' });
        const montrer = () => boite.replaceChildren(segments(c.libelle, c.options, choisi, (v) => { choisi = v; montrer(); noter(); surChange?.(c.nom, elements); }, { cle: `choix-${c.nom}` }));
        montrer();
        Object.defineProperty(boite, 'value', { get: () => choisi });
        elements[c.nom] = boite;
        entrees.set(c.nom, () => choisi);
        return boite;
      } else {
        el = c.type === 'texte' ? h('textarea', { rows: c.rangs ?? 3, placeholder: c.exemple ?? c.libelle, spellcheck: 'false' })
          : h('input', { type: c.type ?? 'text', placeholder: c.exemple, min: c.min, autocomplete: 'off', spellcheck: 'false', inputmode: c.chiffres ? 'decimal' : null, list: c.liste ? `liste-${c.nom}` : null });
        el.value = depart ?? '';
        entrees.set(c.nom, () => (el.value.trim() === '' ? null : el.value.trim()));
      }
      if (c.premier) el.setAttribute('autofocus', '');
      elements[c.nom] = el;
      return h('label', { class: `champ champ-${c.type ?? 'text'}`, data: { champ: c.nom }, hidden: c.cache }, h('span', { class: c.type === 'texte' && c.seul ? 'cache' : 'champ-nom' }, c.libelle), el,
        c.liste && h('datalist', { id: `liste-${c.nom}` }, c.liste.map((v) => h('option', { value: v }))),
        c.raccourcis && h('span', { class: 'raccourcis' }, c.raccourcis.map(([t, v]) => h('button', { type: 'button', class: 'bouton gris petit-bouton', onclick: () => { el.value = v; noter(); } }, t))));
    });
    const valider = h('button', { type: 'submit', class: 'texte-bouton' }, oui);
    return h('form', {
      class: 'formulaire', novalidate: true, oninput: noter,
      onkeydown: (e) => { if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); e.currentTarget.requestSubmit(); } },
      onchange: (e) => surChange?.(nomDe(e.target), elements),
      onfocusout: (e) => surChange?.(nomDe(e.target), elements, true),
      onsubmit: async (e) => {
        e.preventDefault();
        if (valider.disabled) return;
        valider.disabled = true;
        dire(null);
        try {
          // « avertir » : une dernière question avant d'enregistrer. Le même geste, refait, passe.
          const r = await envoyer(valeurs(), (texte, nom) => { dire(texte); elements[nom]?.focus(); return AVERTI; });
          if (r === AVERTI) return;
          fini = true;
          if (garde) brouillon.oublier(garde);
          toutRafraichir();
          fermer(r ?? true);
        } catch (err) { signaler(err); dire(phrase(err)); } finally { valider.disabled = false; }
      },
    }, enTeteFeuille(titre, bouton('Annuler', () => { fini = true; if (garde) brouillon.oublier(garde); fermer(undefined); }, { genre: 'texte' }), valider),
    intro && h('p', { class: 'feuille-intro' }, intro), h('div', { class: 'groupe-corps' }, rangees), faute, lignes(fermer),
    supprimer && h('div', { class: 'groupe-corps' }, ligne(supprimer.libelle, () => { fini = true; supprimer.action(fermer); }, { danger: true })));
  }, { peutPartir: () => !modifie || Boolean(garde) });
  promesse.then(() => {
    if (fini || !modifie || garde) return;
    // Fermée avec Échap : rien n'est perdu.
    const tapees = valeurs();
    toast('Tes changements ne sont pas enregistrés.', { libelle: 'Les reprendre', annuler: () => { formulaire(titre, champs, oui, envoyer, { ...options, reprise: tapees }); } });
  });
  return promesse;
}
const AVERTI = Symbol('averti');
