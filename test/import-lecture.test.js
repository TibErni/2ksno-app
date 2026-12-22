'use strict';
// Lecture des valeurs une par une : dates, nombres, étapes, lignes de discussion, corrections.
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../src/core/importeur');

const maintenant = '2026-12-24 12:00';
const date = (v, o) => I.lireDateLibre(v, { maintenant, ...o });

test('dates : toutes les écritures', () => {
  for (const [v, attendu] of [
    ['2026-12-22', '2026-12-22'], ['2026-12-22 10:14', '2026-12-22 10:14'], ['2026-12-22T10:14:33', '2026-12-22 10:14'],
    ['22/12/2026', '2026-12-22'], ['22/12/26 9h05', '2026-12-22 09:05'], ['22-12-2026', '2026-12-22'], ['22.12.2026 à 9h', '2026-12-22 09:00'],
    ['22/12', '2026-12-22'], ['3/1', '2027-01-03'], ['22 déc. 2026', '2026-12-22'], ['Mardi 1er décembre 2026', '2026-12-01'], ['mar. 22 décembre 10:14', '2026-12-22 10:14'],
    ['15 août', '2026-08-15'], ['4 juillet 2026', '2026-07-04'], ['2 juin 2026', '2026-06-02'],
    [46378, '2026-12-22'], ['46378', '2026-12-22'], [new Date(Date.UTC(2026, 11, 22)), '2026-12-22'],
    [new Date(Date.UTC(2026, 11, 22, 10, 13, 59, 999)), '2026-12-22 10:14'], [46378 + 614 / 1440, '2026-12-22 10:14'],
    ['31/02/2026', null], ['12/22/2026', null], ['2026-13-01', null], ['bientôt', null], ['', null], [50, null], [null, null], [new Date(NaN), null], ['22/12/2026 25:00', null],
  ]) assert.equal(date(v), attendu, String(v));
  assert.equal(date('3/1', { passe: true }), '2026-01-03'); // un message ne vient pas du futur
  assert.equal(date(46378 - 1462, { date1904: true }), '2026-12-22');
});

test('dates : un instant avec fuseau devient l’heure de l’ordinateur', () => {
  const d = new Date('2026-12-21T19:38:00Z');
  assert.equal(Number(date('2026-12-21T19:38:00Z').slice(11, 13)), d.getHours());
});

test('dates cherchées dans une phrase', () => {
  const o = { maintenant };
  assert.equal(I.dateDans('le relancer le 26/12 au soir', o), '2026-12-26');
  assert.equal(I.dateDans('En retard (22/12)', o), '2026-12-22');
  assert.equal(I.dateDans('envoyer 3 prods', o), null);
});

test('oui / non, auditeurs, montants', () => {
  for (const v of ['oui', 'Oui', 'O', 'x', '✓', '✅', true, 1, 'OK', 'oui (22/12)']) assert.equal(I.lireOuiNon(v), 1, String(v));
  for (const v of ['non', 'N', false, 0, '❌', 'pas encore', 'en attente', 'jamais']) assert.equal(I.lireOuiNon(v), 0, String(v));
  assert.equal(I.lireOuiNon('peut-être'), null);
  assert.equal(I.lireOuiNon('à trier', /trie/), 0);
  assert.equal(I.lireOuiNon('trié', /trie/), 1);
  for (const [v, n] of [['4 500', 4500], ['4\u202f500', 4500], ['4.500', 4500], ['4,5k', 4500], ['4.5 K', 4500], ['12k', 12000], ['1,2M', 1200000], ['~3000 auditeurs/mois', 3000], [2400.4, 2400], ['3000-4000', null], ['beaucoup', null]]) assert.equal(I.lireAuditeurs(v), n, String(v));
  for (const [v, n] of [['60 €', 60], ['60€', 60], ['1 250,50 €', 1250.5], ['60 euros wav', 60], ['offert', 0], [120, 120], ['60 € ou 120 €', null], ['à voir', null]]) assert.equal(I.lireMontant(v), n, String(v));
});

