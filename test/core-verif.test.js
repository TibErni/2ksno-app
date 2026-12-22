'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { verifier, montants, aDesCrochets } = require('../src/core/verif');
const { REGLAGES, REGLES, FICHIER } = require('./essai');
const { lireRegles } = require('../src/core/regles');

const v = (texte, artiste = { etape: 'Maquette reçue', femme: 0 }, dernier_lui) => verifier(texte, { artiste, reglages: REGLAGES, dernier_lui });
const refuse = (texte, motif, artiste) => assert.match(v(texte, artiste).erreurs.join(' | '), motif, texte);
const passe = (texte, artiste) => assert.deepEqual(v(texte, artiste).erreurs, [], texte);

test('texte vide et feu', () => {
  refuse('   ', /vide/);
  refuse('trop chaud 🔥', /🔥/);
  passe('trop chaud ⌨️ 🙏');
});

test('« dis-moi » sous toutes ses formes', () => {
  for (const t of ['dis-moi laquelle', 'Dis moi laquelle', 'DIS-MOI', 'dis‑moi tout', 'dis  moi', 'allez dis’moi']) refuse(t, /tu me dis/);
  passe('tu me dis celle que tu veux');
  passe('tu me redis ça');
});

test('noms interdits en mot entier : Zel est refusé, Zelda passe', () => {
  for (const t of ['zel m’a dit', 'avec ZEL.', 'bidulo est chaud', "l'autre jour ondin, le gars"]) refuse(t, /ne jamais citer/);
  for (const t of ['zelda est chaude', 'le grand azel', 'ondine', 'bidulot']) passe(t);
});

