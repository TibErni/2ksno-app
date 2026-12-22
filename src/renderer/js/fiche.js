// Les détails d'un artiste, à droite : des groupes, seulement ce qui est rempli, et les gestes rares en bas.
import { h, accorder, brouillon, garderFocus } from './dom.js';
import { icone } from './icones.js';
import { appel, lire } from './api.js';
import { agir, bouton, boutonIcone, champ, confirmer, groupe, interrupteur, ligne, menu, ouvrirDossier, ouvrirLien, rond } from './ui.js';
import { accord, dateCourte, euros, nombre, relatif } from './format.js';
import { PARCOURS, abandonner, accepter, dm, pause, reactiver } from './gestes.js';
import { boiteProd, etatProd } from './prods-commun.js';

const ACTIONS = {
  creation: 'Ajouté', etape: 'Étape', validation: 'Message validé', envoi: 'Message envoyé', vente: 'Vente', prod: 'Prod notée', abandon: 'Abandon',
  reactivation: 'De retour', invitation: 'Invitation', message_supprime: 'Message retiré', import: 'Importé',
};
const CHAMPS = {
  Suivi: [
    ['demande', 'Sa demande', { multi: true, rows: 1 }], ['du', 'Tu lui dois', { multi: true, rows: 1 }], ['du_date', 'Pour le', { type: 'date' }],
    ['action', 'Prochaine action', { multi: true, rows: 1 }], ['action_date', 'Date de l’action', { type: 'date' }],
    ['date_annoncee', 'Date qu’il a donnée', { type: 'date', title: 'La relance attend le lendemain.' }], ['prix_donne', 'Prix donné', {}],
  ],
  Profil: [
    ['nom', 'Nom', {}], ['style', 'Style', {}], ['auditeurs', 'Auditeurs', { inputmode: 'numeric' }],
    ['particularites', 'À savoir', { multi: true, rows: 1 }], ['lien_pack', 'Lien du pack', { placeholder: 'https://' }],
  ],
};
const TOUS = Object.values(CHAMPS).flat();
const LIBELLE_FEMME = { date_annoncee: 'Date qu’elle a donnée' };
const ouverts = new Map(); // pseudo → champs vides que Sno a ouverts
let historiqueOuvert = false;

