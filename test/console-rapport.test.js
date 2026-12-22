'use strict';
// La console de contrôle : le rapport reste anonyme même avec des données piégées, les erreurs sont regroupées,
// les tests tournent dans un autre fil. Les pseudos et les messages sont inventés.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ouvrir, ErreurMetier, vider } = require('./essai');
const { chemins: lireChemins } = require('../src/main/chemins');
const { creerConsole } = require('../src/main/console');
const { creerSauvegardes } = require('../src/main/sauvegardes');
const { creerPont } = require('../src/main/pont');

const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const JETON = 'a3f9c27be1d04e6f8b5a7c90d2e4f61738495a6b7c8d9e0f1a2b3c4d5e6f7081';
const PERSONNELS = ['Prenom', 'PC-DE-PRENOM'];
/** Ce qui ne doit sortir ni dans le rapport ni dans console.json, sous aucune forme. */
const PRIVE = ['demo_secret', 'piege.lunaire', 'demo_interdit', 'curieux_77', 'Solange', 'Vaugirard', 'prenom', 'PC-DE', 'rendez-vous chez', 'tonton', 'couplet', 'berlingot',
  'mélodie', 'kilimandjaro', 'saxophone', 'bidouille', 'exemple.test', 'mot-de-passe', '06 12 34', JETON.slice(0, 12), 'Desktop', 'Mes prods'];

async function preparer(t, options = {}) {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-console-'));
  const chemins = lireChemins(dossier);
  const service = ouvrir({ fichier: chemins.base });
  const sauvegardes = creerSauvegardes({ service, chemins, surErreur: () => {} });
  const etats = [];
  const neuve = (plus) => creerConsole({ chemins, version: '1.1.0', personnels: PERSONNELS, surEtat: (e) => etats.push(e), methodes: [], livres: {}, ...options, ...plus });
  const c = neuve();
  t.after(async () => { await c.arreter(); service.fermer(); vider(dossier); });
  return { dossier, chemins, service, sauvegardes, c, etats, neuve, garde: () => fs.readFileSync(chemins.console, 'utf8') };
}
/** Une base pleine de choses à ne pas répéter. */
function remplir(service) {
  service.changerReglages({ comptes_interdits: ['demo_interdit'] });
  service.creerArtiste({ pseudo: 'demo_secret', nom: 'Solange Vaugirard', demande: 'une mélodie au saxophone' });
  service.creerArtiste({ pseudo: 'piege.lunaire' });
  service.enregistrer({
    messages: [{ pseudo: 'demo_secret', auteur: 'lui', texte: 'jpeux pas ce soir jai rendez-vous chez mon tonton pour le couplet', date: '2026-12-20 10:00' }],
    inconnus: ['curieux_77'], taches: [{ titre: 'Rappeler Kilimandjaro au sujet du berlingot' }],
  });
}
const propre = (texte, ou) => {
  for (const x of PRIVE) assert.ok(!texte.toLowerCase().includes(x.toLowerCase()), `${ou} laisse passer « ${x} » :\n${texte}`);
};

