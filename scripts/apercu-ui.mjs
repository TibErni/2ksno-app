// Aperçu de l'interface sans Electron : le vrai renderer, branché sur le vrai service, avec des données inventées.
//   node scripts/apercu-ui.mjs            → http://localhost:4173
//   options : --port 4173  --vide (premier lancement)  --gros (500 artistes, une discussion de 2000 messages)  --problemes (console en rouge)
//             --cle (une clé Claude est posée : les réponses s'écrivent toutes seules, inventées ici)  --maj (une mise à jour est prête)
// La to-do propose la veille avant 5 h : elle regarde l'heure du navigateur, pas celle du service.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { ouvrir } = require('../src/core/service.js');
const RENDU = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

/** Un service en mémoire, rempli de faux artistes. L'heure est fixe : lundi 21/12/2026, 14:32. */
export function serviceDemo({ vide = false, gros = false } = {}) {
  const h = { t: '2026-12-21 14:32' };
  const s = ouvrir({ fichier: ':memory:', maintenant: () => h.t, regles: require('../src/core/regles-essai.json') });
  s.heure = h;
  if (vide) return s;
  s.changerReglages({ comptes_interdits: ['compte.perso', 'ma_cousine'], noms_interdits: ['Prénom1', 'Prénom2'] });
  const a = (t, fn) => { const avant = h.t; h.t = t; fn(); h.t = avant; };
  const dire = (pseudo, ...liste) => { for (const [date, auteur, texte] of liste) a(date, () => s.ajouterMessage({ pseudo, auteur, texte, date })); };
  const creer = (date, pseudo, champs) => a(date, () => s.creerArtiste({ pseudo, ...champs }));
  const v = (A, B, C) => ({ A: { vise: A[0], texte: A[1] }, B: { vise: B[0], texte: B[1] }, C: { vise: C[0], texte: C[1] } });

  creer('2026-12-02 15:00', 'nuit.verte', { nom: 'Nuit Verte', style: 'cloud, ambiant', auditeurs: 4200, etape: 'Écoute OK', demande: 'une prod lente avec beaucoup de reverb', prix_donne: '60 €', lien_pack: 'https://untitled.stream/library/project/demo' });
  dire('nuit.verte', ['2026-12-10 16:20', 'lui', 'salut, un pote m’a envoyé ta page. t’as des trucs lents en stock ?'], ['2026-12-10 16:41', '2ksno', 'yo ! ouais plein'], ['2026-12-10 16:41', '2ksno', 'tu cherches plutôt sombre ou plutôt planant ?'], ['2026-12-10 16:55', 'lui', 'planant, avec beaucoup de reverb'], ['2026-12-10 16:56', 'lui', 'genre la nuit en voiture'], ['2026-12-14 18:02', '2ksno', 'yo jt’ai mis 3 prods de côté, tu me dis celle que tu préfères'], ['2026-12-17 21:40', 'lui', 'la 2 elle est folle wesh'], ['2026-12-17 22:05', '2ksno', 'content qu’elle te parle, prends ton temps'],
    ['2026-12-21 11:58', 'lui', 'yo je l’ai réécoutée toute la nuit, j’ai déjà un couplet et le refrain mais j’hésite encore sur la structure. en vrai je me vois bien poser dessus cette semaine si t’es chaud, et après on regarde pour en faire une deuxième dans la même vibe parce que l’ep sort en février'], ['2026-12-21 11:59', 'lui', 'c’est combien la prod ?']);
  creer('2026-12-01 15:00', 'kobalt.77', { nom: 'Kobalt', auditeurs: 1900, etape: 'Écoute OK', style: 'plug' });
  dire('kobalt.77', ['2026-12-15 19:30', '2ksno', 'yo, t’as eu le temps d’écouter ?'], ['2026-12-15 23:12', 'lui', 'ouais la première est lourde'], ['2026-12-16 12:20', '2ksno', 'trop content. pour info c’est 60 € en wav, tu poses quand ?']);
  creer('2026-11-20 15:00', 'mira.solene', { nom: 'Mira Solène', auditeurs: 7300, etape: 'Pack envoyé', femme: 1, style: 'rnb alternatif' });
  dire('mira.solene', ['2026-12-08 14:10', '2ksno', 'yo ! j’écoute tes sons, c’est super beau. jt’ai choisi 3 prods'], ['2026-12-08 20:31', 'lui', 'oh merci, j’écoute ce soir'], ['2026-12-09 11:00', '2ksno', 'avec plaisir, tu me dis'], ['2026-12-15 12:40', '2ksno', 'yo, y’en a une qui colle à ce que tu prépares en ce moment ?']);
  creer('2026-11-28 15:00', 'pluie_acide', { nom: 'Pluie Acide', auditeurs: 2600, etape: 'Maquette reçue', du: 'le retour sur sa maquette', du_date: '2026-12-21' });
  dire('pluie_acide', ['2026-12-19 22:40', 'lui', '[vocal 0:48]'], ['2026-12-19 22:41', 'lui', 'voilà la maquette, sois honnête'], ['2026-12-20 13:05', '2ksno', 'reçu, je t’écoute ça au calme et je te fais un vrai retour']);
  creer('2026-12-05 15:00', 'vallon98', { nom: 'Vallon', auditeurs: 1200, etape: 'Pack envoyé' });
  dire('vallon98', ['2026-12-18 16:00', '2ksno', 'yo, tiens les 3 prods dont je te parlais'], ['2026-12-20 09:12', 'lui', 'bien reçu je check']);
  creer('2026-12-18 15:00', 'oz_fantome', { nom: 'Oz', auditeurs: 3100, style: 'rage, Yeat', particularites: 'sortie le 05/12, « tour B »' });
  creer('2026-12-19 15:00', 'la.derniere_rame_du_soir', { auditeurs: 980 });

  s.enregistrer({ connexion: '2026-12-21 14:05', inconnus: ['basse.ville', 'studio_moka'], propositions: [
    { pseudo: 'nuit.verte', preferee: 'A', raison: 'il demande le prix, autant répondre net', versions: v(
      ['donner le prix', 'trop chaud si t’as déjà le refrain, la prod c’est 60 € en wav. tu poses quand ?'],
      ['parler de l’ep', 'jsuis chaud pour la structure, envoie-moi ce que t’as et on en parle. l’ep de février, tu vois combien de titres dessus ?'],
      ['préparer la suite', 'la 2 c’est 60 € en wav. et jt’en garde une autre dans la même vibe pour l’ep, tu veux que je te l’envoie ce soir ?']) },
    { pseudo: 'kobalt.77', preferee: 'B', raison: 'une question simple passe mieux qu’un rappel du prix', versions: v(
      ['relancer sur la prod', 'yo, la première est toujours à toi si tu la veux, tu poses dessus cette semaine ?'],
      ['prendre des nouvelles', 'yo ! t’avances sur quoi en ce moment ?'],
      ['proposer autre chose', 'yo, jviens de finir une prod dans le même délire que la première, je te l’envoie ?']) },
    { pseudo: 'pluie_acide', preferee: 'A', raison: 'il attend ton avis avant tout', remarque: 'Écoute la maquette avant de valider', versions: v(
      ['ton retour', 'j’ai bien écouté, le deuxième couplet est super chaud. sur le refrain j’aurais [ton avis]. tu veux que je te montre ce que ça donne mixé ?'],
      ['le mix', 'la voix est déjà bien posée. si tu veux je te fais prod + mix pour 120 €, tu sors ça quand ?'],
      ['aller au studio', 'franchement y’a un vrai truc. tu gardes cette prise de voix ou tu la refais ?']) },
    { pseudo: 'vallon98', preferee: 'C', raison: 'il n’a pas encore donné son avis', versions: v(
      ['simple', 'prends ton temps, tu me dis celle que tu préfères'], ['curieux', 'nickel, t’es sur quel projet en ce moment ?'], ['léger', 'yes, écoute-les au casque, tu me dis demain ?']) },
    { pseudo: 'oz_fantome', preferee: 'A', raison: 'il vient de sortir un titre, c’est le bon moment', versions: v(
      ['premier contact', 'salut ! j’écoute tes sons, tour b c’est super chaud. jt’ai sélectionné 3 prods, tu me dis celle que tu préfères : [lien]'],
      ['sans le pack', 'yo ! tour b tourne en boucle ici, tu cherches des prods en ce moment ?'],
      ['par le style', 'salut, on aime les mêmes ambiances je crois. je peux te faire écouter 3 prods ?']) },
  ] });
  s.valider({ pseudo: 'kobalt.77', version: 'B' });
  dire('vallon98', ['2026-12-21 13:47', 'lui', 'la 3 elle est à qui ? elle est déjà prise ?']);

  for (const [pseudo, date, etape] of [['craie.noire', '2026-12-20 18:20', 'Payé / livré'], ['sirop_de_minuit', '2026-12-19 21:10', 'Écoute OK'], ['aube.lente', '2026-12-18 20:00', 'Pack envoyé']]) {
    creer('2026-11-10 15:00', pseudo, { etape, auditeurs: 1500 + pseudo.length * 210 });
    dire(pseudo, [`${date.slice(0, 10)} 10:00`, 'lui', 'c’est super propre'], [date, '2ksno', 'merci, je te tiens au courant']);
  }
  creer('2026-12-01 15:00', 'verre.fume', { etape: 'Pack envoyé', auditeurs: 5400 });
  dire('verre.fume', ['2026-12-10 18:00', '2ksno', 'yo, 3 prods pour toi']);
  creer('2026-11-15 15:00', 'orage.sec', { etape: 'Écoute OK', auditeurs: 8800 });
  a('2026-12-12 12:00', () => s.mettreEnPause({ pseudo: 'orage.sec', reprise_le: '2027-01-05' }));
  creer('2026-10-15 15:00', 'ancien_phare', { etape: 'Pack envoyé' });
  a('2026-12-01 12:00', () => s.abandonner({ pseudos: ['ancien_phare'] }));

  for (const p of [
    { pseudo: 'craie.noire', nom: 'velours', date: '2026-12-04', type: 'Prod + mix', validee: 1, prix: 120, payee: 1, payee_le: '2026-12-20' },
    { pseudo: 'craie.noire', nom: 'néon mort', date: '2026-11-28', type: 'Non exclusive', validee: 1, prix: 60, payee: 1, payee_le: '2026-12-02' },
    { pseudo: 'sirop_de_minuit', nom: 'parking -3', date: '2026-12-11', type: 'Exclusive', validee: 1, prix: 220, payee: 1, payee_le: '2026-12-14' },
    { pseudo: 'pluie_acide', nom: 'brume 140', date: '2026-12-16', type: 'Non exclusive', validee: 1, prix: 60, payee: 0 },
    { pseudo: 'nuit.verte', nom: 'halogène', date: '2026-12-14', type: 'Non exclusive', validee: 1, prix: 60, payee: 0, lien: 'https://untitled.stream/library/project/demo' },
    { pseudo: 'aube.lente', nom: 'dernier métro', date: '2026-12-18', validee: 0, prix: null, payee: 0 },
  ]) s.enregistrerProd(p);

  s.ajouterTache({ titre: 'Exporter la maquette de brume 140', date: '2026-12-19', pseudo: 'pluie_acide' });
  s.ajouterTache({ titre: 'Commander un filtre anti-pop', detail: 'Le même qu’avant', date: '2026-12-21' });
  s.ajouterTache({ titre: 'Racheter un câble jack' });
  s.ajouterTache({ titre: 'Appeler Nuit Verte', date: '2026-12-24', pseudo: 'nuit.verte' });
  s.ajouterTache({ titre: 'Changer les cordes de la basse', date: '2027-01-08' });
  s.cocher({ type: 'routine', id: s.routines()[0].id, fait: true });
  s.valider({ pseudo: 'nuit.verte', version: 'A', texte: 'chaud si t’as déjà le refrain, la prod c’est 60 € en wav, tu poses quand ?' });
  s.annulerValidation({ pseudo: 'nuit.verte' });
  if (gros) remplir(s);
  return s;
}

