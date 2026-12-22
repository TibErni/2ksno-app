'use strict';
// Les tests livrés dans l'application : ils passent tous, et surtout ils voient une panne.
// Pour le prouver, on casse exprès une copie du code et on regarde si le bon code (REL-01…) échoue.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { vider } = require('./essai');
const { lancer, CODES } = require('../src/core/autotests');
const Service = require('../src/core/service');

const RACINE = path.join(__dirname, '..');
const MCP = path.join(RACINE, 'mcp', 'dist', 'index.js');
const rates = (tests) => tests.filter((t) => !t.ok).map((t) => t.code);

test('tous les autotests passent, avec des codes uniques et des résultats complets', async () => {
  const { tests } = await lancer({ mcp: fs.existsSync(MCP) ? MCP : null });
  assert.deepEqual(tests.filter((t) => !t.ok), []);
  assert.equal(new Set(CODES).size, CODES.length);
  assert.ok(CODES.every((c) => /^[A-Z]{3}-\d{2}$/.test(c)));
  assert.deepEqual([...new Set(tests.map((t) => t.groupe))], ['Messages', 'Relances', 'Versions et validation', 'Tri', 'To-do', 'Prods', 'Doublons',
    'Import/export', 'Réglages', 'Lien avec Claude', 'Réponses de Claude', 'Sauvegardes', 'Couverture']);
});

test('une fonction ajoutée sans test se voit', async () => {
  const { tests } = await lancer({ methodes: ['jour', 'fonctionOubliee'] });
  const t = tests.find((x) => x.code === 'COU-01');
  assert.equal(t.ok, false);
  assert.match(t.obtenu, /fonctionOubliee/);
});

test('chaque fonction du service, vidée, fait échouer au moins un autotest', async () => {
  const { couverture } = await lancer();
  const invisibles = [];
  for (const nom of Object.keys(couverture).filter((n) => n !== 'fermer')) { // ne rien fermer ne se voit pas de dehors
    const casse = (o) => ({ ...Service.ouvrir(o), [nom]: () => ({}) });
    const { tests } = await lancer({ seulement: couverture[nom], ouvrir: casse });
    if (!rates(tests).length) invisibles.push(nom);
  }
  assert.deepEqual(invisibles, []);
});

/** Lance les autotests d'une copie du code où `avant` est remplacé par `apres`. */
async function casser(t, fichier, avant, apres) {
  const copie = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-casse-'));
  t.after(() => vider(copie));
  for (const d of ['core', 'main']) fs.cpSync(path.join(RACINE, 'src', d), path.join(copie, 'src', d), { recursive: true });
  fs.symlinkSync(path.join(RACINE, 'node_modules'), path.join(copie, 'node_modules'), 'junction');
  const f = path.join(copie, 'src', fichier);
  const code = fs.readFileSync(f, 'utf8');
  assert.equal(code.split(avant).length, 2, `${fichier} : « ${avant} » doit y être une fois (le code a changé ? adapter ce test)`);
  fs.writeFileSync(f, code.replace(avant, () => apres));
  return (await require(path.join(copie, 'src/core/autotests.js')).lancer()).tests;
}

