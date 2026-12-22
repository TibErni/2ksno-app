'use strict';
// La clé et les textes de Claude n'apparaissent ni dans le rapport ni dans console.json.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ouvrir, vider } = require('./essai');
const { creerFauxClaude, VERSIONS } = require('../src/core/faux-claude');
const { chemins: lireChemins } = require('../src/main/chemins');
const { creerClaude } = require('../src/main/claude');
const { creerConsole } = require('../src/main/console');

const CLE = 'sk-ant-essai0123456789abcdefWXYZ';

test('rapport : la clé présente et la dépense, jamais la clé ni un texte', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-rapport-'));
  const chemins = lireChemins(d);
  const service = ouvrir({ fichier: chemins.base });
  let suite = {};
  const faux = await creerFauxClaude(() => suite);
  const c = creerConsole({ chemins, version: '1.2.0', surEtat: () => {}, methodes: [], livres: {} });
  const claude = creerClaude({
    service, chemins, adresse: faux.adresse, essais: 0, surErreur: (e) => c.erreur(e),
    coffre: { disponible: async () => true, chiffrer: async (x) => Buffer.from(x).reverse(), dechiffrer: async (b) => Buffer.from(b).reverse().toString() },
  });
  t.after(async () => { claude.fermer(); await c.arreter(); faux.fermer(); service.fermer(); vider(d); });
  c.brancher({ service, pont: () => null, claude: () => claude });
  assert.match(c.rapport().texte, /Claude/);
  await claude.poserCle({ cle: CLE });
  service.creerArtiste({ pseudo: 'essai_secret', etape: 'Écoute OK', invitation: 1 });
  service.ajouterMessage({ pseudo: 'essai_secret', auteur: 'lui', texte: 'rendez-vous au kiosque', date: '2026-01-05 10:00' });
  await claude.proposer({ pseudo: 'essai_secret' });
  suite = { statut: 400, erreur: { type: 'invalid_request_error', message: `rendez-vous au kiosque ${CLE}` } };
  await assert.rejects(claude.proposer({ pseudo: 'essai_secret' }));
  // Et si une panne citait la clé, entière ou coupée.
  c.erreur(new Error(`échec avec ${CLE}`), { origine: 'action', args: { cle: CLE } });
  c.erreur(new Error(`{"apiKey":"${CLE.slice(0, 20)}"}`));
  c.action({ nom: 'claudePoserCle', ms: 3, etat: 'ok' });
  const { texte } = c.rapport({ note: `ma clé est ${CLE}` });
  const garde = fs.readFileSync(chemins.console, 'utf8');
  for (const [ou, x] of [['rapport', texte], ['console.json', garde]]) {
    for (const interdit of ['sk-ant', CLE.slice(7, 17), 'WXYZ', 'kiosque', 'essai_secret', VERSIONS.versions.A.texte, VERSIONS.raison]) assert.equal(x.includes(interdit), false, `${ou} : ${interdit}\n${x}`);
  }
  assert.match(texte, /Demande refusée par l'API : 400 invalid_request_error/);
  assert.match(texte, /Réponses de Claude : clé posée, opus, automatique, 0,?.?01 \$ sur 20 \$ ce mois-ci, dernière erreur : demande/);
});
