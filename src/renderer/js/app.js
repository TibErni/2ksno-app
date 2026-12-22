// Démarrage, navigation, raccourcis et redessin.
import { h, accorder, garderFocus, saisieOccupee } from './dom.js';
import { icone } from './icones.js';
import { brancherRafraichir, lire, oublierLectures, toutRafraichir, appel } from './api.js';
import { appliquerTheme, themeDisparu } from './theme.js';
import { oublierMessages, rater, toast } from './ui.js';
import { aDecider } from './gestes.js';
import { disposer, poignee, surPanneau } from './panneaux.js';
import './barres.js';
import { lireSante, signaler, surveiller } from './surveillance.js';
import { brancherReponses, reponses as reponsesClaude, surReponses } from './claude.js';
import { brancherMaj, majEtat, redemarrer } from './maj.js';
import * as messages from './ecrans/messages.js';
import * as todo from './ecrans/todo.js';
import * as prods from './ecrans/prods.js';
import * as parametres from './ecrans/parametres.js';
import * as accueil from './ecrans/accueil.js';

const ECRANS = [['messages', 'Messages', messages], ['todo', 'To-do', todo], ['prods', 'Prods', prods], ['parametres', 'Paramètres', parametres]];
const MODULES = { ...Object.fromEntries(ECRANS.map(([id, , m]) => [id, m])), accueil };
const rail = document.getElementById('rail');
const scene = document.getElementById('scene');
const defilements = new Map();
let ici = null;
let ecran = null;
let sante = null; // { claude, donnees, console, regles } : ce qui demande un coup d'œil. Voir surveillance.js

// ---------- Navigation ----------

function aller(id, params = {}) {
  oublierMessages();
  if (ecran && ici === id) { Promise.resolve(ecran.parametres?.(params)).then(titrer, rater); return; }
  if (ici) defilements.set(ici, scene.scrollTop);
  ecran?.quitter?.();
  ici = id;
  ecran = null;
  scene.replaceChildren();
  for (const x of ['messages', 'parametres']) document.body.classList.toggle(`ecran-${x}`, id === x);
  document.body.classList.toggle('sans-rail', id === 'accueil');
  disposer();
  ecran = MODULES[id].monter(scene, { aller, params, titrer, sante: () => sante, terminer: () => { sessionStorage.setItem('accueil-passe', '1'); aller('messages'); } });
  dessinerRail();
  rafraichir().then(() => { scene.scrollTop = defilements.get(id) ?? 0; });
}
const titrer = () => { if (ecran) document.title = `${ecran.titre()} · 2KSNO`; };

async function dessinerRail() {
  if (ici === 'accueil') return;
  let compte = 0;
  try { compte = aDecider(await lire('jour')).length; } catch { /* l'écran affichera l'erreur */ }
  const alerte = Boolean(sante?.claude || sante?.donnees || sante?.console || sante?.regles);
  const prete = majEtat()?.phase === 'prete';
  garderFocus(() => accorder(rail, [{ id: 'marque' },
    ...ECRANS.flatMap(([id, nom], i) => [id === 'parametres' && prete && { id: 'maj' }, { id, nom, touche: i + 1, actif: id === ici, compte: id === 'messages' ? compte : 0, alerte: id === 'parametres' && alerte }]), { id: 'poignee' },
  ].filter(Boolean).flatMap((x) => ((prete ? x.id === 'maj' : x.id === 'parametres') ? [{ id: 'pousse' }, x] : [x])), { cle: (x) => x.id, creer: entree }));
  disposer();
}
function entree(x) {
  if (x.id === 'poignee') return poignee('rail');
  if (x.id === 'marque') return h('div', { class: 'rail-marque', 'aria-hidden': 'true' }, '2K', h('i', {}, 'SNO'));
  if (x.id === 'pousse') return h('div', { class: 'rail-pousse' });
  if (x.id === 'maj') return h('button', { type: 'button', class: 'rail-ecran rail-maj', title: 'Mise à jour prête : redémarrer', 'aria-label': 'Mise à jour prête, redémarrer', data: { cle: 'rail-maj' }, onclick: redemarrer }, icone('nouveaute'), h('span', { class: 'rail-nom' }, 'Mise à jour', h('span', { class: 'rail-fin' }, ' prête'), h('span', { class: 'rail-suite' }, 'Redémarrer')));
  return h('button', { type: 'button', class: `rail-ecran rail-${x.id}`, 'aria-current': x.actif ? 'page' : null, 'aria-label': x.compte ? `${x.nom}, ${x.compte} à trier` : x.alerte ? `${x.nom}, à regarder` : x.nom, title: `${x.nom} (${x.touche})`, data: { cle: `rail-${x.id}` }, onclick: () => aller(x.id) },
    h('span', { class: 'rail-icone' }, icone(x.id, 24, { pleine: x.actif }), x.compte > 0 && h('span', { class: 'rail-compte' }, x.compte > 99 ? '99+' : x.compte), x.alerte && h('span', { class: 'rail-alerte' })), h('span', { class: 'rail-nom' }, x.nom));
}

// ---------- Redessin ----------

