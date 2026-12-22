'use strict';
// Les mises à jour à distance, avec un faux serveur local. Rien ne part vers GitHub.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { vider } = require('./essai');
const { creerMaj, comparer, lireInfo } = require('../src/main/maj');
const { chemins: cheminsDe, lireJson } = require('../src/main/chemins');
const { ErreurMetier } = require('../src/core/base');

const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
const EXE = crypto.randomBytes(300000);

async function monter(t, options = {}) {
  const c = cheminsDe(fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-maj-')));
  const publie = { version: '1.2.1', fichier: '2KSNO-Installation.exe', taille: EXE.length, sha256: sha(EXE), notes: ['Plus rapide', 'Moins de bugs'] };
  const w = { c, publie, corps: EXE, coupe: 0, reprise: true, recues: [], lances: [], quittes: 0, sauvees: 0, erreurs: [], etats: [], repondre: null };
  const serveur = http.createServer((req, rep) => {
    w.recues.push({ url: req.url, headers: req.headers });
    if (w.repondre?.(req, rep)) return;
    if (req.url === '/latest/download/version.json') { rep.end(typeof w.publie === 'string' ? w.publie : JSON.stringify(w.publie)); return; }
    if (req.url !== `/download/v${w.publie.version}/${w.publie.fichier}`) { rep.statusCode = 404; rep.end(); return; }
    const debut = w.reprise && Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1]) || 0;
    if (debut) rep.writeHead(206, { 'content-range': `bytes ${debut}-${w.corps.length - 1}/${w.corps.length}`, 'content-length': w.corps.length - debut });
    else rep.writeHead(200, { 'content-length': w.corps.length });
    if (w.coupe) { rep.write(w.corps.subarray(debut, debut + w.coupe), () => setTimeout(() => rep.destroy(), 30)); return; }
    rep.end(w.corps.subarray(debut));
  });
  await new Promise((r) => { serveur.listen(0, '127.0.0.1', r); });
  const ouvertes = [];
  t.after(() => { ouvertes.forEach((m) => m.fermer()); serveur.closeAllConnections(); serveur.close(); vider(c.donnees); });
  w.adresse = `http://127.0.0.1:${serveur.address().port}/`;
  w.ouvrir = (plus) => {
    const m = creerMaj({
      version: '1.2.0', chemins: c, adresse: w.adresse, lancer: async (...a) => { w.lances.push(a); }, avantInstaller: () => { w.sauvees++; }, quitter: () => { w.quittes++; },
      surEtat: (e) => w.etats.push(e), surErreur: (e) => w.erreurs.push(e), delais: { premiere: 1e8, ensuite: 1e8 }, ...options, ...plus,
    });
    ouvertes.push(m);
    return m;
  };
  w.fichiers = () => { try { return fs.readdirSync(c.maj).filter((n) => n !== 'suivi.json'); } catch { return []; } };
  return w;
}

