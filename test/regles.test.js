'use strict';
// Les règles de Sno : un fichier à part, repris dans la base au démarrage ou choisi à la main.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Service = require('../src/core/service');
const { chemins: cheminsDe, ecrireFichier } = require('../src/main/chemins');
const { reprendreAuDemarrage, reprendreFichier } = require('../src/main/regles');
const { analyser } = require('../src/core/importeur');
const { lireRegles } = require('../src/core/regles');
const { FICHIER, dossierTemp } = require('./essai');

function neuf(t) {
  const { dossier, fermer } = dossierTemp(t);
  const c = cheminsDe(dossier);
  const livrees = path.join(c.donnees, 'livrees.json');
  const poser = (x) => ecrireFichier(livrees, typeof x === 'string' ? x : JSON.stringify(x));
  let s = null;
  const erreurs = [];
  /** Comme au démarrage de l'application. */
  const demarrer = (avecFichier = true) => {
    s?.fermer();
    s = Service.ouvrir({ fichier: c.base, maintenant: () => '2026-12-21 12:00' });
    reprendreAuDemarrage({ service: s, chemins: c, livrees: avecFichier ? livrees : null, surErreur: (e) => erreurs.push(e.message) });
    return s;
  };
  fermer(() => s?.fermer());
  return { c, livrees, poser, demarrer, erreurs };
}
const variante = (reglages, plus) => ({ ...FICHIER, ...plus, reglages: { ...FICHIER.reglages, ...reglages } });

test('au démarrage : reprises une fois, gardées par les versions publiques qui suivent', (t) => {
  const { c, poser, demarrer } = neuf(t);
  assert.equal(demarrer().etatRegles().etat, 'neutres');
  poser(FICHIER);
  assert.equal(demarrer().etatRegles().etat, 'ok');
  assert.ok(fs.existsSync(c.regles));
  const s = demarrer(false);
  assert.deepEqual(s.textes(), FICHIER.textes);
  assert.equal(s.routines().length, FICHIER.routines.length);
});

test('une ancienne sauvegarde remise ou une base neuve retrouvent les dernières règles', (t) => {
  const { c, poser, demarrer } = neuf(t);
  poser(FICHIER);
  demarrer().fermer();
  for (const x of ['', '-wal', '-shm']) fs.rmSync(c.base + x, { force: true });
  assert.equal(demarrer(false).etatRegles().etat, 'ok');
});

test('une sauvegarde d’avant un nouveau fichier de règles ne fait pas oublier ce qu’il interdit', (t) => {
  const { c, poser, demarrer } = neuf(t);
  poser(FICHIER);
  let s = demarrer();
  s.creerArtiste({ pseudo: 'essai_ami' });
  s.changerReglages({ delai_relance: 9 });
  const sauvegarde = path.join(c.donnees, 'sauvegarde.db');
  s.sauvegarder({ destination: sauvegarde });
  const interdits = [...FICHIER.reglages.comptes_interdits, 'nouvel_interdit'];
  poser(variante({ comptes_interdits: interdits, prix_autorises: [61] }));
  demarrer().fermer();
  const remettre = () => { for (const x of ['', '-wal', '-shm']) fs.rmSync(c.base + x, { force: true }); fs.copyFileSync(sauvegarde, c.base); };
  for (const avecFichier of [false, true]) { // par une version publique, puis par celle qui a le fichier
    s.fermer();
    remettre();
    s = demarrer(avecFichier);
    assert.deepEqual([s.etatRegles().etat, s.reglages().comptes_interdits, s.reglages().prix_autorises, s.reglages().delai_relance], ['ok', interdits, [61], 9]);
    assert.throws(() => s.creerArtiste({ pseudo: 'nouvel_interdit' }), /compte interdit/);
    assert.ok(JSON.parse(fs.readFileSync(c.regles, 'utf8')).reglages.comptes_interdits.includes('nouvel_interdit'));
    const vues = () => s.artiste({ pseudo: 'essai_ami' }) && s.regles();
    const avant = vues();
    s = demarrer(avecFichier);
    assert.deepEqual(vues(), avant, 'reprises une seule fois');
  }
});

test('le plus récent gagne : l’ancien fichier de l’installateur ne remplace pas la copie', (t) => {
  const { c, poser, demarrer } = neuf(t);
  poser(FICHIER);
  const s = demarrer();
  const choisi = path.join(c.donnees, 'choisi.json');
  fs.writeFileSync(choisi, JSON.stringify(variante({ prix_autorises: [61] })));
  reprendreFichier({ service: s, chemins: c, fichier: choisi });
  s.fermer();
  for (const x of ['', '-wal', '-shm']) fs.rmSync(c.base + x, { force: true });
  assert.deepEqual(demarrer().reglages().prix_autorises, [61]); // base neuve, et l'installateur a toujours l'ancien fichier
  assert.deepEqual(demarrer().reglages().prix_autorises, [61]);
});