const PANNES = [
  ['relance un jour trop tôt', 'core/calculs.js', 'D.ajouterJours(sno.date, reglages.delai_relance)', 'D.ajouterJours(sno.date, reglages.delai_relance - 1)', 'REL-01'],
  ['relancer quelqu’un qui n’a jamais répondu', 'core/calculs.js', "if (!dernierDe(messages, 'lui') && artiste.invitation !== 1) return null;", '', 'REL-04'],
  ['deux relances au lieu d’une', 'core/calculs.js', 'if (artiste.relances >= 1) {', 'if (artiste.relances >= 2) {', 'REL-03'],
  ['date annoncée oubliée', 'core/calculs.js', 'if (!d) return false;', 'return false;', 'REL-06'],
  ['doublons gardés', 'core/calculs.js', "if (proche) return prendre(proche, 'ignorer');", '', 'DOU-01'],
  ['deux vrais « yo » fusionnés', 'core/calculs.js', 'const libres = memes.filter((e) => !pris.has(e.id));', 'const libres = memes;', 'DOU-06'],
  ['prix hors grille accepté', 'core/verif.js', 'if (!reglages.prix_autorises.includes(p)) erreurs.push', 'if (false) erreurs.push', 'VER-17'],
  ['deux questions acceptées', 'core/verif.js', 'if (questions > 1)', 'if (questions > 2)', 'VER-19'],
  ['crochets envoyés', 'core/service.js', 'if (aDesCrochets(final))', 'if (false)', 'VER-05'],
  ['proposition périmée encore validable', 'core/service.js', "if (p?.statut === 'perimee') erreur(`@${a.pseudo} : cette proposition est périmée", "if (false) erreur(`@${a.pseudo} : cette proposition est périmée", 'VER-06'],
  ['validation gardée quand il réécrit', 'core/service.js', "perimee_par=? WHERE artiste_id=? AND statut IN ('proposee','validee')", "perimee_par=? WHERE artiste_id=? AND statut IN ('proposee')", 'VER-07'],
  ['ok sans lettre accepté', 'core/service.js', "if (!v && !libre) erreur('Quelle version : A, B ou C ?');", "if (!v && !libre) return valider({ pseudo, version: 'A' });", 'VER-02'],
  ['mauvaise version envoyée', 'core/service.js', 'avant = p.versions[v].texte;', "avant = p.versions[p.preferee].texte;", 'VER-01'],
  ['compte interdit oublié', 'core/service.js', "if (estInterdit(p)) erreur(`@${p} est un compte interdit : on n'y touche pas.`);", '', 'TRI-12'],
  ['lot enregistré à moitié', 'core/service.js', "if (db.isTransaction) db.exec('ROLLBACK');", "if (db.isTransaction) db.exec('COMMIT');", 'CLA-06'],
  ['routine reportée au lendemain', 'core/service.js', "tous('SELECT routine_id FROM routines_faites WHERE date=?', jourVu)", "tous('SELECT routine_id FROM routines_faites WHERE ? IS NOT NULL', jourVu)", 'TOD-04'],
  ['encaissé du mois faux', 'core/service.js', 'encaisse: somme(payeEn(j.slice(0, 7)))', 'encaisse: somme(payeEn(j.slice(0, 4)))', 'PRO-01'],
  ['à encaisser compte les payées', 'core/service.js', 'a_encaisser: somme((p) => p.validee && !p.payee)', 'a_encaisser: somme((p) => p.validee)', 'PRO-01'],
  ['pont ouvert sans jeton', 'main/pont.js', "if (!pareil(requete.headers.authorization, `Bearer ${jeton}`)) return [401, 'Jeton refusé.'];", '', 'CLA-02'],
  ['pont qui plante', 'main/pont.js', 'const { texte } = service.enregistrer(args);', 'const { texte } = service.enregistrer(args).bidule;', 'CLA-01'],
  ['demande renvoyée faite deux fois', 'main/pont.js', 'if (cle && rendues.has(cle)) return rendues.get(cle);', '', 'CLA-15'],
  ['réponse de Claude gardée alors que tout a changé', 'main/claude.js', "if (empreinte(la) !== t.avant) { t.motif = 'change'; throw interruption(t); }", '', 'CLA-18'],
  ['plafond de Claude ignoré', 'main/claude.js', '+ prix <= garde.plafond;', '+ prix < Infinity;', 'CLA-19'],
  ['un DM qui ferme sa balise', 'core/redaction.js', ".replace(/</g, '‹').replace(/>/g, '›')", '', 'CLA-20'],
  ['clé de Claude montrée en entier', 'main/claude.js', 'cle: cle && `…${cle.slice(-4)}`', 'cle', 'CLA-22'],
  ['clé de Claude gardée sans protection', 'main/claude.js', "if (!await coffre.disponible()) throw", "if (false) throw", 'CLA-22'],
  ['sauvegardes effacées trop tôt', 'main/sauvegardes.js', 'const GARDEES = 14;', 'const GARDEES = 3;', 'SAU-02'],
  ['export qui perd les messages', 'core/exporteur.js', '[`${rep}/discussion.md`, discussion(a)], ', '', 'IMP-01'],
];
for (const [quoi, fichier, avant, apres, attendu] of PANNES) {
  test(`panne vue : ${quoi} → ${attendu}`, async (t) => {
    const ko = (await casser(t, fichier, avant, apres)).filter((x) => !x.ok);
    const vu = ko.find((x) => x.code === attendu);
    assert.ok(vu, `échecs : ${ko.map((x) => x.code).join(', ') || 'aucun'}`);
    assert.ok(vu.attendu && vu.obtenu && /^src\/(core|main)\/[\w-]+\.js:\d+/.test(vu.ou), JSON.stringify(vu));
  });
}
