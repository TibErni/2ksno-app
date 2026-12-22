// L'écran d'accueil : la liste, la conversation, la fiche.
import { h, accorder, brouillon, garderFocus } from '../dom.js';
import { icone } from '../icones.js';
import { lire } from '../api.js';
import { aPreparer, enCours, peutProposer, reponses, surReponses, toutPreparer } from '../claude.js';
import { bouton, boutonIcone, boutonMenu, copierOrdre, menu, ouvrirLien, rond, segments } from '../ui.js';
import { deuxiemes, ilYA, maintenantLocal, pluriel, quandPrecis } from '../format.js';
import { ETAPES, aDecider, aDesReponses, creerArtiste, deciderInconnu, dm, estPret, inactifs, motDe, supprimerInactifs } from '../gestes.js';
import { basculer, estFerme, petiteFenetre, poignee, rangerListe } from '../panneaux.js';
import { monterConversation } from '../conversation.js';
import { monterFiche } from '../fiche.js';

const FILTRES = { actifs: 'Actifs', attente: 'Invitation en attente', abandonnes: 'Abandonnés' };
// Gardé d'une visite à l'autre. pseudo : undefined = jamais choisi, null = tout est trié.
const vue = { onglet: 'a_trier', filtre: null, etape: null, pseudo: undefined, demande: null, page: 'liste', defilement: 0 };

