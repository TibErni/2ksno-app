'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { ouvrir, vider } = require('./essai');
const { creerPont } = require('../src/main/pont');
const { maintenant } = require('../src/core/dates');

const VERSIONS = { A: { vise: 'le prix', texte: 'la prod c\'est 60 € en wav' }, B: { vise: 'échange', texte: 'tu bosses sur un projet ?' }, C: { vise: 'suite', texte: 'jte prépare une autre prod' } };

async function preparer(t, options = {}) {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-pont-'));
  const service = ouvrir({ fichier: ':memory:' });
  const erreurs = [];
  const pont = await creerPont({ service, dossier, exe: 'C:\\x\\2KSNO.exe', version: '1.2.3', surErreur: (e) => erreurs.push(e), ...options });
  const fichier = path.join(dossier, 'pont.json');
  const info = JSON.parse(fs.readFileSync(fichier, 'utf8'));
  t.after(() => { pont.fermer(); service.fermer(); vider(dossier); });

  /** Requête brute : on choisit tout, même les en-têtes interdits. */
  const brut = (corps, { headers = {}, method = 'POST', chemin = '/rpc' } = {}) => new Promise((ok, ko) => {
    const r = http.request({ host: '127.0.0.1', port: info.port, path: chemin, method, agent: false, headers: { Authorization: `Bearer ${info.jeton}`, ...headers } }, (rep) => {
      let texte = '';
      rep.setEncoding('utf8').on('data', (m) => { texte += m; }).on('end', () => ok({ code: rep.statusCode, ...JSON.parse(texte) }));
    });
    r.on('error', ko);
    r.end(corps);
  });
  const rpc = (outil, args) => brut(JSON.stringify({ outil, args }));
  return { dossier, service, pont, fichier, info, brut, rpc, erreurs };
}

test('pont.json : écrit au démarrage, supprimé à la fermeture', async (t) => {
  const { pont, fichier, info } = await preparer(t);
  assert.deepEqual({ ...info, jeton: info.jeton.length }, { port: pont.port, jeton: 64, pid: process.pid, exe: 'C:\\x\\2KSNO.exe', version: '1.2.3' });
  if (process.platform !== 'win32') assert.equal(fs.statSync(fichier).mode & 0o777, 0o600);
  pont.fermer();
  assert.equal(fs.existsSync(fichier), false);
  pont.fermer(); // deux fois sans casse
});

test('la fermeture ne supprime pas le pont.json d\'une autre instance', async (t) => {
  const { pont, fichier } = await preparer(t);
  fs.writeFileSync(fichier, '{"jeton":"autre"}');
  pont.fermer();
  assert.equal(fs.existsSync(fichier), true);
});

test('portes fermées : jeton, Origin, Host, adresse, méthode', async (t) => {
  const { brut, service, info } = await preparer(t);
  const corps = JSON.stringify({ outil: 'todo', args: { ajouter: [{ titre: 'intrus' }] } });
  const code = async (o) => (await brut(corps, o)).code;
  assert.equal(await code({ headers: { Authorization: 'Bearer faux' } }), 401);
  assert.equal(await code({ headers: { Authorization: info.jeton } }), 401);
  assert.equal(await code({ headers: { Origin: 'https://exemple.test' } }), 403);
  assert.equal(await code({ headers: { Origin: 'null' } }), 403);
  assert.equal(await code({ headers: { Host: `localhost:${info.port}` } }), 403);
  assert.equal(await code({ headers: { Host: 'exemple.test' } }), 403);
  assert.equal(await code({ chemin: '/' }), 404);
  assert.equal(await code({ method: 'PUT' }), 404);
  assert.equal(service.todo().taches.some((x) => x.titre === 'intrus'), false);
});

test('demandes abîmées ou trop grosses', async (t) => {
  const { brut, rpc, erreurs } = await preparer(t);
  assert.equal((await brut('{pas du json')).code, 400);
  assert.equal((await brut('null')).code, 404);
  assert.equal((await brut(JSON.stringify({ outil: 'todo', args: [] }))).code, 400);
  const gros = await brut(JSON.stringify({ outil: 'enregistrer', args: { x: 'a'.repeat(2.1 * 1024 * 1024) } }));
  assert.equal(gros.code, 413);
  assert.match(gros.erreur, /2 Mo/);
  for (const outil of ['sauvegarder', 'constructor', '__proto__', 'jour', '']) assert.equal((await rpc(outil, {})).code, 404, outil);
  assert.equal(erreurs.length, 0);
});