function remplir(s) {
  const messages = [];
  for (let i = 0; i < 2000; i++) {
    const j = new Date(Date.UTC(2025, 5, 1) + i * 5 * 3600000 + i * 60000).toISOString();
    messages.push({ pseudo: 'nuit.verte', auteur: i % 3 ? 'lui' : '2ksno', texte: `message ${i}, ${'du texte un peu plus long '.repeat(i % 5)}`, date: `${j.slice(0, 10)} ${j.slice(11, 16)}` });
  }
  const artistes = Array.from({ length: 500 }, (_, i) => ({ pseudo: `faux.artiste${i}`, etape: ['Pack envoyé', 'Écoute OK', 'À contacter'][i % 3], auditeurs: 1000 + i }));
  for (const a of artistes) messages.push({ pseudo: a.pseudo, auteur: '2ksno', texte: 'yoo', date: '2026-12-18 10:00' });
  s.importerDonnees({ artistes, messages });
}

/** Une fausse console de contrôle, pour l'écran seulement : la vraie est dans l'application. */
function consoleDemo({ problemes = false, vierge = false, prevenir }) {
  const groupes = { Messages: 24, Relances: 18, 'Versions et validation': 21, Tri: 12, 'To-do': 14, Prods: 13, Doublons: 9, 'Import/export': 8, Réglages: 11, 'Lien avec Claude': 7, Sauvegardes: 5 };
  const tests = Object.entries(groupes).flatMap(([groupe, n]) => Array.from({ length: n }, (_, i) => ({ code: `${groupe.slice(0, 3).toUpperCase()}-${String(i + 1).padStart(2, '0')}`, groupe, nom: `exemple ${i + 1}`, ok: true, ms: 3 })));
  if (problemes) Object.assign(tests.find((t) => t.code === 'REL-03'), { nom: 'une date annoncée repousse la relance', ok: false, attendu: '2026-12-24', obtenu: '2026-12-23', ou: 'calculs.js:71' });
  const controles = [{ code: 'DON-01', nom: 'Base de données en bon état', ok: true }, { code: 'DON-02', nom: 'Dates possibles', ok: true }, { code: 'SYS-01', nom: 'Dossier accessible en écriture', ok: true }];
  let incidents = problemes ? [{ code: 'INT-7F2A', origine: 'interface', message: 'Cannot read properties of null (reading \'date\')', fois: 3, derniere: '2026-12-21 14:20', ou: 'todo.js:58' }] : [];
  let derniere = vierge ? null : '2026-12-21 14:12';
  const etat = () => {
    if (!derniere) return { en_cours: false, derniere, version: '1.2.0', tests: [], controles: [], incidents, reussis: 0, rates: 0, problemes: incidents.length };
    const rates = tests.filter((t) => !t.ok).length;
    return { en_cours: false, derniere, version: '1.2.0', tests, controles, incidents, reussis: tests.length - rates, rates, problemes: rates + incidents.length };
  };
  return {
    etat,
    lancer: () => { derniere = '2026-12-21 14:32'; prevenir(); return etat(); },
    rapport: ({ note } = {}) => ({ texte: `2KSNO 1.2.0 · Windows 11\n${etat().reussis} tests réussis, ${etat().rates} raté\n${note ? `Ce que je faisais : ${note}\n` : ''}Dernières actions : jour, artiste, valider` }),
    signaler: (x) => { incidents = [...incidents, { code: `INT-${incidents.length}`, origine: x.origine, message: x.message, fois: 1, derniere: '2026-12-21 14:32', ou: x.ecran }]; prevenir(); return true; },
    effacer: () => { incidents = []; prevenir(); return true; },
  };
}

