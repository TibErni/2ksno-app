import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ouvrir, vider } = require('./essai.js');
const { chemins } = require('../src/main/chemins.js');
const { creerSauvegardes, preparerRemise, restaurer, lister } = require('../src/main/sauvegardes.js');
const { ouvrirAvecSecours, RESTAURER, REESSAYER, ZERO, QUITTER } = require('../src/main/ouverture.js');
const D = require('../src/core/dates.js');

function preparer(t, { artiste = true } = {}) {
  const racine = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-sauv-'));
  const c = chemins(path.join(racine, 'donnees'));
  const horloge = { m: '2026-12-21 09:00' };
  const service = ouvrir({ fichier: c.base, maintenant: () => horloge.m });
  if (artiste) service.creerArtiste({ pseudo: 'demo_un' });
  const erreurs = [];
  const s = creerSauvegardes({ service, chemins: c, maintenant: () => horloge.m, surErreur: (e) => erreurs.push(e) });
  t.after(() => { service.fermer(); vider(racine); });
  return { racine, c, horloge, service, s, erreurs };
}
const noms = (d) => lister(d).map((x) => x.nom).sort();

test('une sauvegarde par jour, 14 gardées, celles à la main à part', (t) => {
  const { c, horloge, s } = preparer(t);
  const main = s.manuelle();
  assert.equal(main.nom, '2ksno-2026-12-21 09h00.db');
  assert.equal(main.auto, false);
  for (let i = 0; i < 20; i++) {
    horloge.m = `${D.ajouterJours('2026-12-21', i)} 09:00`;
    assert.ok(s.quotidienne());
    assert.equal(s.quotidienne(), null, 'une seule par jour');
  }
  const restantes = noms(c.sauvegardes);
  assert.equal(restantes.length, 15);
  assert.ok(restantes.includes('2ksno-2027-01-09.db') && restantes.includes('2ksno-2026-12-27.db') && restantes.includes(main.nom));
  assert.ok(!restantes.includes('2ksno-2026-12-26.db'));
  const copie = ouvrir({ fichier: path.join(c.sauvegardes, '2ksno-2027-01-09.db') });
  assert.equal(copie.artistes().length, 1);
  copie.fermer();
});

test('une base vide ne chasse pas les anciennes ; un échec est dit', (t) => {
  const vide = preparer(t, { artiste: false });
  assert.equal(vide.s.quotidienne(), null);
  assert.deepEqual(noms(vide.c.sauvegardes), []);
  const { c, s, erreurs } = preparer(t);
  fs.writeFileSync(c.sauvegardes, 'un fichier à la place du dossier');
  assert.equal(s.quotidienne(), null);
  assert.match(s.etat().probleme, /a échoué/);
  assert.equal(erreurs.length, 1);
  fs.rmSync(c.sauvegardes);
  s.quotidienne();
  assert.equal(s.etat().probleme, null);
});

test('copie de la semaine : disque absent, retour, 7 jours, fichiers des artistes', async (t) => {
  const { racine, c, horloge, service, s, erreurs } = preparer(t);
  const disque = path.join(racine, 'disque externe', 'mes copies');
  await s.copier();
  assert.equal(s.etat().copie.etat, null, 'rien de choisi, rien à dire');
  service.changerReglages({ copie_dossier: disque });
  await s.copier();
  assert.equal(s.etat().copie.etat, 'absent');
  assert.match(s.etat().copie.message, /débranché/);
  assert.equal(fs.existsSync(path.join(racine, 'disque externe')), false, 'on ne crée pas un faux disque');
  assert.equal(erreurs.length, 0);

  fs.mkdirSync(disque, { recursive: true });
  const prods = path.join(c.artistes, 'demo_un', 'prods');
  fs.mkdirSync(prods, { recursive: true });
  fs.writeFileSync(path.join(prods, 'a.wav'), 'son');
  await Promise.all([s.copier(), s.copier()]);
  const cible = path.join(disque, '2KSNO-copie');
  assert.deepEqual({ ...s.etat().copie, message: null }, { dossier: disque, derniere: '2026-12-21 09:00', etat: 'ok', message: null });
  assert.deepEqual(noms(cible), ['2ksno-2026-12-21.db']);
  assert.equal(fs.readFileSync(path.join(cible, 'artistes', 'demo_un', 'prods', 'a.wav'), 'utf8'), 'son');

  horloge.m = '2026-12-27 23:00';
  await s.copier();
  assert.equal(noms(cible).length, 1, 'pas encore 7 jours');
  fs.writeFileSync(path.join(prods, 'b.wav'), 'autre');
  fs.rmSync(path.join(prods, 'a.wav'));
  horloge.m = '2026-12-28 00:10';
  await s.copier();
  assert.equal(noms(cible).length, 2);
  assert.deepEqual(fs.readdirSync(path.join(cible, 'artistes', 'demo_un', 'prods')).sort(), ['a.wav', 'b.wav'], 'la copie ne supprime rien');
});

