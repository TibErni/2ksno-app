'use strict';
// L'extension d'aujourd'hui et le pont : moins d'allers-retours, réponses courtes, connexion gardée. Et l'extension 1.1, qui marche encore.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { ouvrir, vider } = require('./essai');
const { creerPont } = require('../src/main/pont');
const { creerClient } = require('../mcp/client');
const { OUTILS, INSTRUCTIONS } = require('../src/core/outils');

const VERSIONS = { A: { vise: 'le prix', texte: 'elle est à 60 €' }, B: { vise: 'échange', texte: 'tu bosses sur un projet ?' }, C: { vise: 'suite', texte: 'jte prépare une autre prod' } };

async function preparer(t, options = {}) {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-v2-'));
  const service = ouvrir({ fichier: ':memory:', maintenant: () => '2026-01-15 20:00' });
  const pont = await creerPont({ service, dossier, ...options });
  t.after(() => { pont.fermer(); service.fermer(); vider(dossier); });
  const info = JSON.parse(fs.readFileSync(path.join(dossier, 'pont.json'), 'utf8'));
  /** Une demande choisie en entier, comme l'extension 1.1 : une connexion par demande. */
  const brut = (corps) => new Promise((ok, ko) => {
    const r = http.request({ host: '127.0.0.1', port: info.port, path: '/rpc', method: 'POST', agent: false, headers: { Authorization: `Bearer ${info.jeton}`, Connection: 'close' } }, (rep) => {
      let x = '';
      rep.setEncoding('utf8').on('data', (m) => { x += m; }).on('end', () => ok({ ...JSON.parse(x), connexion: rep.headers.connection }));
    });
    r.on('error', ko);
    r.end(JSON.stringify(corps));
  });
  return { dossier, service, pont, info, brut, appeler: creerClient({ dossier, plateforme: 'linux' }) };
}
const releve = (...pseudos) => ({ connexion: true, messages: pseudos.map((pseudo) => ({ pseudo, auteur: 'lui', texte: `la 2 est lourde (${pseudo})`, date: '2026-01-15 19:40' })) });
function deux(service) {
  for (const pseudo of ['essai_a', 'essai_b']) {
    service.creerArtiste({ pseudo, etape: 'Écoute OK', invitation: 1 });
    service.ajouterMessage({ pseudo, auteur: '2ksno', texte: `voilà le pack pour ${pseudo}`, date: '2026-01-14 18:00' });
  }
}

test('un relevé rend de quoi rédiger, sans redire les messages reçus', async (t) => {
  const { appeler, service } = await preparer(t);
  deux(service);
  const r = await appeler('enregistrer', releve('essai_a', 'essai_b'));
  assert.match(r, /2 messages ajoutés/);
  assert.match(r, /À rédiger/);
  for (const p of ['essai_a', 'essai_b']) assert.ok(r.includes(`voilà le pack pour ${p}`), p);
  assert.equal(r.includes('est lourde'), false);
  // Rien de neuf : rien à rédiger. Et pas non plus quand les propositions sont déjà dans le lot.
  assert.doesNotMatch(await appeler('enregistrer', releve('essai_a')), /À rédiger/);
  const colle = { messages: [{ pseudo: 'essai_b', auteur: 'lui', texte: 'yo ?', colle: true }], propositions: [{ pseudo: 'essai_b', versions: VERSIONS, preferee: 'A', raison: 'x' }] };
  assert.doesNotMatch(await appeler('enregistrer', colle), /À rédiger/);
});

