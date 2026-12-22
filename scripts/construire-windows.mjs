// Fabrique l'application Windows puis son installateur.
//   node scripts/construire-windows.mjs [--sans-installateur] [--avec-regles]
//     → dist/2KSNO-win32-x64/, dist/2KSNO-Installation.exe et dist/version.json (ce que l'application lit pour se mettre à jour)
//     --avec-regles : ajoute prive/regles-sno.json. À remettre à la main à Sno, JAMAIS à publier
//                     → dist/2KSNO-Installation-prive.exe, sans version.json
// Il faut makensis (NSIS 3) pour l'installateur. Marche sous Windows et sous Linux (sans Wine).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { verifier } from './verifier-public.mjs';

const require = createRequire(import.meta.url);
const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dans = (...x) => path.join(RACINE, ...x);
const projet = require('../package.json');
const AVEC_REGLES = process.argv.includes('--avec-regles');
const REGLES = dans('prive', 'regles-sno.json');
const LANGUES = ['fr.pak', 'en-US.pak']; // en-US est la langue de secours de Chromium

function lancer(programme, args) {
  const r = spawnSync(programme, args, { stdio: 'inherit', cwd: RACINE });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${programme} a échoué (code ${r.status}).`);
}
/** makensis, dans le PATH ou là où NSIS s'installe sous Windows. */
function trouverNsis() {
  const places = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean).map((d) => path.join(d, 'NSIS', 'makensis.exe'));
  return places.find((f) => fs.existsSync(f)) ?? 'makensis';
}
/** Les nouveautés de cette version, pour l'application : docs/nouveautes.json { "1.2.0": ["…"] }. */
function nouveautes() {
  const notes = JSON.parse(fs.readFileSync(dans('docs', 'nouveautes.json'), 'utf8'))[projet.version];
  if (!Array.isArray(notes) || !notes.length) throw new Error(`Écris ce qui change dans la ${projet.version} : docs/nouveautes.json.`);
  return notes;
}
const taille = (chemin) => fs.readdirSync(chemin, { recursive: true, withFileTypes: true })
  .reduce((n, f) => n + (f.isFile() ? fs.statSync(path.join(f.parentPath, f.name)).size : 0), 0);
const mo = (n) => `${Math.round(n / 1e6)} Mo`;

for (const f of ['src/renderer/index.html', 'src/core/importeur.js', 'src/core/exporteur.js', 'build/icone.ico']) {
  if (!fs.existsSync(dans(f))) throw new Error(`Il manque ${f}.`);
}

const notes = nouveautes();
if (AVEC_REGLES && !fs.existsSync(REGLES)) throw new Error('Il manque prive/regles-sno.json.');

// 1. Le serveur MCP et l'extension Claude, livrés avec l'application.
lancer(process.execPath, [dans('scripts', 'construire-mcp.mjs')]);

/** Dans l'application : le code, package.json et les dépendances d'exécution. Rien d'autre. */
function ignorer(chemin) {
  if (!chemin) return false;
  if (chemin.startsWith('/node_modules')) {
    // exceljs livre aussi ses versions pour navigateur (21 Mo) ; les autres, leurs essais (à la racine seulement) et leurs notes.
    // Le SDK de Claude existe en double (.mjs) et avec ses sources.
    return /^\/node_modules\/(\.|exceljs\/dist(\/|$)|@anthropic-ai\/sdk\/src(\/|$)|@anthropic-ai\/sdk\/.*\.mjs$)/.test(chemin)
      || /^\/node_modules\/(@[^/]+\/)?[^/]+\/(tests?|examples?|benchmarks?|\.github)$/.test(chemin)
      || (/\.(map|md|markdown|[cm]?ts|yml|yaml)$/i.test(chemin) && !/licen[cs]e/i.test(chemin));
  }
  return !/^\/(package\.json|src(\/.*)?)$/.test(chemin);
}

// 2. L'application.
const cache = process.env.ELECTRON_ZIPS || null; // dossier contenant electron-v…-win32-x64.zip, pour construire hors ligne
const [dossier] = await packager({
  dir: RACINE, out: dans('dist'), overwrite: true, quiet: true,
  platform: 'win32', arch: 'x64', name: '2KSNO', executableName: '2KSNO', electronVersion: require('electron/package.json').version,
  icon: dans('build', 'icone.ico'), asar: true, prune: true, ignore: ignorer, ...(cache && { electronZipDir: cache }),
  appVersion: projet.version, appCopyright: '2KSNO',
  win32metadata: { CompanyName: '2KSNO', FileDescription: '2KSNO', ProductName: '2KSNO', InternalName: '2KSNO', OriginalFilename: '2KSNO.exe' },
});

for (const f of fs.readdirSync(path.join(dossier, 'locales'))) {
  if (!LANGUES.includes(f)) fs.rmSync(path.join(dossier, 'locales', f));
}
// Sert seulement à WebGPU, que 2KSNO n'utilise pas : 26 Mo.
fs.rmSync(path.join(dossier, 'dxcompiler.dll'), { force: true });
fs.mkdirSync(path.join(dossier, 'resources', 'mcp'), { recursive: true });
fs.copyFileSync(dans('mcp', 'dist', 'index.js'), path.join(dossier, 'resources', 'mcp', 'index.js'));
fs.copyFileSync(dans('dist', '2KSNO-Claude.mcpb'), path.join(dossier, 'resources', '2KSNO-Claude.mcpb'));

// Rien d'utile n'a été écarté : on charge tout le code livré, et on écrit un fichier Excel avec.
const asar = path.join(dossier, 'resources', 'app.asar');
const essai = `
  const { ouvrir } = require(${JSON.stringify(path.join(asar, 'src/core/service.js'))});
  const { exporter } = require(${JSON.stringify(path.join(asar, 'src/core/exporteur.js'))});
  const { analyser } = require(${JSON.stringify(path.join(asar, 'src/core/importeur.js'))});
  for (const f of ['main/claude.js', 'main/pont.js', 'main/console.js', 'main/maj.js', 'main/verifier.js', 'core/regles-essai.json']) require(${JSON.stringify(path.join(asar, 'src'))} + '/' + f);
  new (require(${JSON.stringify(path.join(asar, 'node_modules/@anthropic-ai/sdk'))}).default)({ apiKey: 'essai' });
  const d = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), '2ksno-essai-'));
  const s = ouvrir({ fichier: ':memory:' });
  s.creerArtiste({ pseudo: 'essai_essai' });
  exporter(s, d).then(() => analyser(d)).then((r) => {
    if (r.artistes.length !== 1) throw new Error('export illisible');
    require('fs').rmSync(d, { recursive: true, force: true });
  }).catch((e) => { console.error(e); process.exit(1); });`;
const r = spawnSync(require('electron'), ['--no-warnings', '-e', essai], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
if (r.status !== 0) throw new Error('Le code livré ne se charge pas : regarde ce que « ignorer » écarte.');

// Rien de privé dedans ; les règles, seulement si on les a demandées.
const { problemes } = await verifier({ application: dossier });
if (problemes.length && !AVEC_REGLES) throw new Error(`Du contenu privé serait publié :\n${problemes.join('\n')}`);
if (AVEC_REGLES) fs.copyFileSync(REGLES, path.join(dossier, 'resources', 'regles-sno.json'));
console.log(`Application : ${path.relative(RACINE, dossier)} (${mo(taille(dossier))})`);

// 3. L'installateur.
if (!process.argv.includes('--sans-installateur')) {
  const nom = AVEC_REGLES ? '2KSNO-Installation-prive.exe' : '2KSNO-Installation.exe';
  const sortie = dans('dist', nom);
  const version = dans('dist', 'version.json');
  for (const f of [sortie, version]) fs.rmSync(f, { force: true });
  lancer(trouverNsis(), [
    '-V2', '-INPUTCHARSET', 'UTF8', `-DVERSION=${projet.version}`, `-DSOURCE=${path.join(dossier, '*')}`, `-DICONE=${dans('build', 'icone.ico')}`, `-DSORTIE=${sortie}`,
    dans('build', 'installateur.nsi'),
  ]);
  console.log(`Installateur : ${path.relative(RACINE, sortie)} (${mo(fs.statSync(sortie).size)})`);
  if (AVEC_REGLES) console.log('Il contient les règles de Sno : à lui remettre à la main, jamais à publier.');
  else {
    const octets = fs.readFileSync(sortie);
    fs.writeFileSync(version, `${JSON.stringify({ version: projet.version, fichier: nom, taille: octets.length, sha256: crypto.createHash('sha256').update(octets).digest('hex'), notes }, null, 2)}\n`);
  }
}