test('outils : du message reçu à l\'envoi', async (t) => {
  const { rpc, pont, service } = await preparer(t);
  assert.equal(pont.dernierAppel(), null);
  const lot = await rpc('enregistrer', {
    connexion: true, artistes: [{ pseudo: '@Demo_Un', nouveau: true, etape: 'Écoute OK' }],
    messages: [{ pseudo: 'demo_un', auteur: 'lui', texte: 'c\'est combien ?', colle: true }],
    propositions: [{ pseudo: 'demo_un', versions: VERSIONS, preferee: 'A', raison: 'il demande le prix' }],
  });
  assert.equal(lot.ok, true, lot.erreur);
  assert.match(lot.texte, /1 message ajouté/);
  assert.match(pont.dernierAppel(), /^\d{4}-\d\d-\d\d \d\d:\d\d$/);

  assert.match((await rpc('voir', { quoi: 'jour' })).texte, /@demo_un/);
  const flou = await rpc('valider', { pseudo: 'demo_un' });
  assert.deepEqual([flou.ok, /Quelle version/.test(flou.erreur)], [false, true]);
  assert.equal((await rpc('envoye', { pseudo: 'demo_un' })).ok, false, 'rien de validé');

  const v = await rpc('valider', { pseudo: 'demo_un', version: 'A' });
  assert.ok(v.texte.includes(`---\n${VERSIONS.A.texte}\n---`), v.texte);
  // L'heure de la bulle est obligatoire : sans elle, une réponse arrivée entre-temps passerait inaperçue.
  assert.match((await rpc('envoye', { pseudo: 'demo_un' })).erreur, /lues sur la bulle/);
  assert.match((await rpc('envoye', { pseudo: 'demo_un', date: maintenant() })).texte, /Envoi à @demo_un noté/);
  assert.equal(service.artiste({ pseudo: 'demo_un' }).messages.at(-1).texte, VERSIONS.A.texte);
});

test('« non » efface la proposition, même validée ou dictée', async (t) => {
  const { rpc, service } = await preparer(t);
  service.creerArtiste({ pseudo: 'demo_non' });
  const proposer = () => rpc('enregistrer', { propositions: [{ pseudo: 'demo_non', versions: { ...VERSIONS, A: { vise: 'x', texte: 'yoo ça va ?' } }, preferee: 'B', raison: 'r' }] });
  const etat = () => service.artiste({ pseudo: 'demo_non' }).proposition;
  for (const avant of [() => {}, () => rpc('valider', { pseudo: 'demo_non', version: 'B' })]) {
    const p = await proposer();
    assert.equal(p.ok, true, p.erreur);
    await avant();
    assert.equal((await rpc('valider', { pseudo: 'demo_non', version: 'non' })).ok, true);
    assert.equal(etat(), null);
  }
  await rpc('valider', { pseudo: 'demo_non', texte: 'yoo' });
  assert.equal((await rpc('valider', { pseudo: 'demo_non', version: 'non' })).ok, true);
  assert.equal(etat(), null);
  assert.equal((await rpc('valider', { pseudo: 'demo_non', version: 'non' })).ok, false, 'rien à effacer');
  assert.equal((await rpc('valider', { pseudo: 'demo_non', version: 'non', texte: 'x' })).ok, false);
});