test('sans les règles de Sno, Claude est arrêté net au lieu de relever et rédiger', async (t) => {
  const { appeler, service, brut } = await preparer(t);
  deux(service);
  service.enregistrer({ inconnus: ['essai_inconnu'] });
  service.valider({ pseudo: 'essai_b', texte: 'un texte prêt' });
  const message = 'Tes règles manquent (essai).';
  service.etatRegles = () => ({ etat: 'manquantes', prises_le: null, message });
  for (const quoi of ['controle', 'regles', 'a_envoyer']) {
    for (const r of [await appeler('voir', { quoi }), (await brut({ outil: 'voir', args: { quoi } })).texte]) { // et l'ancienne extension aussi
      assert.match(r, /^ARRÊT\. Tes règles manquent \(essai\)\.\nTant que ce n'est pas fait : n'ouvre pas Instagram, ne rédige rien, n'envoie rien\./);
      assert.doesNotMatch(r, /@|prêt/);
    }
  }
  for (const args of [{ quoi: 'jour' }, { quoi: 'point' }, { quoi: 'artiste', pseudo: 'essai_b' }]) assert.match(await appeler('voir', args), /^ARRÊT\./);
  assert.doesNotMatch(await appeler('voir', { quoi: 'artiste', pseudo: 'essai_b' }), /un texte prêt/);
  assert.doesNotMatch(await appeler('enregistrer', releve('essai_a')), /À rédiger/);
});

test('un relevé de beaucoup d\'artistes : 8 fiches, les autres nommés', async (t) => {
  const { appeler, service } = await preparer(t);
  const tous = Array.from({ length: 11 }, (_, i) => `essai_n${i}`);
  for (const pseudo of tous) service.creerArtiste({ pseudo, etape: 'Écoute OK', invitation: 1 });
  const r = await appeler('enregistrer', releve(...tous));
  assert.match(r, /Et aussi, avec voir artiste : @essai_n8, @essai_n9, @essai_n10$/);
  assert.match(await appeler('voir', { quoi: 'artiste', pseudo: '@essai_n8, essai_n9' }), /@essai_n8[\s\S]*\n\n[\s\S]*@essai_n9/);
  assert.match(await appeler('voir', { quoi: 'artiste', pseudo: 'essai_n8, essai_absent' }), /REFUSÉ : /);
});

test('règles : envoyées une fois, puis seulement si elles ont changé', async (t) => {
  const { appeler, service } = await preparer(t);
  const { dm, instagram } = service.textes();
  const premier = await appeler('voir', { quoi: 'controle' });
  assert.ok(premier.includes(dm.trim()) && premier.includes(instagram.trim()));
  const codes = [...premier.matchAll(/code (\w+)\]/g)].map((x) => x[1]).join(' ');
  assert.match(codes, /^i\w{4} r\w{4}$/);
  const second = await appeler('voir', { quoi: 'controle', connu: codes });
  assert.equal(second.includes(dm.trim()) || second.includes(instagram.trim()), false);
  assert.match(second, /règles Instagram inchangées.*\n[\s\S]*règles pour rédiger inchangées/);
  assert.match(await appeler('voir', { quoi: 'regles', connu: codes }), /inchangées/);
  service.changerTexte({ cle: 'dm', texte: 'Une règle toute neuve.' });
  const apres = await appeler('voir', { quoi: 'controle', connu: codes });
  assert.match(apres, /Une règle toute neuve/);
  assert.match(apres, /règles Instagram inchangées/);
});

test('valider un lot : chacun sa réponse, un refus n\'arrête pas les autres, un texte dicté n\'est pas redit', async (t) => {
  const { appeler, service } = await preparer(t);
  deux(service);
  service.enregistrer({ ...releve('essai_a', 'essai_b'), propositions: [{ pseudo: 'essai_a', versions: VERSIONS, preferee: 'A', raison: 'x' }] });
  const r = await appeler('valider', { lot: [{ pseudo: 'essai_a', version: 'A' }, { pseudo: 'essai_absent', version: 'A' }, { pseudo: 'essai_b', texte: 'mon texte dicté' }] });
  assert.match(r, /\n@essai_a\n---\nelle est à 60 €\n---/);
  assert.match(r, /REFUSÉ : /);
  assert.match(r, /@essai_b : ton texte, mot pour mot/);
  assert.equal(r.includes('mon texte dicté'), false);
  assert.deepEqual(service.aEnvoyer().map((x) => x.texte).sort(), ['elle est à 60 €', 'mon texte dicté']);
  for (const lot of [[], 'x', [null]]) await assert.rejects(appeler('valider', { lot }));
});

