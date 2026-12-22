'use strict';
// Les tests livrés marchent depuis app.asar, dans un autre fil, sans rien d'autre que src/ et les dépendances.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { vider } = require('./essai');
const { execFileSync, spawnSync } = require('node:child_process');

const RACINE = path.join(__dirname, '..');
const electron = (() => { try { return require('electron'); } catch { return null; } })();
const outil = path.join(RACINE, 'node_modules', '@electron', 'asar', 'bin', 'asar.mjs');

test('la console tourne depuis app.asar', { skip: !electron || !fs.existsSync(electron) || !fs.existsSync(outil) ? 'electron absent' : false, timeout: 60000 }, (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-asar-'));
  t.after(() => vider(d));
  for (const x of ['core', 'main']) fs.cpSync(path.join(RACINE, 'src', x), path.join(d, 'app', 'src', x), { recursive: true });
  fs.symlinkSync(path.join(RACINE, 'node_modules'), path.join(d, 'node_modules'), 'junction');
  execFileSync(process.execPath, [outil, 'pack', path.join(d, 'app'), path.join(d, 'app.asar')]);
  fs.rmSync(path.join(d, 'app'), { recursive: true });
  const code = `
    const src = ${JSON.stringify(path.join(d, 'app.asar', 'src'))};
    const chemins = require(src + '/main/chemins.js').chemins(${JSON.stringify(path.join(d, 'donnees'))});
    const service = require(src + '/core/service.js').ouvrir({ fichier: chemins.base });
    const c = require(src + '/main/console.js').creerConsole({ chemins, version: '1' });
    c.brancher({ service, pont: () => null });
    c.lancer().then((e) => { service.fermer(); console.log(JSON.stringify({ rates: e.tests.filter((x) => !x.ok), reussis: e.reussis })); process.exit(0); });`;
  const r = spawnSync(electron, ['--no-warnings', '-e', code], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  assert.equal(r.status, 0, r.stderr);
  const { rates, reussis } = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.deepEqual(rates, []);
  assert.ok(reussis > 100);
});
