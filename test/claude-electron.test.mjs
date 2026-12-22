// La vraie application, avec un faux serveur Claude :  xvfb-run -a node --test test/claude-electron.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { vider } = require('./essai.js');
const { creerFauxClaude, VERSIONS } = require('../src/core/faux-claude');
const RACINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLE = 'sk-ant-essai0123456789abcdefWXYZ';
const playwright = (() => {
  for (const d of ['playwright', path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'playwright')]) try { return require(d); } catch { /* pas là */ }
  return null;
})();
const skip = !playwright ? 'playwright absent' : !process.env.DISPLAY && process.platform === 'linux' ? 'pas d\'écran (xvfb-run)' : false;

/** Sous Windows, un fichier reste tenu un instant après la fermeture. */
async function lireLibre(fichier) {
  for (let n = 0; ; n++) {
    try { return fs.readFileSync(fichier); } catch (e) {
      if (e.code === 'ENOENT') return Buffer.alloc(0);
      if (n === 50 || !['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
    }
    await new Promise((r) => { setTimeout(r, 100); });
  }
}

test('de la clé à la réponse enregistrée, par window.api.claude', { skip, timeout: 60000 }, async (t) => {
  const racine = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-claude-e2e-'));
  const pages = path.join(racine, 'page');
  const donnees = path.join(racine, 'donnees');
  fs.mkdirSync(pages);
  fs.writeFileSync(path.join(pages, 'index.html'), '<!doctype html><title>essai</title><script type="module" src="./app.js"></script>');
  fs.writeFileSync(path.join(pages, 'app.js'), 'window.etats = []; window.api.claude.surEtat((x) => window.etats.push(x)); window.pret = true;');
  const faux = await creerFauxClaude(() => ({ pause: 60 }));
  const env = {
    ...process.env, DEUXKSNO_DONNEES: donnees, DEUXKSNO_INTERFACE: pages, DEUXKSNO_REGLES: path.join(RACINE, 'src', 'core', 'regles-essai.json'),
    DEUXKSNO_CLAUDE: faux.adresse, ANTHROPIC_API_KEY: 'sk-ant-une-autre-cle-de-l-ordinateur', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
  };
  let appli = null;
  t.after(async () => { await appli?.close().catch(() => {}); faux.fermer(); vider(racine); });
  const lancer = async () => {
    appli = await playwright._electron.launch({ executablePath: require('electron'), args: [RACINE, '--no-sandbox'], env });
    const page = await appli.firstWindow();
    await page.waitForFunction(() => window.pret);
    return page;
  };
  const refus = (page, f, a) => page.evaluate(f, a).then(() => null, (e) => e.message);

  let page = await lancer();
  assert.deepEqual(await page.evaluate(() => window.api.claude.etat()).then(({ mois, ...e }) => [/^\d{4}-\d\d$/.test(mois), e]),
    [true, { cle: null, modele: 'opus', auto: true, plafond: 20, depense: 0, en_cours: [], erreur: null }]);
  await page.evaluate(() => window.api.appel('creerArtiste', { pseudo: 'essai_lune', etape: 'Écoute OK', invitation: 1 }));
  await page.evaluate(() => window.api.appel('ajouterMessage', { pseudo: 'essai_lune', auteur: 'lui', texte: 'yo' }));
  assert.match(await refus(page, () => window.api.claude.proposer({ pseudo: 'essai_lune' })), /Ajoute d’abord ta clé/);
  const poser = (p) => p.evaluate((cle) => window.api.claude.poserCle({ cle }), CLE);
  if (process.platform === 'linux' && await appli.evaluate(({ safeStorage }) => safeStorage.getSelectedStorageBackend()) === 'basic_text') {
    assert.match(await poser(page).then(() => null, (e) => e.message), /garder la clé à l’abri/);
    assert.equal(fs.existsSync(path.join(donnees, 'cle-claude.json')), false);
    // Pas de trousseau sur cette machine d'essai : on fait comme s'il y en avait un, pour suivre le reste du chemin.
    await appli.evaluate(({ safeStorage }) => { safeStorage.getSelectedStorageBackend = () => 'gnome_libsecret'; });
  }
  const posee = await poser(page);
  assert.equal(posee.cle, '…WXYZ');
  await page.evaluate(() => window.api.claude.regler({ auto: false }));
  await page.evaluate(() => window.api.claude.proposer({ pseudo: 'essai_lune' }));
  const { proposition } = await page.evaluate(() => window.api.appel('artiste', { pseudo: 'essai_lune' }));
  assert.deepEqual([proposition.statut, proposition.versions.A.texte], ['proposee', VERSIONS.versions.A.texte]);
  await page.waitForFunction(() => window.etats.some((e) => e.en_cours[0]?.partiel?.A) && !window.etats.at(-1).en_cours.length);
  assert.equal(faux.demandes.every((d) => d.entetes.authorization === `Bearer ${CLE}`), true, "jamais la clé de l'ordinateur");
  const tout = JSON.stringify([await page.evaluate(() => window.etats), await page.evaluate(() => window.api.appel('reglages'))]);
  assert.equal(tout.includes(CLE.slice(8, 20)), false);

  // Relancée : la clé est relue.
  await appli.close();
  for (const f of fs.readdirSync(donnees, { recursive: true, withFileTypes: true }).filter((x) => x.isFile())) assert.equal((await lireLibre(path.join(f.parentPath, f.name))).includes(CLE.slice(8, 20)), false, f.name);
  page = await lancer();
  assert.equal((await page.evaluate(() => window.api.claude.etat())).cle, '…WXYZ');
  assert.equal((await page.evaluate(() => window.api.claude.retirerCle())).cle, null);
});
