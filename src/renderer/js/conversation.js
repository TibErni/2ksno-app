// La conversation : en-tête, bulles, réponse.
import { h, accorder, garderFocus } from './dom.js';
import { lire, phrase } from './api.js';
import { bouton, boutonIcone, rond, toast } from './ui.js';
import { accord, heure, ilYA, maintenantLocal, momentDuFil, nombre, relatif } from './format.js';
import { demanderRetrait, dm, dmAvecLiens, estPret, motDe, statut, trier } from './gestes.js';
import { menuPret, monterReponse } from './reponse.js';
import { enCours, surReponses } from './claude.js';
import { signaler } from './surveillance.js';

const PAQUET = 120; // messages dessinés à la fois
const PAUSE = 60; // minutes de silence avant de redire l'heure

/** `retour` : revenir à la liste (petite fenêtre). `ficheOuverte()` : elle est à l'écran. `suivant()` : voir reponse.js. */
export function monterConversation(racine, { pseudo, retour, basculerFiche, ficheOuverte, suivant }) {
  const k = (nom) => `conv-${pseudo}-${nom}`;
  const tete = h('header', { class: 'conv-tete' });
  const plusAnciens = h('div');
  const fil = h('div', { class: 'fil' });
  const enAttente = h('div', { class: 'fil-suite' });
  const rouleau = h('div', { class: 'rouleau', tabindex: 0, role: 'region', 'aria-label': `Discussion avec ${pseudo}` }, h('div', { class: 'fil-pousse' }), plusAnciens, fil, enAttente);
  const reponse = monterReponse(pseudo, { suivant });
  racine.append(tete, rouleau, reponse.el);

  let a = null;
  let jour = null;
  let debut = null; // premier message dessiné
  let vivante = true;

  rouleau.addEventListener('scroll', () => { if (rouleau.scrollTop < 300 && debut > 0) remonter(); }, { passive: true });
  // La réponse grandit : le dernier message reste visible au-dessus.
  let enBas = true;
  rouleau.addEventListener('scroll', () => { enBas = rouleau.scrollHeight - rouleau.scrollTop - rouleau.clientHeight < 60; }, { passive: true });
  const veilleur = new ResizeObserver(() => { if (enBas) rouleau.scrollTop = rouleau.scrollHeight; });
  veilleur.observe(rouleau);
  veilleur.observe(reponse.el);

  function remonter() {
    const bas = rouleau.scrollHeight - rouleau.scrollTop;
    debut = Math.max(0, debut - PAQUET);
    dessinerFil();
    rouleau.scrollTop = rouleau.scrollHeight - bas;
  }

  // ---------- En-tête ----------

  /** Ce qui se passe avec lui, en quelques mots, quand il n'y a rien à trier. */
  function suivi() {
    const { e } = accord(a.femme);
    return a.etape === 'Pause' ? `En pause, retour ${relatif(a.reprise_le, jour)}`
      : a.etape === 'Abandonné' ? `Abandonné${e}`
        : a.en_attente ? 'Invitation en attente'
          : a.relance_le ? `Relance ${relatif(a.relance_le, jour)}`
            : a.abandon_le ? `Déjà relancé${e}, abandon proposé ${relatif(a.abandon_le, jour)}`
              : a.trie ? `Trié${e}` : a.dernier_message_le ? `Dernier message · ${ilYA(a.dernier_message_le, maintenantLocal())}` : a.etape;
  }

  function dessinerTete() {
    const pret = estPret(a);
    const question = reponse.abandonPropose(); // « Garder » ou « Abandonner » : la coche ferait double emploi
    const ecrit = Boolean(enCours(pseudo));
    const ouverte = ficheOuverte();
    const raison = motDe(a);
    accorder(tete, [[a.statut, raison, a.a_trier, pret, question, suivi(), ecrit, ouverte]], { cle: () => 't', creer: () => h('div', {},
      boutonIcone('retour', 'Revenir à la liste', retour, { class: 'conv-retour', cle: k('retour') }),
      // Toucher le nom ouvre aussi les détails : le bouton « Détails » fait pareil au clavier.
      h('div', { class: 'conv-nom', data: { cle: k('nom') } }, h('div', { title: 'Voir les détails', onclick: basculerFiche }, rond(pseudo, { taille: 44 }),
        h('span', {}, h('b', {}, pseudo), ecrit ? h('span', { class: 'mot-claude' }, 'Claude écrit…') : pret ? h('span', { class: 'mot-pret' }, 'Prêt à envoyer') : a.a_trier ? raison ? h('span', { class: `mot-${raison[0]}` }, raison[1]) : statut(a.statut) : h('span', { class: 'second' }, suivi())))),
      a.a_trier && !question && boutonIcone('trie', 'Marquer comme trié', marquerTrie, { cle: k('trier') }),
      boutonIcone('apropos', 'Détails', basculerFiche, { cle: k('infos'), 'aria-pressed': String(ouverte), pleine: ouverte })) });
  }

  let enTri = false;
  async function marquerTrie() {
    if (enTri) return;
    enTri = true;
    const { partir, revenir } = suivant();
    if (await trier(a, revenir)) partir();
    enTri = false;
  }

  // ---------- Bulles ----------

  const minutes = (x) => Date.parse(`${x.replace(' ', 'T')}Z`) / 60000;
  function dessinerFil() {
    const blocs = [];
    const visibles = a.messages.slice(debut);
    // L'heure est redite au changement de jour, et après un silence.
    const coupe = (x, y) => !x || x.date.slice(0, 10) !== y.date.slice(0, 10) || minutes(y.date) - minutes(x.date) >= PAUSE;
    let avant = debut > 0 ? a.messages[debut - 1] : null;
    visibles.forEach((m, i) => {
      const apres = visibles[i + 1];
      const nouveau = coupe(avant, m);
      if (nouveau) blocs.push({ jour: m.date, id: m.id });
      const premier = nouveau || avant.auteur !== m.auteur;
      const dernier = !apres || apres.auteur !== m.auteur || coupe(m, apres);
      blocs.push({ m, bords: `${premier ? ' premiere' : ''}${dernier ? ' derniere' : ''}` });
      avant = m;
    });
    accorder(plusAnciens, [debut > 0 ? debut : ['qui', a.nom, a.style, a.auditeurs]], { cle: () => 'p', creer: () => (debut > 0
      ? h('p', { class: 'plus-anciens' }, bouton(`${nombre(debut)} messages plus anciens`, remonter, { genre: 'texte' })) : quiEstCe()) });
    accorder(fil, blocs.length ? blocs : [{ jour: 'rien' }], {
      cle: (b) => (b.m ? `m${b.m.id}` : `j${b.id}`),
      signature: (b) => (b.m ? `${b.bords}|${b.m.date}|${b.m.colle}|${b.m.relance}` : b.jour + jour),
      creer: (b) => (b.m ? bulle(b.m, b.bords) : h('p', { class: 'jour-fil' }, b.jour === 'rien' ? 'Pas encore d’échange' : momentDuFil(b.jour, jour))),
    });
  }
  /** Tout en haut de la discussion : la grande photo, le nom, le compte. */
  const quiEstCe = () => h('div', { class: 'fil-qui' }, rond(pseudo, { taille: 96 }), h('h2', {}, a.nom || pseudo), h('p', {}, `@${pseudo}`),
    (a.auditeurs || a.style) && h('p', {}, [a.auditeurs && `${nombre(a.auditeurs)} auditeurs`, a.style].filter(Boolean).join(' · ')));

  function bulle(m, bords) {
    const sno = m.auteur === '2ksno';
    const quand = `${m.colle ? 'heure à confirmer' : heure(m.date)}${m.relance ? ' · relance' : ''}`;
    return h('div', { class: `bulle-ligne ${sno ? 'de-sno' : 'du-lead'}${bords}` }, !sno && bords.includes('derniere') && rond(pseudo, { taille: 28 }),
      h('p', { class: 'bulle' }, h('span', { class: 'cache' }, `${sno ? '2ksno' : pseudo} : `), dmAvecLiens(m.texte)),
      h('span', { class: 'bulle-quand' }, quand, m.colle ? boutonIcone('corbeille', sno ? 'Retirer ce message' : 'Retirer ce message collé', () => demanderRetrait(m.id), { taille: 16 }) : null));
  }

  function dessinerAttente() {
    const p = a.proposition;
    accorder(enAttente, p?.statut === 'validee' ? [[p.id, p.texte_final]] : [], { cle: () => 'p', creer: () => h('div', { class: 'bulle-ligne de-sno premiere derniere' },
      h('button', { type: 'button', class: 'bulle bulle-prete', title: 'Toucher pour modifier ou annuler', 'aria-haspopup': 'menu', data: { cle: k('pret') }, onclick: (e) => menuPret(e.currentTarget, vueReponse()) }, h('span', { class: 'cache' }, 'Prêt à envoyer : '), dm(p.texte_final)), h('span', { class: 'bulle-etat' }, 'Pas encore envoyé')) });
  }

  const vueReponse = () => ({ pseudo, femme: a.femme, remarque: a.remarque, proposition: a.proposition, etape: a.etape, a_trier: a.a_trier, raisons: a.raisons, messages: a.messages });

  // ---------- Vie ----------

  const arreterReponses = surReponses(() => { if (a && vivante) garderFocus(() => { reponse.suivre(); dessinerTete(); }); });

  async function rafraichir() {
    try {
      const [x, t] = await Promise.all([lire('artiste', { pseudo }), lire('todo')]);
      if (!vivante) return;
      const premiere = !a;
      const colle = premiere || enBas;
      const avant = a?.messages.length;
      a = x;
      jour = t.date;
      if (premiere || a.messages.length < avant) debut = Math.max(0, a.messages.length - PAQUET);
      garderFocus(() => { reponse.maj(vueReponse()); dessinerTete(); dessinerFil(); dessinerAttente(); });
      if (colle) { rouleau.scrollTop = rouleau.scrollHeight; enBas = true; }
    } catch (e) {
      if (!vivante) return;
      signaler(e);
      if (a) toast(phrase(e), { erreur: true });
      else racine.replaceChildren(h('div', { class: 'vide' }, h('h2', {}, phrase(e)), bouton('Revenir à la liste', retour)));
    }
  }

  return {
    rafraichir, tourner: reponse.tourner, valider: reponse.validerIci,
    /** On arrive ici après un geste sur le précédent. */
    prendreLaMain(dansChamp) { if (!dansChamp || !reponse.prendreLeChamp()) rouleau.focus({ preventScroll: true }); },
    /** La fiche s'est ouverte ou fermée. */
    redisposer() { if (a) garderFocus(dessinerTete); },
    quitter() { vivante = false; arreterReponses(); veilleur.disconnect(); reponse.quitter(); },
  };
}
