'use strict';
// src/core/redaction.js : la demande et la lecture de la réponse, sans réseau.
const test = require('node:test');
const assert = require('node:assert/strict');
const { ouvrir } = require('./essai');
const R = require('../src/core/redaction');
const { VERSIONS } = require('../src/core/faux-claude');

function demande(t, messages, options = {}, fiche = {}) {
  const s = ouvrir({ fichier: ':memory:', maintenant: () => '2026-01-15 20:00' });
  t.after(() => s.fermer());
  s.creerArtiste({ pseudo: 'essai_lune', etape: 'Écoute OK', invitation: 1, ...fiche });
  messages.forEach(([auteur, texte], i) => s.ajouterMessage({ pseudo: 'essai_lune', auteur, texte, date: `2026-01-15 1${Math.floor(i / 60)}:${String(i % 60).padStart(2, '0')}` }));
  return R.fabriquer({ modele: 'opus', textes: s.textes(), corrections: s.corrections(), preferences: s.preferences(), artiste: s.artiste({ pseudo: 'essai_lune' }), maintenant: '2026-01-15 20:00', ...options });
}

test('les règles en tête, les mêmes pour tous : seul le message change', (t) => {
  const a = demande(t, [['lui', 'yo']]);
  const b = demande(t, [['lui', 'autre chose']], {}, { style: 'drill' });
  assert.deepEqual(a.system, b.system);
  assert.deepEqual(a.system.at(-1).cache_control, { type: 'ephemeral' });
  assert.match(b.messages[0].content, /style : "drill"/);
  assert.doesNotMatch(JSON.stringify(a.system), /2026-01-15|20:00/, "ni date ni heure : elles videraient le cache");
  const avec = demande(t, [['lui', 'yo']], { corrections: [{ avant: 'salut', apres: 'yo' }] });
  assert.deepEqual(avec.system[0], a.system[0]);
  assert.equal(avec.system.length, 2);
});

test('une longue conversation : les 30 derniers messages, chacun borné', (t) => {
  const c = demande(t, Array.from({ length: 45 }, (_, i) => [i % 2 ? '2ksno' : 'lui', `message ${i} ${'x'.repeat(3000)}`])).messages[0].content;
  assert.equal(c.split('\n').filter((l) => /^2026-01-15 /.test(l)).length, 30);
  assert.ok(c.includes('message 44') && !c.includes('message 14 '));
  assert.ok(c.length < 30 * 1700);
});

test('lire la réponse pendant qu\'elle arrive : jamais en arrière, jamais d\'erreur', () => {
  const v = structuredClone(VERSIONS);
  v.versions.A.texte = 'yo "toi" \\ 😀\nça va ? é';
  const entier = JSON.stringify(v);
  let avant = {};
  for (let i = 0; i <= entier.length; i++) {
    const p = R.lirePartiel(entier.slice(0, i));
    for (const x of 'ABC') {
      assert.ok(v.versions[x].texte.startsWith(p[x] ?? ''), `${i} ${x}`);
      assert.ok((p[x] ?? '').length >= (avant[x] ?? '').length);
    }
    avant = p;
  }
  assert.deepEqual(avant, { A: v.versions.A.texte, B: v.versions.B.texte, C: v.versions.C.texte });
  for (const x of ['', 'null', '[', '{"versions":[1]}', '{"versions":{"A":3}}', '{"versions":{"A":{"texte":"\\u00', '}{', '{"__proto__":{"A":1}}']) assert.deepEqual(R.lirePartiel(x), {}, x);
});

test('le prix : cache lu, cache écrit, modèle inconnu au plus cher ; le pire couvre toujours le vrai', (t) => {
  const M = 1e6;
  const u = (x) => ({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...x });
  const prix = (modele, usage, model) => Math.round(R.cout({ model, usage: u(usage) }, modele) * 1e6) / 1e6;
  assert.deepEqual([prix('opus', { input_tokens: M }), prix('opus', { output_tokens: M }), prix('opus', { cache_read_input_tokens: M }), prix('opus', { cache_creation_input_tokens: M })], [4, 20, 0.2, 5]);
  assert.deepEqual([prix('sonnet', { input_tokens: M }), prix('sonnet', { output_tokens: M }), prix('sonnet', { cache_read_input_tokens: M }), prix('sonnet', { cache_creation_input_tokens: M })], [2, 10, 0.1, 2.5]);
  assert.equal(prix('opus', { cache_creation_input_tokens: M, cache_creation: { ephemeral_1h_input_tokens: M, ephemeral_5m_input_tokens: 0 } }), 8);
  assert.equal(prix('sonnet', { output_tokens: M }, 'claude-inconnu'), 25);
  assert.equal(R.cout(null, 'opus'), 0);
  const corps = demande(t, [['lui', 'yo '.repeat(400)]]);
  for (const modele of ['opus', 'sonnet']) {
    // Trois octets par jeton est déjà pessimiste ; le relais refait tout.
    const jetons = Math.ceil(JSON.stringify([corps.system, corps.messages]).length / 3);
    const vrai = 2 * R.cout({ usage: u({ cache_creation_input_tokens: jetons, output_tokens: corps.max_tokens }) }, modele);
    assert.ok(R.pire(corps, modele) > vrai, `${R.pire(corps, modele)} > ${vrai}`);
  }
  assert.equal(R.coutInterrompu({ corps, message: null, recu: '' }, 'opus'), 0);
});
