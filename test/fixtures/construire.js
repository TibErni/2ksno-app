'use strict';
// Fabrique de faux anciens dossiers 2KSNO, en trois styles. Pseudos inventés.
// On n'a jamais vu les vrais fichiers : ces styles suivent leur description, avec des variantes plausibles.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { vider } = require('../essai');
const crypto = require('node:crypto');
const ExcelJS = require('exceljs');

const utc = (...x) => new Date(Date.UTC(...x));
const vert = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF22C55E' } };
const rouge = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEF4444' } };

function dossierTemporaire(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-test-'));
  t?.after(() => vider(d));
  return d;
}
function ecrire(racine, nom, contenu) {
  const f = path.join(racine, ...nom.split('/'));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, contenu);
}
async function ecrireExcel(racine, nom, remplir) {
  const c = new ExcelJS.Workbook();
  remplir(c);
  ecrire(racine, nom, Buffer.from(await c.xlsx.writeBuffer()));
}
const feuille = (c, nom, lignes) => { const f = c.addWorksheet(nom); lignes.forEach((l) => f.addRow(l)); return f; };

/** Empreinte de tout un dossier : noms, contenus et dates de modification. */
function empreinte(racine) {
  return fs.readdirSync(racine, { recursive: true, withFileTypes: true }).map((e) => {
    const f = path.join(e.parentPath, e.name);
    const s = fs.statSync(f);
    const h = e.isFile() ? crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') : 'dossier';
    return `${path.relative(racine, f)} ${h} ${s.mtimeMs} ${s.mode}`;
  }).sort().join('\n');
}

/** Style 1 : exactement ce que décrit le document. */
async function fidele(racine) {
  await ecrireExcel(racine, 'MEMOIRE.xlsx', (c) => {
    feuille(c, 'Artistes', [
      ['Pseudo', 'Nom', 'Style', 'Auditeurs', 'Étape', 'Invitation acceptée', 'Dernier à parler', 'Date du dernier message', 'Demande précise', 'Ce que Sno lui doit', 'Prochaine action', 'Date', 'Relances', 'Prix donné', 'Particularités', 'Trié'],
      ['demo_alpha', 'Alpha', 'plug', 2400, 'Écoute OK', 'oui', '2ksno', utc(2026, 11, 22, 10, 14), 'une prod sombre', '2 autres prods', 'envoyer les stems', utc(2026, 11, 26), 0, 60, 'répond la nuit', 'non'],
      ['demo_beta', 'Béta', null, 900, 'Pack envoyé', 'non', '2ksno', utc(2026, 11, 20, 18, 2), null, null, null, null, 0, null, null, 'oui'],
      ['demo_gamma', null, 'drill', 5100, 'Abandonné', null, 'lui', utc(2026, 11, 1), null, null, null, null, 1, null, null, 'non'],
      ['demo_neuf', null, null, null, 'À contacter', null, null, null, null, null, null, null, 0, null, null, 'non'],
    ]);
    feuille(c, 'Prods', [
      ['Artiste', 'Prod', 'Date', 'Type', 'Validée par le client', 'Prix', 'Payée', 'Lien ou fichier'],
      ['demo_alpha', 'Skyline', utc(2026, 11, 18), 'non exclusive', 'oui', 60, 'non', 'prods/skyline.wav'],
      ['demo_alpha', 'Néon', utc(2026, 10, 2), 'exclusive', 'oui', 220, 'oui', null],
    ]);
  });
  await ecrireExcel(racine, 'AUJOURDHUI.xlsx', (c) => {
    const a = feuille(c, 'Aujourd’hui', [
      ['1 à trier · 1 triés · 23/12/2026'], ['Dernier relevé Instagram : 23/12/2026 13:05'],
      [null, 'Artiste', 'Vos 5 derniers messages', 'Messages que je te propose'],
      [null, '@demo_alpha\nSuite de conversation', '22/12 2ksno : yes', 'A : …'],
    ]);
    a.mergeCells('A1:D1');
    const f = feuille(c, 'To-do', [
      [null, 'Quand', 'À faire', 'Détail'],
      [null, 'En retard', 'Confirmer @demo_alpha', null],
      [null, "Aujourd'hui", 'Acheter un câble', 'jack 6.35'],
      [null, '27/12', 'Point @demo_beta et @demo_gamma', null],
      [null, 'Matin', 'boire un café', 'Un seul'],
      [null, '19 h', 'remplir le carnet du jour', null],
    ]);
    [rouge, vert, rouge, rouge, rouge].forEach((x, i) => { f.getCell(i + 2, 1).fill = x; });
  });
  ecrire(racine, 'CLAUDE.md', '# Mode d’emploi\n');
  ecrire(racine, 'regles/dm.md', `# Style\n\n- minuscules, court\n\n## Corrections de Sno\n\n- « salut, tu vas bien ? » → « yoo ça dit quoi »\n- « je reste à disposition » → « tu me dis »\n`);
  ecrire(racine, 'regles/vente.md', 'lance 2ksno.py maj maj.json\n');
  ecrire(racine, 'outils/2ksno.py', 'print("ancien outil")\n');
  ecrire(racine, 'outils/etat.json', JSON.stringify({
    derniere_connexion: '2026-12-23 13:05',
    propositions: { demo_alpha: { A: 'x', B: 'y', C: 'z' } },
    taches: [
      { titre: 'Confirmer @demo_alpha', date: '2026-12-22', fait: false },
      { titre: 'Point @demo_beta et @demo_gamma', date: '2026-12-27' },
      { id: 7, titre: 'Créer le paiement', date: '2026-12-21' },
    ],
    todo_cochee: { '2026-12-21': ['cafe', 7], '2026-12-22': ['carnet'] },
  }, null, 2));
  ecrire(racine, 'clients/_modele/discussion.md', '- [2026-12-22 10:14] **lui** : exemple\n');
  ecrire(racine, 'clients/demo_alpha/discussion.md', `# demo_alpha\n\n- [2026-12-15 21:40] **2ksno** : yoo frérot ! jt'ai mis 3 prods : https://untitled.stream/abc\n- [2026-12-16 09:12] **lui** : la 2 est chaude\n- [2026-12-16 09:12] **lui** : [vocal 0:12]\n- [2026-12-22 10:14] **2ksno** : content que ça te parle ⌨️\n`);
  ecrire(racine, 'clients/demo_alpha/fiche.md', '# demo_alpha\n\n- **Style** : plug\n- **Étape** : Écoute OK\n- **Demande** : une prod sombre\n- **Sno lui doit** : 2 autres prods\n- **Prix donné** : 60\n- **Prods faites** : Skyline, Néon\n');
  ecrire(racine, 'clients/demo_alpha/prods/skyline.wav', 'RIFF');
  ecrire(racine, 'clients/demo_beta/discussion.md', '- [2026-12-20 18:02] **2ksno** : yoo\n');
  ecrire(racine, 'clients/demo_gamma/discussion.md', '- [2026-11-28 12:00] **2ksno** : yoo\n- [2026-12-01 08:00] **lui** : pas intéressé\n');
  return racine;
}

