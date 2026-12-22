'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ouvrir, REGLES, dossierTemp } = require('./essai');

function neuf(t, depart = '2026-12-24 12:00') {
  let h = depart;
  const s = ouvrir({ fichier: ':memory:', maintenant: () => h });
  t.after(() => s.fermer());
  return { s, a: (x) => { h = x; } };
}

const donnees = () => ({
  artistes: [
    { pseudo: '@Demo_Un', nom: 'Un', etape: 'Écoute OK', auditeurs: '2 400', du: '3 prods', relances: 1, femme: false },
    { pseudo: 'demo_deux', etape: 'Abandonné', demande: 'une drill' },
    { pseudo: 'demo_trois', etape: 'À contacter', trie: 'non' },
    { pseudo: 'essai_interdit', etape: 'Pack envoyé' },
  ],
  messages: [
    { pseudo: 'demo_un', auteur: 'lui', texte: 'yo', date: '2026-12-15 10:00' },
    { pseudo: 'demo_un', auteur: 'lui', texte: 'yo', date: '2026-12-15 10:01' },
    { pseudo: 'demo_un', auteur: '2ksno', texte: 'alors ?', date: '2026-12-22 10:00' },
    { pseudo: 'demo_deux', auteur: 'lui', texte: 'non merci', date: '2026-12-10' },
    { pseudo: 'demo_quatre', auteur: '2ksno', texte: 'yoo', date: '2026-12-20 10:00' },
    { pseudo: 'demo_un', auteur: 'lui', texte: 'cassé', date: 'hier' },
  ],
  prods: [{ pseudo: 'demo_un', nom: 'Skyline', prix: '60 €', validee: 'oui', payee: 'non', date: '2026-12-18' }],
  taches: [{ titre: 'Point @demo_un', date: '2026-12-27' }, { titre: 'Micro' }, { titre: 'Faite', date: '2026-12-20', fait_le: '2026-12-20' }],
  corrections: [{ avant: 'salut', apres: 'yoo', date: '2026-12-20' }],
  textes: { dm: 'mes règles dm' },
  derniere_connexion: '2026-12-22 14:00',
});

test('import : tout est repris, l’illisible est signalé', (t) => {
  const { s } = neuf(t);
  const r = s.importerDonnees(donnees());
  assert.deepEqual([r.artistes.ajoutes, r.messages.ajoutes, r.prods.ajoutes, r.taches.ajoutes, r.corrections, r.textes], [4, 5, 1, 3, 1, ['dm']]);
  assert.match(r.avertissements.join('\n'), /essai_interdit est un compte interdit[\s\S]*message illisible|message illisible[\s\S]*essai_interdit/);
  const un = s.artiste({ pseudo: 'demo_un' });
  assert.deepEqual([un.etape, un.auditeurs, un.relances, un.invitation, un.du_date, un.messages.length], ['Écoute OK', 2400, 1, 1, '2026-12-24', 3]);
  assert.deepEqual(un.raisons.map((x) => x.type), ['promesse']); // relance déjà faite : abandon le 25
  assert.equal(un.abandon_le, '2026-12-25');
  assert.equal(s.artiste({ pseudo: 'demo_deux' }).etape, 'Abandonné'); // un vieux message ne le réveille pas
  assert.equal(s.artiste({ pseudo: 'demo_quatre' }).etape, 'Pack envoyé');
  assert.equal(s.artiste({ pseudo: 'demo_trois' }).trie_le, null);
  assert.equal(s.prods().a_encaisser, 60);
  assert.equal(s.reglages().derniere_connexion, '2026-12-22 14:00');
  assert.equal(s.textes().dm, 'mes règles dm');
});

test('import rejoué : rien en double', (t) => {
  const { s, a } = neuf(t);
  s.importerDonnees(donnees());
  const photo = () => JSON.stringify([s.artistes(), s.prods(), s.todo(), s.avenir(), s.corrections(), s.textes(), s.reglages(), s.artiste({ pseudo: 'demo_un' }).messages]);
  const avant = photo();
  const r = s.importerDonnees(donnees());
  assert.equal(photo(), avant);
  assert.deepEqual([r.artistes, r.messages.ajoutes, r.prods, r.taches.ajoutes, r.corrections], [{ ajoutes: 0, completes: 0 }, 0, { ajoutes: 0, completes: 0 }, 0, 0]);
  a('2026-12-25 12:00');
  s.importerDonnees(donnees());
  assert.equal(s.artiste({ pseudo: 'demo_un' }).messages.length, 3);
});

