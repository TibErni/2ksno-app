// Essaie le vrai installateur sur un vrai Windows : installer, vérifier, mettre à jour par-dessus l'application ouverte, désinstaller.
//   node scripts/essayer-installateur.mjs dist/2KSNO-Installation.exe
// Seulement sur une machine d'essai (GitHub Actions) : il installe et retire 2KSNO pour de vrai.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

if (process.platform !== 'win32' || !process.env.CI) throw new Error('Seulement sous Windows, sur une machine d\'essai (CI=true).');

const installateur = path.resolve(process.argv[2]);
const DOSSIER = path.join(process.env.LOCALAPPDATA, 'Programs', '2KSNO');
const EXE = path.join(DOSSIER, '2KSNO.exe');
const DONNEES = path.join(os.homedir(), '2KSNO-App');
const PONT = path.join(DONNEES, 'pont.json');
const CLE = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\2KSNO';
assert.ok(!fs.existsSync(DOSSIER) && !fs.existsSync(DONNEES), '2KSNO est déjà là : rien n\'est touché');

const etape = (nom) => console.log(`\n== ${nom}`);
const lancer = (programme, args, options) => {
  const r = spawnSync(programme, args, { stdio: 'inherit', timeout: 300000, ...options });
  if (r.error) throw r.error;
  return r;
};
async function attendre(quoi, condition, ms = 60000) {
  for (const fin = Date.now() + ms; Date.now() < fin;) {
    if (condition()) return;
    await new Promise((r) => { setTimeout(r, 250); });
  }
  throw new Error(`trop long : ${quoi}`);
}
const inscrite = () => spawnSync('reg', ['query', CLE]).status === 0;
const lirePont = () => { try { return fs.readFileSync(PONT, 'utf8'); } catch { return null; } };
/** Fait tourner du code avec le service livré, sans ouvrir l'application. */
function avecService(code) {
  const service = JSON.stringify(path.join(DOSSIER, 'resources', 'app.asar', 'src', 'core', 'service.js'));
  const base = JSON.stringify(path.join(DONNEES, '2ksno.db'));
  const r = lancer(EXE, ['--no-warnings', '-e', `const s = require(${service}).ouvrir({ fichier: ${base} }); ${code}; s.fermer();`], { stdio: 'pipe', encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
const pseudos = () => avecService("console.log(s.artistes({ filtre: 'tous' }).map((a) => a.pseudo).join())");

etape('Installation silencieuse');
assert.equal(lancer(installateur, ['/S']).status, 0);
for (const f of ['2KSNO.exe', 'Desinstaller.exe', 'resources/app.asar', 'resources/mcp/index.js', 'resources/2KSNO-Claude.mcpb']) assert.ok(fs.existsSync(path.join(DOSSIER, f)), f);
assert.ok(!fs.existsSync(path.join(DOSSIER, 'resources', 'regles-sno.json')), 'les règles ne sont jamais dans la version publique');
assert.ok(inscrite(), 'dans la liste des applications de Windows');

etape('Tests livrés, dans l\'application installée');
const resultat = path.join(os.tmpdir(), '2ksno-resultat.json');
const v = lancer(EXE, [`--verifier=${resultat}`]);
console.log(fs.existsSync(resultat) ? fs.readFileSync(resultat, 'utf8') : 'pas de résultat');
assert.equal(v.status, 0);
assert.ok(!fs.existsSync(DONNEES), 'la vérification ne touche pas aux vraies données');

etape('Mise à jour par-dessus l\'application ouverte');
fs.mkdirSync(DONNEES);
avecService("s.creerArtiste({ pseudo: 'essai_essai' })");
spawn(EXE, [], { detached: true, stdio: 'ignore', cwd: os.tmpdir() }).unref();
await attendre('l\'application s\'ouvre', lirePont);
let avant = lirePont();
const ancien = path.join(DOSSIER, 'ancien.txt');
fs.writeFileSync(ancien, 'une version d\'avant');
assert.equal(lancer(installateur, ['/S', '/RELANCE'], { cwd: os.tmpdir() }).status, 0);
await attendre('l\'application se rouvre', () => lirePont() && lirePont() !== avant);
assert.ok(!fs.existsSync(ancien), 'le dossier est bien remplacé');
assert.ok(!fs.existsSync(`${DOSSIER}.ancienne`), 'rien ne traîne');

etape('Un fichier tenu ouvert par un autre programme : rien n\'est effacé, l\'ancienne version se rouvre');
avant = lirePont();
fs.writeFileSync(ancien, 'une version d\'avant');
const contenu = () => fs.readdirSync(DOSSIER, { recursive: true }).sort();
const fichiers = contenu();
const code = `$f = [IO.File]::Open('${ancien.replace(/'/g, "''")}', 'Open', 'Read', 'None'); 'tenu'; Start-Sleep 120`;
const teneur = spawn('powershell', ['-NoProfile', '-Command', code], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((oui, non) => { teneur.stdout.once('data', oui); teneur.once('exit', () => non(new Error('le fichier n\'a pas pu être tenu ouvert'))); });
assert.equal(lancer(installateur, ['/S', '/RELANCE'], { cwd: os.tmpdir() }).status, 1);
await attendre('l\'ancienne version se rouvre', () => lirePont() && lirePont() !== avant);
assert.deepEqual(contenu(), fichiers, 'aucun fichier ne manque');
teneur.kill();
lancer(EXE, ['--quitter']);
await attendre('l\'application se ferme', () => !lirePont());
assert.equal(pseudos(), 'essai_essai');

etape('Désinstallation, données gardées');
lancer(path.join(DOSSIER, 'Desinstaller.exe'), ['/S']); // rend la main avant d'avoir fini
await attendre('l\'application est retirée', () => !fs.existsSync(DOSSIER) && !inscrite());
assert.ok(fs.statSync(path.join(DONNEES, '2ksno.db')).size > 0);
console.log('\nTout va bien.');