/** Style 2 : mêmes informations, autres habitudes (titres, fusions, dates en texte, Windows-1252, CRLF…). */
async function autre(racine) {
  await ecrireExcel(racine, 'Mémoire.xlsx', (c) => {
    c.addWorksheet('Lisez-moi').addRow(['Ne jamais écrire à la main']);
    const f = feuille(c, 'ARTISTES (tous)', [
      ['GRAND TABLEAU 2KSNO'], [], ['mis à jour le 23/12/2026'],
      ['@', 'NOM', 'GENRE', 'AUDITEURS SPOTIFY', 'STATUT', 'INVIT. OK ?', 'QUI A PARLÉ EN DERNIER', 'DERNIER MESSAGE', 'DEMANDE', 'JE LUI DOIS', 'PROCHAINE ACTION ET SA DATE', 'NB RELANCES', 'PRIX', 'NOTES', 'TRIÉ OU PAS', 'HUMEUR'],
      [{ text: '@Demo_Kilo', hyperlink: 'https://www.instagram.com/demo_kilo/' }, { richText: [{ text: 'Ki' }, { font: { bold: true }, text: 'lo' }] }, 'jerk', '4 500', 'ecoute ok', '✅', 'Kilo', '22/12/2026 10h14', '-', 'rien', 'relancer le 26/12', '1 fois', '60 €', 'gros potentiel', 'pas trié', 'chaud'],
      ['https://instagram.com/demo_lima', null, { formula: '"dr"&"ill"', result: 'drill' }, '4,5k', '3 - Payé/livré', 'Oui', null, 46377.4263888889, null, null, null, 0, null, null, 'trié', null],
      ['demo_mike', null, null, '~1 200 auditeurs', 'en pause jusqu’au 10/01/2027', 'en attente', null, null, null, null, null, 'non', null, null, null, null],
      ['ABANDONNÉS'],
      ['demo_november', null, null, null, 'abandon', 'X', null, null, null, null, null, null, null, null, null, null],
    ]);
    f.mergeCells('A1:P1');
    f.mergeCells('A8:P8');
    const p = feuille(c, 'Ventes et prods', [
      ['Pour', 'Titre', 'Le', 'Licence', 'OK client', 'Montant', 'Paiement', 'URL'],
      ['demo_kilo', 'Orage', '18 déc. 2026', 'wav', 'validée', '60€', 'pas payé', null],
      [null, 'Orage 2', '19/12/26', 'exclu', 'non', '1 250,50 €', 'payée le 20/12/2026', { text: 'le lien', hyperlink: 'https://exemple.test/x' }],
      ['demo_lima', 'Cadeau', null, null, null, 'offert', null, null],
    ]);
    p.mergeCells('A2:A3');
  });
  await ecrireExcel(racine, 'AUJOURDHUI.xlsx', (c) => {
    feuille(c, 'Aujourdhui', [['2 à trier · 0 triés · 23/12/2026'], ['relevé le 23/12 à 13h05']]);
    feuille(c, 'TODO', [['To-do du 23/12/2026'], [null, 'QUAND', 'QUOI', 'NOTE'], [null, 'demain', 'Poster', null], [null, 'Dans la journée', 'journee, vidéo courte', null], [null, 'bientôt', 'Ranger', null], [null, 'Soir', 'Arroser les plantes', null]]);
  });
  const latin = (t) => Buffer.from(t.replace(/’/g, '\x92').replace(/€/g, '\x80').replace(/—/g, '\x97'), 'latin1');
  ecrire(racine, 'Clients/Demo_Kilo/Discussion.md', latin([
    '* [2026-12-20 09:00] __2ksno__: yoo ça va ? c’est 60 €', '', '-[20/12/2026 9h30]**Kilo:**ouais frérot', '  et toi ?', '', '  bien ou quoi',
    '- [2026-12-22T10:14:33] **Sno** — tranquille', ''].join('\r\n')));
  ecrire(racine, 'Clients/demo_lima/discussion.md', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(['# Lima', '---', '- [2026-12-20 10:00] **Lima officiel** : payé', '- [2026-12-20] **2ksno** : reçu merci', 'suite sans décalage'].join('\n'))]));
  ecrire(racine, 'regles/DM.md', '# DM\r\n\r\nstyle court\r\n\r\n**Corrections de Sno**\r\n\r\n| Avant | Après |\r\n|---|---|\r\n| bonjour | yoo |\r\n\r\n22/12/2026\r\n- Claude avait écrit : cordialement\r\n- Sno a mis : à toute\r\n\r\npenser à être plus court\r\n');
  ecrire(racine, 'outils/etat.json', `\ufeff${JSON.stringify({
    connexion: { compte: '2ksno', date: '2026-12-23T12:05:00Z' }, version: 3,
    todo: { '2026-12-27': ['Point @demo_kilo'], '2026-12-22': { prods: true, point: false } },
    rappels: ['28/12 : relancer la SACEM', { quoi: 'Micro', quand: 'bizarre', couleur: 'rouge' }],
    compteur: 12,
  })}`);
  return racine;
}