test('choisir la copie : tout de suite, et jamais dans les données elles-mêmes', async (t) => {
  const { racine, c, s } = preparer(t);
  await assert.rejects(s.choisirCopie(c.donnees), /ailleurs/);
  await assert.rejects(s.choisirCopie(path.join(c.donnees, 'sauvegardes')), /ailleurs/);
  const voisin = path.join(racine, 'donnees2');
  fs.mkdirSync(voisin);
  assert.equal((await s.choisirCopie(voisin)).copie.etat, 'ok');
});

/** Abîme la base et joue les réponses de Sno. */
async function secours(c, reponses) {
  const questions = [];
  const service = await ouvrirAvecSecours({
    chemins: c, surErreur() {},
    demander: async (q) => {
      questions.push(q);
      const r = reponses.shift();
      const choix = typeof r === 'function' ? r() : r;
      assert.ok(q.choix.includes(choix), `${choix} absent de ${q.choix}`);
      return choix;
    },
  });
  return { service, questions };
}

test('base abîmée : proposer la sauvegarde, garder le fichier abîmé', async (t) => {
  const { c, s, service } = preparer(t);
  s.quotidienne();
  service.fermer();
  fs.writeFileSync(c.base, 'ceci n\'est pas une base '.repeat(100));
  const non = await secours(c, [QUITTER]);
  assert.equal(non.service, null);
  assert.match(non.questions[0].message, /abîmé/);
  assert.match(fs.readFileSync(c.base, 'utf8'), /^ceci/, 'rien n\'a bougé sans accord');

  const oui = await secours(c, [RESTAURER, 'OK']);
  assert.equal(oui.service.artistes()[0].pseudo, 'demo_un');
  oui.service.fermer();
  const cote = fs.readdirSync(c.donnees).find((n) => n.includes('mis-de-cote'));
  assert.match(fs.readFileSync(path.join(c.donnees, cote), 'utf8'), /^ceci/);
});

test('abîmée au milieu : elle s\'ouvre mais ne se lit plus', async (t) => {
  const { c, s, service } = preparer(t);
  for (let i = 0; i < 60; i++) service.ajouterMessage({ pseudo: 'demo_un', auteur: 'lui', texte: `message ${i} ${'x'.repeat(200)}`, date: `2026-12-20 10:${String(i).padStart(2, '0')}` });
  s.quotidienne();
  service.fermer();
  const f = fs.openSync(c.base, 'r+');
  const taille = fs.fstatSync(f).size;
  fs.writeSync(f, Buffer.alloc(taille - 4096, 0xab), 0, taille - 4096, 4096);
  fs.closeSync(f);
  const { service: bon, questions } = await secours(c, [RESTAURER, 'OK']);
  assert.match(questions[0].message, /abîmé/);
  assert.equal(bon.artiste({ pseudo: 'demo_un' }).messages.length, 60);
  bon.fermer();
});

