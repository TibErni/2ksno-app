'use strict';
/*
 * Export de l'application dans la forme de l'ancien dossier 2KSNO.
 *
 *   await exporter(service, dossier) → { fichiers:[chemins complets], avertissements:[…] }
 *
 * Écrit MEMOIRE.xlsx, AUJOURDHUI.xlsx, clients/<pseudo>/{discussion,fiche}.md, et ce qui ne tient pas dans ces
 * fichiers : regles/*.md et outils/etat.json. L'importeur relit le tout à l'identique.
 * Refuse d'écrire dans l'ancien dossier 2KSNO : il doit rester intact.
 */
const fs = require('node:fs');
const path = require('node:path');
const ExcelJS = require('exceljs');
const D = require('./dates');
const C = require('./calculs');
const { ErreurMetier } = require('./base');
const { FORMAT_APPLICATION, aProteger, etiquette } = require('./importeur');

const COULEURS = {
  rouge: 'FFE5484D', vert: 'FF30A46C', // barres
  texte: 'FF1F2328', gris: 'FF8B949E', grisClair: 'FFB4BAC2', trait: 'FFE3E6EA', entete: 'FFF3F4F6',
  bleu: 'FF2563EB', orange: 'FFD9730D', // statuts
  nouveau: 'FF1A8F4C', sno: 'FF1A8F4C', lead: 'FFD6409F',
};
const COULEUR_STATUT = { 'Suite de conversation': COULEURS.bleu, Relance: COULEURS.orange, 'Nouveau contact': COULEURS.nouveau };
const POLICE = 'Calibri';
const CASE_MAX = 32000; // une case Excel tient 32 767 caractères
const MESSAGE_MAX = 200;

const jourLong = (d) => d.slice(0, 10).split('-').reverse().join('/');
const jourHeure = (d) => `${jourLong(d)}${d.length > 10 ? ` ${d.slice(11, 16)}` : ''}`;
const surUneLigne = (t) => String(t).replace(/\s+/g, ' ').trim();

/** Coupe sans casser un emoji. */
function couper(texte, max) {
  if (texte.length <= max) return texte;
  const signes = [...new Intl.Segmenter('fr').segment(texte)].map((s) => s.segment);
  return signes.length <= max ? texte : `${signes.slice(0, max - 1).join('').trimEnd()}…`;
}

// ---------- Cases Excel ----------

/** Excel ne connaît pas les fuseaux : on lui donne les chiffres tels quels, en UTC. */
function dateExcel(t) {
  if (!t) return null;
  const [a, m, j, h = 0, mn = 0] = t.split(/[- :]/).map(Number);
  return new Date(Date.UTC(a, m - 1, j, h, mn));
}
/** Un seul de ces caractères, interdits en XML, rendrait tout le classeur illisible. */
const sansInterdits = (t) => t.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff\p{Surrogate}]/gu, '');
/** Toujours du texte, même s'il commence par = + - ou @ : jamais une formule. */
const texteExcel = (t) => (t === null || t === undefined || t === '' ? null : sansInterdits(couper(String(t), CASE_MAX)));
const morceau = (text, font = {}) => ({ text: sansInterdits(text ?? ''), font: { name: POLICE, size: 11, color: { argb: COULEURS.texte }, ...font } });
const couleur = (argb) => ({ color: { argb } });
const fond = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const TRAIT = { bottom: { style: 'thin', color: { argb: COULEURS.trait } } };

/** Nombre de lignes affichées dans une colonne de `largeur` caractères. */
const lignesAffichees = (texte, largeur) =>
  texte.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil([...l].length / largeur)), 0);
const texteDe = (v) => (!v ? '' : v.richText ? v.richText.map((r) => r.text).join('') : String(v));