/** `suivant()` : voir reponse.js. Mettre de côté quelqu'un à trier mène au suivant. */
export function monterFiche(racine, { pseudo, fermer, suivant }) {
  const k = (nom) => `fiche-${pseudo}-${nom}`;
  const corps = h('div', { class: 'fiche-corps' });
  racine.append(h('header', { class: 'fiche-tete' }, boutonIcone('retour', 'Revenir à la conversation', fermer, { class: 'fiche-retour' }), h('h2', {}, 'Détails')), corps);
  const nes = new Map(); // champ → son élément, gardé d'un redessin à l'autre
  let a = null;
  let jour = null;
  let vivante = true;
  let toutHistorique = false;

  const valeurDe = (nom) => (nom === 'auditeurs' && Number.isFinite(a.auditeurs) ? nombre(a.auditeurs) : a[nom]); // « 4 200 », comme dans la discussion
  const rempli = (nom) => a[nom] !== null && a[nom] !== '' && a[nom] !== undefined;
  const montre = (nom) => rempli(nom) || ouverts.get(pseudo)?.has(nom) || brouillon.existe(k(nom));
  const libelleDe = ([nom, libelle]) => (a.femme && LIBELLE_FEMME[nom]) || libelle;

  function champFiche([nom, libelle, props]) {
    if (!nes.has(nom)) nes.set(nom, champ({ cle: k(nom), libelle, valeur: valeurDe(nom), enregistrer: (v) => appel('modifierArtiste', { pseudo, [nom]: v }), ...props }));
    nes.get(nom).maj(valeurDe(nom));
    return h('div', { class: 'propriete' }, h('label', {}, h('span', {}, libelleDe([nom, libelle])), nes.get(nom)),
      nom === 'lien_pack' && /^https:\/\//.test(a.lien_pack ?? '') && boutonIcone('lien', 'Ouvrir le pack', () => ouvrirLien(a.lien_pack), { taille: 18 }));
  }

  /** Un champ vide qu'on veut remplir. */
  function ajouter(e) {
    menu(e.currentTarget, TOUS.filter(([nom]) => !montre(nom)).map((c) => ({ texte: libelleDe(c), action: () => {
      if (!ouverts.has(pseudo)) ouverts.set(pseudo, new Set());
      ouverts.get(pseudo).add(c[0]);
      dessiner();
      nes.get(c[0])?.focus();
    } })), 'Ajouter une info');
  }

  function choisirEtape(e) {
    const hors = ['Pause', 'Abandonné'].includes(a.etape);
    const avant = a.etape;
    menu(e.currentTarget, hors ? [
      a.etape === 'Pause' && { texte: 'Changer la date de reprise', action: () => pause(a, jour, a.reprise_le) }, { texte: 'Réactiver', action: () => reactiver(a) },
    ] : PARCOURS.map((nom) => ({ texte: nom, coche: nom === a.etape, action: () => nom !== avant && agir(() => appel('modifierArtiste', { pseudo, etape: nom }), { ok: `@${pseudo} : ${nom}.`, annuler: () => appel('modifierArtiste', { pseudo, etape: avant }) }) })), 'Étape');
  }
  const choisirInvitation = (e) => menu(e.currentTarget, [[1, 'Acceptée'], [0, 'Pas acceptée'], [null, 'Je ne sais pas']].map(([v, nom]) => ({
    texte: nom, coche: a.invitation === v, action: () => (v === 1 ? accepter(a) : agir(() => appel('modifierArtiste', { pseudo, invitation: v }))) })), 'Invitation');

  /** Ce qu'on fait rarement. En bas, comme « Bloquer » ou « Supprimer la discussion ». */
  function gestes() {
    const { Il } = accord(a.femme);
    const hors = ['Pause', 'Abandonné'].includes(a.etape);
    // Mis de côté : on passe au suivant. Ouvert depuis « Tous » : on reste là.
    const puis = async (geste) => { const s = a.a_trier ? suivant() : { partir() {}, revenir() {} }; if (await geste(s.revenir)) s.partir(); };
    return [
      a.invitation !== 1 && !hors && a.etape !== 'À contacter' && ligne(`${Il} a accepté l’invitation`, () => accepter(a), { cle: k('accepte') }),
      a.trie_le && !a.a_trier && a.dernier_a_parler === 'lui' && ligne('Remettre à trier', () => agir(() => appel('detrier', { pseudo }), { ok: `@${pseudo} est à trier.` }), { cle: k('detrier') }),
      !hors && ligne('Mettre en pause', () => puis((revenir) => pause(a, jour, null, revenir)), { cle: k('pause') }),
      a.etape === 'Pause' && ligne('Changer la date de reprise', () => pause(a, jour, a.reprise_le), { cle: k('reprise') }),
      hors && ligne('Réactiver', () => reactiver(a), { cle: k('reactiver') }),
      a.proposition?.statut === 'proposee' && ligne('Aucune réponse ne me va', refuser, { danger: true, cle: k('refuser') }),
      a.etape !== 'Abandonné' && ligne('Abandonner', () => puis((revenir) => abandonner(a, { apres: revenir })), { danger: true, cle: k('abandonner') }),
    ];
  }
  async function refuser() {
    if (await confirmer('Retirer ces 3 réponses ?', 'Rien ne part. Claude pourra en écrire d’autres.', 'Les retirer', { danger: true })) agir(() => appel('refuser', { pseudo }), { ok: 'Réponses retirées. Rien ne part.' });
  }

  const dessiner = () => garderFocus(() => {
    const vus = Object.fromEntries(Object.entries(CHAMPS).map(([g, liste]) => [g, liste.filter(([nom]) => montre(nom))]));
    accorder(corps, [
      { id: 'qui', s: [a.nom, a.auditeurs, a.style] },
      { id: 'Suivi', s: [a.etape, a.reprise_le, a.invitation, jour] }, { id: 'Profil', s: [a.femme] },
      { id: 'ajouter', s: [] }, { id: 'prods', s: a.prods }, { id: 'historique', s: [a.historique[0]?.id, a.historique.length, toutHistorique] },
      { id: 'gestes', s: [a.etape, a.invitation, a.trie_le, a.a_trier, a.dernier_a_parler, a.reprise_le, a.proposition?.statut, jour] },
    ], {
      cle: (x) => x.id,
      signature: (x) => JSON.stringify([x.s, vus[x.id]?.map(([nom]) => [nom, a.femme, nom === 'lien_pack' && a.lien_pack])]),
      creer: ({ id }) => {
        if (id === 'qui') return h('div', { class: 'fiche-qui' }, rond(pseudo), h('div', {}, h('h3', {}, pseudo), h('p', {}, a.nom || [a.auditeurs && `${nombre(a.auditeurs)} auditeurs`, a.style].filter(Boolean).join(' · ') || `@${pseudo}`)));
        if (id === 'Suivi') return groupe('Suivi', ligne('Étape', choisirEtape, { valeur: a.etape === 'Pause' ? `Pause, retour ${relatif(a.reprise_le, jour)}` : a.etape, cle: k('etape') }), vus.Suivi.map(champFiche),
          ligne('Invitation', choisirInvitation, { valeur: { 1: 'Acceptée', 0: 'Pas acceptée' }[a.invitation] ?? 'Je ne sais pas', cle: k('invitation') }));
        if (id === 'Profil') return groupe('Profil', vus.Profil.map(champFiche),
          h('div', { class: 'ligne' }, h('span', { class: 'ligne-texte' }, 'Artiste femme'), interrupteur('Artiste femme', a.femme, (v) => agir(() => appel('modifierArtiste', { pseudo, femme: v })), { cle: k('femme') })));
        if (id === 'ajouter') return h('p', { class: 'fiche-ajouter' }, bouton('Ajouter une info', ajouter, { genre: 'texte', cle: k('ajouter'), 'aria-haspopup': 'menu' }));
        if (id === 'prods') return groupe('Prods', a.prods.map((p) => ligne(p.nom, () => boiteProd(p, { pseudoFixe: pseudo }), { detail: [p.prix !== null && euros(p.prix), dateCourte(p.date, jour)].filter(Boolean).join(' · '), valeur: etatProd(p), cle: `prod-${p.id}` })),
          ligne(h('span', { class: 'lien-ligne' }, 'Ajouter une prod'), () => boiteProd({}, { pseudoFixe: pseudo }), { cle: k('prod') }), ligne('Ouvrir son dossier', () => ouvrirDossier({ quoi: 'artiste', pseudo }), { cle: k('dossier') }));
        if (id === 'gestes') return groupe(null, gestes());
        return historique();
      },
    });
    for (const [nom, el] of nes) el.maj(valeurDe(nom));
    corps.querySelector('.fiche-ajouter').hidden = TOUS.every(([nom]) => montre(nom));
  });

  function historique() {
    const lignes = toutHistorique ? a.historique : a.historique.slice(0, 12);
    return h('details', { class: 'repli', open: historiqueOuvert, ontoggle: (e) => { historiqueOuvert = e.target.open; } }, h('summary', {}, 'Historique', icone('bas', 16)),
      h('ol', { class: 'historique' }, lignes.map((x) => h('li', {}, h('time', {}, dateCourte(x.date, jour)), h('p', {}, x.action === 'annulation' ? x.detail : ACTIONS[x.action] ?? x.action, x.action !== 'annulation' && x.detail && dm(` ${x.detail}`, 'second'))))),
      a.historique.length > lignes.length && bouton('Tout voir', () => { toutHistorique = true; dessiner(); }, { genre: 'texte' }));
  }

  return {
    async rafraichir() {
      const [x, t] = await Promise.all([lire('artiste', { pseudo }), lire('todo')]);
      if (!vivante) return;
      a = x;
      jour = t.date;
      dessiner();
    },
    quitter() { vivante = false; },
  };
}
