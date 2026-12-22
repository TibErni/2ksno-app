'use strict';
// L'outil d'essai lui-même : sous Windows, un fichier encore ouvert ne s'efface pas. On doit le voir aussi sous Linux.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ouvrir, vider, dossierTemp } = require('./essai');

test('un dossier d’essai effacé avant de fermer sa base est signalé', { skip: process.platform === 'linux' ? false : 'vu sous Linux ; ailleurs, l’effacement échoue tout seul' }, (t) => {
  const { dossier, fermer } = dossierTemp(t);
  const dedans = path.join(dossier, 'x');
  const s = ouvrir({ fichier: path.join(dedans, 'x.db') });
  fermer(() => s.fermer());
  assert.throws(() => vider(dedans), /encore ouvert/);
  s.fermer();
  vider(dedans);
  assert.equal(fs.existsSync(dedans), false);
});

test('aucun test n’efface son dossier autrement', () => {
  for (const f of fs.readdirSync(__dirname).filter((n) => /\.test\.m?js$/.test(n) && n !== path.basename(__filename))) {
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, f), 'utf8'), /t\.after\([^\n]*fs\.rmSync/, `${f} : utilise vider() ou dossierTemp()`);
  }
});

test('GitHub : Electron est téléchargé une fois, avant que plusieurs tests le demandent ensemble', () => {
  const travaux = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'publier.yml'), 'utf8').split(/\n {2}(?=\w+:\n)/);
  const avec = travaux.filter((x) => x.includes('run: npm ci'));
  assert.equal(avec.length, 2);
  for (const x of avec) assert.match(x, /run: npm ci\n\s+- run: npx --no install-electron\n/);
  assert.ok(require('electron/package.json').bin['install-electron'], 'la commande existe dans la version utilisée');
});
