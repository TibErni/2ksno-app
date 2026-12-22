// Dans la vraie application : la mise à jour avec un faux serveur et un faux installateur, et le lancement --verifier.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { vider } = require('./essai.js');
const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
function trouver(nom) {
  for (const d of [nom, path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', nom)]) {
    try { return require(d); } catch { /* pas là */ }
  }
  return null;
}
const playwright = trouver('playwright');
const pasDEcran = !process.env.DISPLAY && process.platform === 'linux' ? 'pas d\'écran (xvfb-run)' : false;
const pasDeMcp = !fs.existsSync(path.join(RACINE, 'mcp', 'dist', 'index.js')) || !fs.existsSync(path.join(RACINE, 'dist', '2KSNO-Claude.mcpb')) ? 'lancer npm run mcp' : false;
// Le faux installateur est un script : pas sous Windows (scripts/essayer-installateur.mjs y essaie le vrai).
const skip = !playwright ? 'playwright absent' : pasDEcran || (process.platform === 'win32' ? 'faux installateur : pas sous Windows' : false);

test('mise à jour : cherchée, téléchargée, refusée pendant une saisie, installée au clic', { skip, timeout: 60000 }, async (t) => {
  const racine = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-maj-e2e-'));
  const donnees = path.join(racine, 'donnees');
  const trace = path.join(racine, 'trace.txt');
  const exe = Buffer.from(`#!/bin/sh\necho "$@" > "${trace}"\n`);
  const info = { version: '99.0.0', fichier: '2KSNO-Installation.exe', taille: exe.length, sha256: crypto.createHash('sha256').update(exe).digest('hex'), notes: ['Un essai'] };
  const serveur = http.createServer((q, r) => r.end(q.url.endsWith('version.json') ? JSON.stringify(info) : exe));
  await new Promise((r) => { serveur.listen(0, '127.0.0.1', r); });
  let appli = null;
  t.after(async () => { await appli?.close().catch(() => {}); serveur.close(); vider(racine); });

  appli = await playwright._electron.launch({
    executablePath: require('electron'), args: [RACINE, '--no-sandbox'],
    env: { ...process.env, DEUXKSNO_DONNEES: donnees, DEUXKSNO_MAJ: `http://127.0.0.1:${serveur.address().port}/`, DEUXKSNO_REGLES: path.join(RACINE, 'src', 'core', 'regles-essai.json') },
  });
  const page = await appli.firstWindow();
  await page.waitForFunction(() => window.api?.maj);
  await page.evaluate(() => window.api.appel('creerArtiste', { pseudo: 'demo_un' }));
  assert.equal((await page.evaluate(() => window.api.maj.etat())).phase, 'a_jour');
  const e = await page.evaluate(() => window.api.maj.chercher());
  assert.deepEqual([e.phase, e.nouvelle, e.notes], ['prete', '99.0.0', ['Un essai']]);
  assert.match(await page.evaluate(() => window.api.maj.installer({ saisie: true }).catch((x) => x.message)), /^Finis d’abord le texte que tu écris/);
  assert.equal(fs.existsSync(trace), false);
  const processus = appli.process();
  const fini = new Promise((r) => { processus.once('exit', r); });
  await page.evaluate(() => window.api.maj.installer({ saisie: false })).catch(() => {});
  await fini;
  appli = null;
  assert.equal(fs.readFileSync(trace, 'utf8'), '/S /RELANCE\n');
  assert.ok(fs.readdirSync(path.join(donnees, 'sauvegardes')).length >= 1);
  assert.equal(fs.existsSync(path.join(donnees, 'pont.json')), false, 'fermée proprement');
  assert.equal(fs.existsSync(path.join(donnees, 'erreurs.txt')), false);
});

test('--verifier : dossier temporaire, tests livrés, résultat écrit, code de sortie', { skip: pasDEcran || pasDeMcp, timeout: 180000 }, async (t) => {
  const racine = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-verifier-e2e-'));
  t.after(() => vider(racine));
  const sortie = path.join(racine, 'resultat.json');
  const donnees = path.join(racine, 'vraies');
  const p = spawn(require('electron'), [RACINE, '--no-sandbox', `--verifier=${sortie}`], { env: { ...process.env, DEUXKSNO_DONNEES: donnees, TMPDIR: racine, TEMP: racine, TMP: racine }, stdio: 'ignore' });
  const code = await new Promise((r) => { p.once('exit', r); });
  const r = JSON.parse(fs.readFileSync(sortie, 'utf8'));
  assert.deepEqual([code, r.ok, r.page, r.rates, r.incidents], [0, true, true, [], []], JSON.stringify(r).slice(0, 3000));
  assert.ok(r.tests > 100);
  assert.equal(fs.existsSync(donnees), false, 'les vraies données ne sont pas touchées');
});
