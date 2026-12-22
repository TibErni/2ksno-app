// Rien de privé dans ce qui serait publié. Les vraies règles ont aussi leurs essais, dans prive/, là où ce dossier existe.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chercher, lirePrive, verifier } from '../scripts/verifier-public.mjs';

const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = spawnSync('git', ['rev-parse', '--git-dir'], { cwd: RACINE }).status === 0;

test('rien de privé ne serait publié', { skip: git ? false : 'pas un dépôt git' }, async () => {
  assert.deepEqual((await verifier()).problemes, []);
});

test('le vérificateur voit un pseudo, un prix, la grille et une phrase recopiée', () => {
  const prive = { noms: /(?<![\p{L}\p{N}_.])(?:ma\.cousine|bidulo)(?![\p{L}\p{N}_])/giu, prix: /(?<![\d.,])(?:61|62)\s?(?:€|euros?\b)/giu, grille: /61\s*[,/]\s*62/g, phrases: new Set(['toujours dire bonjour avant de partir']) };
  assert.equal(chercher('salut @ma.cousine', prive).length, 1);
  assert.equal(chercher('avec BIDÛLO', prive).length, 1);
  assert.deepEqual(chercher("c'est 161 € pour bidulot", prive), []);
  assert.equal(chercher('à 61 € ou [61, 62]', prive).length, 2);
  assert.match(chercher('- Toujours dire « bonjour », avant\n  de partir !', prive).join(), /copie/);
});

test('le vérificateur voit un titre de tâche de deux ou trois mots, recopié en entier', () => {
  const rien = /(?!)/g;
  const prive = { noms: rien, prix: rien, grille: rien, phrases: new Set(), titres: ['bilan du chat', 'arroser fougere'] };
  assert.deepEqual(chercher("s.ajouterTache({ titre: 'Bilan du chat' })", prive), ['tâche ou routine de Sno « bilan du chat »']);
  assert.equal(chercher('- Arroser : fougère', prive).length, 1);
  assert.deepEqual(chercher('le bilan du chaton', prive), []);
});
test('les vrais titres de tâches et de routines sont bien cherchés', { skip: lirePrive() ? false : 'prive/ absent' }, () => {
  const prive = lirePrive();
  assert.ok(prive.titres.length > 5);
  for (const t of prive.titres) assert.ok(chercher(`x ${t}. y`, prive).length, t);
});

// Lancés à part : ce sont des tests, mais jamais publiés.
const prives = fs.existsSync(path.join(RACINE, 'prive')) ? fs.readdirSync(path.join(RACINE, 'prive')).filter((f) => f.endsWith('.test.js')) : [];
test('les vraies règles de Sno', { skip: prives.length ? false : 'prive/ absent' }, () => {
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const r = spawnSync(process.execPath, ['--no-warnings', '--test', ...prives.map((f) => path.join(RACINE, 'prive', f))], { cwd: RACINE, encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stdout.slice(-4000));
});