test('dernière sauvegarde abîmée aussi : prendre celle d\'avant', async (t) => {
  const { c, s, horloge, service } = preparer(t);
  s.quotidienne();
  horloge.m = '2026-12-22 09:00';
  s.quotidienne();
  service.fermer();
  fs.writeFileSync(path.join(c.sauvegardes, '2ksno-2026-12-22.db'), 'abîmée');
  assert.equal(restaurer(c).nom, '2ksno-2026-12-21.db');
  fs.writeFileSync(path.join(c.sauvegardes, '2ksno-2026-12-21.db'), 'abîmée');
  const avant = fs.readFileSync(c.base);
  assert.throws(() => restaurer(c), /Aucune sauvegarde lisible/);
  assert.deepEqual(fs.readFileSync(c.base), avant);
  assert.deepEqual(fs.readdirSync(c.donnees).filter((n) => n.includes('restauration')), []);
});

test('base disparue ou vidée : ne pas repartir de zéro en silence', async (t) => {
  const { c, s, service } = preparer(t);
  s.quotidienne();
  service.fermer();
  fs.writeFileSync(c.base, '');
  const quitte = await secours(c, [QUITTER]);
  assert.match(quitte.questions[0].message, /disparu/);
  fs.rmSync(c.base);
  const zero = await secours(c, [ZERO]);
  assert.equal(zero.service.estVide(), true);
  zero.service.fermer();
  // Les anciennes sont rangées à part : les nouvelles sauvegardes ne les effaceront pas.
  assert.deepEqual(noms(c.sauvegardes), []);
  const [anciennes] = fs.readdirSync(c.sauvegardes);
  assert.match(anciennes, /^anciennes /);
  assert.equal(noms(path.join(c.sauvegardes, anciennes)).length, 1);
});

test('deux sauvegardes dans la même minute : aucune n\'écrase l\'autre, celle d\'avant import n\'est jamais effacée', (t) => {
  const { c, horloge, service, s } = preparer(t);
  const avant = s.avantImport();
  assert.equal(avant.nom, '2ksno-2026-12-21 09h00 avant import.db');
  assert.deepEqual([avant.avant_import, avant.auto], [true, false]);
  service.creerArtiste({ pseudo: 'demo_deux' });
  assert.equal(s.avantImport().nom, '2ksno-2026-12-21 09h00 avant import (2).db');
  assert.equal(s.manuelle().nom, '2ksno-2026-12-21 09h00.db');
  assert.equal(s.manuelle().nom, '2ksno-2026-12-21 09h00 (2).db');
  assert.equal(s.manuelle().avant_import, false);
  for (let i = 1; i < 20; i++) {
    horloge.m = `${D.ajouterJours('2026-12-21', i)} 09:00`;
    s.manuelle();
  }
  assert.equal(s.etat().liste.filter((x) => !x.avant_import).length, 14);
  assert.equal(s.etat().liste.filter((x) => x.avant_import).length, 2);
  assert.equal(preparerRemise(c, s.trouver(avant.nom)).artistes, 1, 'l\'état d\'avant est intact');
});

test('copie sur le disque : une base vide n\'y va pas, une copie du même jour n\'est pas remplacée', async (t) => {
  const { racine, horloge, service, s } = preparer(t);
  const disque = path.join(racine, 'disque externe');
  fs.mkdirSync(disque);
  await s.choisirCopie(disque);
  service.creerArtiste({ pseudo: 'demo_deux' });
  horloge.m = '2026-12-21 10:15';
  await s.choisirCopie(disque);
  assert.deepEqual(noms(path.join(disque, '2KSNO-copie')), ['2ksno-2026-12-21 10h15.db', '2ksno-2026-12-21.db']);
  const vide = preparer(t, { artiste: false });
  const etat = await vide.s.choisirCopie(disque);
  assert.equal(etat.copie.etat, 'vide');
  assert.equal(etat.copie.derniere, null, 'elle se fera dès qu\'il y a quelque chose');
  assert.equal(noms(path.join(disque, '2KSNO-copie')).length, 2);
});

