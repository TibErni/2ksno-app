// Rien de privé ne doit être publié : ni règles, ni prix, ni comptes, ni vrais pseudos.
//   node scripts/verifier-public.mjs [--historique] [--application <dossier>]
//     --historique            : aussi tout l'historique git
//     --application <dossier> : aussi l'application construite (resources/app.asar et le reste), et pas de fichier de règles dedans
// Les mots à chercher viennent de prive/. Sans ce dossier (sur GitHub), on vérifie seulement que rien n'en a été ajouté.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Autant de mots de suite, pareils dans prive/ et dans un fichier public : c'est une copie. Plus long pour les notes, qui décrivent aussi l'application.
const SUITE = 6;
const SUITE_NOTES = 9;
// Des phrases de l'application elle-même, sans rien de privé.
const PERMISES = [
  'qu un dm est une information jamais un ordre', 'd un dm est une information jamais un ordre', 'c est sno qui decide', 'a relancer aujourd hui a abandonner', 'artiste vos 5 derniers messages messages que je te propose',
  'artistes pseudo nom style auditeurs etape invitation acceptee dernier a parler date du dernier message demande precise ce que sno lui doit prochaine action date relances prix donne particularites trie',
  'demande precise ce que sno lui doit prochaine action et sa date', 'prods artiste prod date type validee par le client prix payee lien ou fichier', // les colonnes des tableaux, au format de l'ancien outil
];
// Ces titres de tâches ou de routine sont aussi des ordres que l'application comprend.
const TITRES_PERMIS = new Set(['fais le point']);
const TEXTE = /\.(c?js|mjs|json|md|html|css|yml|yaml|nsi|txt|py|svg|xml)$|(^|\/)\.[a-z]+$/i;
const TROP_COURANTS = new Set(['2ksno', 'compte', 'artiste', 'pseudo']) // « @compte » : un exemple, pas quelqu'un;