/** Une feuille au style du petit tableau : titre, sous-titre, en-têtes, barre de couleur à gauche. */
function feuilleDuJour(classeur, nom, { titre, sousTitre, colonnes }) {
  const f = classeur.addWorksheet(nom, {
    views: [{ state: 'frozen', ySplit: 3, showGridLines: false }],
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  f.columns = [{ width: 2 }, ...colonnes.map((c) => ({ width: c.largeur }))];
  const derniere = colonnes.length + 1;
  [titre, sousTitre].forEach((t, i) => {
    f.mergeCells(i + 1, 1, i + 1, derniere);
    const c = f.getCell(i + 1, 1);
    c.value = t;
    c.font = i ? { name: POLICE, size: 10, ...couleur(COULEURS.gris) } : { name: POLICE, size: 16, bold: true, ...couleur(COULEURS.texte) };
    c.alignment = { vertical: 'middle' };
  });
  f.getRow(1).height = 28;
  f.getRow(2).height = 18;
  const tete = f.getRow(3);
  tete.height = 22;
  ['', ...colonnes.map((c) => c.nom)].forEach((t, i) => {
    const c = tete.getCell(i + 1);
    c.value = t || null;
    c.font = { name: POLICE, size: 11, bold: true, ...couleur(COULEURS.texte) };
    c.fill = fond(COULEURS.entete);
    c.border = TRAIT;
    c.alignment = { vertical: 'middle', indent: 1 };
  });
  /** `barre` : 'rouge' ou 'vert'. */
  const ajouter = (barre, valeurs) => {
    const r = f.addRow([null, ...valeurs]);
    r.getCell(1).fill = fond(COULEURS[barre]);
    let hauteur = 1;
    valeurs.forEach((v, i) => {
      const c = r.getCell(i + 2);
      c.alignment = { wrapText: true, vertical: 'top', indent: 1 };
      hauteur = Math.max(hauteur, lignesAffichees(texteDe(v), colonnes[i].largeur));
    });
    for (let i = 1; i <= derniere; i++) r.getCell(i).border = TRAIT;
    r.height = Math.min(409, hauteur * 15 + 6); // 409 : le maximum d'Excel
    return r;
  };
  return { f, ajouter };
}

// ---------- AUJOURDHUI.xlsx ----------

function messagesRiches(l, jour) {
  if (!l.messages.length) return { richText: [morceau("Pas encore d'échange", couleur(COULEURS.gris))] };
  return {
    richText: l.messages.flatMap((m, i) => [
      morceau(`${i ? '\n' : ''}${D.court(m.date, jour)} `, couleur(COULEURS.gris)),
      m.auteur === '2ksno'
        ? morceau('2ksno', { bold: true, ...couleur(COULEURS.sno) })
        : morceau(l.pseudo_court, { bold: true, ...couleur(COULEURS.lead) }),
      morceau(` : ${couper(surUneLigne(m.texte), MESSAGE_MAX)}`),
    ]),
  };
}

function propositionsRiches(l) {
  const p = l.proposition;
  const blocs = [];
  if (l.remarque) blocs.push([morceau(l.remarque, { italic: true, ...couleur(COULEURS.orange) })]);
  if (p?.statut === 'validee') blocs.push([morceau('Validé, à envoyer', { bold: true, ...couleur(COULEURS.vert) }), morceau(` : ${p.texte_final}`)]);
  else if (p?.statut === 'proposee' && p.versions) for (const v of ['A', 'B', 'C']) blocs.push([morceau(v, { bold: true }), morceau(` : ${p.versions[v].texte}`)]);
  if (!blocs.length) return null;
  return { richText: blocs.flatMap((b, i) => (i ? [morceau('\n'), ...b] : b)) };
}

function classeurDuJour(service) {
  const classeur = new ExcelJS.Workbook();
  const j = service.jour();
  const aujourdhui = feuilleDuJour(classeur, "Aujourd'hui", {
    titre: `${j.a_trier} à trier · ${j.tries} triés · ${jourLong(j.date)}`,
    sousTitre: j.derniere_connexion ? `Dernier relevé Instagram : ${jourHeure(j.derniere_connexion)}` : 'Aucun relevé Instagram pour le moment',
    colonnes: [{ nom: 'Artiste', largeur: 34 }, { nom: 'Vos 5 derniers messages', largeur: 68 }, { nom: 'Messages que je te propose', largeur: 72 }],
  });
  for (const l of j.lignes) {
    if (l.a_trier) {
      aujourdhui.ajouter('rouge', [
        { richText: [morceau(`@${l.pseudo}`, { bold: true }), morceau(`\n${l.statut}`, { bold: true, size: 10, ...couleur(COULEUR_STATUT[l.statut] ?? COULEURS.gris) })] },
        messagesRiches(l, j.date), propositionsRiches(l),
      ]);
    } else aujourdhui.ajouter('vert', [{ richText: [morceau(`@${l.pseudo}`, couleur(COULEURS.grisClair))] }, null, null]);
  }

  const t = service.todo();
  const todo = feuilleDuJour(classeur, 'To-do', {
    titre: `To-do du ${jourLong(t.date)}`,
    sousTitre: `Fait : ${t.faites} sur ${t.total}`,
    colonnes: [{ nom: 'Quand', largeur: 22 }, { nom: 'À faire', largeur: 56 }, { nom: 'Détail', largeur: 60 }],
  });
  for (const x of t.taches) {
    const gris = x.fait ? couleur(COULEURS.grisClair) : {};
    const quand = x.en_retard ? morceau(`En retard (${D.court(x.date, t.date)})`, { bold: true, ...couleur(COULEURS.rouge) }) : morceau(x.quand ?? '', x.fait ? gris : couleur(COULEURS.gris));
    todo.ajouter(x.fait ? 'vert' : 'rouge', [
      { richText: [quand] },
      { richText: [morceau(texteExcel(x.titre), { bold: !x.fait, ...gris })] },
      x.detail ? { richText: [morceau(texteExcel(x.detail), x.fait ? gris : couleur(COULEURS.gris))] } : null,
    ]);
  }
  return classeur;
}

// ---------- MEMOIRE.xlsx ----------

const ouiNon = (v) => (v === null || v === undefined ? null : v ? 'oui' : 'non');
const JOUR = 'dd/mm/yyyy';
const JOUR_HEURE = 'dd/mm/yyyy hh:mm';
// Les colonnes du document, puis celles dont l'application a besoin pour tout relire.
const COLONNES_ARTISTES = [
  ['Pseudo', 32, (a) => `@${a.pseudo}`],
  ['Nom', 18, (a) => texteExcel(a.nom)],
  ['Style', 18, (a) => texteExcel(a.style)],
  ['Auditeurs', 11, (a) => a.auditeurs, '#,##0'],
  ['Étape', 16, (a) => a.etape],
  ['Invitation acceptée', 12, (a) => ouiNon(a.invitation)],
  ['Dernier à parler', 11, (a) => a.dernier_a_parler],
  ['Date du dernier message', 17, (a) => dateExcel(a.dernier_message_le), JOUR_HEURE],
  ['Demande précise', 34, (a) => texteExcel(a.demande)],
  ['Ce que Sno lui doit', 34, (a) => texteExcel(a.du)],
  ['Prochaine action', 34, (a) => texteExcel(a.action)],
  ["Date de l'action", 13, (a) => dateExcel(a.action_date), JOUR],
  ['Relances', 10, (a) => a.relances],
  ['Prix donné', 14, (a) => (typeof a.prix_donne === 'number' ? a.prix_donne : texteExcel(a.prix_donne))],
  ['Particularités', 34, (a) => texteExcel(a.particularites)],
  ['Trié', 8, (a) => (a.trie ? 'oui' : 'non')],
  ['Trié le', 17, (a) => dateExcel(a.trie_le), JOUR_HEURE],
  ['Promis pour le', 13, (a) => dateExcel(a.du_date), JOUR],
  ["Date donnée par l'artiste", 13, (a) => dateExcel(a.date_annoncee), JOUR],
  ['Reprise de la pause', 13, (a) => dateExcel(a.reprise_le), JOUR],
  ['Femme', 9, (a) => (a.femme ? 'oui' : null)],
  ['Lien du pack', 30, (a) => texteExcel(a.lien_pack)],
  ['Dossier', 30, (a) => texteExcel(a.dossier)],
];
const COLONNES_PRODS = [
  ['Artiste', 32, (p) => `@${p.pseudo}`],
  ['Prod', 28, (p) => texteExcel(p.nom)],
  ['Date', 13, (p) => dateExcel(p.date), JOUR],
  ['Type', 20, (p) => texteExcel(p.type)],
  ['Validée par le client', 12, (p) => ouiNon(p.validee)],
  ['Prix', 10, (p) => p.prix, '#,##0.## "€"'],
  ['Payée', 9, (p) => ouiNon(p.payee)],
  ['Payée le', 13, (p) => dateExcel(p.payee_le), JOUR],
  ['Lien ou fichier', 40, (p) => texteExcel(p.lien)],
];

function grandeFeuille(classeur, nom, colonnes, lignes) {
  const f = classeur.addWorksheet(nom, {
    views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }],
    pageSetup: { orientation: 'landscape', paperSize: 9 },
  });
  f.columns = colonnes.map(([, width]) => ({ width }));
  const tete = f.addRow(colonnes.map(([t]) => t));
  tete.height = 32;
  tete.eachCell((c) => {
    c.font = { name: POLICE, bold: true, ...couleur(COULEURS.texte) };
    c.fill = fond(COULEURS.entete);
    c.border = TRAIT;
    c.alignment = { vertical: 'middle', wrapText: true };
  });
  for (const l of lignes) {
    const valeurs = colonnes.map(([, , lire]) => lire(l) ?? null);
    const r = f.addRow(valeurs);
    let hauteur = 1;
    colonnes.forEach(([, largeur, , format], i) => {
      const c = r.getCell(i + 1);
      c.font = { name: POLICE, ...couleur(COULEURS.texte) };
      c.alignment = { vertical: 'top', wrapText: true };
      if (format) c.numFmt = format;
      if (typeof valeurs[i] === 'string') hauteur = Math.max(hauteur, lignesAffichees(valeurs[i], largeur));
    });
    r.height = Math.min(409, hauteur * 15 + 3);
  }
  f.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: colonnes.length } };
}

