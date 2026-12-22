// makensis accepte le script, et l'installateur ne vide que son propre dossier. Essayé avec un faux dossier d'application.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { vider } = createRequire(import.meta.url)('./essai.js');
const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(RACINE, 'build', 'installateur.nsi');
const skip = spawnSync('makensis', ['-VERSION']).status === 0 ? false : 'makensis absent';

test('l\'installateur se fabrique sans avertissement, avec tous les fichiers', { skip }, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-nsis-'));
  t.after(() => vider(tmp));
  const source = path.join(tmp, 'un dossié');
  const fichiers = ['2KSNO.exe', 'locales/fr.pak', 'resources/app.asar', 'resources/mcp/index.js'];
  for (const f of fichiers) {
    fs.mkdirSync(path.dirname(path.join(source, f)), { recursive: true });
    fs.writeFileSync(path.join(source, f), f);
  }
  const sortie = path.join(tmp, 'essai.exe');
  const r = spawnSync('makensis', [
    '-V4', '-WX', '-INPUTCHARSET', 'UTF8', '-XSetCompress off', '-DVERSION=1.2.3', `-DSOURCE=${path.join(source, '*')}`,
    `-DICONE=${path.join(RACINE, 'build', 'icone.ico')}`, `-DSORTIE=${sortie}`, SCRIPT,
  ], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C.UTF-8' } });
  assert.equal(r.status, 0, r.stdout.slice(-2000) + r.stderr);
  assert.ok(fs.statSync(sortie).size > 100000);
  for (const f of fichiers) assert.ok(r.stdout.includes(`File: "${path.basename(f)}"`), f);
});

test('il ne vide que son dossier, jamais les données', () => {
  const code = fs.readFileSync(SCRIPT, 'utf8').split('\n').filter((l) => !l.trim().startsWith(';'));
  const effacements = code.filter((l) => /^\s*(RMDir|Delete)\s/.test(l)).map((l) => l.trim());
  assert.deepEqual([...new Set(effacements)].sort(), ['Delete "$DESKTOP\\${NOM}.lnk"', 'Delete "$SMPROGRAMS\\${NOM}.lnk"', 'RMDir /r "$INSTDIR"', 'RMDir /r "${ANCIENNE}"']);
  assert.ok(code.includes('!define DOSSIER "$LOCALAPPDATA\\Programs\\2KSNO"'));
  assert.equal(code.filter((l) => l.includes('StrCpy $INSTDIR "${DOSSIER}"')).length, 2, 'à l\'installation et à la désinstallation');
  assert.ok(code.includes('!define ANCIENNE "$LOCALAPPDATA\\Programs\\2KSNO.ancienne"'));
  assert.ok(!code.some((l) => l.includes('$PROFILE')));
});

test('mise à jour silencieuse : ferme, garde l\'ancienne version de côté, remplace, relance', () => {
  const code = fs.readFileSync(SCRIPT, 'utf8').split('\n').map((l) => l.trim()).filter((l) => !l.startsWith(';')).join('\n');
  // Sans fenêtre, une question sans réponse prévue bloquerait la mise à jour pour toujours.
  for (const l of code.split('\n').filter((x) => x.startsWith('MessageBox'))) assert.match(l, / \/SD ID/, l);
  const etapes = ['Call Fermer', 'SetOutPath "$TEMP"', 'Call MettreDeCote', 'RMDir /r "$INSTDIR"', 'File /r "${SOURCE}"', 'RMDir /r "${ANCIENNE}"', 'WriteUninstaller'];
  const section = code.slice(code.indexOf('Section "${NOM}"'), code.indexOf('Section "Uninstall"'));
  let vu = -1;
  for (const x of etapes) { const ou = section.indexOf(x, vu + 1); assert.ok(ou > vu, `${x} : absent ou mal placé`); vu = ou; }
  const fonction = (nom) => code.split(`Function ${nom}\n`)[1].split('FunctionEnd')[0];
  assert.match(fonction('.onInit'), /\$\{GetOptions\} \$R0 "\/RELANCE"[\s\S]*StrCpy \$Relance 1/);
  assert.match(fonction('.onInstSuccess'), /\$Relance = 1\nExec '"\$INSTDIR\\\$\{EXE\}"'/);
  assert.match(fonction('.onInstFailed'), /Rename "\$\{ANCIENNE\}" "\$INSTDIR"[\s\S]*Return[\s\S]*Exec/);
  // Un fichier tenu par un autre programme : on n'efface rien tant que l'ancienne version n'est pas vraiment de côté.
  const cote = fonction('MettreDeCote');
  assert.match(cote, /ClearErrors\nRename "\$INSTDIR" "\$\{ANCIENNE\}"\n\$\{IfNot\} \$\{Errors\}\nReturn/);
  assert.match(cote, /\$\{Next\}[\s\S]*Exec '"\$INSTDIR\\\$\{EXE\}"'[\s\S]*SetErrorLevel 1\nQuit/);
  assert.doesNotMatch(cote, /RMDir \/r "\$INSTDIR"/);
});
