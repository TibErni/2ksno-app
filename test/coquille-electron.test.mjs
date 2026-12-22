// L'application entière, sous Linux :  xvfb-run -a node --test test/coquille-electron.test.mjs
// Sauté s'il n'y a pas d'écran, pas de playwright ou pas de mcp/dist/index.js (npm run mcp).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const require = createRequire(import.meta.url);
const { vider } = require('./essai.js');
const { maintenant } = require('../src/core/dates');
const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT_MCP = path.join(RACINE, 'mcp', 'dist', 'index.js');
function trouverPlaywright() {
  for (const d of ['playwright', path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'playwright')]) {
    try { return require(d); } catch { /* pas là */ }
  }
  return null;
}
const playwright = trouverPlaywright();
const skip = !playwright ? 'playwright absent' : !process.env.DISPLAY && process.platform === 'linux' ? 'pas d\'écran (xvfb-run)' : !fs.existsSync(SCRIPT_MCP) ? 'lancer npm run mcp' : false;

const attendre = async (condition, quoi, ms = 8000) => {
  for (const fin = Date.now() + ms; Date.now() < fin;) {
    if (await condition()) return;
    await new Promise((r) => { setTimeout(r, 50); });
  }
  assert.fail(`trop long : ${quoi}`);
};

test('l\'application, le pont et le vrai client MCP', { skip, timeout: 90000 }, async (t) => {
  const racine = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-e2e-'));
  const donnees = path.join(racine, 'donnees');
  const pages = path.join(racine, 'page');
  fs.mkdirSync(pages);
  fs.writeFileSync(path.join(racine, 'secret.html'), 'secret');
  fs.writeFileSync(path.join(pages, 'index.html'), '<!doctype html><title>essai</title><script>window.enLigne = true</script><script type="module" src="./app.js"></script><a id="lien" href="https://exemple.test/">x</a><input id="champ">');
  fs.writeFileSync(path.join(pages, 'app.js'), 'window.vus = []; window.api.surChangement((x) => window.vus.push(x.raison)); window.pret = true;');
  const env = { ...process.env, DEUXKSNO_DONNEES: donnees, DEUXKSNO_INTERFACE: pages, DEUXKSNO_REGLES: path.join(RACINE, 'src', 'core', 'regles-essai.json') };
  const electron = require('electron');
  const args = [RACINE, '--no-sandbox'];
  const reseau = []; // un journal du réseau par lancement
  let appli = null;
  const client = new Client({ name: 'essai', version: '1' });
  t.after(async () => {
    await client.close().catch(() => {});
    await appli?.close().catch(() => {});
    vider(racine);
  });

  async function lancer() {
    reseau.push(path.join(racine, `reseau-${reseau.length}.json`));
    appli = await playwright._electron.launch({ executablePath: electron, args: [...args, `--log-net-log=${reseau.at(-1)}`], env });
    const page = await appli.firstWindow();
    await page.waitForFunction(() => window.pret);
    await appli.evaluate(({ dialog, shell }) => {
      globalThis.dialogues = [];
      globalThis.ouverts = [];
      shell.openPath = async (chemin) => { globalThis.ouverts.push(chemin); return ''; };
      dialog.showMessageBox = async (...a) => { globalThis.dialogues.push(a.at(-1).message); return { response: 0 }; };
    });
    return page;
  }
  /** Relance l'exécutable pendant que l'application tourne. */
  const deuxiemeInstance = (...plus) => execFileSync(electron, [...args, ...plus], { env, stdio: 'ignore', timeout: 15000 });
  const quitter = async () => {
    const processus = appli.process();
    const fini = new Promise((r) => { processus.once('exit', r); });
    await appli.evaluate(({ app }) => { setTimeout(() => app.quit(), 20); });
    await fini;
  };
  const outil = async (name, a = {}) => {
    const r = await client.callTool({ name, arguments: a });
    return { texte: r.content[0].text, erreur: Boolean(r.isError) };
  };
  const visible = () => appli.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible());

  // Claude démarre avant l'application, comme dans la vraie vie, avec Electron en guise de Node (Claude Code).
  await client.connect(new StdioClientTransport({ command: electron, args: [SCRIPT_MCP], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', DEUXKSNO_DONNEES: donnees } }));
  assert.equal((await client.listTools()).tools.length, 5);
  assert.match(client.getInstructions(), /ok de Sno/);
  const fermee = await outil('voir', { quoi: 'jour' });
  assert.ok(fermee.erreur && /fermée/.test(fermee.texte), fermee.texte);

  let page = await lancer();
  await t.test('page enfermée', async () => {
    assert.equal(page.url(), 'app://2ksno/index.html');
    assert.deepEqual(await page.evaluate(() => [typeof require, typeof process, window.enLigne]), ['undefined', 'undefined', undefined], 'ni Node, ni script en ligne');
    assert.equal(await page.evaluate(() => window.open('https://exemple.test/')), null);
    const essais = await page.evaluate(() => Promise.all(['https://exemple.test/', 'http://127.0.0.1:1/', 'file:///etc/hostname', '../secret.html', '%2e%2e/secret.html', '%2e%2e%2fsecret.html', 'app://autre/index.html']
      .map((u) => fetch(u).then((r) => r.status, () => 'refusé'))));
    assert.ok(essais.every((x) => x === 'refusé' || x === 404), essais.join());
    assert.equal(await page.evaluate(() => Notification.requestPermission()), 'denied');
  });

  await t.test('window.api', async () => {
    const appel = (nom, a) => page.evaluate(([n, x]) => window.api.appel(n, x).then((v) => ({ v }), (e) => ({ e: e.message })), [nom, a]);
    assert.equal((await appel('jour')).v.a_trier, 0);
    assert.equal((await appel('creerArtiste', { pseudo: 'demo_un', etape: 'Écoute OK' })).v.pseudo, 'demo_un');
    assert.equal((await appel('creerArtiste', { pseudo: 'pas valide !' })).e, '« pas valide ! » n’est pas un pseudo Instagram valide (lettres, chiffres, point et _).');
    for (const interdit of ['enregistrer', 'fermer', 'sauvegarder', 'importerDonnees', 'constructor']) assert.match((await appel(interdit)).e, /Action inconnue/, interdit);
    assert.equal(await page.evaluate(() => window.api.version()), require('../package.json').version);
    const infos = await page.evaluate(() => window.api.infosClaude());
    assert.equal(infos.pont, true);
    assert.match(infos.commandeClaudeCode, /^claude mcp add 2ksno .*'--' '/);
    const s = await page.evaluate(async () => { await window.api.sauvegarderMaintenant(); return window.api.sauvegardes(); });
    assert.equal(s.liste.length, 1);
    assert.deepEqual(s.copie, { dossier: null, derniere: null, etat: null, message: null });
    assert.match(await page.evaluate(() => window.api.ouvrirLien('http://exemple.test').catch((e) => e.message)), /https/);
    assert.match(await page.evaluate(() => window.api.ouvrirDossier({ quoi: 'artiste', pseudo: '..' }).catch((e) => e.message)), /Quel artiste/);
    await page.evaluate(() => window.api.ouvrirDossier({ quoi: 'artiste', pseudo: 'aux.beatz' }));
    assert.deepEqual(await appli.evaluate(() => globalThis.ouverts.map((x) => x.split(/[\\/]/).at(-1))), ['~aux.beatz~'], 'nom interdit sous Windows');
    await page.evaluate(() => window.api.copier('yoo é ⌨️'));
    assert.equal(await appli.evaluate(({ clipboard }) => clipboard.readText()), 'yoo é ⌨️');
    await page.focus('#champ');
    await page.keyboard.press('Control+V');
    assert.equal(await page.inputValue('#champ'), 'yoo é ⌨️', 'coller marche');
    // En dernier : Playwright attend ensuite une navigation qui n'arrivera jamais.
    await page.evaluate(() => { document.querySelector('#lien').click(); location.href = 'https://exemple.test/'; });
    await new Promise((r) => { setTimeout(r, 200); });
    assert.equal(await page.evaluate(() => location.href), 'app://2ksno/index.html', 'on ne quitte pas la page');
  });

  await t.test('Claude écrit, l\'interface est prévenue', async () => {
    await page.evaluate(() => { window.vus.length = 0; });
    const lot = await outil('enregistrer', {
      messages: [{ pseudo: 'demo_un', auteur: 'lui', texte: 'c\'est combien ?', colle: true }],
      propositions: [{
        pseudo: 'demo_un', preferee: 'A', raison: 'il demande le prix',
        versions: { A: { vise: 'prix', texte: 'la prod c\'est 60 € en wav ⌨️' }, B: { vise: 'échange', texte: 'tu bosses sur quoi ?' }, C: { vise: 'suite', texte: 'jte prépare la suite' } },
      }],
    });
    assert.ok(!lot.erreur, lot.texte);
    await page.waitForFunction(() => window.vus.includes('donnees'));
    const ligne = await page.evaluate(async () => (await window.api.appel('jour')).lignes[0]);
    assert.equal(ligne.proposition.versions.A.texte, 'la prod c\'est 60 € en wav ⌨️');
    const refus = await outil('enregistrer', { propositions: [{ pseudo: 'demo_un', preferee: 'A', raison: 'r', versions: { A: { vise: 'x', texte: 'dis-moi' }, B: { vise: 'x', texte: 'b' }, C: { vise: 'x', texte: 'c' } } }] });
    assert.ok(refus.erreur && /version|A :/.test(refus.texte), refus.texte);
    assert.match((await outil('valider', { pseudo: 'demo_un', version: 'A' })).texte, /---\nla prod c'est 60 € en wav ⌨️\n---/);
    const sansDate = await outil('envoye', { pseudo: 'demo_un' });
    assert.ok(sansDate.erreur && /lues sur la bulle/.test(sansDate.texte), sansDate.texte);
    const envoi = await outil('envoye', { pseudo: 'demo_un', date: maintenant() });
    assert.ok(!envoi.erreur && /^Envoi à @demo_un noté/.test(envoi.texte), envoi.texte);
    assert.match((await page.evaluate(() => window.api.infosClaude())).dernier_appel, /^\d{4}-/);
    assert.match((await outil('bidule')).texte, /Outil inconnu/);
  });

  await t.test('console de contrôle : tests, erreurs de la page et rapport', async () => {
    await page.evaluate(() => { window.etats = []; window.arreterEtats = window.api.console.surEtat((e) => window.etats.push(e)); return window.api.console.effacer(); });
    const e = await page.evaluate(() => window.api.console.lancer());
    assert.deepEqual(e.tests.filter((x) => !x.ok), []);
    assert.ok(e.tests.some((x) => x.code === 'CLA-12'), 'l\'extension livrée est essayée');
    assert.deepEqual(e.controles.filter((x) => !x.ok && x.code !== 'SYS-05'), []);
    assert.deepEqual(Object.keys(e).sort(), ['controles', 'derniere', 'en_cours', 'incidents', 'problemes', 'rates', 'reussis', 'tests', 'version']);
    assert.equal((await page.evaluate(() => window.api.appel('artistes'))).length, 1, 'les vraies données n\'ont pas bougé');

    // Une erreur que l'interface ne signale pas, une qu'elle signale, un refus normal, et une vraie panne d'une action.
    await page.evaluate(() => { setTimeout(() => { throw new TypeError('page cassée'); }, 0); Promise.reject(new Error('promesse perdue')); });
    await page.evaluate(() => window.api.console.signaler({ origine: 'interface', message: 'TypeError: lune pour @demo_un', pile: 'x\n    at f (app://2ksno/js/app.js:12:5)', ecran: 'Messages' }));
    await page.evaluate(() => { window.api.appel('valider', { pseudo: 'demo_un' }); }); // refus même pas rattrapé
    await page.evaluate(() => { // comme l'interface : dans la console et signalée
      const e = new RangeError('trop loin');
      console.error(e);
      window.api.console.signaler({ origine: 'promesse', message: e.message, pile: e.stack, ecran: 'To-do' });
    });
    const incidents = async () => (await page.evaluate(() => window.api.console.etat())).incidents;
    await attendre(async () => (await incidents()).length === 4, 'quatre incidents');
    assert.deepEqual((await incidents()).map((i) => i.message).sort(), ['Error : promesse perdue', 'RangeError : trop loin', 'TypeError : lune pour artiste-1', 'TypeError : page cassée']);
    assert.deepEqual([...new Set((await incidents()).map((i) => i.fois))], [1]);
    const { texte } = await page.evaluate(() => window.api.console.rapport({ note: 'rien ne bouge' }));
    assert.match(texte, /CE QUE JE FAISAIS\nrien ne bouge/);
    assert.match(texte, /valider \(refusée\)/);
    assert.match(texte, /Claude : envoye/);
    assert.match(texte, /écran \d+×\d+/);
    assert.doesNotMatch(texte + fs.readFileSync(path.join(donnees, 'console.json'), 'utf8'), /demo_un|60 € en wav|2ksno-e2e/);
    await attendre(() => page.evaluate(() => window.etats.some((x) => x.en_cours) && window.etats.at(-1).incidents.length === 4), 'interface prévenue');
    assert.deepEqual((await page.evaluate(() => { window.arreterEtats(); return window.api.console.effacer(); })).incidents, []);
  });

  await t.test('fermer la fenêtre : 2KSNO reste, expliqué une fois ; un 2e lancement la remet devant', async () => {
    const fermer = () => appli.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await attendre(visible, 'fenêtre visible');
    await fermer();
    await attendre(async () => !(await visible()), 'fenêtre cachée');
    assert.match((await outil('todo')).texte, /^To-do/);
    deuxiemeInstance();
    await attendre(visible, 'fenêtre revenue');
    await fermer();
    await attendre(async () => !(await visible()), 'fenêtre cachée à nouveau');
    assert.deepEqual(await appli.evaluate(() => globalThis.dialogues), ['2KSNO reste ouvert en arrière-plan']);
    deuxiemeInstance();
    await attendre(visible, 'fenêtre revenue');
  });

  await t.test('minuit : nouveau jour signalé et sauvegarde faite', async () => {
    const avant = fs.readdirSync(path.join(donnees, 'sauvegardes')).length;
    await appli.evaluate(({ powerMonitor }) => {
      const Vraie = Date;
      const demain = Vraie.now() + 86400000;
      globalThis.Date = class extends Vraie { constructor(...a) { super(...(a.length ? a : [demain])); } };
      powerMonitor.emit('resume'); // même vérification que toutes les 15 secondes
      globalThis.Date = Vraie;
    });
    await page.waitForFunction(() => window.vus.includes('minuit'));
    assert.equal(fs.readdirSync(path.join(donnees, 'sauvegardes')).length, avant + 1);
  });

  await t.test('fermer et rouvrir l\'application : le même client MCP repart, la place de la fenêtre aussi', async () => {
    await appli.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 30, y: 40, width: 900, height: 600 }));
    await page.evaluate(() => window.api.appel('changerReglages', { theme: { nom: 'jour' } }));
    await quitter();
    assert.equal(fs.existsSync(path.join(donnees, 'pont.json')), false);
    const f = await outil('voir', { quoi: 'artiste', pseudo: 'demo_un' });
    assert.ok(f.erreur && /fermée/.test(f.texte));
    page = await lancer();
    assert.match((await outil('voir', { quoi: 'artiste', pseudo: 'demo_un' })).texte, /2ksno «la prod c'est 60 € en wav ⌨️»/);
    const b = await appli.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
    assert.deepEqual([b.width, b.height], [900, 600]);
    // Thème clair : la fenêtre s'ouvre blanche, sans éclair noir
    assert.match(await appli.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBackgroundColor()), /ffffff$/i);
  });

  await t.test('remettre une sauvegarde : non, puis oui ; l\'état actuel est gardé et 2KSNO se relance', async () => {
    const remettre = (x) => page.evaluate((y) => window.api.remettreSauvegarde(y).then((v) => ({ v }), (e) => ({ e: e.message })), x);
    assert.match((await remettre({ nom: '../2ksno.db' })).e, /n’est plus là/);
    const nom = await page.evaluate(async () => (await window.api.sauvegarderMaintenant()).nom);
    await page.evaluate(() => window.api.appel('creerArtiste', { pseudo: 'demo_en_trop' }));
    let sortie = '';
    appli.process().stdout.on('data', (x) => { sortie += x; });
    await appli.evaluate(({ app, dialog }) => {
      app.relaunch = (o) => console.log(`relance ${o.args.length}`); // Playwright ne suivrait pas la nouvelle application
      dialog.showMessageBox = async () => ({ response: 1 });
      dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
    });
    assert.deepEqual(await remettre({ nom }), { v: null });
    assert.deepEqual(await remettre({ choisir: true }), { v: null });
    assert.equal((await page.evaluate(() => window.api.appel('artistes'))).length, 2, 'rien n\'a changé');
    await appli.evaluate(({ dialog }, fichier) => {
      dialog.showMessageBox = async () => ({ response: 0 });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fichier] });
    }, path.join(donnees, 'sauvegardes', nom));
    const processus = appli.process();
    const fini = new Promise((r) => { processus.once('exit', r); });
    const { v } = await remettre({ choisir: true });
    assert.equal(v.nom, nom);
    await fini;
    assert.match(sortie, /relance [1-9]/);
    assert.ok(!fs.readdirSync(donnees).some((n) => /-wal$|-shm$|restauration|mis-de-cote/.test(n)), fs.readdirSync(donnees).join());
    page = await lancer();
    assert.deepEqual((await page.evaluate(() => window.api.appel('artistes'))).map((a) => a.pseudo), ['demo_un']);
    const { liste } = await page.evaluate(() => window.api.sauvegardes());
    assert.ok(liste.some((x) => x.nom === v.avant && x.avant_remise && !x.avant_import));
  });

  await t.test('coupure brutale : pont.json périmé, puis réouverture', async () => {
    const processus = appli.process();
    const fini = new Promise((r) => { processus.once('exit', r); });
    process.kill(await appli.evaluate(() => process.pid), 'SIGKILL'); // sous Windows, `processus` est le cmd.exe qui l'a lancée
    await fini;
    assert.equal(fs.existsSync(path.join(donnees, 'pont.json')), true);
    assert.match((await outil('todo')).texte, /fermée/);
    page = await lancer();
    assert.match((await outil('todo')).texte, /^To-do/);
  });

  await t.test('--quitter (installateur) ferme l\'application ouverte', async () => {
    const processus = appli.process();
    const fini = new Promise((r) => { processus.once('exit', r); });
    deuxiemeInstance('--quitter');
    await fini;
    assert.equal(fs.existsSync(path.join(donnees, 'pont.json')), false);
    deuxiemeInstance('--quitter'); // rien d'ouvert : sort tout de suite
    appli = null;
    const dehors = reseau.flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/https?:\/\/([\w.-]+)/g)]).map((m) => m[1]).filter((h) => !['exemple.test', '127.0.0.1'].includes(h));
    assert.deepEqual([...new Set(dehors)], [], 'aucune requête vers l\'extérieur, dictionnaire compris');
    assert.equal(fs.existsSync(path.join(donnees, 'erreurs.txt')) ? fs.readFileSync(path.join(donnees, 'erreurs.txt'), 'utf8') : '', '');
  });
});