/** Style 3 : abîmé exprès. */
async function abime(racine) {
  ecrire(racine, 'MEMOIRE.xlsx', 'ceci n’est pas un Excel');
  await ecrireExcel(racine, 'AUJOURDHUI.xlsx', (c) => { feuille(c, 'Feuil1', [['?', 'n’importe quoi'], [1, 2]]); });
  ecrire(racine, '~$AUJOURDHUI.xlsx', 'x');
  ecrire(racine, 'outils/etat.json', '{"derniere_connexion": "2026-12-2');
  ecrire(racine, 'clients/demo_zulu/discussion.md', [
    'bla bla sans date', '- [2026-12-10 10:00] **lui** : yo', '- [32/13/2026 10:00] **lui** : date fausse', '  suite perdue',
    '- [2026-12-10 11:00] **2ksno** : bien', '- [2026-12-10 11:05] **inconnue** : qui parle ?', '- [2026-12-10 12:00] **lui** :', '## 11 décembre',
    '- [2027-05-01 10:00] **lui** : futur', '- [2026-12-11 09:00] salut', '- [2026-12-11 10:00] **lui** : ok'].join('\n'));
  ecrire(racine, 'clients/demo_zulu/fiche.md', '# @demo_zulu\n- Style : trap\n- Étape : quelque part\n- Prods faites :\n  - Brume · 05/12/2026 · 60 € · payée\nje ne sais pas quoi\n');
  ecrire(racine, 'clients/nom avec espaces/discussion.md', '- [2026-12-10 10:00] **lui** : yo\n');
  ecrire(racine, 'clients/demo_interdit/discussion.md', '- [2026-12-10 10:00] **lui** : privé\n');
  ecrire(racine, 'clients/notes.txt', 'x');
  return racine;
}

module.exports = { dossierTemporaire, ecrire, ecrireExcel, feuille, empreinte, fidele, autre, abime, utc };
