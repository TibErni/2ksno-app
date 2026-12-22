// Paramètres : les pages à gauche, la page à droite ; l'une puis l'autre dans une fenêtre étroite. Tout ce qui est technique est ici, et seulement ici.
import { h, accorder, brouillon, garderFocus } from '../dom.js';
import { icone } from '../icones.js';
import { appel, claudeApi, controle, lire, phrase, refus, systeme } from '../api.js';
import { agir, bouton, boutonMenu, champ, confirmer, copier, groupe, interrupteur, ligne, ouvrirDossier, ouvrirLien, rater, repli, segments, toast } from '../ui.js';
import { CHOIX_THEME, COULEURS, THEMES, appliquerTheme, nomDeTheme, variables } from '../theme.js';
import { dateCourte, nombre, pluriel, quandPrecis, taille } from '../format.js';
import { importer } from '../import.js';
import { MOTS_CLAUDE, aPreparer, etatClaude, infosClaude, relireReponses, reponses, toutPreparer } from '../claude.js';
import { chercherMaj, majEtat, motMaj, redemarrer } from '../maj.js';
import { fenetreEtroite } from '../panneaux.js';
import { boiteRoutine, joursEnMots } from '../routine-commun.js';
import { monterConsole } from './console.js';

const TEXTES = { dm: 'Style des messages', vente: 'Vente, prix, relances', propositions: 'Ordres et versions', instagram: 'Instagram', journee: 'La journée' };
const PAGES = [['Toi', [['apparence', 'Apparence'], ['regles', 'Mes règles'], ['routine', 'Routine']]], ['Claude et tes données', [['claude', 'Claude'], ['donnees', 'Données et sauvegardes']]], ['L’application', [['console', 'Console'], ['apropos', 'À propos']]]];
const TITRES = { ...Object.fromEntries(PAGES.flatMap(([, liste]) => liste)), corrections: 'Tes corrections', import: 'Reprendre l’ancien dossier', retour: 'Revenir en arrière', ...Object.fromEntries(Object.entries(TEXTES).map(([id, nom]) => [`texte-${id}`, nom])) };
const NOUVEAUTES = [
  ['Comme ta messagerie', 'Les discussions, la liste et tout le reste ont le même style qu’Instagram.'],
  ['Claude répond ici', 'Pose ta clé une fois dans Paramètres > Claude. Ensuite : « Proposer des réponses ».'],
  ['Des mises à jour toutes seules', 'Quand une est prête, une ligne apparaît en bas du menu. Tu choisis le moment.'],
];
const OU_EST_LA_CLE = 'https://platform.claude.com/settings/keys';
const dollars = (n) => `${nombre(n ?? 0)}\u00a0$`;
const parentDe = (p) => (p.startsWith('texte-') || p === 'corrections' ? 'regles' : ['import', 'retour'].includes(p) ? 'donnees' : null);