test('import : l’application gagne toujours quand elle a bougé', (t) => {
  const { s, a } = neuf(t);
  s.importerDonnees(donnees());
  a('2026-12-25 12:00');
  s.modifierArtiste({ pseudo: 'demo_un', etape: 'Maquette reçue', du: null });
  s.reactiver({ pseudo: 'demo_deux' });
  s.changerTexte({ cle: 'dm', texte: 'mes règles dans l’app' });
  s.enregistrerProd({ id: s.prods().lignes[0].id, payee: true });
  s.supprimerTache({ id: s.avenir()[0].id });
  s.supprimerCorrection({ id: s.corrections()[0].id });
  s.changerReglages({ derniere_connexion: '2026-12-25 11:00' });
  const d = donnees();
  d.artistes[0].style = 'drill'; // nouveauté dans l'ancien dossier : reprise
  d.artistes[0].etape = 'Pause'; // modifiée des deux côtés : l'application gagne
  d.textes.dm = 'autres règles';
  const r = s.importerDonnees(d);
  const un = s.artiste({ pseudo: 'demo_un' });
  assert.deepEqual([un.etape, un.du, un.style], ['Maquette reçue', null, 'drill']);
  assert.equal(s.artiste({ pseudo: 'demo_deux' }).etape, 'Pack envoyé');
  assert.equal(s.prods().lignes[0].payee, 1);
  assert.equal(s.avenir().length, 0);
  assert.equal(s.corrections().length, 0);
  assert.equal(s.textes().dm, 'mes règles dans l’app');
  assert.equal(s.reglages().derniere_connexion, '2026-12-25 11:00');
  assert.match(r.avertissements.join(), /ton texte de l'application est gardé/);
});

test('import : l’ancien dossier a avancé, l’application non → on suit', (t) => {
  const { s, a } = neuf(t);
  s.importerDonnees(donnees());
  a('2026-12-26 12:00');
  const d = donnees();
  d.artistes[0].etape = 'Maquette reçue';
  d.messages.push({ pseudo: 'demo_un', auteur: 'lui', texte: 'voilà la maquette', date: '2026-12-26 09:00' });
  d.prods[0].payee = 'oui';
  s.importerDonnees(d);
  const un = s.artiste({ pseudo: 'demo_un' });
  assert.equal(un.etape, 'Maquette reçue');
  assert.equal(un.raisons[0].type, 'repondre');
  assert.equal(s.prods().lignes[0].payee, 1);
});

test('import dans une application déjà utilisée : on complète seulement les vides', (t) => {
  const { s } = neuf(t);
  s.creerArtiste({ pseudo: 'demo_un', nom: 'Mon nom', etape: 'Pack envoyé' });
  s.importerDonnees(donnees());
  const un = s.artiste({ pseudo: 'demo_un' });
  assert.deepEqual([un.nom, un.etape, un.auditeurs, un.du, un.messages.length], ['Mon nom', 'Pack envoyé', 2400, '3 prods', 3]);
});

test('relances absentes du tableau : recomptées dans la discussion', (t) => {
  const { s } = neuf(t);
  const m = (auteur, date) => ({ pseudo: 'demo_a', auteur, texte: `t ${date}`, date });
  s.importerDonnees({ messages: [m('lui', '2026-12-10 10:00'), m('2ksno', '2026-12-10 11:00'), m('2ksno', '2026-12-14 11:00')] });
  assert.equal(s.artiste({ pseudo: 'demo_a' }).relances, 1);
});

test('tâches du document : sur demande, sans doublon', (t) => {
  const { s } = neuf(t, '2026-12-21 12:00');
  const premiere = REGLES.taches[0];
  const r = s.importerDonnees({ taches: [{ titre: `Voir ${premiere.titre}`, date: premiere.date, pseudo: premiere.pseudo }] }, { tachesDocument: true });
  assert.equal(r.taches.ajoutes, REGLES.taches.length);
  assert.equal(r.taches.doublons, 1);
  assert.match(r.avertissements.join(), /existe déjà ce jour-là/);
  assert.equal(s.importerDonnees({}, { options: { tachesDocument: true } }).taches.ajoutes, 0);
});

test('import raté : rien n’est écrit', (t) => {
  const { s } = neuf(t);
  assert.throws(() => s.importerDonnees({ ...donnees(), corrections: 12 }));
  assert.equal(s.estVide(), true);
});

test('import rejoué après un message collé recalé : pas de doublon', (t) => {
  const { s, a } = neuf(t, '2026-12-22 21:00');
  const d = { artistes: [{ pseudo: 'demo_a', etape: 'Écoute OK' }], messages: [{ pseudo: 'demo_a', auteur: 'lui', texte: 'jprends skyline', date: '2026-12-22 20:00', colle: true }] };
  s.importerDonnees(d);
  s.enregistrer({ messages: [{ pseudo: 'demo_a', auteur: 'lui', texte: 'jprends skyline', date: '2026-12-22 18:19' }] });
  a('2026-12-23 12:00');
  s.enregistrer({ messages: [{ pseudo: 'demo_a', auteur: '2ksno', texte: 'top', date: '2026-12-22 21:30' }, { pseudo: 'demo_a', auteur: 'lui', texte: 'et le lien ?', date: '2026-12-23 10:00' }] });
  assert.equal(s.importerDonnees(d).messages.ajoutes, 0);
  assert.equal(s.artiste({ pseudo: 'demo_a' }).messages.length, 3);
});

test('l’import apporte une étape et une réponse : le message validé ne part plus', (t) => {
  const { s, a } = neuf(t, '2026-12-21 09:00');
  const d = donnees();
  d.messages = d.messages.filter((m) => m.pseudo === 'demo_un' && m.auteur === 'lui' && m.date.startsWith('2026'));
  d.messages.push({ pseudo: 'demo_un', auteur: '2ksno', texte: 'alors ?', date: '2026-12-20 10:00' });
  d.artistes = [{ pseudo: 'demo_un', etape: 'Pack envoyé', relances: 1 }];
  s.importerDonnees(d);
  s.trier({ pseudo: 'demo_un' });
  s.valider({ pseudo: 'demo_un', texte: 'alors laquelle ?' });
  a('2026-12-22 12:00');
  s.trier({ pseudo: 'demo_un' });
  d.artistes[0].etape = 'Écoute OK';
  d.messages.push({ pseudo: 'demo_un', auteur: 'lui', texte: 'laisse tomber', date: '2026-12-21 20:00' });
  s.importerDonnees(d);
  const un = s.artiste({ pseudo: 'demo_un' });
  assert.deepEqual([s.aEnvoyer().length, un.etape, un.relances, un.raisons[0].type, un.proposition.statut], [0, 'Écoute OK', 0, 'repondre', 'perimee']);
});

test('un message retiré dans l’application ne revient pas à l’import, sauf s’il est remis', (t) => {
  const { s } = neuf(t);
  s.importerDonnees(donnees());
  const textes = () => s.artiste({ pseudo: 'demo_un' }).messages.map((m) => m.texte);
  const { annulation } = s.supprimerMessage({ id: s.artiste({ pseudo: 'demo_un' }).messages[0].id }); // un des deux « yo »
  assert.equal(s.importerDonnees(donnees()).messages.ajoutes, 0);
  assert.deepEqual(textes(), ['yo', 'alors ?']);
  s.annulerAction({ annulation });
  assert.deepEqual(textes(), ['yo', 'yo', 'alors ?']);
  // Un relevé Instagram, lui, fait foi.
  s.supprimerMessage({ id: s.artiste({ pseudo: 'demo_un' }).messages[2].id });
  s.enregistrer({ messages: [{ pseudo: 'demo_un', auteur: '2ksno', texte: 'alors ?', date: '2026-12-22 10:00' }] });
  assert.equal(textes().length, 3);
});

test('deux prods du même nom le même jour : rien ne se confond, dans les deux ordres', (t) => {
  for (const ordre of [[0, 1], [1, 0]]) {
    const { s, a } = neuf(t);
    s.creerArtiste({ pseudo: 'demo_a' });
    for (const prix of [75, 160]) s.enregistrerProd({ pseudo: 'demo_a', nom: 'mix', prix, payee: true });
    const enDossier = () => { const l = s.prods().lignes.reverse().map(({ id, ...p }) => p); return { artistes: [{ pseudo: 'demo_a' }], prods: ordre.map((i) => l[i]) }; };
    const d = enDossier();
    const prix = (x) => x.prods().lignes.map((p) => p.prix).sort((x1, y1) => x1 - y1);
    const autre = neuf(t).s;
    for (const x of [s, autre, s, autre]) {
      x.importerDonnees(d);
      assert.deepEqual([prix(x), x.prods().mois.encaisse], [[75, 160], 235]);
    }
    // Une troisième arrive en tête du dossier, une autre a changé de prix, puis une est supprimée dans l'application.
    a('2026-12-24 13:00');
    const suite = { artistes: d.artistes, prods: [{ ...d.prods[0], prix: 520 }, ...d.prods.map((p) => (p.prix === 75 ? { ...p, prix: 120 } : p))] };
    autre.importerDonnees(suite);
    assert.deepEqual(prix(autre), [120, 160, 520]);
    autre.supprimerProd({ id: autre.prods().lignes.find((p) => p.prix === 120).id });
    autre.importerDonnees(suite);
    assert.deepEqual(prix(autre), [160, 520]);
  }
});

test('mémoire d’import de l’ancienne version (une seule prod par clé) : comprise', (t) => {
  const { DatabaseSync } = require('node:sqlite');
  const path = require('node:path');
  const { dossier, fermer } = dossierTemp(t);
  const fichier = path.join(dossier, 'x.db');
  let s = ouvrir({ fichier, maintenant: () => '2026-12-24 12:00' });
  s.importerDonnees(donnees());
  s.supprimerProd({ id: s.prods().lignes[0].id });
  s.fermer();
  const db = new DatabaseSync(fichier);
  const m = JSON.parse(db.prepare("SELECT valeur FROM reglages WHERE cle='import_memoire'").get().valeur);
  m.prods = Object.fromEntries(Object.entries(m.prods).map(([k, [v]]) => [k, v]));
  db.prepare("UPDATE reglages SET valeur=? WHERE cle='import_memoire'").run(JSON.stringify(m));
  db.close();
  s = ouvrir({ fichier, maintenant: () => '2026-12-24 12:00' });
  fermer(() => s.fermer());
  assert.equal(s.importerDonnees(donnees()).prods.ajoutes, 0);
  assert.equal(s.prods().lignes.length, 0);
});

test('l’import apporte une étape et le message déjà parti : il n’est plus à envoyer', (t) => {
  for (const [texte, statut] of [['yoo voilà le pack', 'envoyee'], ['autre chose', 'perimee']]) {
    const { s, a } = neuf(t, '2027-01-04 12:00');
    const d = { artistes: [{ pseudo: 'demo_a', etape: 'À contacter' }] };
    s.importerDonnees(d);
    s.valider({ pseudo: 'demo_a', texte: 'yoo voilà le pack' });
    a('2027-01-05 12:00');
    s.importerDonnees({ artistes: [{ pseudo: 'demo_a', etape: 'Pack envoyé' }], messages: [{ pseudo: 'demo_a', auteur: '2ksno', texte, date: '2027-01-04 18:00' }] });
    assert.deepEqual([s.aEnvoyer().length, s.voir({ quoi: 'a_envoyer' }), s.artiste({ pseudo: 'demo_a' }).etape], [0, 'Rien à envoyer.', 'Pack envoyé'], statut);
    assert.equal(s.artiste({ pseudo: 'demo_a' }).historique.some((x) => x.action === 'envoi'), statut === 'envoyee');
  }
});
