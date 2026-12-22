'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../src/core/dates');
const { calculer } = require('../src/core/calculs');
const { REGLAGES } = require('./essai');

test('jours en calendrier : heure d’été, heure d’hiver, passage d’année, bissextile', () => {
  assert.equal(D.ajouterJours('2027-03-27', 1), '2027-03-28');
  assert.equal(D.ajouterJours('2027-03-28', 1), '2027-03-29');
  assert.equal(D.ajouterJours('2026-10-24', 3), '2026-10-27');
  assert.equal(D.ajouterJours('2026-12-30', 3), '2027-01-02');
  assert.equal(D.ajouterJours('2027-01-01', -1), '2026-12-31');
  assert.equal(D.ajouterJours('2028-02-28', 1), '2028-02-29');
  assert.equal(D.ecartJours('2027-03-27', '2027-03-29'), 2);
  assert.equal(D.ecartJours('2026-12-22', '2026-12-20'), -2);
  assert.equal(D.ajouterMinutes('2026-12-31 23:55', 10), '2027-01-01 00:05');
  assert.equal(D.jourSemaine('2026-12-21'), 1);
  assert.equal(D.jourSemaine('2026-12-27'), 7);
});

test('lecture stricte des dates', () => {
  assert.equal(D.estDate('2026-02-30'), false);
  assert.equal(D.estDate('2026-2-3'), false);
  assert.equal(D.lireDateHeure('2026-12-22T10:14:33'), '2026-12-22 10:14');
  assert.equal(D.lireDateHeure('2026-12-22'), null);
  assert.equal(D.lireDateHeure('2026-12-22 25:00'), null);
  assert.equal(D.lireDate('2026-12-22 10:14'), '2026-12-22');
  assert.equal(D.lireDate('demain'), null);
  assert.equal(D.maintenant(new Date(2026, 0, 5, 3, 7)), '2026-01-05 03:07');
  assert.equal(D.court('2027-01-03', '2026-12-30'), '03/01/2027');
});

test('une relance traverse le changement d’heure et l’année sans se décaler', () => {
  const artiste = { etape: 'Écoute OK', invitation: 1, relances: 0, cree_le: '2026-01-01 10:00' };
  const relance = (date) => calculer(artiste, [{ auteur: 'lui', texte: 'a', date: '2026-01-02 10:00' }, { auteur: '2ksno', texte: 'b', date }], '2028-01-01 00:00', REGLAGES).relance_le;
  assert.equal(relance('2027-03-26 23:59'), '2027-03-29');
  assert.equal(relance('2026-10-23 00:01'), '2026-10-26');
  assert.equal(relance('2026-12-30 23:00'), '2027-01-02');
});