/** Une fausse Claude : trois réponses inventées qui s'écrivent petit à petit. Rien ne sort de l'ordinateur. */
function claudeDemo(s, { cle = false, pas = 40, figer = 0, panne = null, prevenir }) {
  const REPONSES = {
    A: { vise: 'répondre à sa question', texte: 'oui elle est encore libre, je te la garde si tu veux. tu penses poser quand ?' },
    B: { vise: 'en savoir plus', texte: 'bien vu, c’est ma préférée aussi. tu la vois sur quel projet ?' },
    C: { vise: 'proposer la suite', texte: 'elle est à toi si tu la veux. je te prépare aussi une version plus courte pour poser le refrain, ça te va ?' },
  };
  const e = { cle: cle ? '…k7Qa' : null, modele: 'opus', auto: true, plafond: 20, depense: 3.42, mois: '2026-12', en_cours: [], erreur: null };
  const dire = () => prevenir({ ...e });
  const attendre = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
  async function proposer({ pseudo, consigne }) {
    if (!e.cle) throw new Error('Ajoute ta clé dans Paramètres > Claude.');
    if (e.en_cours.some((x) => x.pseudo === pseudo)) return { ok: true };
    e.erreur = null;
    const moi = { pseudo, depuis: s.heure.t, partiel: {} };
    e.en_cours = [...e.en_cours, moi];
    dire();
    const suite = Object.entries(REPONSES).flatMap(([n, x]) => x.texte.match(/.{1,6}/gsu).map((_, i, l) => [n, l.slice(0, i + 1).join('')]));
    let fait = 0;
    for (const [n, texte] of suite) {
      await attendre(pas);
      if (figer && (fait += 1) > figer) return new Promise(() => {});
      if (!e.en_cours.includes(moi)) return { ok: false };
      moi.partiel = { ...moi.partiel, [n]: texte };
      dire();
    }
    e.en_cours = e.en_cours.filter((x) => x !== moi);
    if (panne) { const { pourTous, ...erreur } = panne; e.erreur = pourTous ? erreur : { ...erreur, pseudo }; dire(); throw new Error(panne.texte); }
    e.depense += 0.02;
    s.enregistrer({ propositions: [{ pseudo, preferee: 'A', raison: consigne ? `tu as demandé : ${consigne}` : 'il a posé une question, autant y répondre', versions: REPONSES }] });
    dire();
    return { ok: true };
  }
  return {
    etat: () => ({ ...e }),
    poserCle: ({ cle: c }) => { if (!/^sk-/.test(c)) throw new Error('Cette clé n’est pas acceptée. Vérifie qu’elle est copiée en entier.'); e.cle = `…${c.slice(-4)}`; setTimeout(dire, 60); return { ...e }; }, // l'état arrive après la réponse, comme dans la vraie application
    retirerCle: () => { e.cle = null; dire(); return { ...e }; },
    regler: (x) => { Object.assign(e, x); dire(); return { ...e }; },
    proposer,
    proposerTout: async () => { await Promise.all(s.jour().lignes.filter((l) => l.a_trier && !['proposee', 'validee'].includes(l.proposition?.statut) && l.raisons[0]?.type !== 'abandon').slice(0, 3).map((l) => proposer({ pseudo: l.pseudo }))); return { ok: true }; },
    annuler: ({ pseudo } = {}) => { e.en_cours = pseudo ? e.en_cours.filter((x) => x.pseudo !== pseudo) : []; dire(); return { ok: true }; },
  };
}

