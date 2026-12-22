import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { lireLien, commandeClaudeCode, placeFenetre } = require('../src/main/liens.js');

test('liens : https seulement, profil Instagram sans question', () => {
  assert.equal(lireLien('https://www.instagram.com/demo.un/').connu, true);
  for (const x of ['https://www.instagram.com/direct/t/1/', 'https://www.instagram.com/accounts?x=1', 'https://www.instagram.com.exemple.test/demo', 'https://untitled.stream/x', 'https://www.instagram.com:8443/demo']) {
    assert.equal(lireLien(x).connu, false, x);
  }
  assert.equal(lireLien('https://exаmple.com/').domaine.startsWith('xn--'), true, 'les fausses lettres se voient');
  for (const x of ['http://exemple.test', 'file:///c:/x', 'javascript:alert(1)', 'ms-settings:', 'https://instagram.com@exemple.test/', 'bonjour', '', undefined]) {
    assert.throws(() => lireLien(x), (e) => e.name === 'ErreurMetier', String(x));
  }
});

test('commande Claude Code : guillemets justes pour PowerShell', () => {
  assert.equal(
    commandeClaudeCode({ exe: 'C:\\Users\\L\'Ami $x\\2KSNO.exe', script: 'C:\\a b\\index.js' }),
    "claude mcp add 2ksno --scope user --env 'ELECTRON_RUN_AS_NODE=1' '--' 'C:\\Users\\L''Ami $x\\2KSNO.exe' 'C:\\a b\\index.js'",
  );
  assert.match(commandeClaudeCode({ exe: 'e', script: 's', donnees: 'D:\\d’x' }), /'DEUXKSNO_DONNEES=D:\\d’’x' '--'/);
});

test('fenêtre : place gardée, sauf si l\'écran n\'est plus là', () => {
  const ecran = [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }];
  const place = { x: 100, y: 50, width: 1000, height: 700 };
  assert.deepEqual(placeFenetre(place, ecran), place);
  assert.deepEqual(placeFenetre({ ...place, x: 2500 }, ecran), { width: 1240, height: 820 });
  assert.deepEqual(placeFenetre({ ...place, y: 5000 }, ecran), { width: 1240, height: 820 });
  assert.deepEqual(placeFenetre(null, ecran), { width: 1240, height: 820 });
  assert.deepEqual(placeFenetre({ x: 'a' }, ecran), { width: 1240, height: 820 });
});