test('l\'application rédige : Claude ne fait que ranger', async (t) => {
  let actif = true;
  const { appeler, brut, service } = await preparer(t, { redige: () => actif });
  deux(service);
  const c = await appeler('voir', { quoi: 'controle' });
  assert.match(c, /prépare les réponses toute seule/);
  assert.equal(c.includes(service.textes().dm.trim()), false, 'les règles pour rédiger ne servent plus');
  const r = await appeler('enregistrer', releve('essai_a'));
  assert.match(r, /prépare les réponses toute seule/);
  assert.doesNotMatch(r, /À rédiger/);
  assert.match((await brut({ outil: 'enregistrer', args: releve('essai_b') })).texte, /prépare les réponses toute seule/, 'extension 1.1 aussi');
  assert.doesNotMatch(await appeler('enregistrer', { connexion: true }), /toute seule/);
  actif = false;
  service.ajouterMessage({ pseudo: 'essai_a', auteur: '2ksno', texte: 'ok', date: '2026-01-15 19:50' });
  assert.match(await appeler('enregistrer', { messages: [{ pseudo: 'essai_a', auteur: 'lui', texte: 'alors ?', date: '2026-01-15 19:55' }] }), /À rédiger/);
});

test('extension 1.1 : les mêmes réponses qu\'avant', async (t) => {
  const { brut, service } = await preparer(t);
  deux(service);
  const c = await brut({ outil: 'voir', args: { quoi: 'controle' } });
  assert.deepEqual(Object.keys(c).sort(), ['connexion', 'ok', 'texte']);
  assert.equal(c.connexion, 'close');
  assert.ok(c.texte.endsWith(service.textes().instagram) && !c.texte.includes('code '));
  assert.ok((await brut({ outil: 'voir', args: { quoi: 'regles' } })).texte.startsWith(service.textes().dm));
  assert.equal((await brut({ outil: 'enregistrer', args: releve('essai_a') })).texte.includes('À rédiger'), false);
  assert.match((await brut({ outil: 'valider', args: { pseudo: 'essai_a', texte: 'dicté' } })).texte, /---\ndicté\n---/);
  assert.match((await brut({ outil: 'valider', args: { lot: [] } })).erreur, /Champ inconnu « lot »/);
  assert.match((await brut({ outil: 'voir', args: { quoi: 'regles', connu: 'x' } })).erreur, /Champ inconnu « connu »/);
});

test('une seule connexion pour toutes les demandes', async (t) => {
  const { info } = await preparer(t);
  const vues = new Set();
  const autre = http.createServer((q, r) => { vues.add(q.socket); q.resume().on('end', () => r.end('{"ok":true,"texte":"x"}')); });
  await new Promise((ok) => { autre.listen(0, '127.0.0.1', ok); });
  t.after(() => { autre.closeAllConnections(); autre.close(); });
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-v2-'));
  t.after(() => vider(dossier));
  fs.writeFileSync(path.join(dossier, 'pont.json'), JSON.stringify({ ...info, port: autre.address().port }));
  const client = creerClient({ dossier, plateforme: 'linux' });
  for (let i = 0; i < 10; i++) await client('todo');
  assert.equal(vues.size, 1);
});

test('connexion gardée puis coupée : la demande repart, jamais faite deux fois', async (t) => {
  const { service, info } = await preparer(t);
  // Un intermédiaire qui transmet la demande au vrai pont, puis coupe avant de rendre la réponse.
  let couper = false;
  const recues = [];
  const inter = http.createServer((q, r) => {
    let corps = '';
    q.setEncoding('utf8').on('data', (m) => { corps += m; }).on('end', () => {
      recues.push(JSON.parse(corps).id);
      const x = http.request({ host: '127.0.0.1', port: info.port, path: '/rpc', method: 'POST', headers: { Authorization: q.headers.authorization } }, (rep) => {
        let texte = '';
        rep.on('data', (m) => { texte += m; }).on('end', () => { if (couper) { couper = false; q.socket.destroy(); } else r.end(texte); });
      });
      x.end(corps);
    });
  });
  await new Promise((ok) => { inter.listen(0, '127.0.0.1', ok); });
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-v2-'));
  t.after(() => { inter.closeAllConnections(); inter.close(); vider(dossier); });
  fs.writeFileSync(path.join(dossier, 'pont.json'), JSON.stringify({ ...info, port: inter.address().port }));
  const appeler = creerClient({ dossier, plateforme: 'linux' });
  await appeler('todo');
  couper = true;
  assert.match(await appeler('todo', { ajouter: [{ titre: 'une fois' }] }), /1 tâche ajoutée/);
  assert.equal(service.todo().taches.filter((x) => x.titre === 'une fois').length, 1);
  assert.equal(recues.length, 3);
  assert.equal(recues[1], recues[2]);
});