/** De fausses mises à jour. `phase` : celle de départ. */
function majDemo({ phase = 'a_jour', faite, prevenir }) {
  const notes = ['Les discussions s’ouvrent plus vite', 'Une faute corrigée dans la to-do'];
  let e = { version: '1.2.0', phase, derniere: '2026-12-21 12:02', ...(['prete', 'telechargement'].includes(phase) ? { nouvelle: '1.2.1', notes, avancement: phase === 'prete' ? 1 : 0.4 } : {}), ...(phase === 'erreur' ? { erreur: 'Pas d’internet. 2KSNO réessaiera plus tard.' } : {}), ...(faite ? { faite: { version: '1.2.0', notes } } : {}) };
  return {
    etat: () => e,
    chercher: () => { e = { ...e, phase: 'prete', nouvelle: '1.2.1', notes }; prevenir(e); return e; },
    installer: ({ saisie } = {}) => { if (saisie) throw new Error('Tu es en train d’écrire. Finis, puis redémarre.'); return { ok: true }; },
  };
}

/** Imite window.api. Les gestes qui touchent à Windows sont simulés. */
function apiDemo(s, controle, claude, maj) {
  let copie = { dossier: null, derniere: null, etat: null, message: null };
  const liste = [{ nom: '2ksno 2026-12-21.db', date: '2026-12-21 12:04', taille: 1843200, auto: true }, { nom: '2ksno 2026-12-20.db', date: '2026-12-20 13:20', taille: 1802240, auto: true }, { nom: '2ksno-avant-import 2026-12-19.db', date: '2026-12-19 18:02', taille: 1720320, auto: false, avant_import: true }];
  const etat = () => ({ dossier: 'C:\\Users\\demo\\2KSNO-App\\sauvegardes', liste, probleme: null, copie });
  const demoImport = {
    artistes: [{ pseudo: 'nuit.verte', etape: 'Écoute OK' }, { pseudo: 'kobalt.77', etape: 'Pack envoyé' }, { pseudo: 'mira.solene', etape: 'Pack envoyé' }],
    messages: [{ pseudo: 'nuit.verte', auteur: 'lui', texte: 'la 2 elle est folle', date: '2026-12-20 10:00' }, { pseudo: 'kobalt.77', auteur: '2ksno', texte: 'yoo', date: '2026-12-19 10:00' }],
    prods: [{ pseudo: 'nuit.verte', nom: 'halogène' }], taches: [], corrections: [], textes: {}, derniere_connexion: '2026-12-21 11:20',
    avertissements: ['AUJOURDHUI.xlsx est ouvert dans Excel : la to-do n’a pas été lue. Ferme-le et recommence si tu la veux.'],
  };
  return {
    appel: ({ nom, args }) => { if (typeof s[nom] !== 'function') throw new Error(`Action inconnue « ${nom} ».`); return s[nom](args ?? {}); },
    choisirDossier: () => 'C:\\Users\\demo\\Desktop\\CLAUDE\\2KSNO',
    analyserImport: () => demoImport,
    confirmerImport: ({ tachesDocument }) => { const r = s.importerDonnees(demoImport, { tachesDocument }); return { ...r, avertissements: [...demoImport.avertissements, ...r.avertissements] }; },
    exporter: () => ({ fichiers: ['MEMOIRE.xlsx'], dossier: 'exports' }),
    sauvegardes: etat,
    sauvegarderMaintenant: () => { liste.unshift({ nom: 'manuelle', date: s.heure.t, taille: 1843200, auto: false }); return liste[0]; },
    remettreSauvegarde: ({ nom, choisir }) => { if (choisir) return null; if (!liste.some((x) => x.nom === nom)) throw new Error('Cette sauvegarde n’est plus là.'); return { nom }; },
    choisirCopie: () => { copie = { dossier: 'T:\\2KSNO', derniere: s.heure.t, etat: 'ok', message: null }; return etat(); },
    ouvrirDossier: () => ({}), ouvrirLien: () => true, copier: () => true,
    infosClaude: () => ({ pont: true, dernier_appel: s.estVide() ? null : '2026-12-21 14:06', commandeClaudeCode: "claude mcp add 2ksno --scope user --env 'ELECTRON_RUN_AS_NODE=1' '--' 'C:\\Users\\demo\\2KSNO\\2KSNO.exe' 'C:\\Users\\demo\\2KSNO\\resources\\mcp\\index.js'", mcpb: '2KSNO-Claude.mcpb' }),
    installerClaude: () => ({}), version: () => '1.2.0',
    reprendreRegles: () => ({ etat: 'ok', prises_le: s.heure.t, message: null }),
    ...Object.fromEntries(Object.entries({ console: controle, claude, maj }).flatMap(([quoi, x]) => Object.entries(x).map(([nom, fn]) => [`${quoi}.${nom}`, fn]))),
  };
}

