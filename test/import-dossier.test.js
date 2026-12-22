'use strict';
// Import d'anciens dossiers complets, fabriqués en trois styles.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ouvrir, ErreurMetier, REGLES } = require('./essai');
const { analyser } = require('../src/core/importeur');
const F = require('./fixtures/construire');

const maintenant = '2026-12-24 12:00';
const lire = (d) => analyser(d, { maintenant, regles: REGLES, comptesInterdits: ['demo_interdit'] });
function service(t) {
  const s = ouvrir({ fichier: ':memory:', maintenant: () => maintenant });
  t.after(() => s.fermer());
  return s;
}
const dit = (r, re) => assert.ok(r.avertissements.some((a) => re.test(a)), `pas d'avertissement ${re} dans\n${r.avertissements.join('\n')}`);

test('style du document : tout est repris', async (t) => {
  const d = await F.fidele(F.dossierTemporaire(t));
  const r = await lire(d);
  assert.deepEqual(r.artistes.map((a) => [a.pseudo, a.etape]), [['demo_alpha', 'Écoute OK'], ['demo_beta', 'Pack envoyé'], ['demo_gamma', 'Abandonné'], ['demo_neuf', 'À contacter']]);
  const a = r.artistes[0];
  assert.deepEqual([a.auditeurs, a.du, a.action, a.action_date, a.prix_donne, a.invitation, a.trie], [2400, '2 autres prods', 'envoyer les stems', '2026-12-26', 60, true, false]);
  assert.equal(a.dossier, path.join(d, 'clients', 'demo_alpha')); // il contient des prods
  assert.equal(r.artistes[1].dossier, undefined);
  assert.equal(r.messages.length, 7); // _modele n'y est pas
  assert.deepEqual(r.prods.map((p) => [p.nom, p.date, p.prix, p.validee, p.payee]), [['Skyline', '2026-12-18', 60, true, false], ['Néon', '2026-11-02', 220, true, true]]);
  assert.deepEqual(r.taches.map((x) => [x.titre, x.date, x.fait_le ?? null]), [
    ['Confirmer @demo_alpha', '2026-12-22', null], ['Point @demo_beta et @demo_gamma', '2026-12-27', null],
    ['Créer le paiement', '2026-12-21', '2026-12-21'], ['Acheter un câble', '2026-12-23', '2026-12-23']]);
  assert.equal(r.corrections.length, 2);
  assert.equal(r.textes.dm, '# Style\n\n- minuscules, court');
  assert.equal(r.textes.vente, undefined); // parle de l'ancien outil
  assert.equal(r.derniere_connexion, '2026-12-23 13:05');
  assert.equal(r.avertissements.length, 2, r.avertissements.join('\n'));
  dit(r, /proposition en cours non reprise/);
  assert.match(r.resume, /^4 artistes, 7 messages/);
});