let prevu = null;
let attendu = [];
let themeVu = null;
function rafraichir() {
  return new Promise((ok) => {
    attendu.push(ok);
    prevu ??= setTimeout(executer, 30);
  });
}
async function executer() {
  // Pendant une dictée ou un accent, on attend : remplacer le champ couperait la saisie.
  if (saisieOccupee()) { prevu = setTimeout(executer, 200); return; }
  prevu = null;
  const finir = attendu;
  attendu = [];
  const cible = ecran;
  try {
    if (!cible) return; // l'application démarre encore
    lire('reglages').then(({ theme }) => { const s = JSON.stringify(theme); if (s !== themeVu) { themeVu = s; appliquerTheme(theme); } }, rater);
    await Promise.all([cible.rafraichir(), dessinerRail()]);
    if (cible === ecran) titrer();
  } catch (e) { rater(e); } finally { finir.forEach((ok) => ok()); }
}

async function voirSante() {
  const avant = JSON.stringify(sante);
  sante = await lireSante();
  if (JSON.stringify(sante) === avant) return;
  dessinerRail();
  if (ici === 'parametres') rafraichir();
}

// ---------- Clavier ----------

const enSaisie = (el) => el.matches?.('input:not([type=checkbox],[type=color]), textarea, select, [contenteditable]');
document.addEventListener('keydown', (e) => {
  if (ici === 'accueil' || document.querySelector('dialog[open], .menu')) return;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); aller('messages', { chercher: true }); return; }
  // Ctrl + Entrée valide depuis n'importe où dans Messages, sauf dans un autre champ. Touche gardée enfoncée : une seule fois.
  if (e.ctrlKey && e.key === 'Enter' && ecran?.valider && !enSaisie(e.target)) { e.preventDefault(); if (!e.repeat) ecran.valider(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape') {
    if (enSaisie(e.target)) e.target.blur();
    else ecran.retour?.();
    return;
  }
  if (enSaisie(e.target)) return;
  const pas = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (pas) { ecran.fleche?.(pas); return; }
  // La rangée des chiffres, avec ou sans Maj : sur un clavier français, « 1 » est la touche « & ».
  const rang = /^(?:Digit|Numpad)([1-4])$/.exec(e.code)?.[1];
  if (rang) { e.preventDefault(); aller(ECRANS[rang - 1][0]); }
});
// Fichier lâché dans la fenêtre : on l'ignore.
for (const t of ['dragover', 'drop']) document.addEventListener(t, (e) => { if (!enSaisie(e.target)) e.preventDefault(); });

// ---------- Départ ----------

/** Ce que Sno doit apprendre une seule fois : une mise à jour vient d'être installée, ou un ancien thème a disparu. */
async function annoncerNouveautes() {
  const CLE = '2ksno-nouveautes';
  const voir = () => aller('parametres', { page: 'apropos' });
  const faite = majEtat()?.faite;
  try {
    if (faite && localStorage.getItem('2ksno-maj-vue') !== faite.version) {
      localStorage.setItem('2ksno-maj-vue', faite.version);
      toast(`Mis à jour en ${faite.version}.`, { libelle: 'Voir', annuler: voir });
      return;
    }
    if (localStorage.getItem(CLE) || !themeDisparu((await lire('reglages')).theme)) return;
    localStorage.setItem(CLE, '1.1');
  } catch { return; }
  toast('Nouveau style : les anciens thèmes et l’image de fond n’existent plus.', { libelle: 'Voir', annuler: voir });
}

async function demarrer() {
  if (!window.api) {
    document.body.classList.add('pret-a-voir', 'sans-rail');
    scene.append(h('div', { class: 'vide' }, h('h2', {}, 'Ouvre 2KSNO depuis son icône'), h('p', { class: 'second' }, 'Cette page seule ne peut pas lire tes données.')));
    return;
  }
  surveiller(() => document.title.replace(/@\S+/, 'conversation'));
  brancherRafraichir(rafraichir);
  try {
    const r = await lire('reglages');
    themeVu = JSON.stringify(r.theme);
    appliquerTheme(r.theme);
  } catch (e) { appliquerTheme(); rater(e); }
  disposer();
  document.body.classList.add('pret-a-voir');
  // Pas encore relié : le premier appel de Claude éteint le point rouge tout de suite.
  window.api.surChangement(() => { toutRafraichir(); if (sante?.claude) voirSante().catch(signaler); });
  window.api.console?.surEtat?.(() => { voirSante(); if (ici === 'parametres') rafraichir(); });
  document.addEventListener('aller', (e) => aller(e.detail.ecran, e.detail.params));
  // Paramètres > Claude suit la dépense et les erreurs, sans se redessiner à chaque mot écrit.
  let vuClaude = '';
  surReponses(() => {
    const { en_cours: _, ...reste } = reponsesClaude();
    const s = JSON.stringify(reste);
    if (s !== vuClaude) { vuClaude = s; if (ici === 'parametres') rafraichir(); voirSante().catch(signaler); }
  });
  // Jamais plus d'une seconde d'attente : l'application s'ouvre même si l'un des deux tarde.
  const branches = Promise.all([brancherReponses(), brancherMaj(() => { dessinerRail(); if (ici === 'parametres') rafraichir(); })]);
  await Promise.race([branches, new Promise((ok) => { setTimeout(ok, 1000); })]);
  window.addEventListener('focus', () => { toutRafraichir(); voirSante(); });
  window.addEventListener('resize', () => { disposer(); ecran?.redisposer?.(); });
  surPanneau((cle) => { if (cle === 'fiche') ecran?.redisposer?.(); });
  setInterval(() => { oublierLectures(); if (!document.hidden) { rafraichir(); voirSante(); } }, 60000);
  let vide = false;
  try { vide = await appel('estVide', {}); } catch (e) { rater(e); }
  aller(vide && !sessionStorage.getItem('accueil-passe') ? 'accueil' : 'messages');
  voirSante().catch(signaler);
  annoncerNouveautes();
}
demarrer();