test('le rapport et console.json sont anonymes, avec des données piégées', async (t) => {
  const { service, sauvegardes, c, garde } = await preparer(t);
  remplir(service);
  c.brancher({ service, sauvegardes, pont: () => null });
  const erreurs = [
    'artiste @demo_secret introuvable', 'DEMO_SECRET', 'clé dossier_demo_secret_prods', 'piege.lunaire.prods is not iterable', 'demo_interdit', 'curieux_77 a écrit', 'Solange Vaugirard a payé', 'pour vaugirard',
    "ENOENT: no such file or directory, open 'C:\\Users\\Prenom\\Desktop\\Mes prods\\x.wav'",
    'EPERM C:\\Users\\Prenom Nom\\2KSNO-App\\2ksno.db', 'dans "C:\\\\Users\\\\Prenom\\\\Desktop"', 'file:///C:/Users/Prenom/Desktop/a.js', 'C%3A%5CUsers%5CPrenom%5CDesktop', '/home/prenom/Mes prods/x', '\\\\PC-DE-PRENOM\\Desktop\\x', 'utilisateur prenom sur PC-DE-PRENOM',
    'texte : jai rendez-vous chez mon tonton', 'JAI RENDEZ-VOUS CHEZ MON TONTON', 'jai\\nrendez-vous chez\\u00a0mon tonton', 'pour le couplet', 'une melodie au saxophone', 'Rappeler Kilimandjaro',
    `Unexpected token 'b', "bidouille moi une mélodie" is not valid JSON`, 'Unexpected end of "bidouille moi', 'property "versions" of "bidouille moi', 'reçu “bidouille moi', 'reçu `bidouille moi', 'reçu « bidouille » ?', 'reçu `bidouille`', "reçu 'bidouille' ici", 'le @bidouille_78 inconnu',
    `Bearer ${JETON}`, `jeton=${JETON}`, `{"jeton":"${JETON}"}`, 'password: mot-de-passe', 'https://exemple.test/lien?x=demo', 'ecris a prenom@exemple.test', 'appelle le 06 12 34 56 78 ou +33 6 12 34 56 78',
  ];
  for (const m of erreurs) {
    const e = new Error(m);
    e.stack = `Error: ${m}\n    at valider (C:\\Users\\Prenom\\AppData\\Local\\2KSNO\\resources\\app.asar\\src\\core\\service.js:812:9)\n    at C:\\Users\\Prenom\\autre.js:1:1`;
    c.erreur(e);
    c.signaler({ origine: 'interface', message: m, pile: `${m}\n    at montrer (app://2ksno/js/ecrans/fiche.js:10:5)`, ecran: 'demo_secret' });
    c.messageDePage({ message: `Uncaught (in promise) Error: ${m}!`, sourceId: 'app://2ksno/js/app.js', lineNumber: 3 });
    assert.ok(c.etat().incidents.length >= 2, m);
    propre(garde(), `console.json, « ${m} »,`);
    propre(c.rapport().texte, `le rapport, « ${m} »,`);
    if (m !== erreurs.at(-1)) c.effacer();
  }
  // Un texte jamais enregistré, justement parce que l'action a planté : il était dans ce qu'elle avait reçu.
  c.erreur(new TypeError('échec avec bidouille du tonton et nouveau_venu'), { origine: 'action', args: { pseudo: 'nouveau_venu', texte: 'bidouille du tonton' } });
  c.erreur('saxophone', { args: ['saxophone'] });
  c.action({ nom: 'demo_secret 12' });
  const { texte } = c.rapport({ note: "je validais pour @demo_secret (Solange) et j'ai collé « jpeux pas ce soir jai rendez-vous chez mon tonton », fichier C:\\Users\\Prenom\\Desktop\\a.png" });
  propre(texte, 'le rapport');
  propre(garde(), 'console.json');
  assert.doesNotMatch(texte + garde(), /nouveau_venu/);
  assert.ok(texte.length <= 12000, texte.length);
  assert.match(texte, /je validais pour artiste-1 \(artiste-1\) et j'ai collé « \[texte\] », fichier <chemin>/);
  assert.match(texte, /où : src\/core\/service\.js:812/);
  assert.match(texte, /src\/renderer\/js\/ecrans\/fiche\.js:10/);
  assert.match(texte, /Données : 2 artistes, 1 messages/);
});

test("ce qui sert à corriger reste lisible", async (t) => {
  const { service, sauvegardes, c } = await preparer(t);
  remplir(service);
  c.brancher({ service, sauvegardes, pont: () => null });
  const vu = (m) => { const code = c.erreur(m); return c.etat().incidents.find((i) => i.code === code).message; };
  assert.equal(vu(new TypeError("Cannot read properties of undefined (reading 'versions')")), "TypeError : Cannot read properties of undefined (reading 'versions')");
  assert.equal(vu(Object.assign(new Error('UNIQUE constraint failed: artistes.pseudo'), { code: 'ERR_SQLITE_ERROR' })), 'Error : UNIQUE constraint failed: artistes.pseudo (ERR_SQLITE_ERROR)');
  assert.equal(vu('no such column: bidule'), 'no such column: bidule');
  assert.equal(vu("EBUSY: resource busy or locked, open 'C:\\Users\\Prenom\\2KSNO-App\\2ksno.db'"), "EBUSY: resource busy or locked, open '<chemin>/2ksno.db'");
  assert.equal(vu("Failed to execute 'insertBefore' on 'Node'"), "Failed to execute 'insertBefore' on 'Node'");
  assert.equal(vu('Unknown property "versions" in the list'), 'Unknown property "versions" in the list');
  assert.equal(vu('dans "C:\\Users\\Prenom\\Desktop" puis arrêt'), 'dans "<chemin>" puis arrêt');
  assert.equal(vu("L'interface ne répond plus"), "L'interface ne répond plus");
  assert.match(vu('artiste demo_secret et piege.lunaire'), /^artiste artiste-1 et artiste-2$/);
});

test('incidents : regroupés, comptés, gardés, effacés ; un refus normal n\'est pas un bug', async (t) => {
  const { c, etats, neuve, garde } = await preparer(t);
  const panne = () => { throw new TypeError('x is not a function'); };
  for (let i = 0; i < 3; i++) { try { panne(); } catch (e) { c.erreur(e); } }
  c.action({ nom: 'valider', etat: 'refus' });
  c.action({ nom: 'valider', etat: 'refus' });
  c.action({ nom: 'jour' }); // une lecture n'encombre pas
  c.action({ nom: 'trier', etat: 'ok' });
  c.action({ nom: 'exporter', ms: 3200 });
  c.action({ nom: 'choisirDossier', ms: 60000 }); // il attendait Sno
  c.action({ nom: 'enregistrer', etat: 'bug', source: 'claude' });
  const e = c.etat();
  assert.deepEqual(e.incidents.map((i) => [i.origine, i.fois]).sort(), [['lenteur', 1], ['principal', 3]]);
  assert.match(e.incidents.find((i) => i.origine === 'principal').code, /^INC-[0-9A-F]{4}$/);
  assert.equal(e.problemes, 2);
  const { texte } = c.rapport();
  assert.match(texte, /valider ×2 \(refusée\)/);
  assert.match(texte, /Claude : enregistrer \(BUG\)/);
  assert.match(texte, /REFUS NORMAUX\n2 : valider 2/);
  assert.match(texte, /exporter a pris plus de 2 s \(jusqu'à 3\.2 s\)/);
  assert.doesNotMatch(texte, / jour/);
  await pause(300);
  assert.equal(etats.at(-1).incidents.length, 2, 'l\'interface est prévenue');
  c.arreter();
  assert.equal(neuve().etat().incidents.length, 2, 'gardés après une réouverture');
  assert.equal(neuve({ version: '1.2.0' }).etat().incidents.length, 0, 'une nouvelle version repart propre');
  const autre = neuve();
  assert.deepEqual([autre.effacer().incidents, JSON.parse(garde()).incidents], [[], []]);
  await autre.arreter();
});

test('la même erreur vue par la page et par Electron compte une fois', async (t) => {
  const { c } = await preparer(t);
  c.signaler({ origine: 'interface', message: 'TypeError: a is null', pile: 'TypeError: a is null\n    at f (app://2ksno/js/app.js:12:5)', ecran: 'Messages' });
  c.messageDePage({ message: 'Uncaught TypeError: a is null', sourceId: 'app://2ksno/js/app.js', lineNumber: 12 });
  const [i, ...reste] = c.etat().incidents;
  assert.deepEqual([reste.length, i.fois, i.message, i.ou, i.ecran], [0, 1, 'TypeError : a is null', 'src/renderer/js/app.js:12', 'Messages']);
});

test('la page peut envoyer n\'importe quoi, et une boucle d\'erreurs reste bornée', async (t) => {
  const { c, garde } = await preparer(t);
  for (const x of [undefined, {}, { message: { a: 1 }, pile: 4, ecran: [] }, { origine: '__proto__', message: 'x'.repeat(1e6) }]) c.signaler(x);
  const debut = Date.now();
  for (let i = 0; i < 20000; i++) c.signaler({ message: 'encore' });
  assert.ok(Date.now() - debut < 2000, `${Date.now() - debut} ms`);
  for (let i = 0; i < 300; i++) { c.signaler({ message: `erreur ${'abcdefghij'[i % 10]}${'klmnopqrst'[Math.floor(i / 10) % 10]}${'uvwxyzabcd'[Math.floor(i / 100)]} ${'mot '.repeat(60)}` }); c.action({ nom: `action_${'abcde'[i % 5]}` }); }
  assert.equal(c.etat().incidents.length, 50);
  assert.ok(c.rapport({ note: 'z '.repeat(5000) }).texte.length <= 12000);
  await pause(1100);
  assert.ok(garde().length < 60000);
});

test('console.json abîmé : on repart de zéro sans planter', async (t) => {
  const { chemins, neuve } = await preparer(t);
  for (const x of ['pas du json', '[]', '{"version":"1.1.0","tests":5,"incidents":[null,{"code":3}],"actions":"x","refus":[1]}', 'null']) {
    fs.writeFileSync(chemins.console, x);
    const c = neuve();
    assert.deepEqual([c.etat().tests, c.etat().incidents, c.etat().problemes], [[], [], 0], x);
    assert.match(c.rapport().texte, /Aucun problème trouvé/);
    await c.arreter();
  }
});

test('lancer : dans un autre fil, sans figer, avec tests, contrôles et système', async (t) => {
  const { c, service, sauvegardes, dossier, etats, garde } = await preparer(t);
  remplir(service);
  sauvegardes.manuelle();
  const pont = await creerPont({ service, dossier });
  t.after(() => pont.fermer());
  c.brancher({ service, sauvegardes, pont: () => pont });
  let pire = 0;
  let avant = performance.now();
  const battement = setInterval(() => { const m = performance.now(); pire = Math.max(pire, m - avant); avant = m; }, 5);
  const [e, meme] = await Promise.all([c.lancer(), c.lancer()]);
  clearInterval(battement);
  assert.equal(etats[0].en_cours, true);
  assert.deepEqual(e, meme);
  assert.deepEqual([e.en_cours, e.rates, e.version], [false, 0, '1.1.0'], JSON.stringify(e.tests.filter((x) => !x.ok)));
  assert.ok(e.reussis > 100);
  assert.match(e.derniere, /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
  assert.deepEqual(e.controles.filter((x) => !x.ok), []);
  assert.ok(['DON-01', 'DON-15', 'SYS-01', 'SYS-04'].every((x) => e.controles.some((y) => y.code === x)));
  assert.match(e.controles.find((x) => x.code === 'SYS-04').detail, /401/);
  assert.ok(pire < 150, `le fil principal a attendu ${Math.round(pire)} ms`);
  assert.equal(service.artistes().length, 2, 'les vraies données n\'ont pas bougé');
  propre(garde(), 'console.json');
});

test('contrôle léger après les écritures : un problème apparaît puis disparaît', async (t) => {
  const { c, service, sauvegardes, etats } = await preparer(t, { delais: { calme: 50, entre: 100 } });
  c.brancher({ service, sauvegardes, pont: () => null });
  service.creerArtiste({ pseudo: 'demo_secret' });
  const { id } = service.enregistrerProd({ pseudo: 'demo_secret', nom: 'Orbite', payee: true });
  const attendre = async (fn) => { for (let i = 0; i < 100; i++) { if (fn()) return; await pause(50); } assert.fail('trop long'); };
  const rate = () => c.etat().controles.filter((x) => !x.ok).map((x) => x.detail).join();
  await attendre(() => rate() === 'artiste-1, prod 1');
  assert.equal(c.etat().problemes, 1);
  service.enregistrerProd({ id, prix: 60 });
  await attendre(() => c.etat().controles.length && rate() === '');
  await pause(250);
  assert.equal(etats.at(-1).problemes, 0);
});

test('une fois par jour, et après une mise à jour', async (t) => {
  const { service, sauvegardes, neuve } = await preparer(t);
  const jours = async (version, heure, attendu) => {
    const c = neuve({ version, maintenant: () => heure, delais: { ouverture: 10 } });
    const avant = c.etat().derniere;
    c.brancher({ service, sauvegardes, pont: () => null });
    await pause(80);
    const { en_cours: enCours } = c.etat();
    assert.equal(enCours, attendu, `${version} ${heure}`);
    if (enCours) assert.notEqual((await c.lancer()).derniere, avant);
    await c.arreter();
  };
  await jours('1.1.0', '2026-12-21 10:00', true);
  await jours('1.1.0', '2026-12-21 22:00', false);
  await jours('1.1.0', '2026-12-22 09:00', true);
  await jours('1.1.1', '2026-12-22 10:00', true);
});

test('arrêter pendant les tests : la base est libre tout de suite', async (t) => {
  const { c, service, sauvegardes, chemins } = await preparer(t);
  c.brancher({ service, sauvegardes, pont: () => null });
  const fini = c.lancer();
  await pause(60);
  await c.arreter();
  await fini;
  assert.equal(c.etat().en_cours, false);
  service.fermer();
  assert.deepEqual(fs.readdirSync(path.dirname(chemins.base)).filter((n) => /-wal|-shm/.test(n)), []);
});

test('une vraie panne d\'une action donne un incident, un refus non', async (t) => {
  const { c, service, dossier } = await preparer(t);
  const lignes = [];
  const pont = await creerPont({
    service: { ...service, voir: () => { throw new TypeError('demo cassée'); }, enregistrer: () => { throw new ErreurMetier('non'); } }, dossier,
    surErreur: (e, d) => c.erreur(e, { origine: 'claude', args: d?.args }), surDemande: (d) => { lignes.push(`${d.outil} ${d.etat}`); c.action({ nom: d.outil, etat: d.etat, ms: d.ms, source: 'claude' }); },
  });
  t.after(() => pont.fermer());
  const { port, jeton } = JSON.parse(fs.readFileSync(path.join(dossier, 'pont.json'), 'utf8'));
  for (const outil of ['voir', 'enregistrer']) await fetch(`http://127.0.0.1:${port}/rpc`, { method: 'POST', headers: { Authorization: `Bearer ${jeton}` }, body: JSON.stringify({ outil }) });
  assert.deepEqual(lignes, ['voir bug', 'enregistrer refus']);
  assert.deepEqual(c.etat().incidents.map((i) => [i.origine, i.message]), [['claude', 'TypeError : demo cassée']]);
});