test('autre style : titres, fusions, textes, Windows-1252, nom de l’artiste', async (t) => {
  const r = await lire(await F.autre(F.dossierTemporaire(t)));
  const par = Object.fromEntries(r.artistes.map((a) => [a.pseudo, a]));
  assert.deepEqual(Object.keys(par), ['demo_kilo', 'demo_lima', 'demo_mike', 'demo_november']);
  assert.deepEqual([par.demo_kilo.nom, par.demo_kilo.auditeurs, par.demo_kilo.du, par.demo_kilo.action_date, par.demo_kilo.relances, par.demo_kilo.trie], ['Kilo', 4500, undefined, '2026-12-26', 1, false]);
  assert.deepEqual([par.demo_lima.style, par.demo_lima.etape, par.demo_lima.trie], ['drill', 'Payé / livré', true]);
  assert.deepEqual([par.demo_mike.etape, par.demo_mike.reprise_le, par.demo_mike.invitation], ['Pause', '2027-01-10', false]);
  assert.deepEqual(r.messages.filter((m) => m.pseudo === 'demo_kilo').map((m) => [m.auteur, m.date, m.texte]), [
    ['2ksno', '2026-12-20 09:00', 'yoo ça va ? c’est 60 €'], ['lui', '2026-12-20 09:30', 'ouais frérot\net toi ?\n\nbien ou quoi'], ['2ksno', '2026-12-22 10:14', 'tranquille']]);
  assert.deepEqual(r.messages.filter((m) => m.pseudo === 'demo_lima').map((m) => [m.auteur, m.texte]), [['lui', 'payé'], ['2ksno', 'reçu merci\nsuite sans décalage']]);
  // Cellule fusionnée en hauteur : l'artiste vaut pour les deux prods
  assert.deepEqual(r.prods.map((p) => [p.pseudo, p.nom, p.date, p.prix, p.payee, p.payee_le, p.lien]), [
    ['demo_kilo', 'Orage', '2026-12-18', 60, false, undefined, undefined],
    ['demo_kilo', 'Orage 2', '2026-12-19', 1250.5, true, '2026-12-20', 'https://exemple.test/x'],
    ['demo_lima', 'Cadeau', undefined, 0, undefined, undefined, undefined]]);
  assert.deepEqual(r.taches.map((x) => [x.titre, x.date]), [['Point @demo_kilo', '2026-12-27'], ['relancer la SACEM', '2026-12-28'], ['Micro', null], ['Poster', '2026-12-24'], ['Ranger', null]]);
  assert.deepEqual(r.corrections, [{ avant: 'bonjour', apres: 'yoo' }, { avant: 'cordialement', apres: 'à toute', date: '2026-12-22' }]);
  dit(r, /colonne « HUMEUR » non reprise/);
  dit(r, /« Lima officiel » pris pour l'artiste/);
  dit(r, /demo_lima.*ligne 5 : sans date, rattachée/);
  dit(r, /« compteur » non compris/);
  dit(r, /étape « abandon » comprise comme « Abandonné »/);
  dit(r, /le tableau parle d'un message du 21\/12, absent/);
});

test('dossier abîmé : on continue, et chaque perte est dite avec sa ligne', async (t) => {
  const r = await lire(await F.abime(F.dossierTemporaire(t)));
  assert.deepEqual(r.messages.map((m) => m.texte), ['yo', 'bien', 'ok']);
  assert.deepEqual(r.artistes, [{ pseudo: 'demo_zulu', style: 'trap', etape: 'Pack envoyé' }]);
  assert.deepEqual(r.prods, [{ pseudo: 'demo_zulu', nom: 'Brume', date: '2026-12-05', prix: 60, payee: true }]);
  for (const re of [/MEMOIRE\.xlsx est abîmé/, /ligne 1 : non comprise/, /ligne 3 : date illisible.*1 ligne qui suit/, /ligne 6 : auteur inconnu « inconnue »/, /ligne 7 : message vide/,
    /ligne 8 : titre non repris/, /ligne 9 : date dans le futur/, /ligne 10 : auteur introuvable/, /« nom avec espaces »/, /@demo_interdit est un compte interdit/, /notes\.txt/,
    /etat\.json est abîmé/, /AUJOURDHUI\.xlsx est ouvert dans Excel/, /étape « quelque part » inconnue/, /fiche\.md, ligne 6/]) dit(r, re);
});

test('écrit par openpyxl (Python) : tableau, commentaire, graphique, formule sans résultat', async (t) => {
  const d = F.dossierTemporaire(t);
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'openpyxl', 'MEMOIRE.xlsx'), path.join(d, 'MEMOIRE.xlsx'));
  const r = await lire(d);
  assert.deepEqual(r.artistes.map((a) => [a.pseudo, a.nom, a.etape, a.action_date, a.invitation]), [['demo_papa', 'Papa', 'Maquette reçue', '2026-12-24', true], ['demo_quebec', 'Quebec', 'Pack envoyé', undefined, false]]);
  assert.deepEqual([r.prods[0].date, r.prods[0].lien], ['2026-12-19', 'https://exemple.test/brume']);
  dit(r, /ligne 3 : case « auditeurs » illisible/);
  dit(r, /@demo_papa : le tableau parle d'un message du 21\/12 \(lui\)/); // 23:59 reste le 21
});

test('l’ancien dossier n’est jamais modifié', async (t) => {
  for (const style of ['fidele', 'autre', 'abime']) {
    const d = await F[style](F.dossierTemporaire(t));
    const avant = F.empreinte(d);
    const r = await lire(d);
    const s = service(t);
    s.importerDonnees(r, { tachesDocument: true });
    assert.equal(F.empreinte(d), avant, style);
  }
});

test('importer puis relancer : zéro doublon, rien ne bouge', async (t) => {
  for (const style of ['fidele', 'autre', 'abime']) {
    const d = await F[style](F.dossierTemporaire(t));
    const s = service(t);
    const un = s.importerDonnees(await lire(d));
    const r = await lire(d);
    assert.equal(un.messages.ajoutes, r.messages.length, style);
    assert.equal(un.artistes.ajoutes, r.artistes.length, style);
    assert.equal(un.taches.ajoutes, r.taches.length, style);
    assert.deepEqual(un.avertissements, [], style); // l'importeur a déjà tout nettoyé
    const photo = () => JSON.stringify([s.artistes().map((a) => s.artiste(a)), s.prods(), s.todo(), s.avenir(), s.corrections(), s.textes(), s.reglages()]);
    const avant = photo();
    const deux = s.importerDonnees(r);
    assert.deepEqual([deux.artistes, deux.messages.ajoutes, deux.prods, deux.taches.ajoutes, deux.corrections, deux.textes], [{ ajoutes: 0, completes: 0 }, 0, { ajoutes: 0, completes: 0 }, 0, 0, []], style);
    const sansJournal = (x) => x.replace(/"historique":\[.*?\]/g, '');
    assert.equal(sansJournal(photo()), sansJournal(avant), style);
  }
});

test('l’ancien dossier avance entre deux imports : seul le nouveau est ajouté', async (t) => {
  const d = await F.fidele(F.dossierTemporaire(t));
  const s = service(t);
  s.importerDonnees(await lire(d));
  fs.appendFileSync(path.join(d, 'clients', 'demo_beta', 'discussion.md'), '- [2026-12-24 09:00] **lui** : yo je suis chaud\n');
  const r = s.importerDonnees(await lire(d));
  assert.equal(r.messages.ajoutes, 1);
  assert.equal(s.artiste({ pseudo: 'demo_beta' }).raisons[0].type, 'repondre');
});

test('mauvais dossier : erreur ou avertissement clair, dossier parent accepté', async (t) => {
  await assert.rejects(lire('/dossier/qui/n/existe/pas'), (e) => e instanceof ErreurMetier && /introuvable/.test(e.message));
  await assert.rejects(lire(undefined), ErreurMetier);
  const vide = F.dossierTemporaire(t);
  const r = await lire(vide);
  assert.match(r.resume, /Rien à reprendre/);
  dit(r, /ne ressemble pas au dossier 2KSNO/);
  const parent = F.dossierTemporaire(t);
  fs.mkdirSync(path.join(parent, '2KSNO'));
  await F.fidele(path.join(parent, '2KSNO'));
  assert.equal((await lire(parent)).artistes.length, 4);
});

test('fichier verrouillé : dit clairement, le reste est lu', async (t) => {
  const d = await F.fidele(F.dossierTemporaire(t));
  const vrai = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (f, ...x) => {
    if (String(f).endsWith('MEMOIRE.xlsx')) throw Object.assign(new Error('occupé'), { code: 'EBUSY' });
    return vrai(f, ...x);
  });
  const r = await lire(d);
  dit(r, /MEMOIRE\.xlsx : ouvert dans un autre programme.*Ferme-le/);
  assert.equal(r.messages.length, 7);
  assert.equal(r.artistes.find((a) => a.pseudo === 'demo_alpha').etape, 'Écoute OK'); // repris de la fiche
});