test('prix : seulement la grille', () => {
  for (const t of ['60 €', '120€', '220 / 310 / 380 €', '75 euros', '520 eur', '60,00 €']) passe(`c'est ${t}`);
  refuse("allez 20 € la prod", /20 € n'est pas/);
  refuse('45€', /45 €/);
  refuse('1 000 €', /1000 €/);
  refuse('c’est 49,90 euros', /49,9 €/);
  refuse('60/65 €', /65 €/);
  refuse('€35', /35/);
  passe('3 prods à 60 €');
  passe('60 € les 2 premières, sorti en 2026');
  assert.deepEqual(montants('https://x.fr/20€ et 60 €'), [60]);
});

test('« frérot » refusé seulement si l’artiste est une femme', () => {
  refuse('yoo Frérot', /frérot/, { etape: 'Écoute OK', femme: 1 });
  refuse('yoo frerot', /frérot/, { etape: 'Écoute OK', femme: 1 });
  passe('yoo frérot', { etape: 'Écoute OK', femme: 0 });
  passe('yoo la famille', { etape: 'Écoute OK', femme: 1 });
});

test('une seule question, sans compter les liens', () => {
  refuse('ça va ? tu poses quand ?', /2 questions/);
  passe('tu poses quand ???');
  passe('tu poses quand ?! ⌨️');
  passe('écoute https://untitled.stream/lib?pack=3&t=1 tu me dis celle que tu veux ?');
  passe('voilà untitled.stream/a?b=1 tu poses quand ?');
  refuse('t’as écouté https://exemple.com/a? et tu poses quand ?', /2 questions/);
});

test('phrases à éviter : elles viennent des règles, jamais du code', () => {
  const phrases = REGLES.phrases_interdites;
  const erreurs = (t, p = phrases) => verifier(t, { reglages: REGLAGES, phrases: p }).erreurs;
  assert.deepEqual(erreurs("ON A CROISÉ hier ton chat"), ['ne pas parler de son chat']);
  assert.deepEqual(erreurs('j’ai vu ton chat'), ['ne pas parler de son chat'], 'quelle que soit l’apostrophe');
  assert.deepEqual(erreurs("j'ai vu ta mère. ton chat aussi"), []);
  assert.deepEqual(verifier('j’ai vu ton chat', { reglages: REGLAGES }).erreurs, [], 'sans règles, rien');
  // Un motif illisible, ou qui interdirait tout, est refusé avec le fichier.
  for (const x of [{ motif: '(', message: 'x' }, { motif: 'a*', message: 'x' }, { motif: 'a', message: '' }, { motif: 'a'.repeat(2001), message: 'x' }, 'a']) {
    assert.throws(() => lireRegles({ ...FICHIER, phrases_interdites: [x] }), /phrases interdites/);
  }
  const { phrases_interdites, ...ancien } = FICHIER;
  assert.deepEqual(lireRegles(ancien).phrases_interdites, [], 'facultatif');
});

test('avertissements', () => {
  const a = (t, artiste, d) => v(t, artiste, d).avertissements.join(' | ');
  assert.match(a('voilà : [lien]'), /crochets/);
  assert.match(a('la prod c’est 60 €', { etape: 'Pack envoyé' }), /avant une écoute/);
  assert.doesNotMatch(a('la prod c’est 60 €', { etape: 'Écoute OK' }), /avant une écoute/);
  assert.match(a('je peux te faire le mix', { etape: 'Écoute OK' }), /mix/);
  assert.doesNotMatch(a('je peux te faire le mix', { etape: 'Écoute OK' }, 'tu fais le mixage aussi ?'), /mix/);
  assert.doesNotMatch(a('ta mixtape est folle', { etape: 'Écoute OK' }), /mix/);
  assert.match(a('Yoo'), /majuscule/);
  assert.match(a('t’as vu mon message ?'), /tu as vu mon message/);
  assert.match(a('envoie-moi la maquette'), /question datée/);
  assert.doesNotMatch(a('envoie-moi la maquette, tu penses poser dessus quand ?'), /question datée/);
  assert.equal(aDesCrochets('ok [lien'), true);
});

test('un premier contact et une réponse bien écrits passent', () => {
  const premier = "yoo frérot ! j'écoute ton dernier son en boucle, orbite c'est lourd. jt'ai mis 2 prods de côté, tu me dis celle que tu préfères : [lien]";
  const ecoute = "content qu'orbite te plaise frérot. envoie-moi la maquette quand elle est prête. la prod seule c'est 60 € en wav ⌨️ tu poses quand ?";
  assert.deepEqual(v(premier, { etape: 'À contacter', femme: 0 }), { erreurs: [], avertissements: ['des [crochets] restent à remplir'] });
  assert.deepEqual(v(ecoute, { etape: 'Écoute OK', femme: 0 }), { erreurs: [], avertissements: [] });
});

test('nom interdit écrit avec un accent', () => {
  refuse('j’ai bossé avec Bidûlo', /ne jamais citer Bidulo/);
  passe('la qualité, là');
});

test('avertissements : prix sans €, remise, cadeau, « tu as eu mon message »', () => {
  const a = (t) => v(t).avertissements.join(' | ');
  for (const t of ['jte l’offre gratos frérot', 'c’est cadeau', 'jte fais -50%', 'une petite réduction pour toi', 'la 2e est offerte']) assert.match(a(t), /c'est Sno qui décide/, t);
  assert.match(a('vas-y jte la fais à 20 frérot'), /20 : si c'est un prix/);
  assert.match(a('jte la fais 30e'), /30 : si c'est un prix/);
  for (const t of ['t’as pu voir mon message ?', 'tu as eu mon message ?', 'as-tu reçu mes messages']) assert.match(a(t), /tu as vu mon message/, t);
  for (const t of ['jte la fais à 60', 'chaud à 100 %', 'la 2e est lourde', 'on fait ça à 20h', 'je passe à 15h', 'jt’ai fait 3 prods à 140 bpm', 'l’offre tient toujours', 't’as pu écouter le pack ?', 'je te fais le mix à distance']) assert.equal(a(t), '', t);
});

test('promesse : signalée, jamais bloquée', () => {
  const promesse = (t) => /promesse/.test(v(t).avertissements.join());
  for (const t of ['jte promets le mix demain', 'promis je t’envoie ça', 'je te garantis que ça part', 'jte fais ça demain sans faute']) assert.equal(promesse(t), true, t);
  for (const t of ['comme promis voilà le pack', 'jte promets rien', 'je t’avais promis une prod, la voilà', 'un compromis', 'jte fais un retour']) assert.equal(promesse(t), false, t);
  passe('jte promets le mix demain');
});