// ---------- clients/ ----------

/** Un message par ligne, au format du document. La suite d'un texte sur plusieurs lignes est décalée de 2 espaces. */
function discussion(a) {
  const lignes = a.messages.map((m) => {
    const [premiere, ...suite] = m.texte.split(/\r\n|\r|\n/);
    return [`- [${m.date}] **${m.auteur}** : ${premiere}`, ...suite.map((l) => `  ${aProteger(l) ? l.replace(/^\s*/, (e) => `${e}\\`) : l}`)].join('\n');
  });
  return `# Discussion avec @${a.pseudo}\n\n${lignes.join('\n')}${lignes.length ? '\n' : ''}`;
}

function fiche(a, prods) {
  const ligne = (nom, v) => `- ${nom} : ${v === null || v === undefined || v === '' ? '-' : surUneLigne(v)}`;
  const prod = (p) => ['  -', [
    surUneLigne(p.nom), p.date && jourLong(p.date), p.type && surUneLigne(p.type), p.validee ? 'validée' : null,
    p.prix !== null && `${p.prix} €`, p.payee ? 'payée' : 'pas payée',
  ].filter(Boolean).join(' · ')].join(' ');
  return [
    `# @${a.pseudo}`, '',
    ligne('Nom', a.nom), ligne('Style', a.style), ligne('Étape', a.etape), ligne('Demande', a.demande),
    ligne('Ce que Sno lui doit', a.du), ligne('Prix donné', a.prix_donne),
    `- Prods faites :${prods.length ? '' : ' -'}`, ...prods.map(prod), '',
  ].join('\n');
}

