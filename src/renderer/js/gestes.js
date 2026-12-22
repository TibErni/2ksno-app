// Les gestes sur un artiste : trier, abandonner, pause, ajouter… `a` est l'artiste, avec au moins {pseudo, femme}.
import { h } from './dom.js';
import { appel, defaire, joli, lire } from './api.js';
import { agir, bouton, confirmer, enTeteFeuille, feuille, formulaire, ouvrirLien, toast } from './ui.js';
import { accord, ajouterJours, dateCourte, morceaux, pluriel, relatif } from './format.js';

export const PARCOURS = ['À contacter', 'Pack envoyé', 'Écoute OK', 'Maquette reçue', 'Payé / livré'];
export const ETAPES = [...PARCOURS, 'Pause', 'Abandonné'];

const CLASSES = { 'Suite de conversation': 'second', Relance: 'mot-relance', 'Nouveau contact': 'mot-nouveau' };
export const statut = (s) => s && h('span', { class: CLASSES[s] ?? 'second' }, s);
/** Pourquoi il est là, en quelques mots, quand ce n'est pas simplement un nouveau message : [couleur, texte]. Le même dans la liste et dans l'en-tête. */
export function motDe({ raisons, remarque }) {
  const debut = joli((remarque ?? '').split(' · ')[0]);
  return { relance: ['relance', 'Relance à faire'], abandon: ['relance', 'On abandonne ?'], pause: ['relance', 'De retour de pause'], contact: ['nouveau', 'Nouveau contact'],
    promesse: ['relance', debut || 'Tu lui dois quelque chose'], action: ['relance', debut || 'À faire aujourd’hui'] }[raisons?.[0]?.type] ?? null;
}

/** Son message est validé : Sno a fait sa part, il ne reste qu'à l'envoyer. */
export const estPret = (l) => l.proposition?.statut === 'validee';
/** Trois réponses de Claude attendent qu'il en choisisse une. */
export const aDesReponses = (l) => l.proposition?.statut === 'proposee';
/** Ceux qui attendent une décision de Sno. C'est le compte rouge, partout. */
export const aDecider = (jour) => jour.lignes.filter((l) => l.a_trier && !estPret(l));

/** Un texte écrit par quelqu'un d'autre. Isolé, pour que des caractères de sens inversé ne débordent pas. */
export const dm = (texte, classe = '') => h('span', { class: `dm ${classe}`, dir: 'auto' }, texte);
export const dmAvecLiens = (texte) => h('span', { class: 'dm', dir: 'auto' }, morceaux(texte).map((m) => (m.url
  ? h('button', { type: 'button', class: 'lien-dm', title: 'Ouvrir ce lien', onclick: () => ouvrirLien(m.url) }, m.url) : m.texte)));

/** « Annuler » : remet l'état d'avant, puis `apres` (revenir sur l'artiste, par exemple). */
const retour = (apres) => async (r) => { await defaire(r); apres?.(); };

export const trier = ({ pseudo, femme, abandon }, apres) => agir(() => appel('trier', { pseudo }), {
  ok: abandon ? `Tu gardes @${pseudo}. ${accord(femme).Il} reviendra ${accord(femme).sil} écrit.` : `@${pseudo} est trié${accord(femme).e}.`, annuler: retour(apres),
});
export const reactiver = ({ pseudo, femme }) => agir(() => appel('reactiver', { pseudo }), { ok: `@${pseudo} est de nouveau ${accord(femme).actif}.`, annuler: defaire });
export const accepter = ({ pseudo, femme }) => agir(() => appel('accepter', { pseudo }), { ok: `Noté : @${pseudo} a accepté. ${accord(femme).Il} entre dans les relances normales.` });