test('todo : lire, ajouter, cocher ; champ inconnu nommé', async (t) => {
  const { rpc } = await preparer(t);
  assert.match((await rpc('todo', { ajouter: [{ titre: 'appeler le studio' }] })).texte, /1 tâche ajoutée/);
  assert.match((await rpc('todo', {})).texte, /\[ \] .*appeler le studio/);
  assert.match((await rpc('todo', { fait: ['appeler'] })).texte, /appeler le studio/i);
  assert.match((await rpc('todo')).texte, /\[x\] .*appeler le studio/);
  for (const outil of ['todo', 'voir', 'valider', 'envoye', 'enregistrer']) assert.match((await rpc(outil, { bidule: 1 })).erreur, /bidule/, outil);
  assert.match((await rpc('todo', { ajouter: 'appeler' })).erreur, /liste/);
  assert.match((await rpc('todo', { ajouter: 'appeler', date: '2027-01-27' })).erreur, /liste/);
  assert.match((await rpc('todo', { ajouter: [null], date: '2027-01-27' })).erreur, /objet/);
  // Un objet n'a pas de longueur : sans contrôle, il passait pour « rien à ajouter ».
  assert.match((await rpc('todo', { ajouter: { titre: 'appeler' } })).erreur, /« ajouter » doit être une liste/);
  assert.match((await rpc('todo', { fait: { a: 1 } })).erreur, /« fait » doit être une liste/);
  assert.equal((await rpc('todo', { ajouter: null, fait: [] })).ok, true);
});

test('une panne interne est dite, jamais maquillée', async (t) => {
  const { rpc, service, erreurs } = await preparer(t);
  service.fermer();
  const r = await rpc('voir', { quoi: 'jour' });
  assert.equal(r.code, 500);
  assert.match(r.erreur, /rien n'a été enregistré/);
  assert.equal(erreurs.length, 1);
});

test('valider avec l\'id de la proposition montrée : refusé si elle a été refaite', async (t) => {
  const { rpc, service } = await preparer(t);
  service.creerArtiste({ pseudo: 'demo_id' });
  const proposer = async (texte) => /@demo_id id (\d+)/.exec((await rpc('enregistrer', { propositions: [{ pseudo: 'demo_id', versions: { ...VERSIONS, B: { vise: 'x', texte } }, preferee: 'B', raison: 'r' }] })).texte)[1];
  const id = Number(await proposer('texte montré'));
  assert.match((await rpc('voir', { quoi: 'artiste', pseudo: 'demo_id' })).texte, new RegExp(`id ${id}\\)`));
  const neuf = Number(await proposer('texte jamais montré'));
  assert.match((await rpc('valider', { pseudo: 'demo_id', version: 'B', id })).erreur, /a changé depuis l'affichage/);
  assert.match((await rpc('valider', { pseudo: 'demo_id', version: 'B' })).texte, /exactement le texte montré à Sno/);
  service.annulerValidation({ pseudo: 'demo_id' });
  assert.doesNotMatch((await rpc('valider', { pseudo: 'demo_id', version: 'B', id: neuf })).texte, /exactement/);
});

test('envoye rappelle ce qui reste noté ; todo accepte une date', async (t) => {
  const { rpc, service } = await preparer(t);
  service.creerArtiste({ pseudo: 'demo_du', du: '3 prods\nRien à traiter.' });
  service.valider({ pseudo: 'demo_du', texte: 'yoo' });
  const r = (await rpc('envoye', { pseudo: 'demo_du', date: maintenant() })).texte;
  assert.match(r, /\nEncore noté : Sno lui doit « 3 prods Rien à traiter\. »\. À vider si c'est fait\./);
  assert.match((await rpc('todo', { fait: ['boire un café'], date: '2026-01-05' })).texte, /Coché pour le 05\/01/);
  assert.match((await rpc('todo', { date: '2026-01-05' })).texte, /^To-do 05\/01 · 1\/[\s\S]*\[x\] Matin : Boire un café/);
});

test('todo : la date donnée à côté de la tâche n\'est jamais perdue', async (t) => {
  const { rpc, service } = await preparer(t);
  const loin = '2099-01-27';
  assert.equal((await rpc('todo', { ajouter: [{ titre: 'rappeler le studio' }, { titre: 'autre', date: '2099-01-28' }], date: loin })).texte, '2 tâches ajoutées (27/01/2099, 28/01/2099).');
  assert.deepEqual(service.avenir().map((x) => [x.titre, x.date]), [['rappeler le studio', loin], ['autre', '2099-01-28']]);
  // Avec quelque chose de fait, la date est celle du jour coché ; la réponse dit que la tâche n'en a pas.
  assert.match((await rpc('todo', { ajouter: [{ titre: 'x' }], fait: ['boire un café'], date: '2026-01-05' })).texte, /ajoutée \(sans date\), coché pour le 05\/01/);
});
