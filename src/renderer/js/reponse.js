// La réponse, en bas de la conversation : une version à la fois, modifiable sur place, et un seul bouton.
import { h, accorder, brouillon, saisieOccupee } from './dom.js';
import { icone } from './icones.js';
import { appel, joli } from './api.js';
import { agir, bouton, boutonMenu, copierOrdre, enTeteFeuille, feuille, irA, menu, segments, troisPoints } from './ui.js';
import { aDesCrochets, accord, majuscule } from './format.js';
import { abandonner, dm, estPret, motDe, rangerMessage, reactiver, trier } from './gestes.js';
import { CONSIGNES, arreter, autreConsigne, enCours, fauteDe, peutProposer, proposer, seRegle, texteDe, viseDe } from './claude.js';
import { signaler } from './surveillance.js';

const LETTRES = ['A', 'B', 'C'];
const PAUSE_RELECTURE = 350; // ms sans frappe

// Gardés d'un écran à l'autre : ce que Sno regarde et ce qu'il a tapé, par artiste.
const vues = new Map(); // pseudo → 'A' | 'B' | 'C' | 'libre'
const tapes = new Map(); // pseudo → { A: {texte, depart, proposition, rang}, libre: {texte, rang}, autres: [textes mis de côté] }
let rang = 0; // l'ordre de frappe : le plus récent gagne
const deplaces = new Set(); // sa saisie est devenue un texte à lui, car Claude a changé les versions
const relectures = new Map(); // pseudo → { texte, points }

/** Où Sno a commencé un texte sans le valider ni l'enregistrer : ['@pseudo', 'Paramètres'…]. */
export const saisiesGardees = () => [
  ...[...tapes].filter(([, b]) => b.autres?.length || [...LETTRES, 'libre'].some((v) => b[v]?.texte.trim())).map(([pseudo]) => `@${pseudo}`),
  ...new Set(brouillon.cles().map((cle) => (/^(?:regle|reg|rout)-/.test(cle) ? 'Paramètres' : /^fiche-(.+)-[a-z_]+$/.test(cle) ? `la fiche de @${/^fiche-(.+)-[a-z_]+$/.exec(cle)[1]}` : 'un formulaire'))),
];

const brouillonsDe = (pseudo) => { if (!tapes.has(pseudo)) tapes.set(pseudo, {}); return tapes.get(pseudo); };
const ordrePreparer = (pseudo) => copierOrdre(`prépare les réponses pour @${pseudo}`);

/** Annule la validation. Si le texte était celui de Sno, il revient dans le champ : souvent, il veut juste corriger un mot. */
export async function devalider(l) {
  const r = await appel('annulerValidation', { pseudo: l.pseudo });
  const depart = l.proposition?.versions?.[r.version]?.texte ?? '';
  const v = r.version ?? 'libre';
  vues.set(l.pseudo, v);
  if (r.texte && r.texte !== depart) brouillonsDe(l.pseudo)[v] ??= { texte: r.texte, depart, proposition: l.proposition?.id ?? null, rang: ++rang };
  return r;
}

/**
 * `suivant()` : appelé après une validation, il ouvre l'artiste suivant et rend une fonction pour revenir ici.
 * Rend { el, maj(l), suivre(), tourner(pas), … }. `l` : {pseudo, femme, remarque, proposition, etape, a_trier, raisons, messages}.
 */