/** Windows refuse « con », « nul.x »… et les noms finis par un point : on les entoure de ~ (interdit dans un pseudo). */
const nomDossier = (p) => (/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)|\.$/.test(p) ? `~${p}~` : p);

// ---------- regles/ et outils/ ----------

function regleDm(texte, corrections) {
  if (!corrections.length) return `${texte}\n`;
  const bloc = (nom, t) => {
    const [premiere, ...suite] = `« ${t} »`.split(/\r\n|\r|\n/);
    const proteger = (l) => (etiquette(l.replace(/^\s*\\+/, '')) ? l.replace(/^\s*/, (e) => `${e}\\`) : l);
    return [`  - ${nom} : ${premiere}`, ...suite.map((l) => `    ${proteger(l)}`)].join('\n');
  };
  const blocs = corrections.map((c) => [`- ${jourLong(c.date)}`, bloc('avant', c.avant), bloc('après', c.apres)].join('\n'));
  return `${texte}\n\n# Corrections de Sno\n\n${blocs.join('\n')}\n`;
}

function etat(service, artistes) {
  const j = service.jour();
  const taches = [...service.todo().taches.filter((t) => t.type === 'tache'), ...service.avenir()];
  return `${JSON.stringify({
    format: FORMAT_APPLICATION,
    derniere_connexion: j.derniere_connexion,
    taches: taches.map((t) => ({ titre: t.titre, date: t.date, detail: t.detail, pseudo: t.pseudo, fait_le: t.fait ? j.date : null })),
    // Messages collés : leur heure est approximative, le prochain relevé la corrigera.
    messages_colles: artistes.flatMap((a) => a.messages.filter((m) => m.colle).map((m) => ({ pseudo: a.pseudo, auteur: m.auteur, date: m.date }))),
  }, null, 2)}\n`;
}

// ====================================================================

/** Vrai si ce dossier contient un MEMOIRE.xlsx ou un outil qui ne vient pas d'un export de l'application. */
function estAncienDossier(dossier) {
  const existe = (...p) => fs.existsSync(path.join(dossier, ...p));
  if (existe('CLAUDE.md') || existe('outils', '2ksno.py')) return true;
  if (!existe('MEMOIRE.xlsx') && !existe('AUJOURDHUI.xlsx') && !existe('clients')) return false;
  try {
    return JSON.parse(fs.readFileSync(path.join(dossier, 'outils', 'etat.json'), 'utf8')).format !== FORMAT_APPLICATION;
  } catch {
    return true;
  }
}

