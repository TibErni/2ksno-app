// Regroupe le serveur MCP en un seul fichier, puis fabrique l'extension Claude (.mcpb).
//   node scripts/construire-mcp.mjs   → mcp/dist/index.js et dist/2KSNO-Claude.mcpb
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dans = (...x) => path.join(RACINE, ...x);
const { version } = require('../package.json');
const { OUTILS } = require('../src/core/outils.js');

const SCRIPT = dans('mcp', 'dist', 'index.js');
await build({
  entryPoints: [dans('mcp', 'index.js')], outfile: SCRIPT,
  bundle: true, platform: 'node', target: 'node18', format: 'cjs', minify: true, legalComments: 'none', logLevel: 'warning',
});

const manifeste = {
  manifest_version: '0.3',
  name: '2ksno',
  display_name: '2KSNO',
  version,
  description: 'Relie Claude à l\'application 2KSNO : artistes, DM, to-do et prods.',
  long_description: 'Claude lit et range dans l\'application 2KSNO, installée sur cet ordinateur. Rien ne sort de l\'ordinateur par cette extension, et aucun message n\'est envoyé sans l\'accord de Sno.',
  author: { name: '2KSNO' },
  icon: 'icon.png',
  server: { type: 'node', entry_point: 'index.js', mcp_config: { command: 'node', args: ['${__dirname}/index.js'] } },
  tools: OUTILS.map(({ name, description }) => ({ name, description })),
  compatibility: { platforms: ['win32'], runtimes: { node: '>=18.0.0' } },
};

const dossier = dans('mcp', 'dist', 'mcpb');
fs.rmSync(dossier, { recursive: true, force: true });
fs.mkdirSync(dossier, { recursive: true });
fs.copyFileSync(SCRIPT, path.join(dossier, 'index.js'));
fs.copyFileSync(dans('build', 'icone.png'), path.join(dossier, 'icon.png'));
fs.writeFileSync(path.join(dossier, 'manifest.json'), JSON.stringify(manifeste, null, 2));

const cli = dans('node_modules', '@anthropic-ai', 'mcpb', 'dist', 'cli', 'cli.js');
const sortie = dans('dist', '2KSNO-Claude.mcpb');
fs.mkdirSync(dans('dist'), { recursive: true });
for (const args of [['validate', path.join(dossier, 'manifest.json')], ['pack', dossier, sortie]]) {
  execFileSync(process.execPath, [cli, ...args], { stdio: 'inherit' });
}

const taille = JSON.stringify({ tools: OUTILS }).length;
console.log(`Liste des outils : ${taille} caractères${taille >= 5000 ? ' (trop : rester sous 5000)' : ''}`);
console.log(`${path.relative(RACINE, sortie)} : ${Math.round(fs.statSync(sortie).size / 1024)} Ko`);