// L'heure de la page est celle du service : « 2 h » et « hier » sont justes.
const pont = (heure) => `const demander = async (action, args) => { const r = await (await fetch('/__api', { method: 'POST', body: JSON.stringify({ action, args }) })).json(); if (!r.ok) throw new Error(r.erreur); return r.valeur; };
const VraieDate = Date;
const ecart = new VraieDate('${heure.replace(' ', 'T')}').getTime() - VraieDate.now();
window.Date = class extends VraieDate { constructor(...a) { if (a.length) super(...a); else super(VraieDate.now() + ecart); } static now() { return VraieDate.now() + ecart; } };
const flux = new EventSource('/__changements');
const ecouter = (quoi, cb) => { const f = (e) => cb(JSON.parse(e.data)); flux.addEventListener(quoi, f); return () => flux.removeEventListener(quoi, f); };
const partie = (quoi, noms) => ({ surEtat: (cb) => ecouter(quoi, cb), ...Object.fromEntries(noms.map((nom) => [nom, (args) => demander(quoi + '.' + nom, args)])) });
const parties = { console: partie('console', ['etat', 'lancer', 'rapport', 'signaler', 'effacer']), claude: partie('claude', ['etat', 'poserCle', 'retirerCle', 'regler', 'proposer', 'proposerTout', 'annuler']), maj: partie('maj', ['etat', 'chercher', 'installer']) };
window.api = new Proxy({}, { get: (_, nom) => parties[nom] ?? (nom === 'appel' ? (n, args) => demander('appel', { nom: n, args }) : nom === 'surChangement' ? (cb) => ecouter('message', cb) : (args) => demander(nom, args)) });`;