test('accueil : la liste vient de l\'application ; fermée ou plus ancienne, null sans la lancer', async (t) => {
  const { appeler, pont, dossier, brut } = await preparer(t);
  const { outils, consignes, liste } = await appeler.accueil();
  assert.deepEqual([outils, consignes], [OUTILS, INSTRUCTIONS]);
  assert.equal(appeler.liste, null);
  await appeler('todo');
  assert.equal(appeler.liste, liste);
  assert.equal((await brut({ outil: 'accueil' })).ok, true);
  assert.equal(pont.dernierAppel() !== null, true);
  pont.fermer();
  assert.equal(await creerClient({ dossier, plateforme: 'win32', lancer: () => assert.fail('jamais lancée pour ça') }).accueil(), null);
  const vieux = http.createServer((q, r) => { q.resume(); r.statusCode = 404; r.end('{"ok":false,"erreur":"Outil inconnu."}'); });
  await new Promise((ok) => { vieux.listen(0, '127.0.0.1', ok); });
  t.after(() => { vieux.closeAllConnections(); vieux.close(); });
  fs.writeFileSync(path.join(dossier, 'pont.json'), JSON.stringify({ port: vieux.address().port, jeton: 'x', pid: process.pid }));
  assert.equal(await appeler.accueil(), null);
});

/** L'extension elle-même, comme Claude la lance. */
function extension(t, dossier) {
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'mcp', 'index.js')], { env: { ...process.env, DEUXKSNO_DONNEES: dossier }, stdio: ['pipe', 'pipe', 'inherit'] });
  t.after(() => p.kill());
  const attentes = new Map();
  const avis = [];
  let reste = '';
  let n = 0;
  p.stdout.setEncoding('utf8').on('data', (x) => {
    const l = (reste + x).split('\n');
    reste = l.pop();
    for (const m of l.filter(Boolean).map((y) => JSON.parse(y))) (attentes.get(m.id) ?? ((y) => avis.push(y.method)))(m.result ?? m);
  });
  const dire = (x) => p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...x })}\n`);
  const demander = (method, params = {}) => new Promise((ok) => { attentes.set(++n, ok); dire({ id: n, method, params }); });
  return {
    avis, demander,
    ouvrir: async () => { const r = await demander('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'essai', version: '1' } }); dire({ method: 'notifications/initialized' }); return r; },
  };
}

test('extension : la liste de secours, puis celle de l\'application dès qu\'elle répond', { skip: process.platform === 'win32' && 'lancerait la vraie application' }, async (t) => {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-v2-'));
  t.after(() => vider(dossier));
  const e = extension(t, dossier);
  const accueil = await e.ouvrir();
  assert.deepEqual([accueil.instructions, accueil.capabilities.tools], [INSTRUCTIONS, { listChanged: true }]);
  assert.deepEqual((await e.demander('tools/list')).tools, OUTILS);
  assert.match((await e.demander('tools/call', { name: 'todo', arguments: {} })).content[0].text, /fermée/);

  // Une application plus récente que l'extension, avec un outil qu'elle ne connaît pas.
  const outils = [...OUTILS, { name: 'nouveau', description: 'essai', inputSchema: { type: 'object', properties: {} } }];
  const s = http.createServer((q, r) => {
    let c = '';
    q.on('data', (m) => { c += m; }).on('end', () => {
      const { outil } = JSON.parse(c);
      r.end(JSON.stringify(outil === 'accueil' ? { ok: true, texte: JSON.stringify({ outils, consignes: 'x', liste: 'neuve' }) } : { ok: true, texte: `fait : ${outil}`, liste: 'neuve' }));
    });
  });
  await new Promise((ok) => { s.listen(0, '127.0.0.1', ok); });
  t.after(() => { s.closeAllConnections(); s.close(); });
  fs.writeFileSync(path.join(dossier, 'pont.json'), JSON.stringify({ port: s.address().port, jeton: 'x', pid: process.pid }));
  assert.equal((await e.demander('tools/call', { name: 'nouveau', arguments: {} })).content[0].text, 'fait : nouveau');
  for (let i = 0; i < 100 && !e.avis.length; i++) await new Promise((r) => { setTimeout(r, 10); });
  assert.deepEqual(e.avis, ['notifications/tools/list_changed']);
  assert.equal((await e.demander('tools/list')).tools.length, 6);
  const suivante = extension(t, dossier);
  assert.equal((await suivante.ouvrir()).instructions, 'x', 'au démarrage suivant, les consignes aussi');
});