const VERROUS = ['EBUSY', 'EPERM', 'EACCES'];
const verrouille = (fichier) => new ErreurMetier(`Impossible d'écrire ${path.basename(fichier)} : il est ouvert dans un autre programme, ou le dossier est protégé. Ferme-le puis relance l'export.`);
/** Un Excel resté ouvert bloque l'écriture : on le voit avant d'avoir touché à quoi que ce soit. */
function verifierLibre(fichier) {
  try { fs.closeSync(fs.openSync(fichier, 'r+')); } catch (e) { if (VERROUS.includes(e.code)) throw verrouille(fichier); }
}
/** Écrit à côté puis renomme : jamais de fichier à moitié écrit. */
function ecrire(fichier, donnees) {
  const provisoire = `${fichier}.partiel`;
  try {
    fs.mkdirSync(path.dirname(fichier), { recursive: true });
    fs.writeFileSync(provisoire, donnees);
    fs.renameSync(provisoire, fichier);
  } catch (e) {
    try { fs.rmSync(provisoire, { force: true }); } catch { /* rien à nettoyer */ }
    if (VERROUS.includes(e.code)) throw verrouille(fichier);
    if (e.code === 'ENOSPC') throw new ErreurMetier("Plus assez de place sur le disque pour l'export.");
    throw new ErreurMetier(`Impossible d'écrire dans ce dossier (${path.dirname(fichier)}). Choisis-en un autre.`);
  }
}

async function exporter(service, dossier) {
  if (typeof dossier !== 'string' || !dossier.trim()) throw new ErreurMetier("Choisis où ranger l'export.");
  if (estAncienDossier(dossier)) throw new ErreurMetier("Ce dossier contient déjà des fichiers 2KSNO qui ne viennent pas de l'application. Choisis un autre dossier, pour ne rien écraser.");

  const interdits = service.reglages().comptes_interdits;
  const tous = service.artistes({ filtre: 'tous' }).map((a) => service.artiste({ pseudo: a.pseudo })).sort((a, b) => a.id - b.id);
  const artistes = tous.filter((a) => !interdits.includes(a.pseudo));
  const ecartes = tous.filter((a) => interdits.includes(a.pseudo));
  // Du plus ancien au plus récent : relire l'export redonne le même ordre.
  const prods = service.prods().lignes.filter((p) => !interdits.includes(p.pseudo)).sort((a, b) => a.id - b.id);
  const textes = service.textes();
  const corrections = service.corrections().sort((a, b) => a.id - b.id);

  const memoire = new ExcelJS.Workbook();
  grandeFeuille(memoire, 'Artistes', COLONNES_ARTISTES, artistes);
  grandeFeuille(memoire, 'Prods', COLONNES_PRODS, prods);

  // Tout est préparé avant d'écrire. etat.json d'abord : c'est lui qui dit que ce dossier est un export.
  const aEcrire = [
    ['outils/etat.json', etat(service, artistes)],
    ['MEMOIRE.xlsx', Buffer.from(await memoire.xlsx.writeBuffer())],
    ['AUJOURDHUI.xlsx', Buffer.from(await classeurDuJour(service).xlsx.writeBuffer())],
    ['regles/dm.md', regleDm(textes.dm, corrections)],
    ...Object.keys(textes).filter((cle) => cle !== 'dm').map((cle) => [`regles/${cle}.md`, `${textes[cle]}\n`]),
    ...artistes.flatMap((a) => {
      const rep = `clients/${nomDossier(a.pseudo)}`;
      return [[`${rep}/discussion.md`, discussion(a)], [`${rep}/fiche.md`, fiche(a, prods.filter((p) => p.pseudo === a.pseudo))]];
    }),
  ].map(([nom, donnees]) => [path.join(dossier, ...nom.split('/')), donnees]);

  for (const nom of ['MEMOIRE.xlsx', 'AUJOURDHUI.xlsx']) verifierLibre(path.join(dossier, nom));
  for (const [fichier, donnees] of aEcrire) ecrire(fichier, donnees);
  return {
    fichiers: aEcrire.map(([f]) => f),
    avertissements: ecartes.length ? [`Comptes interdits non exportés : ${ecartes.map((a) => `@${a.pseudo}`).join(', ')}.`] : [],
  };
}

module.exports = { exporter, nomDossier };