/** `claude` : { cle, pas, figer, panne }, voir claudeDemo ; panne : { type, texte, pourTous }. `maj` : { phase, faite }. */
export async function servir({ port = 0, service = serviceDemo(), problemes = false, vierge = false, claude = {}, maj = {} } = {}) {
  const abonnes = new Set();
  const crier = (quoi) => (x) => { for (const r of abonnes) r.write(`event: ${quoi}\ndata: ${JSON.stringify(x ?? 1)}\n\n`); };
  const controle = consoleDemo({ problemes, vierge, prevenir: crier('console') });
  const fausseClaude = claudeDemo(service, { ...claude, prevenir: crier('claude') });
  const fausseMaj = majDemo({ ...maj, prevenir: crier('maj') });
  const api = apiDemo(service, controle, fausseClaude, fausseMaj);
  service.surChangement(() => { for (const r of abonnes) r.write('data: 1\n\n'); });
  const serveur = http.createServer(async (req, res) => {
    const chemin = new URL(req.url, 'http://x').pathname;
    if (chemin === '/__changements') { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write(':\n\n'); abonnes.add(res); req.on('close', () => abonnes.delete(res)); return; }
    if (chemin === '/__api') {
      let corps = '';
      for await (const m of req) corps += m;
      res.setHeader('Content-Type', 'application/json');
      try { const { action, args } = JSON.parse(corps); res.end(JSON.stringify({ ok: true, valeur: (await api[action](args ?? undefined)) ?? null })); } catch (e) { res.end(JSON.stringify({ ok: false, erreur: e.message })); }
      return;
    }
    if (chemin === '/__pont.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(pont(service.heure.t)); return; }
    const fichier = path.join(RENDU, path.normalize(chemin === '/' ? '/index.html' : chemin));
    if (!fichier.startsWith(RENDU + path.sep) || !fs.existsSync(fichier) || !fs.statSync(fichier).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': `${TYPES[path.extname(fichier)] ?? 'application/octet-stream'}; charset=utf-8`, 'Cache-Control': 'no-store' });
    const contenu = fs.readFileSync(fichier);
    res.end(fichier.endsWith('index.html') ? String(contenu).replace('<script type="module"', '<script src="/__pont.js"></script>\n  <script type="module"') : contenu);
  });
  await new Promise((ok) => { serveur.listen(port, '127.0.0.1', ok); });
  return { url: `http://127.0.0.1:${serveur.address().port}/`, service, controle, claude: fausseClaude, maj: fausseMaj, fermer: () => { for (const r of abonnes) r.end(); serveur.closeAllConnections(); serveur.close(); } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--port');
  const { url } = await servir({ port: i > 0 ? Number(process.argv[i + 1]) : 4173, service: serviceDemo({ vide: process.argv.includes('--vide'), gros: process.argv.includes('--gros') }), problemes: process.argv.includes('--problemes'), claude: { cle: process.argv.includes('--cle') }, maj: { phase: process.argv.includes('--maj') ? 'prete' : 'a_jour' } });
  console.log(`Aperçu : ${url}`);
}