export function monter(racine, { params, sante, aller }) {
  let page = params.page ?? null; // null = la liste
  let d = null;
  const liste = h('nav', { class: 'param-liste', 'aria-label': 'Paramètres' });
  const tete = h('header');
  const corps = h('div');
  const droite = h('div', { class: 'param-page' }, tete, corps);
  const ecran = h('div', { class: 'parametres' }, liste, droite);
  racine.append(ecran);
  /** La page à l'écran. Dans une grande fenêtre, il y en a toujours une. */
  const affichee = () => page ?? (fenetreEtroite() ? null : 'apparence');
  const regler = (partiel, options) => agir(() => appel('changerReglages', partiel), options);
  const vers = (p) => () => aller('parametres', { page: p });
  const mot = (texte) => h('p', { class: 'groupe-mot' }, texte);

  // ---------- Apparence ----------

  const theme = () => d.reglages.theme;
  const essayer = (t) => appliquerTheme({ ...theme(), ...t, couleurs: { ...theme().couleurs, ...t.couleurs } });
  // L'ancienne image de fond de la 1.0 ne sert plus : on l'enlève au premier changement.
  const changerTheme = (t) => { essayer(t); return regler({ theme: { ...t, ...(theme().fond ? { fond: null } : {}) } }); };
  function couleur(cle, libelle, valeur, affichee, donner) {
    const el = h('input', { type: 'color', 'aria-label': libelle, data: { cle }, oninput: () => essayer(donner(el.value)), onchange: () => changerTheme(donner(el.value)) });
    el.value = valeur ?? affichee;
    return h('div', { class: 'ligne' }, h('span', { class: 'ligne-texte' }, libelle), valeur && bouton('Remettre', () => changerTheme(donner(null)), { genre: 'texte', titre: `Remettre la couleur de départ : ${libelle}` }), el);
  }
  function apparence() {
    const t = theme();
    const nom = nomDeTheme(t.nom);
    const v = variables(t, document.documentElement.dataset.clarte === 'sombre');
    const { fonctions } = THEMES[document.documentElement.dataset.clarte === 'clair' ? 'clair' : 'noir'];
    const rangee = (libelle, options, actif, champTheme) => h('div', { class: 'ligne' }, h('span', { class: 'ligne-texte' }, libelle), segments(libelle, options, actif, (x) => changerTheme({ [champTheme]: x }), { cle: champTheme }));
    return [
      groupe(null, rangee('Thème', CHOIX_THEME, nom, 'nom'), rangee('Texte', [['petite', 'Petit'], ['normale', 'Normal'], ['grande', 'Grand']], t.taille, 'taille'), rangee('Espacement', [['confort', 'Aéré'], ['compact', 'Serré']], t.densite, 'densite')),
      repli('couleurs', 'Avancé', null, groupe('Couleurs', couleur('coul-accent', 'Boutons', t.accent, v['--accent'], (c) => ({ accent: c })),
        Object.entries(COULEURS).map(([cle, libelle]) => couleur(`coul-${cle}`, libelle, t.couleurs?.[cle], fonctions[cle], (c) => ({ couleurs: { [cle]: c } }))))),
    ];
  }

  // ---------- Mes règles ----------

  const chiffre = (cle, libelle, unite) => h('label', { class: 'ligne' }, h('span', { class: 'ligne-texte' }, libelle),
    champ({ cle: `reg-${cle}`, libelle, valeur: d.reglages[cle], inputmode: 'numeric', class: 'saisie saisie-courte', enregistrer: (v) => appel('changerReglages', { [cle]: v }) }), h('span', { class: 'ligne-valeur' }, unite));
  const enListe = (cle, libelle, avant = '') => h('div', { class: 'propriete' }, h('label', {}, h('span', {}, libelle), champ({
    cle: `reg-${cle}`, libelle, multi: true, rows: 1, valeur: d.reglages[cle].map((x) => avant + x).join(', '),
    enregistrer: (v) => appel('changerReglages', { [cle]: (v ?? '').split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean) }),
  })));
  async function reprendreRegles() {
    const r = await agir(() => systeme('reprendreRegles'));
    if (r?.etat === 'ok') toast('Tes règles sont reprises.');
  }
  const regles = () => [
    d.etatRegles?.etat === 'manquantes' && groupe(null, h('div', { class: 'carte-info' }, h('h3', {}, 'Tes règles manquent'), h('p', { class: 'second' }, d.etatRegles.message ?? 'Sans elles, 2KSNO ne propose et ne valide rien. Choisis le fichier qu’on t’a donné.'), bouton('Reprendre un fichier de règles', reprendreRegles, { genre: 'plein', cle: 'reprendre-regles' }))),
    groupe('Ce que Claude lit', Object.entries(TEXTES).map(([id, nom]) => ligne(nom, vers(`texte-${id}`), { chevron: true, cle: `texte-${id}` })),
      ligne('Tes corrections', vers('corrections'), { valeur: String(d.corrections.length), chevron: true, cle: 'corrections' })),
    groupe('Rythme', chiffre('delai_relance', 'Relance après', 'jours'), chiffre('delai_abandon', 'Abandon proposé après', 'jours'), chiffre('contacts_par_jour', 'Nouveaux contacts', 'par jour'), chiffre('jours_tries', 'Triés visibles', 'jours'), chiffre('objectif_mois', 'Objectif du mois', '€')),
    groupe('Limites', enListe('prix_autorises', 'Prix autorisés, en €'), enListe('comptes_interdits', 'Comptes interdits', '@'), enListe('noms_interdits', 'Noms à ne jamais citer')),
    d.etatRegles && d.etatRegles.etat !== 'manquantes' && groupe(null, ligne('Reprendre un fichier de règles', reprendreRegles, { detail: d.etatRegles.prises_le ? `Reprises ${quandPrecis(d.etatRegles.prises_le, d.jour)}` : 'Celui qu’on t’a donné', cle: 'reprendre-regles' })),
  ];

  function texte(id) {
    const cle = `regle-${id}`;
    const depart = d.textes[id];
    const ok = bouton('Enregistrer', async () => {
      if (await agir(() => appel('changerTexte', { cle: id, texte: zone.value }), { ok: 'Enregistré. Claude le lira la prochaine fois.' })) { brouillon.oublier(cle); etat(); }
    }, { genre: 'plein', cle: 'texte-ok' });
    const annuler = bouton('Annuler', () => { brouillon.oublier(cle); zone.value = depart; etat(); }, { genre: 'texte' });
    const zone = h('textarea', { class: 'saisie-libre texte-regle', 'aria-label': TEXTES[id], data: { cle }, spellcheck: 'false', oninput: () => { brouillon.noter(cle, zone.value); etat(); } });
    zone.value = brouillon.lire(cle) ?? depart;
    const bas = h('div', { class: 'boutons boutons-collants' }, annuler, ok);
    const etat = () => { bas.hidden = zone.value === depart; ok.disabled = !zone.value.trim(); };
    etat();
    return [zone, bas];
  }
  async function texteDeDepart(id) {
    if (!await confirmer('Remettre le texte de départ ?', `Ta version de « ${TEXTES[id]} » sera remplacée par celle du document.`, 'Remettre', { danger: true })) return;
    brouillon.oublier(`regle-${id}`);
    agir(() => appel('changerTexte', { cle: id, texte: '' }), { ok: 'Texte de départ remis.' });
  }

  function corrections() {
    const p = d.preferences;
    const total = p ? p.A + p.B + p.C : 0;
    return [total > 0 && mot(`Tu as choisi A ${p.A} fois, B ${p.B} fois, C ${p.C} fois.`),
      d.corrections.length ? groupe(null, d.corrections.map((c) => h('div', { class: 'ligne correction' }, h('div', { class: 'ligne-texte' }, h('p', { class: 'avant' }, c.avant), h('p', {}, c.apres)),
        h('span', { class: 'ligne-valeur' }, c.epingle ? 'épinglée' : dateCourte(c.date, d.jour)),
        boutonMenu('Plus de choix', () => [
          { texte: c.epingle ? 'Ne plus épingler' : 'Épingler', action: () => agir(() => appel('epinglerCorrection', { id: c.id, epingle: !c.epingle })) },
          { texte: 'Supprimer', danger: true, action: async () => { if (await confirmer('Supprimer cette correction ?', 'Claude n’en tiendra plus compte.', 'Supprimer', { danger: true })) agir(() => appel('supprimerCorrection', { id: c.id }), { ok: 'Correction supprimée.' }); } },
        ], { cle: `correction-${c.id}` })))) : h('p', { class: 'rien' }, 'Aucune pour le moment. Quand tu modifies un texte, Claude la retient.')];
  }

  // ---------- Routine ----------

  const routine = () => [
    groupe(null, d.routines.map((r) => h('div', { class: `ligne${r.actif ? '' : ' inactive'}` }, h('button', { type: 'button', class: 'ligne-texte ligne-ouvre', data: { cle: `rout-${r.id}` }, onclick: () => boiteRoutine(r) }, h('span', { class: 'ligne-nom' }, r.titre), h('span', { class: 'ligne-detail' }, `${r.moment} · ${joursEnMots(r)}`)),
      interrupteur(`Activer « ${r.titre} »`, r.actif, (x) => agir(() => appel('modifierRoutine', { id: r.id, actif: x })), { cle: `rout-${r.id}-actif` })))),
    groupe(null, h('label', { class: 'ligne' }, h('span', { class: 'ligne-texte' }, 'Un jour de réel'), champ({ cle: 'reg-ancre', libelle: 'Un jour de réel', type: 'date', class: 'saisie saisie-date', valeur: d.reglages.ancre_contenu, title: 'Réel ce jour-là, story le lendemain, et ainsi de suite.', enregistrer: (v) => appel('changerReglages', { ancre_contenu: v }) }))),
  ];

  // ---------- Claude ----------

  const reglerClaude = (args, ok) => agir(() => claudeApi('regler', args), { ok });
  async function poserCle(champCle) {
    const cle = champCle.value.trim();
    if (!cle) { champCle.focus(); return; }
    if (!await agir(() => claudeApi('poserCle', { cle }))) return;
    champCle.value = '';
    // Seuls les prochains messages se préparent tout seuls : pour ceux qui attendent déjà, Sno décide.
    await relireReponses(); // l'état avec la clé peut arriver après la réponse : sans lui, on compterait zéro
    const n = aPreparer(await lire('jour')).length;
    if (n) toast('Clé enregistrée.', { libelle: `Préparer ${pluriel(n, 'réponse')}`, annuler: () => { aller('messages'); toutPreparer(); } });
    else toast('Clé enregistrée. Touche « Proposer des réponses » dans une discussion.');
  }
  async function retirerCle() {
    if (await confirmer('Retirer la clé ?', 'Claude n’écrira plus dans l’application. Tu pourras toujours copier les ordres.', 'Retirer', { danger: true })) agir(() => claudeApi('retirerCle'), { ok: 'Clé retirée.' });
  }
  /** Les réponses écrites dans l'application : la clé, puis le choix du modèle, l'automatique et la dépense. */
  function reponsesIci(e) {
    if (!e) return null;
    const faute = e.erreur && !e.erreur.pseudo && h('p', { class: 'faute', role: 'alert' }, e.erreur.texte);
    if (!e.cle) {
      // La clé tapée n'est gardée nulle part ici : ni brouillon, ni rappel.
      const saisie = h('input', { type: 'password', placeholder: 'Colle ta clé ici', 'aria-label': 'Ta clé Claude', autocomplete: 'off', spellcheck: 'false', data: { cle: 'cle-claude' }, onkeydown: (x) => { if (x.key === 'Enter') poserCle(saisie); } });
      return groupe('Réponses dans l’application', h('div', { class: 'carte-info' }, h('p', {}, 'Avec ta clé, Claude écrit les trois réponses ici. Plus rien à copier.'), h('p', { class: 'second' }, 'Elle reste sur cet ordinateur, chiffrée. Les messages de l’artiste sont envoyés à Claude pour écrire la réponse.'),
        h('div', { class: 'cle-champ' }, saisie, bouton('Enregistrer', () => poserCle(saisie), { genre: 'texte', cle: 'poser-cle' })), faute, bouton('Où trouver ma clé ?', () => ouvrirLien(OU_EST_LA_CLE), { genre: 'texte' })));
    }
    const part = e.plafond ? Math.min(100, (e.depense / e.plafond) * 100) : 100;
    return groupe('Réponses dans l’application', faute && h('div', { class: 'ligne' }, faute),
      ligne('Ta clé', retirerCle, { valeur: e.cle, detail: 'Toucher pour la retirer', cle: 'retirer-cle' }),
      h('div', { class: 'ligne' }, h('span', { class: 'ligne-texte' }, 'Claude'), segments('Claude', [['opus', 'Meilleur'], ['sonnet', 'Moins cher']], e.modele, (modele) => reglerClaude({ modele }), { cle: 'claude-modele' })),
      h('div', { class: 'ligne' }, h('span', { class: 'ligne-texte' }, h('span', { class: 'ligne-nom' }, 'Préparer dès qu’un artiste écrit'), h('span', { class: 'ligne-detail' }, 'Rien ne part sans ton ok.')), interrupteur('Préparer dès qu’un artiste écrit', e.auto, (auto) => reglerClaude({ auto }), { cle: 'claude-auto' })),
      h('div', { class: 'ligne' }, h('div', { class: 'ligne-texte', vars: { gap: '10px' } }, h('span', {}, `Ce mois-ci : ${dollars(e.depense)} sur ${dollars(e.plafond)}`), h('div', { class: 'jauge', role: 'img', 'aria-label': `${Math.round(part)} % du plafond`, vars: { '--part': `${part}%` } }))),
      h('label', { class: 'ligne' }, h('span', { class: 'ligne-texte' }, h('span', { class: 'ligne-nom' }, 'Plafond du mois'), h('span', { class: 'ligne-detail' }, 'Claude s’arrête avant de le dépasser.')),
        champ({ cle: 'claude-plafond', libelle: 'Plafond du mois', valeur: e.plafond, inputmode: 'decimal', class: 'saisie saisie-courte', enregistrer: (v) => { const n = Number(String(v ?? '').replace(',', '.').replace(/[\s$]/g, '')); if (v === null || !Number.isFinite(n) || n < 0) throw refus('Plafond du mois : écris un nombre, par exemple 20.'); return claudeApi('regler', { plafond: n }); } }), h('span', { class: 'ligne-valeur' }, '$')));
  }
  function claude() {
    const i = d.claude;
    const etat = etatClaude(i);
    const relie = etat === 'relie';
    const commande = i.commandeClaudeCode;
    const installer = () => agir(() => systeme('installerClaude'), { ok: 'Regarde dans Claude : il te demande de confirmer.' });
    return [
      reponsesIci(d.reponses),
      groupe('Relevé d’Instagram',
        h('div', { class: 'ligne' }, h('span', { class: `voyant voyant-${etat}`, 'aria-hidden': 'true' }), h('span', { class: 'ligne-texte' }, h('span', { class: 'ligne-nom' }, MOTS_CLAUDE[etat]), h('span', { class: 'ligne-detail' }, relie ? `L’application Claude nous a parlé ${quandPrecis(i.dernier_appel, d.jour)}.` : etat === 'coupe' ? i.erreur ?? 'Ferme 2KSNO avec « Quitter », puis rouvre-la.' : 'Ouvre l’application Claude, installe l’extension, puis dis « quoi de neuf » dans une nouvelle conversation.'))),
        relie ? ligne('Réinstaller l’extension', installer, { cle: 'installer-claude' }) : h('div', { class: 'carte-info' }, bouton('Installer dans Claude', installer, { genre: 'plein', cle: 'installer-claude' }))),
      commande && repli('claude-code', 'Avancé', null, groupe('Claude Code', h('code', { class: 'ligne commande' }, commande), ligne('Copier la commande', () => copier(commande, 'Commande copiée. Colle-la dans PowerShell.')))),
    ];
  }

  // ---------- Données ----------

  const blocImport = importer({ aujourdhui: () => d?.jour }); // gardé d'un redessin à l'autre : un aperçu en cours ne disparaît pas
  let toutesSauvegardes = false;
  /** L'application montre la date et le nombre d'artistes, demande l'accord, garde l'état actuel, puis se relance. */
  async function remettre(args) {
    try { if (await systeme('remettreSauvegarde', args)) toast('Sauvegarde remise. 2KSNO redémarre…'); } catch (e) { rater(e); }
  }
  const sorteDe = (x) => (x.avant_import ? 'avant un import' : x.avant_remise ? 'avant un retour' : x.auto ? 'automatique' : 'à la main');
  const ouvrir = (quoi) => () => ouvrirDossier({ quoi });

  function donnees() {
    const s = d.sauvegardes;
    const copie = s.copie ?? {};
    const derniere = s.liste?.[0];
    return [
      s.probleme && h('p', { class: 'faute' }, String(s.probleme.message ?? s.probleme)),
      groupe('Sauvegardes', ligne('Sauvegarder maintenant', () => agir(() => systeme('sauvegarderMaintenant'), { ok: 'Sauvegarde faite.' }), { valeur: derniere && quandPrecis(derniere.date, d.jour), cle: 'sauvegarder' }),
        ligne('Revenir en arrière', vers('retour'), { chevron: true, cle: 'retour' })),
      copie.message && h('p', { class: 'faute' }, copie.message),
      groupe('Copie sur un autre disque', ligne(copie.dossier ?? 'Choisir le dossier de copie', () => agir(() => systeme('choisirCopie')), { detail: copie.dossier ? (copie.derniere ? `Dernière copie ${quandPrecis(copie.derniere, d.jour)}` : 'Pas encore copié') : 'Une par semaine, par exemple sur un disque externe', valeur: copie.dossier && 'Changer', cle: 'copie' })),
      groupe(null, ligne('Exporter en Excel', async () => {
        try { await systeme('exporter', {}); toast('Export terminé.', { libelle: 'Ouvrir le dossier', annuler: ouvrir('exports') }); } catch (e) { rater(e); }
      }, { cle: 'exporter' }),
        ligne('Reprendre l’ancien dossier 2KSNO', vers('import'), { chevron: true, cle: 'import' }), ligne('Ouvrir le dossier des données', ouvrir('donnees'))),
    ];
  }
  function retourArriere() {
    const liste = d.sauvegardes.liste ?? [];
    const visibles = toutesSauvegardes ? liste : liste.slice(0, 10);
    return [mot('Tout redevient comme à la date choisie. L’état d’aujourd’hui est gardé d’abord.'),
      groupe(null, visibles.map((x) => ligne(quandPrecis(x.date, d.jour), () => remettre({ nom: x.nom }), { detail: `${sorteDe(x)} · ${taille(x.taille)}`, valeur: 'Remettre', cle: `remettre-${x.nom}` })),
        liste.length > visibles.length && ligne(`Voir les ${liste.length} sauvegardes`, () => { toutesSauvegardes = true; dessiner(); })),
      groupe(null, ligne('Choisir un fichier…', () => remettre({ choisir: true }), { titre: 'Une sauvegarde gardée ailleurs, par exemple sur un disque externe' }))];
  }

  // ---------- Console, à propos ----------

  let blocConsole = null;
  function misesAJour(e) {
    if (!e) return null;
    const branchee = e.phase !== 'debranchee';
    const occupe = ['recherche', 'telechargement'].includes(e.phase);
    return groupe('Mises à jour',
      e.phase === 'prete' ? h('div', { class: 'carte-info' }, h('h3', {}, `La ${e.nouvelle ?? 'nouvelle version'} est prête`), notes(e.notes), h('p', { class: 'second' }, '2KSNO se ferme, s’installe et se rouvre tout seul.'), bouton('Redémarrer', redemarrer, { genre: 'plein', cle: 'maj-installer' }))
        : ligne('État', null, { valeur: motMaj(e), detail: e.phase === 'erreur' ? e.erreur : branchee && e.derniere && `Vérifié ${quandPrecis(e.derniere, d.jour)}` }),
      e.phase === 'telechargement' && Number.isFinite(e.avancement) && h('div', { class: 'ligne' }, h('div', { class: 'jauge', role: 'img', 'aria-label': `${Math.round(e.avancement * 100)} %`, vars: { '--part': `${e.avancement * 100}%`, width: '100%' } })),
      branchee && !occupe && e.phase !== 'prete' && ligne('Chercher maintenant', chercherMaj, { cle: 'maj-chercher' }));
  }
  const notes = (liste) => liste?.length > 0 && h('ul', { class: 'notes' }, liste.map((x) => h('li', {}, x)));
  const apropos = () => [
    groupe(null, ligne('Version', null, { valeur: d.version }), h('div', { class: 'ligne' }, h('span', { class: 'ligne-texte' }, 'Lancer avec l’ordinateur'), interrupteur('Lancer 2KSNO avec l’ordinateur', d.reglages.lancer_au_demarrage, (x) => regler({ lancer_au_demarrage: x }), { cle: 'demarrage' }))),
    misesAJour(d.maj),
    d.maj?.faite ? groupe(`Mis à jour en ${d.maj.faite.version}`, h('div', { class: 'carte-info' }, notes(d.maj.faite.notes) || h('p', { class: 'second' }, 'Des corrections.')))
      : groupe('Nouveau dans la 1.2', NOUVEAUTES.map(([nom, detail]) => ligne(nom, null, { detail }))),
    groupe('Au clavier', [['1 2 3 4', 'Changer d’écran'], ['Ctrl K', 'Chercher un artiste'], ['← →', 'Changer de version'], ['Ctrl Entrée', 'Valider'], ['Échap', 'Revenir']].map(([t, quoi]) => ligne(quoi, null, { valeur: t }))),
  ];

  const DESSINS = {
    apparence: [() => [d.reglages.theme, document.documentElement.dataset.clarte], apparence], regles: [() => [d.reglages, d.corrections.length, d.etatRegles, d.jour], regles], corrections: [() => [d.corrections, d.preferences], corrections],
    routine: [() => [d.routines, d.reglages.ancre_contenu], routine], claude: [() => [d.claude, d.jour, d.reponses], claude],
    donnees: [() => [d.sauvegardes, d.jour], donnees], import: [() => [], () => blocImport], retour: [() => [d.sauvegardes, d.jour, toutesSauvegardes], retourArriere],
    apropos: [() => [d.version, d.reglages.lancer_au_demarrage, d.maj, d.jour], apropos],
    ...Object.fromEntries(Object.keys(TEXTES).map((id) => [`texte-${id}`, [() => d.textes[id], () => texte(id)]])),
  };

  /** Le mot gris à droite de chaque ligne de la liste. */
  function resume(id) {
    const s = sante();
    return { apparence: CHOIX_THEME.find(([n]) => n === nomDeTheme(d.reglages.theme.nom))[1], regles: s?.regles && 'À reprendre', claude: s && (s.claude ? (d.erreurClaude ? 'À regarder' : 'À relier') : 'Relié'), donnees: s?.donnees && 'À regarder', console: s && (s.console ? 'À regarder' : s.teste ? 'Tout va bien' : 'Pas encore testé'), apropos: majEtat()?.phase === 'prete' && 'Mise à jour prête' }[id] || null;
  }

  const dessiner = () => garderFocus(() => {
    const ici = affichee();
    if (!d || d.page !== ici) return;
    ecran.dataset.page = page ? 'page' : 'liste';
    const surligne = ici && (parentDe(ici) ?? ici);
    accorder(liste, [{ titre: ici ? 'h2' : 'h1' }, ...PAGES.map(([titre, lignes]) => ({ titre, lignes: lignes.map(([id, nom]) => [id, nom, resume(id), Boolean(sante()?.[id]), id === surligne]) }))], {
      cle: (x) => (x.lignes ? x.titre : 'titre'),
      creer: ({ titre, lignes }) => (lignes ? groupe(titre, lignes.map(([id, nom, valeur, alerte, actif]) => ligne(nom, vers(id), { ic: id, chevron: true, valeur, alerte, actif, cle: `page-${id}` }))) : h(titre, {}, 'Paramètres')) });
    if (!ici) { accorder(tete, [], {}); accorder(corps, [], {}); return; }
    const parent = parentDe(ici);
    const avecRetour = parent || fenetreEtroite();
    accorder(tete, [[ici, avecRetour]], { cle: (x) => String(x[0]), creer: () => h('div', {},
      avecRetour && h('button', { type: 'button', class: 'retour', data: { cle: 'retour-page' }, onclick: retour }, icone('retour', 18), parent ? TITRES[parent] : 'Paramètres'),
      h('div', { class: 'page-tete' }, h('h1', {}, TITRES[ici]), ici.startsWith('texte-') && boutonMenu('Plus de choix', () => [{ texte: 'Remettre le texte de départ', action: () => texteDeDepart(ici.slice(6)) }], { cle: 'menu-texte' }))) });
    if (ici === 'console') {
      if (!d.console) { accorder(corps, ['absente'], { cle: (x) => x, creer: () => h('p', { class: 'rien' }, 'La console n’est pas disponible.') }); return; }
      accorder(corps, ['console'], { cle: (x) => x, creer: () => { blocConsole = monterConsole(); return blocConsole.el; } });
      blocConsole.maj(d.console, d.jour);
      return;
    }
    const [donneesDe, dessin] = DESSINS[ici];
    accorder(corps, [{ page: ici, contenu: donneesDe() }], { cle: (x) => String(x.page), creer: () => h('div', {}, [dessin()].flat().filter(Boolean)) });
  });

  function retour() {
    const parent = page && parentDe(page);
    if (parent || (page && fenetreEtroite())) aller('parametres', { page: parent, depuis: page });
  }

  async function rafraichir() {
    const voulue = affichee();
    const [reglages, jour] = await Promise.all([lire('reglages'), lire('todo')]);
    const n = { page: voulue, reglages, jour: jour.date };
    if (['regles', 'corrections'].includes(voulue)) [n.corrections, n.preferences, n.etatRegles] = await Promise.all([lire('corrections'), lire('preferences').catch(() => null), lire('etatRegles').catch(() => null)]);
    if (voulue?.startsWith('texte-')) n.textes = await lire('textes');
    if (voulue === 'routine') n.routines = await lire('routines');
    if (voulue === 'claude') { n.claude = await infosClaude(); const { en_cours: _, ...e } = reponses() ?? {}; n.reponses = reponses() && e; }
    n.erreurClaude = Boolean(reponses()?.erreur && !reponses().erreur.pseudo);
    if (['donnees', 'retour'].includes(voulue)) n.sauvegardes = await systeme('sauvegardes').catch((e) => ({ probleme: phrase(e) }));
    if (voulue === 'apropos') { n.version = await systeme('version').catch(() => ''); n.maj = majEtat(); }
    if (voulue === 'console') n.console = await controle('etat').catch(() => null);
    if (voulue !== affichee()) return;
    d = n;
    dessiner();
  }

  return {
    rafraichir, retour,
    async parametres(p) {
      page = p.page ?? null;
      droite.scrollTop = 0;
      await rafraichir();
      document.querySelector(`[data-cle="${p.depuis ? `page-${p.depuis}` : 'retour-page'}"], [data-cle="${p.depuis ?? 'retour-page'}"]`)?.focus({ preventScroll: true });
    },
    /** La fenêtre a changé de taille : la liste et la page se séparent ou se rejoignent. */
    redisposer: rafraichir,
    titre: () => (page ? TITRES[page] : 'Paramètres'),
  };
}