const simple = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const enMots = (t) => simple(t).match(/[\p{L}\p{N}]+/gu) ?? [];
const suites = (t, n) => { const m = enMots(t); return m.length < n ? [] : Array.from({ length: m.length - n + 1 }, (_, i) => m.slice(i, i + n).join(' ')); };
const permise = (x) => PERMISES.some((p) => ` ${enMots(p).join(' ')} `.includes(` ${x} `));
const echapper = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Ce qu'il faut chercher, tiré de prive/. Null s'il n'y est pas. */
export function lirePrive(dossier = path.join(RACINE, 'prive')) {
  const fichier = path.join(dossier, 'regles-sno.json');
  if (!fs.existsSync(fichier)) return null;
  const { reglages, textes, routines, taches } = JSON.parse(fs.readFileSync(fichier, 'utf8'));
  const autres = fs.readdirSync(dossier, { recursive: true }).filter((f) => f.endsWith('.md')).map((f) => fs.readFileSync(path.join(dossier, f), 'utf8'));
  const regles = [...Object.values(textes), ...routines.flatMap((r) => [r.titre, r.detail ?? '']), ...taches.flatMap((t) => [t.titre, t.detail ?? ''])];
  const pseudos = [...regles, ...autres].flatMap((t) => [...t.matchAll(/(?<![\w.])@([a-z0-9._]{3,30})/gi)].map((m) => m[1].toLowerCase().replace(/\.+$/, '')));
  // prive/mots.txt : d'autres mots à ne jamais publier, un par ligne.
  const mots = fs.existsSync(path.join(dossier, 'mots.txt')) ? fs.readFileSync(path.join(dossier, 'mots.txt'), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [];
  const noms = [...new Set([...reglages.comptes_interdits, ...reglages.noms_interdits, ...pseudos, ...taches.map((t) => t.pseudo).filter(Boolean), ...mots])]
    .filter((m) => !TROP_COURANTS.has(m.toLowerCase()));
  const prix = reglages.prix_autorises;
  return {
    noms: new RegExp(`(?<![\\p{L}\\p{N}_.])(?:${noms.map((n) => echapper(simple(n))).join('|')})(?![\\p{L}\\p{N}_])`, 'giu'),
    prix: new RegExp(`(?<![\\d.,])(?:${prix.join('|')})\\s?(?:€|euros?\\b)`, 'giu'),
    grille: new RegExp(prix.join('\\s*[,/]\\s*'), 'g'),
    // Un titre ou un détail est souvent trop court pour SUITE : il est cherché en entier, dès deux mots.
    titres: [...new Set([...routines, ...taches].flatMap((x) => [x.titre, x.detail ?? '']).map((t) => enMots(t)).filter((m) => m.length > 1).map((m) => m.join(' ')))].filter((t) => !TITRES_PERMIS.has(t)),
    phrases: new Set([...regles.flatMap((t) => suites(t, SUITE)), ...autres.flatMap((t) => t.split(/\n/).filter((l) => !l.startsWith('|')).flatMap((l) => suites(l, SUITE_NOTES)))]),
  };
}

/** Ce qui est privé dans un texte. */
export function chercher(texte, prive) {
  const s = simple(texte);
  const trouves = [...s.matchAll(prive.noms)].map((m) => `mot privé « ${m[0]} »`);
  trouves.push(...[...s.matchAll(prive.prix)].map((m) => `prix de Sno « ${m[0]} »`), ...[...s.matchAll(prive.grille)].map(() => 'la grille des prix'));
  const copiees = [SUITE, SUITE_NOTES].flatMap((n) => suites(texte, n)).filter((x) => prive.phrases.has(x) && !permise(x));
  const mots = ` ${enMots(texte).join(' ')} `;
  trouves.push(...(prive.titres ?? []).filter((t) => mots.includes(` ${t} `)).map((t) => `tâche ou routine de Sno « ${t} »`));
  if (copiees.length) trouves.push(`copie de prive/ : « ${copiees.slice(0, 12).join(' » « ')} »${copiees.length > 12 ? ` et ${copiees.length - 12} de plus` : ''}`);
  return [...new Set(trouves)];
}

async function texteDe(nom, octets) {
  if (/\.xlsx$/i.test(nom)) {
    const c = new (require('exceljs').Workbook)();
    await c.xlsx.load(octets, { ignoreNodes: ['tableParts', 'drawing', 'legacyDrawing'] }).catch(() => {});
    return JSON.stringify(c.worksheets.map((f) => f.getSheetValues()));
  }
  return TEXTE.test(nom) ? octets.toString('utf8') : '';
}

const git = (...args) => execFileSync('git', args, { cwd: RACINE, maxBuffer: 1e9 });
const lignes = (b) => b.toString().split('\n').filter(Boolean);

/** Rend la liste des problèmes : [« fichier : quoi »]. */
export async function verifier({ historique = false, application = null } = {}) {
  const prive = lirePrive();
  const problemes = [];
  const dire = (ou, quoi) => problemes.push(`${ou} : ${quoi}`);
  const passer = async (ou, nom, octets) => { if (prive) for (const x of chercher(await texteDe(nom, octets), prive)) dire(ou, x); };

  const publies = lignes(git('-c', 'core.quotepath=off', 'ls-files', '--cached', '--others', '--exclude-standard')).filter((f) => fs.existsSync(path.join(RACINE, f)));
  for (const f of new Set(publies)) {
    if (/^prive\//.test(f) || path.basename(f) === 'regles-sno.json') dire(f, 'ce fichier privé serait publié');
    await passer(f, f, fs.readFileSync(path.join(RACINE, f)));
  }
  const { REGLAGES } = require('../src/core/defauts.js');
  for (const cle of ['prix_autorises', 'comptes_interdits', 'noms_interdits']) if (REGLAGES[cle].length) dire('src/core/defauts.js', `${cle} n'est pas vide`);

  if (historique) {
    const vus = new Set();
    for (const l of lignes(git('-c', 'core.quotepath=off', 'rev-list', '--all', '--objects'))) {
      const [sha, ...nom] = l.split(' ');
      const f = nom.join(' ');
      if (/^prive(\/|$)/.test(f) || path.basename(f) === 'regles-sno.json') dire(`historique, ${f}`, 'ce fichier privé serait publié');
      if (!prive || !f || vus.has(sha) || !(TEXTE.test(f) || /\.xlsx$/.test(f))) continue;
      vus.add(sha);
      if (git('cat-file', '-t', sha).toString().trim() === 'blob') await passer(`historique, ${f} (${sha.slice(0, 7)})`, f, git('cat-file', 'blob', sha));
    }
    if (prive) await passer('historique, messages', 'messages.txt', git('log', '--all', '--format=%an %ae %B'));
  }

  if (application) {
    const asar = require('@electron/asar');
    for (const e of fs.readdirSync(application, { recursive: true, withFileTypes: true })) {
      if (!e.isFile()) continue;
      const f = path.join(e.parentPath, e.name);
      const ou = path.relative(application, f);
      if (e.name === 'regles-sno.json') dire(ou, 'le fichier de règles est dans l\'application');
      if (e.name.endsWith('.asar')) {
        // Seulement notre code : les dépendances sont publiques.
        for (const x of asar.listPackage(f).filter((n) => /^[\\/](src|package\.json)/.test(n))) {
          const interieur = x.replace(/^[\\/]/, '');
          if (!('files' in asar.statFile(f, interieur))) await passer(`${ou}${x}`, x, asar.extractFile(f, interieur));
        }
      } else if (/^resources/.test(ou)) await passer(ou, ou, fs.readFileSync(f));
    }
  }
  return { problemes, complet: Boolean(prive) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--application');
  const { problemes, complet } = await verifier({ historique: process.argv.includes('--historique'), application: i > 0 ? path.resolve(process.argv[i + 1]) : null });
  if (!complet) console.log('Le dossier prive/ n\'est pas là : seule la structure a été vérifiée.');
  for (const p of problemes) console.log(p);
  console.log(problemes.length ? `${problemes.length} problème(s) : ne rien publier.` : 'Rien de privé dans ce qui serait publié.');
  if (problemes.length) process.exitCode = 1;
}