test('remettre une sauvegarde choisie, après un arrêt brutal : les restes -wal et -shm s\'en vont', (t) => {
  const { racine, c, service, s } = preparer(t);
  const bonne = s.manuelle();
  service.creerArtiste({ pseudo: 'demo_deux' });
  // Ce qui reste sur le disque quand l'application est tuée : la base et son -wal.
  const tuee = chemins(path.join(racine, 'tuée'));
  fs.mkdirSync(tuee.donnees);
  for (const x of ['', '-wal', '-shm']) fs.copyFileSync(c.base + x, tuee.base + x);
  const remise = preparerRemise(tuee, path.join(c.sauvegardes, bonne.nom));
  assert.equal(remise.artistes, 1);
  const cote = remise.remplacer({ maintenant: '2026-12-21 09:00' });
  assert.deepEqual(fs.readdirSync(tuee.donnees).filter((n) => /^2ksno\.db/.test(n)), ['2ksno.db']);
  const relue = ouvrir({ fichier: tuee.base });
  assert.deepEqual(relue.artistes().map((a) => a.pseudo), ['demo_un']);
  relue.fermer();
  // La base d'un autre ordinateur, avec son -wal : rien n'y manque.
  const avecWal = preparerRemise(tuee, cote);
  assert.equal(avecWal.artistes, 2);
  avecWal.remplacer({ garder: false });
  assert.equal(fs.readdirSync(tuee.donnees).filter((n) => /mis-de-cote.*\.db$/.test(n)).length, 1, 'l\'ancien fichier, déjà sauvegardé, ne reste pas');
});

test('remettre : un mauvais fichier est refusé et rien ne bouge', (t) => {
  const { DatabaseSync } = require('node:sqlite');
  const { racine, c, s } = preparer(t);
  const avant = fs.readdirSync(c.donnees).sort();
  const faux = path.join(racine, 'photo.db');
  fs.writeFileSync(faux, 'pas une base '.repeat(500));
  assert.throws(() => preparerRemise(c, faux), /ne s'ouvre pas/);
  assert.throws(() => preparerRemise(c, path.join(racine, 'absent.db')), /ne s'ouvre pas/);
  const autre = path.join(racine, 'autre.db');
  const db = new DatabaseSync(autre);
  db.exec('CREATE TABLE x (y)');
  db.close();
  assert.throws(() => preparerRemise(c, autre), /vide/);
  assert.throws(() => preparerRemise(c, c.base), /déjà/);
  for (const nom of ['../2ksno.db', '2ksno-2020-01-01.db', undefined]) assert.throws(() => s.trouver(nom), /n'est plus là/);
  assert.deepEqual(fs.readdirSync(c.donnees).sort(), avant);
});

test('base vide avec une sauvegarde à côté (nouvel ordinateur) : proposer de la remettre', async (t) => {
  const { c, s, service } = preparer(t);
  const { nom } = s.manuelle();
  service.fermer();
  const neuf = preparer(t, { artiste: false });
  neuf.s.manuelle(); // vide aussi : ne compte pas
  neuf.service.fermer();
  const rien = await secours(neuf.c, []);
  assert.equal(rien.questions.length, 0);
  rien.service.fermer();
  fs.copyFileSync(path.join(c.sauvegardes, nom), path.join(neuf.c.sauvegardes, '2ksno-2026-12-20.db'));
  const oui = await secours(neuf.c, [RESTAURER, 'OK']);
  assert.match(oui.questions[0].message, /est vide, mais/);
  assert.equal(oui.service.artistes()[0].pseudo, 'demo_un');
  oui.service.fermer();
});

test('base verrouillée : attendre et réessayer', async (t) => {
  const { DatabaseSync } = require('node:sqlite');
  const { c, service } = preparer(t);
  service.fermer();
  const autre = new DatabaseSync(c.base);
  autre.exec('PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=DELETE; BEGIN EXCLUSIVE');
  const { service: bon, questions } = await secours(c, [() => { autre.exec('ROLLBACK'); autre.close(); return REESSAYER; }]);
  assert.match(questions[0].message, /utilisé par un autre programme/);
  assert.equal(bon.artistes().length, 1);
  bon.fermer();
});

test('premier lancement : aucune question', async (t) => {
  const { racine } = preparer(t);
  const { service, questions } = await secours(chemins(path.join(racine, 'neuf')), []);
  assert.equal(questions.length, 0);
  service.fermer();
});