test('étapes : proches acceptées, douteuses refusées', () => {
  for (const [v, e] of [['ecoute ok', 'Écoute OK'], ['payé/livré', 'Payé / livré'], ['2. Pack envoyé', 'Pack envoyé'], ['🟢 ÉCOUTE OK', 'Écoute OK'], ['vendu', 'Payé / livré'], ['maquette', 'Maquette reçue'], ['À CONTACTER', 'À contacter'], ['en pause', 'Pause']]) assert.equal(I.lireEtape(v)?.etape, e, v);
  for (const v of ['pas livré', 'pack payé', 'mystère', '']) assert.equal(I.lireEtape(v), null, v);
  assert.equal(I.lireEtape('Écoute OK').sure, true);
  assert.equal(I.lireEtape('vendu').sure, false);
});

function lire(texte, noms = ['demo_x']) {
  const avertissements = [];
  const messages = I.lireDiscussion(texte, { ou: 'd.md', noms, maintenant, avertir: (t) => avertissements.push(t) });
  return { messages, avertissements };
}

test('discussion : la forme exacte du document', () => {
  const { messages, avertissements } = lire('- [2026-12-22 10:14] **lui** : texte\n- [2026-12-22 10:15] **2ksno** : ok : on fait ça **vite**\n- [2026-12-22 10:16] **lui** : [reel] @autre_compte');
  assert.deepEqual(messages, [
    { auteur: 'lui', texte: 'texte', date: '2026-12-22 10:14' },
    { auteur: '2ksno', texte: 'ok : on fait ça **vite**', date: '2026-12-22 10:15' },
    { auteur: 'lui', texte: '[reel] @autre_compte', date: '2026-12-22 10:16' },
  ]);
  assert.deepEqual(avertissements, []);
});

test('discussion : une ligne [vocal 0:12] ou une date dans un texte n’est pas un message', () => {
  const { messages } = lire('- [2026-12-22 10:14] **lui** : yo\n[vocal 0:12]\n  22/12 rdv : ok\n  - [image] lol : x');
  assert.equal(messages.length, 1);
  assert.equal(messages[0].texte, 'yo\n[vocal 0:12]\n22/12 rdv : ok\n- [image] lol : x');
});

test('discussion : même minute gardée dans l’ordre, pseudo de l’artiste accepté', () => {
  const { messages } = lire('- [2026-12-22 10:14] **demo_x_** : a\n- [2026-12-22 10:14] **@Demo_X** : b', ['demo_x_', 'demo_x']);
  assert.deepEqual(messages.map((m) => [m.auteur, m.texte]), [['lui', 'a'], ['lui', 'b']]);
});

test('encodages : BOM, UTF-16, Windows-1252, fichier mélangé', () => {
  const t = 'é’€\nà';
  assert.equal(I.decoder(Buffer.from(`\ufeff${t}`)), t);
  assert.equal(I.decoder(Buffer.from(`\ufeff${t}`, 'utf16le')), t);
  assert.equal(I.decoder(Buffer.from([0xe9, 0x20, 0x92, 0x80, 10, 0xe0])), 'é ’€\nà');
  assert.equal(I.decoder(Buffer.concat([Buffer.from('é’€\n'), Buffer.from([0xe0])])), t);
  assert.equal(I.decoder(Buffer.alloc(0)), '');
});

test('corrections : plusieurs écritures, le reste est gardé et signalé', () => {
  const avertissements = [];
  const r = I.lireRegles(`# Style\ncourt\n\n## Corrections de Sno\n- « a b » → « c »\n- "d" -> "e"\n1. Avant : f\n   Après : g\n- 20/12/2026 : ~~h~~ → i\n- noter autre chose\n\n## Autre partie\nfin`, { ou: 'dm.md', maintenant, avertir: (t) => avertissements.push(t) });
  assert.deepEqual(r.corrections.map((c) => [c.avant, c.apres]), [['a b', 'c'], ['d', 'e'], ['f', 'g'], ['h', 'i']]);
  assert.equal(r.corrections[3].date, '2026-12-20');
  assert.match(r.dm, /court[\s\S]*noter autre chose[\s\S]*Autre partie\nfin$/);
  assert.equal(avertissements.length, 1);
});