test('trouve, télécharge, vérifie, attend le clic, sauvegarde puis installe', async (t) => {
  const w = await monter(t);
  const m = w.ouvrir();
  assert.equal((await m.chercher()).phase, 'prete');
  const e = m.etat();
  assert.deepEqual([e.version, e.nouvelle, e.notes], ['1.2.0', '1.2.1', ['Plus rapide', 'Moins de bugs']]);
  assert.match(e.derniere, /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
  assert.deepEqual([...new Set(w.etats.map((x) => x.phase))], ['recherche', 'telechargement', 'prete']);
  assert.ok(w.etats.filter((x) => x.phase === 'telechargement').every((x) => x.avancement >= 0 && x.avancement <= 1));
  assert.deepEqual([w.lances, w.quittes], [[], 0], 'rien sans clic');
  await m.chercher();
  assert.equal(w.recues.filter((r) => r.url.includes('.exe')).length, 1, 'pas téléchargé deux fois');
  await m.installer();
  assert.deepEqual([w.sauvees, w.quittes, w.lances.length], [1, 1, 1]);
  assert.deepEqual(w.lances[0][1], ['/S', '/RELANCE']);
  assert.deepEqual(fs.readFileSync(w.lances[0][0]), EXE);
  await assert.rejects(m.installer(), /déjà en train/);
});

test('rien de personnel dans les requêtes', async (t) => {
  const w = await monter(t);
  await w.ouvrir().chercher();
  for (const { url, headers } of w.recues) {
    assert.match(url, /^\/(latest\/download\/version\.json|download\/v1\.2\.1\/2KSNO-Installation\.exe)$/);
    assert.equal(headers['user-agent'], '2KSNO');
    for (const x of ['cookie', 'authorization', 'referer', 'origin']) assert.equal(headers[x], undefined);
    assert.ok(!JSON.stringify(headers).includes(os.userInfo().username) || os.userInfo().username.length < 3);
  }
});

test('coupé en route : dit simplement, puis reprend où il en était', async (t) => {
  const w = await monter(t);
  w.coupe = 100000;
  const m = w.ouvrir();
  const e = await m.chercher();
  assert.equal(e.phase, 'erreur');
  assert.match(e.erreur, /Pas de connexion/);
  assert.deepEqual(w.erreurs, [], 'une coupure n’est pas un bug');
  const [partiel] = w.fichiers();
  const recu = fs.statSync(path.join(w.c.maj, partiel)).size;
  assert.ok(recu > 0 && recu < EXE.length);
  w.coupe = 0;
  assert.equal((await w.ouvrir().chercher()).phase, 'prete'); // même après une fermeture
  assert.equal(w.recues.at(-1).headers.range, `bytes=${recu}-`);
  assert.equal(w.fichiers().length, 1);
});

test('coupé, et le serveur ne sait pas reprendre : recommence proprement', async (t) => {
  const w = await monter(t);
  w.coupe = 100000;
  await w.ouvrir().chercher();
  Object.assign(w, { coupe: 0, reprise: false });
  const m = w.ouvrir();
  assert.equal((await m.chercher()).phase, 'prete');
  await m.installer();
  assert.deepEqual(fs.readFileSync(w.lances[0][0]), EXE);
});

test('le serveur ne dit plus rien : la connexion est lâchée', async (t) => {
  const w = await monter(t);
  w.repondre = () => true;
  const e = await w.ouvrir({ delais: { silence: 100 } }).chercher();
  assert.equal(e.phase, 'erreur');
});

test('mauvaise empreinte ou mauvaise taille : jeté, jamais prêt', async (t) => {
  const w = await monter(t);
  for (const corps of [Buffer.concat([EXE.subarray(1), Buffer.from('x')]), Buffer.concat([EXE, Buffer.from('en trop')])]) {
    w.corps = corps;
    const m = w.ouvrir();
    const e = await m.chercher();
    assert.equal(e.phase, 'erreur');
    assert.match(e.erreur, /abîmé/);
    assert.deepEqual(w.fichiers(), []);
    await assert.rejects(m.installer(), /Aucune mise à jour/);
  }
  assert.equal(w.lances.length, 0);
});

test('version plus ancienne, pareille ou version.json tordu : rien ne se télécharge', async (t) => {
  const w = await monter(t);
  const bon = w.publie;
  for (const version of ['1.1.9', '1.2.0', '0.9.99']) {
    w.publie = { ...bon, version };
    assert.equal((await w.ouvrir().chercher()).phase, 'a_jour', version);
  }
  for (const faux of ['{ pas du json', '[]', 'null', JSON.stringify('x'), 'x'.repeat(70000), ...[{ version: '1.3' }, { version: '1.3.0-beta' }, { fichier: '../x.exe' }, { fichier: 'x.bat' }, { fichier: 'a/b.exe' },
    { taille: -1 }, { taille: 1e12 }, { taille: '5' }, { sha256: 'abc' }, { sha256: null }].map((x) => JSON.stringify({ ...bon, ...x }))]) {
    w.publie = faux;
    assert.equal((await w.ouvrir().chercher()).phase, 'erreur', faux.slice(0, 80));
  }
  assert.ok(w.recues.every((r) => r.url.endsWith('version.json')));
  assert.ok(comparer('1.10.0', '1.9.3') > 0 && comparer('2.0.0', '1.99.99') > 0 && comparer('1.2.0', '1.2.0') === 0);
  assert.deepEqual(lireInfo({ ...bon, notes: 'texte' }).notes, []);
  assert.deepEqual(lireInfo({ ...bon, notes: [1, ' a ', '', 'x'.repeat(999)] }).notes.map((n) => n.length), [1, 300]);
});

test('GitHub : https seulement, et pas de redirection vers un autre domaine', async (t) => {
  const w = await monter(t);
  const vrai = globalThis.fetch;
  t.after(() => { globalThis.fetch = vrai; });
  const demandes = [];
  let ailleurs = 'https://release-assets.githubusercontent.com/';
  globalThis.fetch = async (u, o) => {
    demandes.push(u.href);
    assert.deepEqual([o.redirect, o.credentials], ['manual', 'omit']);
    if (u.hostname === 'github.com') return new Response(null, { status: 302, headers: { location: `${ailleurs}${u.href.endsWith('.json') ? 'json' : 'exe'}` } });
    return new Response(u.pathname.endsWith('json') ? JSON.stringify(w.publie) : EXE);
  };
  const github = { adresse: null, depot: 'essai/appli' };
  assert.equal((await w.ouvrir(github).chercher()).phase, 'prete');
  assert.deepEqual(demandes, ['https://github.com/essai/appli/releases/latest/download/version.json', 'https://release-assets.githubusercontent.com/json',
    'https://github.com/essai/appli/releases/download/v1.2.1/2KSNO-Installation.exe', 'https://release-assets.githubusercontent.com/exe']);
  fs.rmSync(w.c.maj, { recursive: true });
  for (ailleurs of ['https://ailleurs.test/', 'http://github.com/', 'https://github.com.ailleurs.test/', 'https://githubusercontent.com/', 'https://xgithubusercontent.com/', 'https://a@release-assets.githubusercontent.com/', 'https://github.com:8443/', 'file:///etc/', 'https://github.com/boucle/']) {
    demandes.length = 0;
    const e = await w.ouvrir(github).chercher();
    assert.equal(e.phase, 'erreur', ailleurs);
    assert.ok(demandes.every((u) => u.startsWith('https://github.com/')), ailleurs);
    assert.ok(demandes.length <= 6);
  }
  assert.deepEqual(w.fichiers(), []);
});

test('faux serveur : lui non plus ne renvoie pas ailleurs', async (t) => {
  const w = await monter(t);
  w.repondre = (_q, rep) => { rep.writeHead(302, { location: 'http://127.0.0.1:1/x' }); rep.end(); return true; };
  assert.equal((await w.ouvrir().chercher()).phase, 'erreur');
  assert.ok(w.erreurs.some((e) => e.redirection));
});

test('disque plein : avant de commencer, et en route', async (t) => {
  const w = await monter(t);
  const statfs = t.mock.method(fs, 'statfsSync', () => ({ bavail: 10, bsize: 4096 }));
  let e = await w.ouvrir().chercher();
  assert.equal(e.phase, 'erreur');
  assert.match(e.erreur, /Plus assez de place/);
  assert.ok(w.recues.every((r) => !r.url.includes('.exe')));
  statfs.mock.restore();
  const ouvrir = fs.promises.open;
  const plein = t.mock.method(fs.promises, 'open', async (...a) => {
    const f = await ouvrir(...a);
    f.write = async () => { throw Object.assign(new Error('plein'), { code: 'ENOSPC' }); };
    return f;
  });
  e = await w.ouvrir().chercher();
  assert.match(e.erreur, /Plus assez de place/);
  plein.mock.restore();
  assert.equal((await w.ouvrir().chercher()).phase, 'prete', 'de la place revenue : ça marche');
});

test('dossier absent, ou impossible à créer', async (t) => {
  const w = await monter(t);
  assert.equal(fs.existsSync(w.c.maj), false);
  fs.writeFileSync(w.c.maj, 'un fichier à la place');
  const m = w.ouvrir();
  await m.demarrer(); // l'application s'ouvre quand même
  const e = await m.chercher();
  assert.equal(e.phase, 'erreur');
  assert.match(e.erreur, /rangée/);
  fs.rmSync(w.c.maj);
  assert.equal((await m.chercher()).phase, 'prete');
});

test('un clic pendant une saisie, une sauvegarde ratée, un antivirus : rien ne se ferme', async (t) => {
  const w = await monter(t);
  let casse = null;
  const m = w.ouvrir({
    avantInstaller: () => { if (casse === 'sauvegarde') throw new Error('disque'); },
    lancer: async (...a) => { if (casse === 'lancer') throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); w.lances.push(a); },
  });
  await m.chercher();
  await assert.rejects(m.installer({ saisie: true }), (e) => e instanceof ErreurMetier && /texte que tu écris/.test(e.message));
  casse = 'sauvegarde';
  await assert.rejects(m.installer(), (e) => e instanceof ErreurMetier && /rien n'a été installé/.test(e.message));
  casse = 'lancer';
  await assert.rejects(m.installer(), (e) => e instanceof ErreurMetier && /continue comme avant/.test(e.message));
  assert.deepEqual([w.lances.length, w.quittes, m.etat().phase], [0, 0, 'prete']);
  casse = null;
  await m.installer({ saisie: false });
  assert.deepEqual([w.lances.length, w.quittes], [1, 1]);
});

test('le fichier est changé ou effacé après coup : pas lancé, repris tout seul', async (t) => {
  const w = await monter(t);
  const m = w.ouvrir();
  for (const abimer of [(f) => fs.writeFileSync(f, Buffer.alloc(EXE.length)), (f) => fs.rmSync(f)]) {
    await m.chercher();
    abimer(path.join(w.c.maj, w.fichiers()[0]));
    await assert.rejects(m.installer(), /disparu ou a changé/);
    for (let n = 0; n < 100 && m.etat().phase !== 'prete'; n++) await new Promise((r) => { setTimeout(r, 20); });
    assert.equal(m.etat().phase, 'prete');
  }
  assert.deepEqual([w.lances, w.quittes], [[], 0]);
});

test('réouvertures : prête sans réseau, puis « mis à jour », ménage, et une installation ratée se dit', async (t) => {
  const w = await monter(t);
  let m = w.ouvrir();
  await m.demarrer();
  assert.equal(m.etat().faite, undefined, 'premier lancement : rien à annoncer');
  await m.chercher();
  await m.installer();
  const vues = w.recues.length;
  m = w.ouvrir(); // toujours l'ancienne version : l'installation n'a pas marché
  await m.demarrer();
  assert.equal(m.etat().phase, 'prete');
  assert.match(m.etat().erreur, /pas pu s'installer/);
  assert.equal(w.recues.length, vues);
  m = w.ouvrir({ version: '1.2.1' });
  await m.demarrer();
  assert.deepEqual([m.etat().phase, m.etat().faite], ['a_jour', { version: '1.2.1', notes: ['Plus rapide', 'Moins de bugs'] }]);
  await m.chercher();
  assert.equal(m.etat().faite.version, '1.2.1', 'reste affiché jusqu’à la fermeture');
  assert.deepEqual(w.fichiers(), [], 'l’installateur ne sert plus');
  m = w.ouvrir({ version: '1.2.1' });
  await m.demarrer();
  assert.equal(m.etat().faite, undefined, 'annoncé une seule fois');
});

test('une version plus récente remplace celle qui était prête ; si elle rate, l’ancienne sert encore', async (t) => {
  const w = await monter(t);
  const m = w.ouvrir();
  await m.chercher();
  w.publie = { ...w.publie, version: '1.2.2' };
  w.coupe = 5000;
  assert.deepEqual([(await m.chercher()).phase, m.etat().nouvelle], ['prete', '1.2.1']);
  w.coupe = 0;
  assert.deepEqual([(await m.chercher()).phase, m.etat().nouvelle], ['prete', '1.2.2']);
  assert.equal(w.fichiers().length, 1);
  assert.equal(lireJson(path.join(w.c.maj, 'suivi.json')).prete.version, '1.2.2');
});

test('une version ratée est retirée de GitHub : celle déjà téléchargée est oubliée, même après réouverture', async (t) => {
  const w = await monter(t);
  let m = w.ouvrir();
  assert.equal((await m.chercher()).phase, 'prete');
  w.publie.version = '1.2.0'; // la dernière publiée est de nouveau celle d'avant
  const e = await m.chercher();
  assert.deepEqual([e.phase, e.nouvelle, w.fichiers()], ['a_jour', undefined, []]);
  await assert.rejects(m.installer(), /Aucune mise à jour n'est prête/);
  assert.deepEqual([w.lances, w.quittes], [[], 0]);
  m.fermer();
  m = w.ouvrir();
  await m.demarrer();
  assert.equal(m.etat().phase, 'a_jour');
  // Retirée, puis une version entre les deux : c'est elle qui est proposée.
  w.publie.version = '1.2.9';
  assert.equal((await m.chercher()).nouvelle, '1.2.9');
  w.publie.version = '1.2.5';
  assert.deepEqual([(await m.chercher()).nouvelle, m.etat().phase, w.fichiers().length], ['1.2.5', 'prete', 1]);
});

test('retirée pendant que l\'application était fermée : un clic juste après l\'ouverture ne l\'installe pas', async (t) => {
  const w = await monter(t);
  let m = w.ouvrir();
  await m.chercher();
  m.fermer();
  w.publie.version = '1.2.0';
  m = w.ouvrir();
  await m.demarrer();
  assert.equal(m.etat().phase, 'prete'); // la première recherche n'a pas encore eu lieu
  await assert.rejects(m.installer(), /a été retirée/);
  assert.deepEqual([w.lances, w.quittes], [[], 0]);
  for (let n = 0; n < 100 && m.etat().phase !== 'a_jour'; n++) await new Promise((r) => { setTimeout(r, 20); });
  assert.deepEqual([m.etat().phase, w.fichiers()], ['a_jour', []]);
});

test('pas de dépôt : rien ne part ; sinon, tout seul après un délai puis régulièrement', async (t) => {
  const w = await monter(t);
  const sans = w.ouvrir({ adresse: null, depot: '' });
  await sans.demarrer();
  assert.deepEqual([(await sans.chercher()).phase, w.recues.length], ['debranchee', 0]);
  w.publie = { ...w.publie, version: '1.2.0' };
  const m = w.ouvrir({ delais: { premiere: 20, ensuite: 20 } });
  await m.demarrer();
  assert.equal(w.recues.length, 0);
  for (let n = 0; n < 100 && w.recues.length < 3; n++) await new Promise((r) => { setTimeout(r, 20); });
  assert.ok(w.recues.length >= 3);
  m.fermer();
  await new Promise((r) => { setTimeout(r, 50); });
  const vues = w.recues.length;
  await new Promise((r) => { setTimeout(r, 100); });
  assert.equal(w.recues.length, vues, 'fermée : plus aucune demande');
});