/** Abandonne ces artistes, sauf celui qui a écrit depuis ce que Sno avait sous les yeux : il est gardé, et c'est dit. */
async function abandonnerTous(lignes, apres) {
  const vus = Object.fromEntries(lignes.map((l) => [l.pseudo, l.messages.at(-1)?.id ?? null]));
  const feminin = (p) => lignes.find((l) => l.pseudo === p)?.femme;
  const suite = ({ gardes = [] }) => (gardes.length > 1 ? `${gardes.map((p) => `@${p}`).join(', ')} viennent d’écrire : tu les gardes.`
    : gardes.length ? `@${gardes[0]} vient d’écrire : tu ${feminin(gardes[0]) ? 'la' : 'le'} gardes.` : '');
  const fait = ({ pseudos: [p, ...autres] }) => (autres.length ? `${autres.length + 1} artistes sont abandonnés. Leurs discussions sont gardées.`
    : `@${p} est abandonné${accord(feminin(p)).e}. Sa discussion est gardée.`);
  const r = await agir(() => appel('abandonner', { pseudos: lignes.map((l) => l.pseudo), sauf_si_ecrit_depuis: vus }), {
    ok: (x) => x.pseudos.length > 0 && `${fait(x)} ${suite(x)}`.trim(), annuler: retour(apres),
  });
  if (r && !r.pseudos.length) toast(`${suite(r)} Rien n’a changé.`);
  return r;
}

/** `sur` : l'écran posait déjà la question. Rend vrai si l'artiste est abandonné. */
export async function abandonner(a, { sur = false, apres } = {}) {
  const { Il, il, sil, e } = accord(a.femme);
  const pret = (await lire('aEnvoyer').catch(() => [])).some((x) => x.pseudo === a.pseudo);
  if ((!sur || pret) && !await confirmer(`Abandonner @${a.pseudo} ?`, [
    `${Il} sort des contrôles et des relances. Sa discussion reste là, et ${il} revient tout${e} seul${e} ${sil} écrit.`,
    pret && h('b', {}, ' Le message que tu as validé ne partira pas.'),
  ], 'Abandonner', { danger: true })) return false;
  const r = await abandonnerTous([a], apres);
  return Boolean(r?.pseudos.length);
}

export async function pause({ pseudo, femme }, aujourdhui, prevue, apres) {
  const { Il, sil } = accord(femme);
  const dans = (n) => ajouterJours(aujourdhui, n);
  let choisie;
  const r = await formulaire(prevue ? 'Changer la date' : 'Mettre en pause', [{
    nom: 'reprise_le', libelle: 'Reprendre le', type: 'date', valeur: prevue ?? dans(14), min: dans(1), premier: true,
    raccourcis: [['1 semaine', dans(7)], ['2 semaines', dans(14)], ['1 mois', dans(30)]],
  }], 'OK', (v) => { choisie = v.reprise_le; return appel('mettreEnPause', { pseudo, ...v }); }, { intro: `Rien ne s’affiche avant cette date, sauf ${sil} écrit.` });
  if (r) toast(`@${pseudo} est en pause. ${Il} revient ${relatif(choisie, aujourdhui)}.`, { annuler: () => agir(() => retour(apres)(r)) });
  return Boolean(r);
}

export function creerArtiste(ouvrir, pseudo = '') {
  return formulaire('Nouvel artiste', [
    { nom: 'pseudo', libelle: 'Pseudo', valeur: pseudo, exemple: '@pseudo ou lien du profil', premier: true },
    { nom: 'nom', libelle: 'Nom' }, { nom: 'style', libelle: 'Style' },
    { nom: 'auditeurs', libelle: 'Auditeurs' }, { nom: 'lien_pack', libelle: 'Lien du pack', exemple: 'https://' },
    { nom: 'femme', libelle: 'Artiste femme', type: 'coche' },
    { nom: 'particularites', libelle: 'À savoir', type: 'texte', rangs: 1, exemple: 'Ce que Claude doit retenir' },
  ], 'Ajouter', async (v, avertir) => {
    if (!v.pseudo) return avertir('Quel est son pseudo Instagram ?', 'pseudo');
    const a = await appel('creerArtiste', v);
    ouvrir(a.pseudo);
    return a;
  }, { garde: pseudo ? null : 'nouvel-artiste' });
}