export function monter(racine, { params, titrer }) {
  const sous = h('p', { class: 'liste-sous' });
  const choix = h('div');
  const actif = h('div');
  const liste = h('ul', { class: 'liste', 'aria-label': 'Artistes', onkeydown: naviguer });
  const cherche = h('input', {
    type: 'search', placeholder: 'Rechercher', 'aria-label': 'Rechercher un artiste', data: { cle: 'recherche' }, autocomplete: 'off', spellcheck: 'false',
    oninput: () => { brouillon.noter('recherche', cherche.value); rouleau.scrollTop = 0; rafraichirListe(); },
    onkeydown: async (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); liste.querySelector('button')?.focus(); }
      if (e.key === 'Enter' && !e.isComposing) { await rafraichirListe(); liste.querySelector('.artiste')?.click(); }
      if (e.key === 'Escape' && cherche.value) { e.stopPropagation(); viderRecherche(); }
    },
  });
  cherche.value = brouillon.lire('recherche') ?? '';
  const viderRecherche = () => { cherche.value = ''; brouillon.oublier('recherche'); rafraichirListe(); };
  const rouleau = h('div', { class: 'liste-rouleau' }, liste);
  const demandes = h('div');
  const volet = h('section', { id: 'volet-liste', 'aria-label': 'Messages' },
    h('header', { class: 'liste-tete' },
      h('div', { class: 'compte-tete' }, h('div', { class: 'compte-nom' }, h('h1', {}, '2ksno'), sous), boutonIcone('chercher', 'Rechercher', () => chercher(), { class: 'loupe' }), boutonMenu('Plus de choix', options, { cle: 'menu-liste' })),
      h('label', { class: 'recherche' }, icone('chercher', 18), cherche), demandes, choix, actif), rouleau);
  const volConv = h('section', { id: 'volet-conversation', 'aria-label': 'Conversation' });
  const volFiche = h('aside', { id: 'volet-fiche', 'aria-label': 'Fiche' });
  const ecran = h('div', { class: 'messages' }, volet, volConv, volFiche, poignee('liste'), poignee('fiche'));
  racine.append(ecran);
  // Un geste vient d'ouvrir le suivant : pendant un instant, les clics ne comptent pas.
  // Sinon le deuxième clic d'un double-clic tombe sur quelqu'un que Sno n'a pas lu.
  let gele = 0;
  const geler = () => { gele = Date.now() + 700; };
  for (const v of [volConv, volFiche]) v.addEventListener('click', (e) => {
    if (e.target.closest('.conv-retour, .fiche-retour')) return; // revenir ne valide rien
    if (Date.now() < gele || (e.detail > 1 && e.target.closest('button'))) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  rouleau.addEventListener('scroll', () => { vue.defilement = rouleau.scrollTop; }, { passive: true });

  let conv = null;
  let fiche = null;
  let affiche; // ce que la conversation montre : pseudo, « ?pseudo » pour une demande, null
  let jour = null;
  let premier = true;
  let tour = 0;

  // ---------- La liste ----------

  function options() {
    const morts = jour ? inactifs(jour).length : 0;
    return [
      ...(peutProposer() ? [{ texte: 'Préparer toutes les réponses', action: toutPreparer }, null] : []),
      { texte: 'Ajouter un artiste', action: () => creerArtiste(ouvrir) },
      { texte: 'Filtrer', valeur: vue.filtre ? FILTRES[vue.filtre] : vue.etape, action: filtrer },
      { texte: 'Supprimer les inactifs', valeur: morts ? String(morts) : null, action: supprimerInactifs },
      null,
      { texte: 'Copier « quoi de neuf »', action: () => copierOrdre('quoi de neuf') },
      { texte: 'Copier « fais le point »', action: () => copierOrdre('fais le point') },
    ];
  }
  function filtrer() {
    const mettre = (filtre, etape) => () => { Object.assign(vue, { filtre, etape, onglet: filtre || etape ? 'tous' : vue.onglet }); rouleau.scrollTop = 0; rafraichirListe(); };
    menu(volet.querySelector('[data-cle="menu-liste"]'), [
      { texte: 'Tout le monde', coche: !vue.filtre && !vue.etape, action: mettre(null, null) }, null,
      ...Object.entries(FILTRES).map(([id, nom]) => ({ texte: nom, coche: vue.filtre === id, action: mettre(id, null) })), null,
      ...ETAPES.slice(0, -1).map((e) => ({ texte: e, coche: vue.etape === e, action: mettre(null, e) })),
    ], 'Filtrer');
  }

  async function rafraichirListe() {
    const moi = ++tour;
    const mot = cherche.value.trim();
    const tous = mot || vue.onglet === 'tous';
    const [j, prets, gens] = await Promise.all([
      lire('jour'), lire('aEnvoyer'),
      tous ? lire('artistes', { recherche: mot, filtre: mot ? 'tous' : vue.filtre ?? 'tous', etape: mot ? null : vue.etape }) : null,
    ]);
    if (moi !== tour) return;
    // À décider, puis prêts à envoyer, puis triés.
    const rang = (l) => (estPret(l) ? 1 : l.a_trier ? 0 : 2);
    jour = { ...j, lignes: j.lignes.toSorted((a, b) => rang(a) - rang(b)) };
    const n = aDecider(j).length;
    const duJour = new Map(j.lignes.map((l) => [l.pseudo, l]));
    const validees = new Set(prets.map((x) => x.pseudo));
    const maintenant = maintenantLocal();
    const enLigne = (a) => {
      const l = duJour.get(a.pseudo);
      const pret = validees.has(a.pseudo);
      const aTrier = Boolean(l?.a_trier);
      return { pseudo: a.pseudo, a_trier: aTrier, trie: Boolean(tous && l && !l.a_trier && !pret), pret, etape: a.etape, reponses: Boolean(l && aTrier && aDesReponses(l)), ecrit: Boolean(enCours(a.pseudo)),
        mot: aTrier && !pret ? motDe(l) : null, quand: ilYA(a.date, maintenant), qui: a.qui, apercu: a.apercu, choisi: a.pseudo === affiche };
    };
    const lignes = gens
      ? [...gens.filter((a) => a.etape !== 'Abandonné'), ...gens.filter((a) => a.etape === 'Abandonné')].map((a) => enLigne({ ...a, date: a.dernier_message_le, qui: a.dernier_a_parler }))
      : jour.lignes.map((l) => { const m = l.messages.at(-1); return enLigne({ ...l, date: m?.date, qui: m?.auteur, apercu: m?.texte.slice(0, 100) }); });

    const autres = deuxiemes(lignes.map((l) => l.pseudo));
    for (const l of lignes) l.deuxieme = autres.get(l.pseudo) ?? null;

    const nomFiltre = vue.filtre ? FILTRES[vue.filtre] : vue.etape;
    const inconnus = affiche?.startsWith('?') && !petiteFenetre(); // les demandes prennent la place de la liste
    garderFocus(() => {
      volet.classList.toggle('en-demandes', Boolean(inconnus));
      sous.textContent = j.derniere_connexion ? `Relevé ${quandPrecis(j.derniere_connexion, j.date)}` : 'Instagram pas encore relevé';
      accorder(demandes, [j.inconnus.length], { cle: () => 'd', creer: (x) => h('div', { class: 'messages-tete' }, h('h2', {}, 'Messages'),
        x > 0 && h('button', { type: 'button', class: 'texte-bouton', 'aria-label': `Demandes, ${x}`, data: { cle: 'demandes' }, onclick: () => voirDemande(jour.inconnus[0].pseudo) }, h('span', { class: 'demandes-mot' }, `Demandes (${x})`), h('span', { class: 'demande-icone' }, icone('demande'), h('b', { class: 'badge' }, x)))) });
      accorder(choix, [[vue.onglet, n]], { cle: () => 'c', creer: () => segments('Montrer', [['a_trier', ['À trier', n > 0 && h('span', { class: 'compte' }, n)], `À trier, ${n}`], ['tous', 'Tous']], vue.onglet, (v) => { Object.assign(vue, { onglet: v, filtre: null, etape: null }); rouleau.scrollTop = 0; rafraichirListe(); }, { cle: 'onglet', class: 'onglets' }) });
      accorder(actif, nomFiltre && !mot ? [nomFiltre] : [], { cle: (x) => x, creer: () => h('p', { class: 'filtre-actif' }, nomFiltre, boutonIcone('fermer', 'Tout montrer', () => { Object.assign(vue, { filtre: null, etape: null }); rafraichirListe(); }, { taille: 16 })) });
      const vide = !lignes.length && { id: '+rien', mot };
      const manquent = !mot && !tous && peutProposer() ? aPreparer(j).length : 0; // un seul : le bouton est dans sa discussion
      const contenu = inconnus ? [{ id: '+retour' }, ...j.inconnus.map((x) => ({ id: `?${x.pseudo}`, pseudo: x.pseudo, quand: ilYA(x.vu_le, maintenant), ouvert: `?${x.pseudo}` === affiche }))]
        : [manquent > 1 && { id: '+preparer', n: manquent }, !mot && !nomFiltre && j.prets > 0 && { id: '+prets', n: j.prets }, ...lignes, vide];
      accorder(liste, contenu.filter(Boolean), { cle: (x) => x.id ?? x.pseudo, creer: (x) => h('li', {}, x.id ? service(x) : artiste(x)) });
    });
    if (premier) { rouleau.scrollTop = vue.defilement; premier = false; }
  }

  /** Ce qui n'est pas une discussion. Un seul prêt : le même ordre que dans sa conversation. Plusieurs : il les vise tous. */
  function service({ id, n, mot, pseudo, quand, ouvert }) {
    if (id === '+retour') return h('div', { class: 'demandes-tete' }, boutonIcone('retour', 'Revenir aux messages', quitterDemandes, { cle: 'demandes-retour' }), h('h1', {}, 'Demandes'));
    if (id === '+prets') return h('button', { type: 'button', class: 'artiste prets', title: 'Copier « envoie les messages validés »', data: { cle: 'prets' }, onclick: () => copierOrdre('envoie les messages validés') }, h('span', { class: 'service-rond' }, icone('envoi')),
      h('span', { class: 'artiste-texte' }, h('span', { class: 'artiste-nom' }, `${pluriel(n, 'message')} ${n > 1 ? 'prêts' : 'prêt'}`), h('span', { class: 'artiste-info' }, h('span', {}, n > 1 ? 'Copier l’ordre pour tous' : 'Copier l’ordre d’envoi'))));
    if (id === '+preparer') return h('div', { class: 'preparer' }, bouton(`Préparer ${n} réponses`, toutPreparer, { genre: 'texte', cle: 'preparer' }));
    if (pseudo) return h('button', { type: 'button', class: 'artiste', title: pseudo, 'aria-current': ouvert ? 'true' : null, data: { cle: `demande-${pseudo}` }, onclick: () => voirDemande(pseudo) }, rond(pseudo),
      h('span', { class: 'artiste-texte' }, h('span', { class: 'artiste-nom' }, pseudo), h('span', { class: 'artiste-info' }, h('span', {}, 'Message pas encore lu'), quand && h('time', {}, quand))));
    return h('div', { class: 'rien' }, mot ? `Personne ne correspond à « ${mot} ».` : vue.onglet === 'a_trier' ? 'Personne à trier.' : 'Personne ici.',
      (mot || vue.onglet === 'tous') && bouton(mot ? 'Ajouter cet artiste' : 'Ajouter un artiste', () => creerArtiste((p) => { viderRecherche(); ouvrir(p); }, mot), { genre: 'texte' }));
  }

  function artiste(x) {
    const info = x.ecrit ? h('span', { class: 'mot-claude' }, 'Claude écrit…') : x.pret ? h('span', { class: 'mot-pret' }, 'Prêt à envoyer') : x.mot ? h('span', { class: `mot-${x.mot[0]}` }, x.mot[1])
      : ['Pause', 'Abandonné'].includes(x.etape) ? h('span', {}, x.etape)
        : h('span', { class: 'apercu' }, x.apercu ? [x.qui === '2ksno' && 'Vous : ', dm(x.apercu.replace(/\s+/g, ' '))] : 'Pas encore d’échange');
    return h('button', { type: 'button', class: `artiste${x.pret ? ' est-pret' : x.a_trier ? ' a-trier' : ''}`, title: x.pseudo, 'aria-current': x.choisi ? 'true' : null, data: { cle: `artiste-${x.pseudo}` }, onclick: () => { if (cherche.value) { viderRecherche(); rangerListe(); } gele = 0; ouvrir(x.pseudo); } },
      rond(x.pseudo, { anneau: x.ecrit ? 'ecrit' : x.reponses && !x.pret ? 'pret' : null, trie: x.trie, deuxieme: x.deuxieme }),
      h('span', { class: 'artiste-texte' }, h('span', { class: 'artiste-nom' }, x.pseudo, h('span', { class: 'cache' }, x.pret ? '' : x.a_trier ? `, à trier${x.reponses ? ', réponses prêtes' : ''}` : x.trie ? ', trié' : '')),
        h('span', { class: 'artiste-info' }, info, x.quand && h('time', {}, x.quand))), x.a_trier && !x.pret && h('i', { class: 'point-bleu' }));
  }

  function naviguer(e) {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const li = e.target.closest('li');
    const voisin = e.key === 'ArrowDown' ? li.nextElementSibling : li.previousElementSibling;
    (voisin?.querySelector('button') ?? (e.key === 'ArrowUp' ? cherche : null))?.focus();
  }
  function chercher() {
    if (petiteFenetre()) page('liste'); else basculer('liste', false);
    cherche.focus();
    cherche.select();
  }

  // ---------- Quoi à droite ----------

  const page = (p) => { vue.page = p; ecran.dataset.page = p; document.body.classList.toggle('dans-page', p !== 'liste'); };

  function ouvrir(pseudo, { montrer = true } = {}) {
    if (affiche !== pseudo) {
      conv?.quitter();
      volConv.replaceChildren();
      conv = null;
      affiche = vue.pseudo = pseudo;
      if (pseudo) conv = monterConversation(volConv, { pseudo, retour, basculerFiche, ficheOuverte: () => !petiteFenetre() && !estFerme('fiche'), suivant: () => suivant(pseudo) });
    }
    if (montrer) page(pseudo ? 'conversation' : 'liste');
    accorderFiche();
    titrer();
    return rafraichir();
  }

  /** L'artiste à trier qui vient après celui-là. Choisi avant le geste, car la liste change ensuite. */
  function suivant(pseudo) {
    const reste = (jour?.lignes ?? []).filter((l) => l.a_trier && (l.pseudo === pseudo || !estPret(l))).map((l) => l.pseudo);
    const i = reste.indexOf(pseudo);
    const apres = reste[i + 1] ?? reste.find((p) => p !== pseudo) ?? null;
    // Sno répondait dans le champ : il continue dans celui du suivant. Sinon la discussion prend la main, pour les flèches et Ctrl + Entrée.
    const dansChamp = document.activeElement?.matches('.champ-reponse');
    const vers = async (p) => {
      await ouvrir(p);
      if (affiche === p && document.activeElement === document.body) conv?.prendreLaMain(dansChamp);
    };
    return { partir: () => { if (affiche === pseudo) { geler(); vers(apres); } }, revenir: () => vers(pseudo) };
  }

  function basculerFiche() {
    if (petiteFenetre()) { page('fiche'); accorderFiche(); fiche?.rafraichir(); } else { basculer('fiche'); }
  }
  /** La fiche n'existe que si elle est à l'écran. */
  function accorderFiche() {
    const voulu = affiche && !affiche.startsWith('?') && (petiteFenetre() ? vue.page === 'fiche' : !estFerme('fiche')) ? affiche : null;
    if (volFiche.pour === voulu) return;
    fiche?.quitter();
    volFiche.replaceChildren();
    volFiche.pour = voulu;
    fiche = voulu ? monterFiche(volFiche, { pseudo: voulu, suivant: () => suivant(voulu), fermer: () => { if (petiteFenetre()) { page('conversation'); accorderFiche(); } else basculer('fiche', true); } }) : null;
  }

  function retour() {
    if (vue.page === 'fiche') { page('conversation'); accorderFiche(); return; }
    const pseudo = affiche;
    page('liste');
    if (pseudo) document.querySelector(`[data-cle="${CSS.escape(`artiste-${pseudo}`)}"]`)?.focus();
  }

  // ---------- Demandes : un inconnu a écrit ----------

  const quitterDemandes = () => ouvrir(aDecider(jour)[0]?.pseudo ?? null, { montrer: false });
  function voirDemande(pseudo) {
    conv?.quitter();
    conv = null;
    affiche = `?${pseudo}`;
    page('conversation');
    accorderFiche();
    dessinerDemande(pseudo);
    titrer();
    rafraichirListe();
  }
  function dessinerDemande(pseudo) {
    const reste = jour.inconnus.map((x) => x.pseudo);
    let decide = false;
    const decider = async (choix) => {
      if (decide) return;
      decide = true;
      const suite = reste.find((p) => p !== pseudo);
      if (!await deciderInconnu(pseudo, choix)) { decide = false; return; }
      await rafraichirListe();
      geler();
      if (suite) voirDemande(suite);
      else ouvrir(aDecider(jour)[0]?.pseudo ?? null, { montrer: !petiteFenetre() });
      if (!suite && petiteFenetre()) page('liste');
    };
    const choix = (nom, quoi, classe, titre) => h('button', { type: 'button', class: classe, title: titre, data: { cle: `demande-${quoi === 'personnel' ? 'perso' : quoi}` }, onclick: () => decider(quoi) }, nom);
    volConv.replaceChildren(h('header', { class: 'conv-tete' }, h('div', {}, boutonIcone('retour', 'Revenir à la liste', retour, { class: 'conv-retour' }),
      h('div', { class: 'conv-nom' }, h('div', { vars: { cursor: 'default' } }, rond(pseudo, { taille: 44 }), h('span', {}, h('b', {}, pseudo), h('span', { class: 'second' }, reste.length > 1 ? `Demande ${reste.indexOf(pseudo) + 1} sur ${reste.length}` : 'Demande')))))),
    h('div', { class: 'demande' }, rond(pseudo, { taille: 96 }), h('h2', {}, pseudo), h('p', { class: 'second' }, 'T’a écrit. Son message n’est pas encore lu.'), bouton('Voir le profil', () => ouvrirLien(`https://www.instagram.com/${pseudo}/`), { titre: 'Ouvrir son compte sur Instagram', cle: 'demande-profil' })),
    h('div', { class: 'demande-bas' }, h('p', {}, 'Ajouter ', h('b', {}, pseudo), ' à tes artistes ?'), h('p', { class: 'second' }, 'Si tu l’ajoutes, Claude lira son message au prochain relevé.'),
      h('div', { class: 'demande-choix' }, choix('C’est perso', 'personnel', 'danger', 'Claude ne lira et ne contactera jamais ce compte'), choix('Ignorer', 'ignorer', null), choix('Ajouter', 'ajouter', 'oui'))));
  }

  function dessinerVide() {
    volConv.replaceChildren(h('div', { class: 'vide' }, h('span', { class: 'vide-rond' }, icone(jour.prets ? 'envoi' : 'fait', 44)), jour.prets
      ? [h('h2', {}, `${pluriel(jour.prets, 'message')} ${jour.prets > 1 ? 'prêts' : 'prêt'}`), bouton('Copier l’ordre d’envoi', () => copierOrdre('envoie les messages validés'), { genre: 'plein' })]
      : [h('h2', {}, jour.lignes.length ? 'Tout est trié' : 'Personne à trier'), h('p', { class: 'second' }, 'Va faire une prod.')]));
  }

  // ---------- Vie ----------

  async function rafraichir() {
    await rafraichirListe();
    // Premier affichage : le premier à trier est déjà ouvert. Tout trié, puis quelqu'un écrit : pareil.
    if (affiche === undefined || affiche === null) {
      const p = aDecider(jour)[0]?.pseudo;
      if (p && (affiche === undefined || !petiteFenetre())) return ouvrir(p, { montrer: false });
      affiche = null;
      titrer();
      dessinerVide();
    } else if (affiche.startsWith('?') && !jour.inconnus.some((x) => `?${x.pseudo}` === affiche)) return ouvrir(aDecider(jour)[0]?.pseudo ?? null, { montrer: false });
    return Promise.all([conv?.rafraichir(), fiche?.rafraichir()]);
  }

  // Claude commence ou finit d'écrire : la ligne le dit. Le texte qui avance ne concerne que la conversation.
  let ecrivent = '';
  const arreterReponses = surReponses(() => {
    const s = (reponses()?.en_cours ?? []).map((x) => x.pseudo).join(' ');
    if (s !== ecrivent) { ecrivent = s; if (jour) rafraichirListe(); }
  });

  page(params.pseudo ? 'conversation' : 'liste');
  if (params.pseudo ?? vue.pseudo) ouvrir(params.pseudo ?? vue.pseudo, { montrer: Boolean(params.pseudo) });
  if (params.chercher) chercher();
  return {
    rafraichir,
    parametres(p) { if (p.chercher) { chercher(); return undefined; } if (p.pseudo) return ouvrir(p.pseudo); page('liste'); return undefined; },
    retour() { if (petiteFenetre()) { if (vue.page !== 'liste') retour(); } else if (affiche?.startsWith('?')) quitterDemandes(); else if (!estFerme('fiche')) basculer('fiche', true); },
    fleche: (pas) => conv?.tourner(pas),
    valider: () => conv?.valider(),
    redisposer() { accorderFiche(); fiche?.rafraichir(); conv?.redisposer(); },
    quitter() { arreterReponses(); conv?.quitter(); fiche?.quitter(); document.body.classList.remove('dans-page'); },
    titre: () => (!affiche ? 'Messages' : affiche.startsWith('?') ? 'Demandes' : `@${affiche}`),
  };
}
