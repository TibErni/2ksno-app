'use strict';
/*
 * 2KSNO.exe --verifier=<fichier résultat> : ouvre la vraie application avec un dossier de données temporaire (jamais celui de Sno),
 * lance les tests livrés, écrit le résultat et sort avec 0 (tout va bien) ou 1. Sert avant de publier une version.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DELAI = 4 * 60 * 1000;

/** Lu tout au début, avant de choisir le dossier de données. Null en usage normal. */
function lireVerification(argv = process.argv) {
  const mot = argv.find((a) => a === '--verifier' || a.startsWith('--verifier='));
  if (!mot) return null;
  const donnees = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-verifier-'));
  return { donnees, sortie: mot.includes('=') ? path.resolve(mot.slice(mot.indexOf('=') + 1)) : path.join(donnees, 'resultat.json') };
}

/** `dehors(code)` termine le programme. */
function creerVerification({ donnees, sortie }, { version, dehors }) {
  let fini = false;
  function finir(resultat) {
    if (fini) return;
    fini = true;
    clearTimeout(garde);
    let code = resultat.ok ? 0 : 1;
    try {
      fs.mkdirSync(path.dirname(sortie), { recursive: true });
      fs.writeFileSync(sortie, JSON.stringify({ version, ...resultat }, null, 2));
    } catch (e) { console.error(e); code = 1; }
    dehors(code);
  }
  const echouer = (e) => finir({ ok: false, erreur: String(e?.stack ?? e) });
  const garde = setTimeout(() => echouer('pas fini après 4 minutes'), DELAI);

  /** `page()` : vrai une fois l'interface affichée. */
  async function lancer({ surveillance, page }) {
    try {
      const affichee = await page();
      const { tests, controles, incidents } = await surveillance.lancer();
      const rates = [...tests, ...controles].filter((t) => !t.ok);
      finir({ ok: affichee && tests.length > 0 && !rates.length && !incidents.length, page: affichee, tests: tests.length, controles: controles.length, rates, incidents });
    } catch (e) { echouer(e); }
  }
  return { donnees, lancer, echouer };
}

module.exports = { lireVerification, creerVerification };