/** Range un message copié d'Instagram, écrit par l'artiste ('lui') ou par Sno ('2ksno'). */
export function rangerMessage({ pseudo, femme }, auteur) {
  const deLui = auteur === 'lui';
  return formulaire(deLui ? `Message de ${pseudo}` : 'Message déjà envoyé', [
    { nom: 'texte', libelle: deLui ? 'Son message' : 'Ton message', type: 'texte', rangs: 5, seul: true, premier: true, exemple: deLui ? `Colle ici ce qu’${accord(femme).il} t’a écrit` : 'Colle ici ce que tu as envoyé sur Instagram' },
  ], 'Ranger', async ({ texte }) => {
    const r = await appel('ajouterMessage', { pseudo, auteur, texte });
    toast(r.ajoute ? `Rangé : écrit par ${deLui ? `@${pseudo}` : 'toi'}.` : 'Ce message était déjà là.', r.ajoute ? { annuler: () => retirerMessage(r.id) } : {});
    return r;
  }, { garde: `ranger-${pseudo}-${auteur}` });
}
const retirerMessage = (id) => agir(() => appel('supprimerMessage', { id }), { ok: 'Message retiré.', annuler: defaire });
export async function demanderRetrait(id) {
  if (await confirmer('Retirer ce message ?', 'Seulement s’il a été ajouté par erreur. L’historique garde une trace.', 'Retirer', { danger: true })) retirerMessage(id);
}

// ---------- « Supprime les inactifs » : la liste d'abord, l'abandon seulement après l'ok ----------

export const inactifs = (jour) => jour.lignes.filter((l) => l.raisons.some((r) => r.type === 'abandon'));
export async function supprimerInactifs() {
  const jour = await lire('jour');
  const lignes = inactifs(jour);
  if (!lignes.length) { toast('Aucun inactif pour le moment.'); return; }
  const pseudos = await feuille('Supprimer les inactifs', (fermer) => {
    const cases = lignes.map((l) => {
      // Un message prêt ou une promesse : Sno a encore quelque chose à faire avec lui, à lui de cocher.
      const reserve = l.proposition?.statut === 'validee' ? 'un message validé attend de partir' : l.raisons.some((r) => r.type === 'promesse') ? l.remarque.split(' · ')[0] : null;
      const coche = h('input', { type: 'checkbox', class: 'coche-ronde', value: l.pseudo, onchange: () => compter() });
      coche.checked = !reserve;
      const dernier = l.messages.at(-1);
      return { coche, el: h('li', {}, h('label', { class: 'ligne' }, coche, h('span', { class: 'ligne-texte' }, h('span', { class: 'ligne-nom' }, l.pseudo),
        h('span', { class: `ligne-detail${reserve ? ' faute' : ''}` }, reserve ?? `${l.etape}${dernier ? `, relance du ${dateCourte(dernier.date, jour.date)}` : ''}`)))) };
    });
    const ok = bouton('', () => fermer(cases.filter((c) => c.coche.checked).map((c) => c.coche.value)), { genre: 'danger' });
    const compter = () => {
      const n = cases.filter((c) => c.coche.checked).length;
      ok.lastChild.textContent = n ? `Abandonner ${pluriel(n, 'artiste')}` : 'Personne de coché';
      ok.disabled = !n;
    };
    compter();
    return [enTeteFeuille('Inactifs', bouton('Annuler', () => fermer(null), { genre: 'texte', autofocus: true })),
      h('p', { class: 'feuille-intro' }, 'Déjà relancés une fois, toujours rien. Leurs discussions restent là, et ils reviennent s’ils écrivent.'),
      h('ul', { class: 'groupe-corps' }, cases.map((c) => c.el)), h('div', { class: 'feuille-bas' }, ok)];
  });
  if (pseudos?.length) await abandonnerTous(lignes.filter((l) => pseudos.includes(l.pseudo)));
}

export const deciderInconnu = (pseudo, choix) => agir(() => appel('deciderInconnu', { pseudo, choix }), { ok: {
  ajouter: `@${pseudo} est ajouté.`, ignorer: `@${pseudo} est ignoré.`,
  personnel: `@${pseudo} est perso : Claude n’y touchera jamais.`,
}[choix] });
