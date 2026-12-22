import test from 'node:test';
import assert from 'node:assert/strict';
import * as F from '../src/renderer/js/format.js';

test('dates', () => {
  assert.equal(F.dateCourte('2026-12-21 14:05', '2026-12-31'), '21/12');
  assert.equal(F.dateCourte('2025-12-21', '2026-12-31'), '21/12/25');
  assert.equal(F.dateCourte(null), '');
  assert.equal(F.dateLongue('2027-01-01'), 'vendredi 1er janvier 2027');
  assert.equal(F.dateLongue('2026-12-21', '2026-12-30'), 'lundi 21 décembre');
  assert.equal(F.ajouterJours('2026-12-31', 1), '2027-01-01');
  assert.equal(F.ajouterJours('2026-10-25', 1), '2026-10-26');
  assert.equal(F.relatif('2026-12-22', '2026-12-21'), 'demain');
  assert.equal(F.relatif('2026-12-18 23:59', '2026-12-21'), 'il y a 3 jours');
  assert.equal(F.relatif('2026-11-01', '2026-12-21'), 'le 01/11');
  assert.equal(F.quandPrecis('2026-12-20 09:05', '2026-12-21'), 'hier à 09:05');
  assert.equal(F.quandPrecis('2026-12-20', '2026-12-21'), 'hier');
});

test('montants et pluriels', () => {
  assert.match(F.euros(1000), /^1\s000\s€$/u);
  assert.equal(F.pluriel(0, 'trié'), '0\u00a0trié');
  assert.equal(F.pluriel(2, 'trié'), '2\u00a0triés');
});

test('liste des messages : la durée, comme dans une messagerie ; une initiale lisible', () => {
  const T = '2026-12-21 14:32';
  const attendus = { '2026-12-21 14:32': 'maintenant', '2026-12-21 14:27': '5 min', '2026-12-21 12:00': '2 h', '2026-12-20 16:00': '22 h', '2026-12-18 10:00': '3 j', '2026-12-04 10:00': '2 sem' };
  for (const [t, attendu] of Object.entries(attendus)) assert.equal(F.ilYA(t, T).replace(/\s/gu, ' '), attendu, t);
  assert.equal(F.ilYA('2026-12-21 14:40', T), 'maintenant', 'une horloge en avance ne donne pas de durée négative');
  assert.ok(!F.ilYA(null, T));
  assert.equal(F.initiale('nuit.verte'), 'N');
  assert.equal(F.initiale('_7even'), '7');
  assert.equal(F.initiale('___').length, 1);
});

test('le temps au milieu d’une discussion : l’heure, hier, le jour, puis la date', () => {
  const lu = (t) => F.momentDuFil(t, '2026-12-21').replace(/\s/gu, ' ');
  assert.equal(lu('2026-12-21 09:05'), '09:05');
  assert.equal(lu('2026-12-20 09:05'), 'Hier 09:05');
  assert.equal(lu('2026-12-17 21:40'), 'Jeu. 21:40');
  assert.equal(lu('2026-12-02 09:05'), '2 déc. 09:05');
  assert.match(lu('2025-12-02 09:05'), /2025/);
});

test('la teinte d’un artiste ne change jamais, et varie d’un artiste à l’autre', () => {
  const noms = ['nuit.verte', 'vallon98', 'pluie_acide', 'aube.lente', 'mira.solene', 'oz_fantome', 'kobalt.77'];
  assert.deepEqual(noms.map(F.teinte), noms.map(F.teinte));
  assert.ok(noms.every((n) => F.teinte(n) >= 0 && F.teinte(n) < 360));
  assert.ok(new Set(noms.map(F.teinte)).size >= 4);
});

test('deux artistes de même initiale ont une deuxième lettre différente', () => {
  const d = F.deuxiemes(['nuit.verte', 'nuage', 'vallon98', 'faux1', 'faux2', 'x', 'x_']);
  assert.deepEqual([d.get('nuit.verte'), d.get('nuage'), d.has('vallon98')], ['V', 'U', false]);
  assert.notEqual(d.get('faux1'), d.get('faux2'));
  assert.deepEqual(F.deuxiemes(['faux2', 'faux1']), F.deuxiemes(['faux1', 'faux2']), 'l’ordre de la liste ne change rien');
});

test('liens : https seulement, sans la ponctuation autour', () => {
  assert.deepEqual(F.morceaux('va sur https://a.fr/x?y=1. ok'), [{ texte: 'va sur ' }, { url: 'https://a.fr/x?y=1' }, { texte: '. ok' }]);
  assert.deepEqual(F.morceaux('http://a.fr javascript:alert(1)'), [{ texte: 'http://a.fr javascript:alert(1)' }]);
  assert.deepEqual(F.morceaux(''), []);
});

test('crochets', () => {
  assert.ok(F.aDesCrochets('tiens [lien]'));
  assert.ok(!F.aDesCrochets('tiens'));
  assert.ok(!F.aDesCrochets(null));
});

test('il ou elle', () => {
  const phrase = (femme) => { const { Il, sil, e } = F.accord(femme); return `${Il} revient tout${e} seul${e} ${sil} écrit`; };
  assert.equal(phrase(0), 'Il revient tout seul s’il écrit');
  assert.equal(phrase(1), 'Elle revient toute seule si elle écrit');
  assert.equal(F.accord(undefined).il, 'il');
});
