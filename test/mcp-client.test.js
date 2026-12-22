'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ouvrir, vider } = require('./essai');
const { creerPont } = require('../src/main/pont');
const { creerClient, lireExe } = require('../mcp/client');
const { OUTILS, INSTRUCTIONS } = require('../src/core/outils');

const pidMort = () => spawnSync(process.execPath, ['-e', '']).pid;

function preparer(t) {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-mcp-'));
  const service = ouvrir({ fichier: ':memory:' });
  const ponts = [];
  t.after(() => { ponts.forEach((p) => p.fermer()); service.fermer(); vider(dossier); });
  const lancerApplication = async () => { const p = await creerPont({ service, dossier }); ponts.push(p); return p; };
  const ecrirePont = (x) => fs.writeFileSync(path.join(dossier, 'pont.json'), typeof x === 'string' ? x : JSON.stringify(x));
  return { dossier, service, lancerApplication, ecrirePont };
}
/** Un autre programme qui a pris le port. */
async function intrus(t, repondre) {
  let demandes = 0;
  const s = http.createServer((_q, r) => { demandes++; repondre(r); });
  await new Promise((ok) => { s.listen(0, '127.0.0.1', ok); });
  t.after(() => { s.closeAllConnections(); s.close(); });
  return { port: s.address().port, demandes: () => demandes };
}

test('fermer puis rouvrir l\'application : le client retrouve le nouveau pont', async (t) => {
  const { dossier, lancerApplication } = preparer(t);
  const appeler = creerClient({ dossier, plateforme: 'linux' });
  await assert.rejects(appeler('todo'), /fermée/);
  const premier = await lancerApplication();
  assert.match(await appeler('todo'), /^To-do/);
  premier.fermer();
  await assert.rejects(appeler('todo'), /fermée/);
  await lancerApplication();
  assert.match(await appeler('todo'), /^To-do/);
});

test('pont.json périmé, abîmé, ou port repris : jamais de réponse inventée', async (t) => {
  const { dossier, ecrirePont } = preparer(t);
  const appeler = creerClient({ dossier, plateforme: 'linux', delaiReponse: 300 });
  const menteur = await intrus(t, (r) => r.end('{"ok":true}'));
  const jeton = 'a'.repeat(64);
  const cas = {
    'pid mort, port repris': { port: menteur.port, jeton, pid: pidMort() },
    'illisible': '{"port":',
    'vide': {},
    'port faux': { port: 99999, jeton, pid: process.pid },
  };
  for (const [nom, contenu] of Object.entries(cas)) {
    ecrirePont(contenu);
    await assert.rejects(appeler('todo'), /fermée/, nom);
  }
  assert.equal(menteur.demandes(), 0, 'un pid mort ne reçoit même pas la demande');
  // Le pid a été repris aussi : la réponse n'a pas la bonne forme.
  for (const corps of ['{"ok":true}', '<html>', '{"ok":true,"texte":12}', '[]', '']) {
    const autre = await intrus(t, (r) => r.end(corps));
    ecrirePont({ port: autre.port, jeton, pid: process.pid });
    await assert.rejects(appeler('todo'), /fermée/, corps);
  }
});

test('application muette ou coupée en route : on dit de vérifier, on ne rejoue pas', async (t) => {
  const { dossier, ecrirePont } = preparer(t);
  const appeler = creerClient({ dossier, plateforme: 'win32', delaiReponse: 200, lancer: () => assert.fail('pas de lancement') });
  const muet = await intrus(t, () => {});
  ecrirePont({ port: muet.port, jeton: 'x', pid: process.pid });
  await assert.rejects(appeler('enregistrer', {}), /Vérifie avec voir/);
  const coupe = await intrus(t, (r) => r.socket.destroy());
  ecrirePont({ port: coupe.port, jeton: 'x', pid: process.pid });
  await assert.rejects(appeler('enregistrer', {}), /Vérifie avec voir/);
  assert.deepEqual([muet.demandes(), coupe.demandes()], [1, 1]);
});