export function monterReponse(pseudo, { suivant }) {
  const mot = h('div', { class: 'mot' });
  const choix = h('div', { class: 'versions' });
  const points = h('ul', { class: 'relecture', 'aria-live': 'polite' });
  const cle = `texte-${pseudo}`;
  let l = null;
  let minuteur;
  let flux = null; // ce que Claude écrit en ce moment
  let finFlux = null;
  let arrete = false; // Sno a dit stop : on n'attend pas que Claude le confirme
  let vueFlux = 'A';

  const demander = (consigne) => { arrete = false; return proposer(pseudo, consigne); };

  const zone = h('textarea', {
    class: 'champ-reponse', rows: 1, data: { cle }, spellcheck: 'false', placeholder: 'Votre message…',
    // « Texte de Claude » apparaît dès que le texte est modifié, et repart avec la modification.
    oninput: () => { const avant = Boolean(tape()); noter(); if (Boolean(tape()) === avant) etat(); else dessiner(); },
    onfocus: () => { if (!zone.readOnly && aDesCrochets(zone.value) && !tape()) choisirCrochet(); },
    onpaste: () => { if (zone.readOnly) ecrire(); },
    onkeydown: (e) => {
      // Claude écrit, et Sno se met à taper : c'est son texte qui compte.
      if (zone.readOnly && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) ecrire();
      if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); if (!e.repeat && !ok.hidden) ok.click(); }
      if (e.key === 'Escape') { e.stopPropagation(); mettreDeCote(); zone.blur(); }
    },
  });
  const ok = bouton('Valider', () => (aDesCrochets(zone.value) ? choisirCrochet() : valider()), { genre: 'texte', class: 'mot-valider', cle: `valider-${pseudo}` });
  const stop = bouton('Arrêter', () => { arrete = true; flux = null; dessiner(); return arreter(pseudo); }, { genre: 'texte', class: 'mot-valider', cle: `arreter-${pseudo}` });
  const ranger = () => [
    { texte: 'Coller un message reçu', action: () => rangerMessage(l, 'lui') },
    { texte: 'Noter un message envoyé', action: () => rangerMessage(l, '2ksno') },
  ];
  const plus = boutonMenu('Ajouter', () => [
    !peutProposer() && { texte: 'Demander 3 réponses à Claude', action: () => ordrePreparer(pseudo) },
    peutProposer() && !flux && (versions() ? { texte: 'Refaire les réponses', valeur: '›', action: refaire } : { texte: 'Proposer des réponses', action: () => demander() }),
    Boolean(versions()) && { texte: 'Écrire moi-même', action: ecrire }, null, ...ranger(),
  ], { cle: `plus-${pseudo}`, ic: 'ajout' });
  const barre = h('div', { class: 'champ-cadre' }, plus, zone, ok, stop);
  const autre = h('div', { hidden: true }); // prêt à envoyer, ou abandonné
  const el = h('div', { class: 'reponse' }, mot, choix, barre, points, autre);
  brancherGlissement(el, (pas) => tourner(pas));

  /** Refaire, avec un mot de plus si Sno veut. */
  const refaire = () => menu(plus, [
    { texte: 'Trois autres', action: () => demander() },
    ...CONSIGNES.map((texte) => ({ texte, action: () => demander(texte.toLowerCase()) })),
    { texte: 'Autre chose…', action: () => autreConsigne(pseudo) },
  ], 'Refaire les réponses');

  // ---------- Claude écrit ----------

  const aTape = () => ecritLibre() || LETTRES.some((v) => tapes.get(pseudo)?.[v]?.texte.trim());
  /** Le texte de Claude s'écrit dans le champ, sauf si Sno y a déjà le sien. */
  const montreFlux = () => Boolean(flux) && !aTape() && l.etape !== 'Abandonné' && !estPret(l);
  /** Claude a avancé, fini ou raté. À la fin, son dernier texte reste le temps que les versions arrivent. */
  function suivre() {
    const f = enCours(pseudo);
    if (arrete) { arrete = Boolean(f); flux = null; clearTimeout(finFlux); finFlux = null; } else if (f) { if (!flux) vueFlux = 'A'; flux = f; clearTimeout(finFlux); finFlux = null; } else if (flux && fauteDe(pseudo)) flux = null;
    else if (flux) finFlux ??= setTimeout(() => { flux = null; finFlux = null; dessiner(); }, 1200);
    if (l) dessiner();
  }

  const versions = () => (l.proposition?.statut === 'proposee' ? l.proposition.versions : null);
  /** Sno a son propre texte, ou le curseur dans un champ vide pour en écrire un. */
  const ecritLibre = () => { const x = tapes.get(pseudo)?.libre; return Boolean(x && (x.texte.trim() || document.activeElement === zone)); };
  const tape = () => tapes.get(pseudo)?.[vue()];
  function vue() {
    const v = vues.get(pseudo);
    if (!versions()) return 'libre';
    if (v === 'libre' && !ecritLibre()) return l.proposition.preferee ?? 'A';
    return v ?? l.proposition.preferee ?? 'A';
  }
  const depart = () => versions()?.[vue()]?.texte ?? '';

  function noter() {
    const b = brouillonsDe(pseudo);
    const v = vue();
    if (v !== 'libre' && zone.value === depart()) delete b[v];
    else b[v] = { ...b[v], texte: zone.value, depart: b[v]?.depart ?? depart(), proposition: b[v]?.proposition ?? l.proposition?.id ?? null, rang: ++rang };
  }
  function choisirCrochet() {
    const debut = zone.value.search(/[[\]]/);
    const fin = zone.value.indexOf(']', debut);
    zone.focus();
    requestAnimationFrame(() => zone.setSelectionRange(debut, fin < 0 ? debut + 1 : fin + 1));
  }

  /**
   * Claude a changé les versions pendant que Sno en modifiait une : sa saisie devient un texte à lui.
   * Un seul reste dans le champ, le dernier tapé : deux textes collés partiraient ensemble.
   */
  function sauverOrphelins() {
    const b = tapes.get(pseudo);
    const p = l.proposition;
    if (!b || (p?.statut === 'validee' && LETTRES.every((v) => !b[v] || b[v].proposition === p.id))) return;
    const orphelins = LETTRES.filter((v) => b[v] && !(versions() && b[v].proposition === p.id)).map((v) => { const x = b[v]; delete b[v]; return x; }).filter((x) => x.texte.trim());
    if (!orphelins.length) return;
    const [dernier, ...reste] = [b.libre, ...orphelins].filter((x) => x?.texte.trim()).sort((x, y) => y.rang - x.rang);
    b.libre = { texte: dernier.texte, rang: dernier.rang };
    b.autres = [...new Set([...reste.map((x) => x.texte), ...(b.autres ?? [])])].filter((t) => t !== dernier.texte);
    vues.set(pseudo, 'libre');
    if (versions()) deplaces.add(pseudo);
  }
  /** Échange le texte du champ avec celui mis de côté. Rien ne se perd. */
  function reprendreAutre() {
    const b = tapes.get(pseudo);
    const ici = b.libre?.texte;
    b.libre = { texte: b.autres.shift(), rang: ++rang };
    if (ici?.trim()) b.autres.push(ici);
    vues.set(pseudo, 'libre');
    dessiner();
    zone.focus();
  }

  function maj(neuf) {
    l = neuf;
    if (!enCours(pseudo)) arrete = false;
    flux = arrete ? null : enCours(pseudo);
    sauverOrphelins();
    // Des versions arrivent : son texte mis de côté devient la quatrième pastille.
    const b = tapes.get(pseudo);
    if (versions() && !b?.libre && b?.autres?.length) { b.libre = { texte: b.autres.shift(), rang: 0 }; if (vues.get(pseudo) === 'libre') vues.delete(pseudo); }
    dessiner();
  }

  function dessiner() {
    const p = l.proposition;
    const v = vue();
    const pret = estPret(l);
    const abandonne = l.etape === 'Abandonné';
    const ecrit = montreFlux();
    accorder(mot, remarque(), { cle: () => 'm', signature: (r) => JSON.stringify([r.texte, r.genre, r.gestes.map(([nom]) => nom)]), creer: (r) => h('p', { class: `remarque${r.genre ? ` remarque-${r.genre}` : ''}`, role: r.genre === 'claude' ? 'status' : null }, h('span', { title: r.texte }, r.texte), r.gestes.map(([nom, geste], i) => bouton(nom, geste, { genre: 'texte', cle: `mot-${pseudo}${i || ''}` }))) });
    const b = tapes.get(pseudo);
    accorder(choix, pret || abandonne ? [] : ecrit ? [['flux', vueFlux, LETTRES.map((n) => [etape(n), viseDe(flux.partiel?.[n])])]]
      : versions() ? [['versions', p.id, v, p.preferee, LETTRES.map((n) => versions()[n].vise), ecritLibre(), Boolean(tape()) && v !== 'libre']]
        : manque() && !flux || misDeCote() ? [['puce', peutProposer(), manque() && !flux, misDeCote()]] : [], {
      cle: ([quoi]) => quoi, creer: ([quoi]) => (quoi === 'flux' ? choixFlux() : quoi === 'puce' ? puce() : choixVersions(p, v)) });
    barre.hidden = pret || abandonne;
    autre.hidden = !barre.hidden;
    points.hidden = barre.hidden || ecrit;
    accorder(autre, autre.hidden ? [] : [[pret, abandonne]], { cle: () => 'a', creer: () => (abandonne
      ? h('div', { class: 'champ-cadre' }, h('span', { class: 'champ-mot', vars: { 'padding-left': '16px' } }, `Abandonné${accord(l.femme).e}`), bouton('Réactiver', () => reactiver(l), { genre: 'texte', class: 'mot-valider', cle: `reactiver-${pseudo}` }))
      : h('div', { class: 'champ-cadre' }, boutonMenu('Ajouter', ranger, { cle: `plus-pret-${pseudo}`, ic: 'ajout' }),
        h('span', { class: 'champ-mot' }, 'Prêt à envoyer'), bouton('Copier l’ordre d’envoi', () => copierOrdre(`envoie le message à @${pseudo}`), { genre: 'texte', class: 'mot-valider', cle: `ordre-${pseudo}` }))) });
    zone.readOnly = ecrit;
    zone.placeholder = ecrit ? 'Claude écrit…' : 'Votre message…';
    const voulu = ecrit ? texteDe(flux.partiel?.[vueFlux]) : tape()?.texte ?? depart();
    if (zone.value !== voulu && !(saisieOccupee() && document.activeElement === zone)) zone.value = voulu;
    zone.setAttribute('aria-label', ecrit ? `Version ${vueFlux}, Claude écrit` : v === 'libre' ? `Ton message pour @${pseudo}` : `Version ${v} pour @${pseudo}, modifiable`);
    etat();
  }

  /** Une pastille par réponse : la lettre, et ce qu'elle vise. */
  const pastille = (n, texte, marque) => [n, [h('b', {}, n), texte && h('span', {}, texte), marque], `Version ${n}`];
  function choixVersions(p, v) {
    const b = tapes.get(pseudo);
    const options = LETTRES.map((n) => { const x = pastille(n, majuscule(p.versions[n].vise), null); x[2] = `Version ${n}${p.preferee === n ? ', conseillée' : ''} : ${p.versions[n].vise ?? ''}`; return x; });
    if (ecritLibre()) options.push(['libre', [icone('crayon', 18), h('span', {}, 'Ton texte')], 'Ton texte']);
    return h('div', { class: 'versions-rang' }, segments('Version', options, v, (n) => { vues.set(pseudo, n); dessiner(); }, { cle: `version-${pseudo}`, class: 'suggestions' }),
        b?.[v] && v !== 'libre' && bouton('Texte de Claude', () => { delete b[v]; dessiner(); zone.focus(); }, { genre: 'texte', titre: 'Reprendre le texte de Claude', cle: `origine-${pseudo}` }));
  }
  /** Où en est une version : pas commencée, en train de s'écrire, ou finie (la suivante a commencé). */
  function etape(n) {
    const i = LETTRES.indexOf(n);
    return !texteDe(flux.partiel?.[n]) ? 'attend' : LETTRES.slice(i + 1).some((x) => texteDe(flux.partiel?.[x])) ? 'finie' : 'ecrit';
  }
  function choixFlux() {
    const options = LETTRES.map((n) => { const e = etape(n); const x = pastille(n, majuscule(viseDe(flux.partiel?.[n])), e === 'ecrit' && troisPoints()); if (e === 'attend') x[1] = h('span', { class: 'en-attente' }, n); return x; });
    return h('div', { class: 'versions-rang' }, segments('Version', options, vueFlux, (n) => { vueFlux = n; dessiner(); }, { cle: `version-${pseudo}`, class: 'suggestions' }));
  }
  /** Il attend une réponse, et aucune n'est prête. */
  const manque = () => l.a_trier && !versions() && !abandonPropose() && !estPret(l) && l.etape !== 'Abandonné';
  /** Sno a quitté son texte avec Échap : il reste là, à un clic. Avec des versions, c'est la quatrième pastille. */
  const misDeCote = () => { const b = tapes.get(pseudo); return !versions() && !b?.libre && Boolean(b?.autres?.length); };
  /** L'application demande des réponses, ou donne l'ordre à copier s'il n'y a pas de clé. */
  const puce = () => h('div', { class: 'versions-rang' },
    manque() && !flux && h('button', { type: 'button', class: 'puce', data: { cle: `proposer-${pseudo}` }, onclick: () => (peutProposer() ? demander() : ordrePreparer(pseudo)) }, icone('claude', 20), peutProposer() ? 'Proposer des réponses' : 'Demander à Claude'),
    misDeCote() && h('button', { type: 'button', class: 'puce puce-texte', data: { cle: `repris-${pseudo}` }, onclick: reprendreAutre }, icone('crayon', 18), 'Ton texte'));

  /** Claude propose d'abandonner : la ligne pose la question, avec les deux réponses. */
  const abandonPropose = () => l.raisons?.[0]?.type === 'abandon' && !estPret(l) && l.etape !== 'Abandonné' && !deplaces.has(pseudo);

  /** Une seule ligne avant la réponse. gestes : [[nom, action], …] */
  function remarque() {
    const p = l.proposition;
    const { Il } = accord(l.femme);
    const perimee = p?.statut === 'perimee' && !flux; // Claude en écrit déjà d'autres : rien à dire
    const abandon = abandonPropose();
    const autre = Boolean(tapes.get(pseudo)?.libre && tapes.get(pseudo).autres?.length) && !estPret(l);
    if (l.etape === 'Abandonné') return [];
    if (deplaces.has(pseudo) && versions()) return [{ texte: 'Claude a proposé d’autres versions pendant que tu écrivais. Ton texte est gardé.', gestes: [['OK', () => { deplaces.delete(pseudo); dessiner(); }]] }];
    if (flux) return [{ texte: montreFlux() ? 'Claude écrit tes réponses…' : 'Claude écrit aussi de son côté…', genre: 'claude', gestes: [] }];
    const faute = estPret(l) ? null : fauteDe(pseudo, manque());
    // Une clé ou un plafond : réessayer ne servirait à rien avant d'avoir changé le réglage.
    if (faute) return [{ texte: faute.texte, genre: 'faute', gestes: [!seRegle(faute) && ['Réessayer', () => demander()], ['Réglages', () => irA('parametres', { page: 'claude' })]].filter(Boolean) }];
    const enTete = l.a_trier && !estPret(l) ? motDe(l)?.[1] : null; // déjà dit en haut
    const morceaux = (l.remarque ?? '').split(' · ').map(joli).filter((x) => x && x !== enTete && !/a réécrit : il faut une nouvelle proposition$/.test(x));
    if (perimee) morceaux.push(`${Il} a réécrit depuis. Demande de nouvelles réponses.`);
    const aRelire = p?.statut === 'validee' && p.avertissements?.length > 0;
    if (aRelire) morceaux.push(...p.avertissements.map((x) => majuscule(joli(x))));
    if (versions()) morceaux.push(p.raison ? `${p.preferee} conseillée : ${joli(p.raison)}` : `${p.preferee} conseillée`);
    if (autre) morceaux.push('Ton autre texte est gardé');
    if (!morceaux.length) return [];
    const gestes = autre ? [['Le reprendre', reprendreAutre]] : [];
    if (abandon) {
      const puis = (geste) => async () => {
        if (enTrain) return;
        enTrain = true;
        const { partir, revenir } = suivant();
        try { if (await geste(revenir)) partir(); } finally { enTrain = false; }
      };
      gestes.push(['Garder', puis((revenir) => trier({ ...l, abandon: true }, revenir))], ['Abandonner', puis((revenir) => abandonner(l, { sur: true, apres: revenir }))]);
    } else if (perimee) gestes.push(['Voir', anciennes]);
    return [{ texte: morceaux.join(' · '), genre: aRelire ? 'forte' : null, gestes }];
  }

  /** Les versions périmées : on peut les relire, plus les envoyer. */
  function anciennes() {
    const { versions: vieilles } = l.proposition;
    return feuille('Anciennes versions', (fermer) => [
      enTeteFeuille('Anciennes versions', bouton('Fermer', () => fermer(), { genre: 'texte' })),
      vieilles ? h('ul', { class: 'groupe-corps' }, LETTRES.map((n) => h('li', { class: 'ligne' }, h('b', { class: 'second' }, n), h('span', { class: 'ligne-texte' }, dm(vieilles[n].texte)))))
        : h('div', { class: 'groupe-corps' }, h('p', { class: 'ligne' }, dm(l.proposition.texte_final))),
      h('div', { class: 'feuille-bas' }, bouton('Les effacer', () => { fermer(); agir(() => appel('refuser', { pseudo }), { ok: 'Versions effacées.' }); }),
        bouton(peutProposer() ? 'Refaire' : 'Demander à Claude', () => { fermer(); if (peutProposer()) demander(); else ordrePreparer(pseudo); }, { genre: 'plein' }))]);
  }

  // ---------- Relecture : on prévient, seuls les [crochets] bloquent ----------

  function etat() {
    const texte = zone.value;
    stop.hidden = !zone.readOnly;
    ok.hidden = zone.readOnly || !texte.trim();
    ok.lastChild.textContent = aDesCrochets(texte) ? 'Remplir' : 'Valider';
    ok.classList.toggle('a-remplir', aDesCrochets(texte));
    ok.title = aDesCrochets(texte) ? 'Il reste des [crochets] à remplir' : 'Ctrl + Entrée';
    clearTimeout(minuteur);
    if (zone.readOnly) return;
    if (!texte.trim()) relectures.delete(pseudo);
    else if (tape() && relectures.get(pseudo)?.texte !== texte) minuteur = setTimeout(relire, PAUSE_RELECTURE);
    montrerPoints();
  }
  async function relire() {
    const texte = zone.value;
    try {
      const r = await appel('verifierTexte', { pseudo, texte });
      if (zone.value !== texte) return; // la suite de la frappe a relancé une relecture
      relectures.set(pseudo, { texte, points: [...r.erreurs, ...r.avertissements] });
      montrerPoints();
    } catch (e) { signaler(e); /* la même relecture est refaite au moment de valider */ }
  }
  function montrerPoints() {
    const v = vue();
    const liste = (tape() ? relectures.get(pseudo)?.points ?? [] : (l.proposition?.avertissements ?? []).filter((t) => t.startsWith(`${v} : `)).map((t) => t.slice(4)));
    // Les [crochets] : le bouton « Remplir » le dit déjà.
    accorder(points, zone.value.trim() ? liste.filter((x) => !x.includes('[crochets]')) : [], { cle: (x) => x, creer: (x) => h('li', {}, majuscule(joli(x))) });
  }

  // ---------- Gestes ----------

  let enTrain = false; // un clic, un geste
  async function valider() {
    if (enTrain) return;
    enTrain = true;
    try { await faireValider(); } finally { enTrain = false; }
  }
  async function faireValider() {
    const b = { ...tapes.get(pseudo) };
    const v = vue();
    const t = b[v];
    const args = v === 'libre' ? { texte: zone.value } : { version: v, id: t?.proposition ?? l.proposition.id, ...(t ? { texte: zone.value } : {}) };
    const envoi = l;
    const { partir, revenir } = suivant();
    const r = await agir(() => appel('valider', { pseudo, ...args }), {
      ok: (x) => (x.avertissements?.length ? `Prêt à envoyer à @${pseudo}. À relire : ${x.avertissements.join(', ')}.` : `Prêt à envoyer à @${pseudo}.`),
      annuler: async () => { await devalider(envoi); Object.assign(brouillonsDe(pseudo), b); revenir(); },
    });
    if (!r) return; // le texte tapé reste là tant que le service ne l'a pas accepté
    tapes.delete(pseudo);
    deplaces.delete(pseudo);
    partir();
  }

  /** Échap : son texte quitte le champ, mais reste à un clic, sous « Ton texte ». */
  function mettreDeCote() {
    const b = tapes.get(pseudo);
    const v = vue();
    const t = b?.[v];
    if (!t) return;
    const plein = Boolean(t.texte.trim());
    if (v === 'libre' && versions() && plein) vues.delete(pseudo); // retour à la version conseillée
    else {
      delete b[v];
      if (plein) b.autres = [t.texte, ...(b.libre?.texte.trim() ? [b.libre.texte] : []), ...(b.autres ?? [])];
      if (plein && versions()) { b.libre = { texte: b.autres.shift(), rang: ++rang }; vues.set(pseudo, v); }
    }
    deplaces.delete(pseudo);
    dessiner();
  }

  function ecrire() {
    brouillonsDe(pseudo).libre ??= { texte: '' };
    vues.set(pseudo, 'libre');
    zone.focus(); // d'abord : un champ vide où il écrit compte comme le sien
    dessiner();
  }

  /** Version suivante ou précédente. */
  function tourner(pas) {
    if (!l || barre.hidden) return;
    if (montreFlux()) { vueFlux = LETTRES[LETTRES.indexOf(vueFlux) + pas] ?? vueFlux; dessiner(); return; }
    if (!versions()) return;
    const liste = [...LETTRES, ...(ecritLibre() ? ['libre'] : [])];
    const i = liste.indexOf(vue()) + pas;
    if (!liste[i]) return;
    vues.set(pseudo, liste[i]);
    dessiner();
  }

  /** Ctrl + Entrée hors du champ. */
  const validerIci = () => { if (l && !barre.hidden && !ok.hidden) ok.click(); };
  /** Met le curseur dans le champ. Rend faux s'il n'y a rien à écrire ici. */
  const prendreLeChamp = () => { if (barre.hidden) return false; zone.focus({ preventScroll: true }); return true; };

  return { el, maj, suivre, tourner, validerIci, prendreLeChamp, abandonPropose, quitter: () => { clearTimeout(minuteur); clearTimeout(finFlux); } };
}