test('un fichier choisi par Sno n’est pas remplacé par celui de l’installateur déjà repris ; un nouveau l’est', (t) => {
  const { c, poser, demarrer } = neuf(t);
  poser(FICHIER);
  const s = demarrer();
  const choisi = path.join(c.donnees, 'choisi.json');
  fs.writeFileSync(choisi, JSON.stringify(variante({ prix_autorises: [61] })));
  assert.equal(reprendreFichier({ service: s, chemins: c, fichier: choisi }).etat, 'ok');
  assert.deepEqual(demarrer().reglages().prix_autorises, [61]);
  poser(variante({ prix_autorises: [62] }));
  assert.deepEqual(demarrer().reglages().prix_autorises, [62]);
});

test('ce que Sno a changé gagne : réglages, textes, routine ; une nouvelle interdiction s’ajoute à sa liste', (t) => {
  const { poser, demarrer } = neuf(t);
  poser(FICHIER);
  let s = demarrer();
  const [cafe, tri] = s.routines();
  s.modifierRoutine({ id: cafe.id, titre: 'Boire un thé' });
  s.changerReglages({ prix_autorises: [99], comptes_interdits: FICHIER.reglages.comptes_interdits.slice(1) });
  s.changerTexte({ cle: 'dm', texte: 'mon style' });
  const [r1, r2, ...reste] = FICHIER.routines;
  poser(variante({ prix_autorises: [61], comptes_interdits: [...FICHIER.reglages.comptes_interdits, 'essai_nouveau'] },
    { textes: { ...FICHIER.textes, dm: 'neuf', vente: 'vente neuve' }, routines: [{ ...r1, titre: 'Café' }, { ...r2, titre: 'Tout trier' }, ...reste.slice(1)] }));
  s = demarrer();
  assert.deepEqual(s.reglages().prix_autorises, [99]);
  assert.deepEqual(s.reglages().comptes_interdits, [...FICHIER.reglages.comptes_interdits.slice(1), 'essai_nouveau']); // celui que Sno a retiré ne revient pas
  assert.deepEqual([s.textes().dm, s.textes().vente], ['mon style', 'vente neuve']);
  const routine = (cle) => s.routines().find((r) => r.cle === cle);
  assert.deepEqual([routine('cafe').titre, routine('tri').titre, routine('tri').id, routine('semaine').actif], ['Boire un thé', 'Tout trier', tri.id, 0]);
  // L'ancien texte de départ, enregistré tel quel, suit le nouveau.
  s.changerTexte({ cle: 'dm', texte: FICHIER.textes.dm });
  assert.equal(s.textes().dm, 'neuf');
});

test('un fichier abîmé ou étranger : l’application s’ouvre, et rien ne change', (t) => {
  const { c, poser, demarrer, erreurs } = neuf(t);
  poser('{ pas du json');
  assert.equal(demarrer().etatRegles().etat, 'neutres');
  poser({ ...FICHIER, format: 'autre' });
  assert.equal(demarrer().etatRegles().etat, 'neutres');
  assert.match(erreurs.join(), /pas un bon fichier/);
  poser(FICHIER);
  const s = demarrer();
  const f = path.join(c.donnees, 'x.json');
  const { dm, ...sansDm } = FICHIER.textes;
  for (const [contenu, motif] of [
    ['yo', /ne se lit pas/], ['[]', /bon fichier/], [{ ...FICHIER, version: 2 }, /plus récente/], [variante({ prix_autorises: ['60'] }), /prix_autorises/],
    [variante({ comptes_interdits: ['@Pas Bon'] }), /comptes_interdits/], [variante({ delai_relance: 9999 }), /delai_relance/], [variante({}, { textes: sansDm }), /texte dm/],
    [variante({}, { routines: [{ cle: 'x', titre: 'x', jours: [9] }] }), /routine/], ['x'.repeat(1024 * 1024 + 1), /trop gros/],
  ]) {
    fs.writeFileSync(f, typeof contenu === 'string' ? contenu : JSON.stringify(contenu));
    assert.throws(() => reprendreFichier({ service: s, chemins: c, fichier: f }), (e) => e instanceof Service.ErreurMetier && motif.test(e.message), String(motif));
  }
  assert.deepEqual(s.reglages().prix_autorises, FICHIER.reglages.prix_autorises);
});

test('l’import écarte les comptes interdits des règles et reconnaît sa routine', async (t) => {
  const { c } = neuf(t);
  const d = path.join(c.donnees, 'ancien');
  const ecrire = (nom, x) => { const f = path.join(d, nom); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, x); };
  ecrire('clients/essai_interdit/discussion.md', '- [2026-12-20 10:00] **lui** : yo\n');
  ecrire('regles/vente.md', FICHIER.textes.vente);
  const r = await analyser(d, { maintenant: '2026-12-21 12:00', regles: lireRegles(FICHIER) });
  assert.deepEqual([r.artistes, r.textes], [[], {}]);
  assert.match(r.avertissements.join('\n'), /@essai_interdit est un compte interdit/);
});