test('Windows, application fermée : lancée une seule fois, puis la demande passe', async (t) => {
  const { dossier, service, lancerApplication } = preparer(t);
  let lancements = 0;
  const appeler = creerClient({
    dossier, plateforme: 'win32', trouverExe: () => 'C:\\x\\2KSNO.exe', delaiOuverture: 5000,
    lancer: (exe) => { assert.equal(exe, 'C:\\x\\2KSNO.exe'); lancements++; setTimeout(lancerApplication, 500); },
  });
  const r = await Promise.all([appeler('todo'), appeler('todo', { ajouter: [{ titre: 'une fois' }] }), appeler('voir', { quoi: 'jour' })]);
  assert.match(r[1], /1 tâche ajoutée/);
  assert.equal(lancements, 1);
  assert.equal(service.todo().taches.filter((x) => x.titre === 'une fois').length, 1);
});

test('Windows : l\'application ne s\'ouvre pas, ou est introuvable', async (t) => {
  const { dossier } = preparer(t);
  await assert.rejects(creerClient({ dossier, plateforme: 'win32', trouverExe: () => 'x', lancer() {}, delaiOuverture: 400 })('todo'), /ne répond pas.*Rien n'a été/);
  await assert.rejects(creerClient({ dossier, plateforme: 'win32', lancer: () => assert.fail() })('todo'), /ne la trouve pas/);
});

test('exe.txt : seulement un vrai chemin vers 2KSNO.exe', (t) => {
  const { dossier } = preparer(t);
  const f = path.join(dossier, 'exe.txt');
  assert.equal(lireExe(f), null);
  for (const x of ['calc.exe', '\\\\serveur\\x\\2KSNO.exe', 'C:\\x\\autre.exe', 'C:\\x" & calc\\2KSNO.exe']) {
    fs.writeFileSync(f, x);
    assert.equal(lireExe(f), null, x);
  }
  t.mock.method(fs, 'existsSync', () => true);
  fs.writeFileSync(f, 'C:\\Users\\Un Nom\\AppData\\Local\\Programs\\2KSNO\\2KSNO.exe\r\n');
  assert.equal(lireExe(f), 'C:\\Users\\Un Nom\\AppData\\Local\\Programs\\2KSNO\\2KSNO.exe');
});

test('la liste des outils reste petite et colle au pont', async (t) => {
  assert.ok(JSON.stringify({ tools: OUTILS }).length < 4950);
  assert.ok(INSTRUCTIONS.length < 600);
  assert.deepEqual(OUTILS.map((o) => o.name), ['voir', 'enregistrer', 'valider', 'envoye', 'todo']);
  // Chaque « quoi » et chaque champ annoncés sont vraiment acceptés par l'application.
  const { dossier, service, lancerApplication } = preparer(t);
  await lancerApplication();
  const appeler = creerClient({ dossier });
  const [voir, enregistrer] = OUTILS;
  service.creerArtiste({ pseudo: 'demo_a' });
  for (const quoi of voir.inputSchema.properties.quoi.enum) assert.equal(typeof await appeler('voir', { quoi, pseudo: 'demo_a', n: 3 }), 'string', quoi);
  const exemple = (s, cle) => {
    if (cle === 'pseudo') return 'demo_a';
    if (cle === 'nouveau') return undefined;
    if (cle === 'inconnus_decides') return [{ pseudo: 'demo_y', choix: 'ignorer' }];
    if (cle === 'etape') return 'Écoute OK';
    if (/date|_le$/.test(cle)) return '2026-01-05 10:00';
    if (s.enum) return s.enum[0];
    if (s.additionalProperties) return { A: { vise: 'x', texte: 'un' }, B: { vise: 'x', texte: 'deux' }, C: { vise: 'x', texte: 'trois' } };
    if (s.type === 'object') return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, exemple(v, k)]));
    if (s.type === 'array') return cle === 'inconnus' ? ['demo_z'] : [exemple(s.items, cle)];
    return { string: `exemple ${cle}`, boolean: true, number: 5, integer: 5 }[s.type];
  };
  assert.match(await appeler('enregistrer', exemple(enregistrer.inputSchema)), /1 message ajouté.*1 fiche mise à jour.*1 proposition/);
  await appeler('enregistrer', { artistes: enregistrer.inputSchema.properties.artistes.items.properties.etape.enum.filter((e) => e !== 'Pause').map((etape, i) => ({ pseudo: `demo_e${i}`, nouveau: true, etape })) });
});