/** Le menu de la bulle « Prêt à envoyer ». */
export function menuPret(ancre, l) {
  const { pseudo } = l;
  menu(ancre, [
    { texte: 'Modifier', action: async () => { if (await agir(() => devalider(l))) setTimeout(() => document.querySelector(`[data-cle="${CSS.escape(`texte-${pseudo}`)}"]`)?.focus(), 80); } },
    { texte: 'Je l’ai déjà envoyé', action: () => agir(() => appel('envoye', { pseudo }), { ok: (r) => [`Noté : envoyé à @${pseudo}.`, ...(r.avertissements ?? [])].join(' ') }) },
    null,
    { texte: 'Annuler ce message', danger: true, action: () => agir(() => devalider(l), { ok: 'Annulé. Rien ne part.' }) },
  ], 'Message prêt à envoyer');
}

/** Glisser à gauche ou à droite : au doigt, au pavé tactile, ou à la souris hors du texte. */
function brancherGlissement(el, tourner) {
  let elan = 0;
  let repos;
  el.addEventListener('pointerdown', (depart) => {
    if (depart.pointerType === 'mouse' && depart.target.closest('textarea, button, .segments')) return;
    window.addEventListener('pointerup', (e) => {
      const dx = e.clientX - depart.clientX;
      if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(e.clientY - depart.clientY)) tourner(dx < 0 ? 1 : -1);
    }, { once: true });
  });
  el.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    clearTimeout(repos);
    repos = setTimeout(() => { elan = 0; }, 160);
    if (Math.abs(elan) >= 60) return; // déjà tourné pendant ce geste
    elan += e.deltaX;
    if (Math.abs(elan) >= 60) tourner(elan > 0 ? 1 : -1);
  }, { passive: false });
}
