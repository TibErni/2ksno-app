'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ouvrir, ErreurMetier, REGLES, dossierTemp } = require('./essai');

/** Un service en mémoire, avec une horloge qu'on avance à la main. */
function neuf(t, depart = '2026-12-21 12:00', fichier = ':memory:') {
  let h = depart;
  const s = ouvrir({ fichier, maintenant: () => h });
  t.after(() => s.fermer());
  return { s, a: (heure) => { h = heure; } };
}
const refus = (fn, motif) => assert.throws(fn, (e) => e instanceof ErreurMetier && (assert.match(e.message, motif), true));
const lui = (pseudo, texte, date, plus) => ({ pseudo, auteur: 'lui', texte, date, ...plus });
const sno = (pseudo, texte, date, plus) => ({ pseudo, auteur: '2ksno', texte, date, ...plus });
const versions = (a = 'ça part sur la 2 ?', b = 'tu bosses sur un projet en ce moment ?', c = "j'en ai une autre dans le même délire, tu veux l'écouter ?") =>
  ({ A: { vise: 'droit au but', texte: a }, B: { vise: 'son projet', texte: b }, C: { vise: 'autre prod', texte: c } });
const prop = (pseudo, plus) => ({ pseudo, preferee: 'B', raison: 'il est bavard', versions: versions(), ...plus });
const ligne = (s, pseudo) => s.jour().lignes.find((l) => l.pseudo === pseudo);
const etat = (s, pseudo) => { const a = s.artiste({ pseudo }); return { etape: a.etape, relances: a.relances, types: a.raisons.map((r) => r.type) }; };

/** Un artiste en pleine conversation : il a écrit, Sno a répondu le 21 à 11 h. */
function conversation(s, pseudo = 'demo_final', etape = 'Écoute OK') {
  s.enregistrer({
    artistes: [{ pseudo, nouveau: true, etape }],
    messages: [sno(pseudo, 'voilà le pack', '2026-12-20 18:00'), lui(pseudo, 'la 2 est chaude', '2026-12-21 10:00'), sno(pseudo, 'content que ça te parle', '2026-12-21 11:00')],
  });
}

test('relance complète : due, faite, abandon proposé, il finit par répondre', (t) => {
  const { s, a } = neuf(t);
  conversation(s);
  assert.deepEqual(etat(s, 'demo_final'), { etape: 'Écoute OK', relances: 0, types: [] });
  a('2026-12-23 12:00');
  assert.equal(ligne(s, 'demo_final').a_trier, false);
  a('2026-12-24 12:00');
  assert.equal(ligne(s, 'demo_final').statut, 'Relance');
  s.enregistrer({ messages: [sno('demo_final', 'tu as avancé dessus ?', '2026-12-24 12:00')] });
  assert.deepEqual(etat(s, 'demo_final'), { etape: 'Écoute OK', relances: 1, types: [] });
  a('2026-12-27 12:00');
  assert.deepEqual(etat(s, 'demo_final').types, ['abandon']);
  assert.match(ligne(s, 'demo_final').remarque, /on abandonne \?/);
  s.enregistrer({ messages: [lui('demo_final', 'désolé j’étais en studio', '2026-12-27 11:00')] });
  assert.deepEqual(etat(s, 'demo_final'), { etape: 'Écoute OK', relances: 0, types: ['repondre'] });
});

test('une réponse normale ne compte pas comme relance', (t) => {
  const { s, a } = neuf(t);
  conversation(s);
  s.enregistrer({ messages: [sno('demo_final', 'au fait c’est en wav', '2026-12-21 11:30')] });
  assert.equal(etat(s, 'demo_final').relances, 0);
  // Le relevé apporte après coup un message arrivé avant celui de Sno : ce n'était pas une relance.
  a('2026-12-24 13:00');
  s.enregistrer({ messages: [sno('demo_final', 'alors ?', '2026-12-24 12:00')] });
  assert.equal(etat(s, 'demo_final').relances, 1);
  s.enregistrer({ messages: [lui('demo_final', 'je pose ce soir', '2026-12-24 11:50')] });
  assert.equal(etat(s, 'demo_final').relances, 0);
});

test('jamais répondu, invitation refusée puis acceptée', (t) => {
  const { s, a } = neuf(t);
  s.creerArtiste({ pseudo: '@demo_froid', invitation: false });
  s.ajouterMessage({ pseudo: 'demo_froid', auteur: '2ksno', texte: 'yoo', date: '2026-12-21 12:00' });
  assert.equal(etat(s, 'demo_froid').etape, 'Pack envoyé');
  a('2026-12-30 12:00');
  assert.deepEqual(etat(s, 'demo_froid').types, []);
  assert.deepEqual(s.artistes({ filtre: 'attente' }).map((x) => x.pseudo), ['demo_froid']);
  s.trier({ pseudo: 'demo_froid' });
  s.accepter({ pseudo: 'demo_froid' });
  assert.deepEqual(etat(s, 'demo_froid').types, ['relance']);
});

test('date donnée puis pause', (t) => {
  const { s, a } = neuf(t);
  conversation(s);
  s.enregistrer({ messages: [lui('demo_final', 'je pose samedi', '2026-12-21 11:30'), sno('demo_final', 'parfait', '2026-12-21 11:40')], artistes: [{ pseudo: 'demo_final', date_annoncee: '2026-12-26' }] });
  a('2026-12-26 12:00');
  assert.deepEqual(etat(s, 'demo_final').types, []);
  a('2026-12-27 12:00');
  assert.deepEqual(etat(s, 'demo_final').types, ['relance']);
  s.mettreEnPause({ pseudo: 'demo_final', reprise_le: '2027-01-05' });
  a('2027-01-04 12:00');
  assert.deepEqual(etat(s, 'demo_final').types, []);
  a('2027-01-05 12:00');
  assert.deepEqual(etat(s, 'demo_final').types, ['pause']);
  s.enregistrer({ messages: [sno('demo_final', 'on reprend ?', '2027-01-05 12:00')] });
  assert.deepEqual(etat(s, 'demo_final'), { etape: 'Écoute OK', relances: 0, types: [] });
  refus(() => s.mettreEnPause({ pseudo: 'demo_final', reprise_le: '2027-01-05' }), /à venir/);
  refus(() => s.mettreEnPause({ pseudo: 'demo_final' }), /date de reprise/);
});

test('abandonné : invisible, revient s’il réécrit ou si on le réactive', (t) => {
  const { s, a } = neuf(t);
  conversation(s, 'demo_a');
  conversation(s, 'demo_b');
  s.abandonner({ pseudos: ['demo_a', '@demo_b'] });
  a('2026-12-28 12:00');
  assert.equal(s.jour().lignes.length, 0);
  assert.equal(s.artistes({ filtre: 'abandonnes' }).length, 2);
  s.enregistrer({ messages: [lui('demo_a', 'yo je suis de retour', '2026-12-28 11:00')] });
  assert.deepEqual(etat(s, 'demo_a'), { etape: 'Écoute OK', relances: 0, types: ['repondre'] });
  assert.match(s.artiste({ pseudo: 'demo_a' }).historique[0].detail, /réécrit/);
  s.reactiver({ pseudo: 'demo_b' });
  assert.deepEqual(etat(s, 'demo_b'), { etape: 'Écoute OK', relances: 0, types: ['relance'] });
  refus(() => s.abandonner({ pseudos: ['demo_a', 'demo_absent'] }), /demo_absent n'est pas suivi/);
  assert.equal(etat(s, 'demo_a').etape, 'Écoute OK'); // tout ou rien
});

test('trier et détrier, message arrivé avant le tri mais relevé après', (t) => {
  const { s, a } = neuf(t);
  conversation(s);
  s.enregistrer({ messages: [lui('demo_final', 'et le prix ?', '2026-12-21 11:30')] });
  assert.equal(s.jour().a_trier, 1);
  s.trier({ pseudo: 'demo_final' });
  assert.deepEqual([s.jour().a_trier, s.jour().tries, ligne(s, 'demo_final').numero], [0, 1, null]);
  s.detrier({ pseudo: 'demo_final' });
  assert.equal(s.jour().a_trier, 1);
  s.trier({ pseudo: 'demo_final' });
  a('2026-12-21 14:00');
  s.enregistrer({ messages: [lui('demo_final', 'allô', '2026-12-21 11:50')] });
  assert.equal(s.jour().a_trier, 1);
  // Une promesse ajoutée après le tri du jour se voit.
  s.trier({ pseudo: 'demo_final' });
  s.modifierArtiste({ pseudo: 'demo_final', du: '3 prods' });
  assert.match(ligne(s, 'demo_final').remarque, /Tu lui dois : 3 prods/);
  s.enregistrer({ artistes: [{ pseudo: 'demo_final', trie: true }] });
  assert.equal(s.jour().a_trier, 0);
});

test('nouveaux contacts : 4 par jour, moins ceux déjà envoyés, pas le week-end', (t) => {
  const { s, a } = neuf(t);
  s.enregistrer({ artistes: [1, 2, 3, 4, 5, 6].map((i) => ({ pseudo: `demo_${i}`, nouveau: true })) });
  const montres = () => s.jour().lignes.filter((l) => l.a_trier).map((l) => l.pseudo);
  assert.deepEqual(montres(), ['demo_1', 'demo_2', 'demo_3', 'demo_4']);
  assert.equal(ligne(s, 'demo_1').statut, 'Nouveau contact');
  s.valider({ pseudo: 'demo_1', texte: 'yoo' });
  s.envoye({ pseudo: 'demo_1' });
  assert.deepEqual(montres(), ['demo_2', 'demo_3', 'demo_4']);
  a('2026-12-22 12:00');
  assert.deepEqual(montres(), ['demo_2', 'demo_3', 'demo_4', 'demo_5']);
  a('2026-12-26 12:00');
  assert.deepEqual(montres(), []);
});

test('doublons : collé puis relevé, deux « yo », lot rejoué, minutes décalées', (t) => {
  const { s, a } = neuf(t);
  conversation(s);
  const textes = () => s.artiste({ pseudo: 'demo_final' }).messages.map((m) => `${m.date.slice(8)} ${m.texte}`);
  s.enregistrer({ messages: [{ pseudo: 'demo_final', auteur: 'lui', texte: 'je l’achète', colle: true }] });
  a('2026-12-21 18:00');
  const lot = { messages: [lui('demo_final', "Je l'achète", '2026-12-21 11:41'), lui('demo_final', 'yo', '2026-12-21 17:00'), lui('demo_final', 'yo', '2026-12-21 17:01')] };
  assert.equal(s.enregistrer(lot).texte, '2 messages ajoutés, 1 doublon ignoré.');
  assert.deepEqual(textes().slice(3), ['21 11:41 je l’achète', '21 17:00 yo', '21 17:01 yo']);
  assert.equal(s.enregistrer(lot).texte, '3 doublons ignorés.');
  const decale = { messages: lot.messages.map((m) => ({ ...m, date: m.date.replace(/(\d)$/, '9') })) };
  assert.equal(s.enregistrer(decale).texte, '3 doublons ignorés.');
  assert.equal(textes().length, 6);
  // Saisi à la main sans date dans l'application : même traitement.
  assert.equal(s.ajouterMessage({ pseudo: 'demo_final', auteur: 'lui', texte: 'yo' }).ajoute, false);
});

test('valider : version exacte, puis envoi', (t) => {
  const { s } = neuf(t);
  conversation(s);
  s.enregistrer({ messages: [lui('demo_final', 'tu en as d’autres ?', '2026-12-21 11:30')], propositions: [prop('demo_final', { remarque: 'prépare le lien' })] });
  const l = ligne(s, 'demo_final');
  assert.equal(l.proposition.statut, 'proposee');
  assert.match(l.remarque, /prépare le lien/);
  refus(() => s.valider({ pseudo: 'demo_final' }), /^Quelle version : A, B ou C \?$/);
  refus(() => s.valider({ pseudo: 'demo_final', version: 'D' }), /A, B ou C/);
  refus(() => s.envoye({ pseudo: 'demo_final' }), /pas de message validé/);
  assert.equal(s.valider({ pseudo: '@Demo_Final', version: 'b' }).texte, versions().B.texte);
  assert.equal(s.corrections().length, 0);
  assert.deepEqual(s.aEnvoyer(), [{ pseudo: 'demo_final', texte: versions().B.texte, valide_le: '2026-12-21 12:00' }]);
  assert.equal(s.jour().prets, 1);
  refus(() => s.enregistrer({ propositions: [prop('demo_final')] }), /validé par Sno attend/);
  s.annulerValidation({ pseudo: 'demo_final' });
  assert.equal(s.aEnvoyer().length, 0);
  s.valider({ pseudo: 'demo_final', version: 'A' });
  assert.equal(s.envoye({ pseudo: 'demo_final', date: '2026-12-21 12:05' }).date, '2026-12-21 12:05');
  assert.equal(s.artiste({ pseudo: 'demo_final' }).messages.at(-1).texte, versions().A.texte);
  assert.equal(s.aEnvoyer().length, 0);
  assert.equal(s.jour().a_trier, 0);
  refus(() => s.envoye({ pseudo: 'demo_final' }), /pas de message validé/);
});

test('valider : texte modifié → correction, dicté, crochets, règles rétrogradées', (t) => {
  const { s } = neuf(t);
  conversation(s);
  s.enregistrer({ propositions: [prop('demo_final', { versions: versions('voilà : [lien]') })] });
  refus(() => s.valider({ pseudo: 'demo_final', version: 'A' }), /\[crochets\]/);
  refus(() => s.valider({ pseudo: 'demo_final', version: 'A', texte: 'voilà [prix]' }), /\[crochets\]/);
  const r = s.valider({ pseudo: 'demo_final', version: 'A', texte: 'Tiens 🔥 40 €' });
  assert.equal(r.texte, 'Tiens 🔥 40 €');
  assert.match(r.avertissements.join(), /🔥.*40 €.*majuscule/);
  assert.deepEqual(s.corrections().map((c) => [c.avant, c.apres]), [['voilà : [lien]', 'Tiens 🔥 40 €']]);
  // Dicté, même sans proposition
  s.creerArtiste({ pseudo: 'demo_dicte' });
  assert.equal(s.valider({ pseudo: 'demo_dicte', texte: 'yoo' }).texte, 'yoo');
  assert.equal(s.corrections().length, 1);
  refus(() => s.valider({ pseudo: 'demo_dicte', version: 'A' }), /pas de proposition/);
  s.annulerValidation({ pseudo: 'demo_dicte' });
  assert.equal(s.artiste({ pseudo: 'demo_dicte' }).proposition, null);
  s.refuser({ pseudo: 'demo_final' });
  assert.equal(ligne(s, 'demo_final').proposition, null);
});

test('périmée si l’artiste réécrit ; envoi quand même noté si le message était parti', (t) => {
  const { s, a } = neuf(t);
  conversation(s, 'demo_a');
  conversation(s, 'demo_b');
  s.enregistrer({ propositions: [prop('demo_a'), prop('demo_b')] });
  s.valider({ pseudo: 'demo_a', version: 'A' });
  a('2026-12-21 12:30');
  s.enregistrer({ messages: [lui('demo_a', 'attends', '2026-12-21 12:10'), lui('demo_b', 'attends', '2026-12-21 12:10')] });
  assert.equal(s.aEnvoyer().length, 0);
  assert.equal(ligne(s, 'demo_a').proposition.statut, 'perimee');
  refus(() => s.valider({ pseudo: 'demo_b', version: 'A' }), /périmée/);
  refus(() => s.valider({ pseudo: 'demo_b', version: 'A', texte: 'ok' }), /périmée/);
  refus(() => s.envoye({ pseudo: 'demo_b' }), /pas de message validé/);
  const r = s.envoye({ pseudo: 'demo_a', date: '2026-12-21 12:12' });
  assert.match(r.avertissements[0], /avait réécrit/);
  refus(() => s.envoye({ pseudo: 'demo_a' }), /pas de message validé/);
  assert.equal(s.valider({ pseudo: 'demo_b', texte: 'ok fréro' }).texte, 'ok fréro'); // son texte à lui reste possible
});

test('proposition remplacée pendant que Sno la lit : refusée si on donne son id', (t) => {
  const { s } = neuf(t);
  conversation(s);
  s.enregistrer({ propositions: [prop('demo_final')] });
  const { id } = ligne(s, 'demo_final').proposition;
  s.enregistrer({ propositions: [prop('demo_final', { versions: versions('autre texte') })] });
  refus(() => s.valider({ pseudo: 'demo_final', version: 'A', id }), /a changé/);
  assert.equal(s.valider({ pseudo: 'demo_final', version: 'A' }).texte, 'autre texte');
});

test('jamais deux envois : le message relevé avant d’être noté compte comme envoyé', (t) => {
  const { s, a } = neuf(t);
  conversation(s);
  s.valider({ pseudo: 'demo_final', texte: 'on fait ça' });
  a('2026-12-21 12:10');
  s.enregistrer({ messages: [sno('demo_final', 'on fait ça', '2026-12-21 12:04')] });
  assert.equal(s.aEnvoyer().length, 0);
  // Et l'inverse : noté envoyé, puis relevé
  s.valider({ pseudo: 'demo_final', texte: 'à demain' });
  s.envoye({ pseudo: 'demo_final' });
  assert.equal(s.enregistrer({ messages: [sno('demo_final', 'à demain', '2026-12-21 12:08')] }).texte, '1 doublon ignoré.');
});

test('enregistrer : tout ou rien, et l’erreur dit quoi', (t) => {
  const { s } = neuf(t);
  conversation(s);
  const photo = () => JSON.stringify([s.jour(), s.artistes(), s.todo(), s.corrections(), s.prods(), s.reglages()]);
  const avant = photo();
  let appels = 0;
  s.surChangement(() => appels++);
  const bon = { connexion: true, messages: [lui('demo_final', 'nouveau', '2026-12-21 11:55')], taches: [{ titre: 'x' }], corrections: [{ avant: 'a', apres: 'b' }] };
  const mauvais = [
    [{ ...bon, bidule: 1 }, /champ inconnu « bidule »/],
    [{ ...bon, artistes: [{ pseudo: 'demo_final', etap: 'Pause' }] }, /champ inconnu « etap »/],
    [{ ...bon, artistes: [{ pseudo: 'demo_final', etape: 'Mort' }] }, /étape inconnue « Mort »/],
    [{ ...bon, artistes: [{ pseudo: 'demo_autre', nom: 'x' }] }, /demo_autre n'est pas suivi/],
    [{ ...bon, messages: [...bon.messages, lui('demo_autre', 'x', '2026-12-21 10:00')] }, /demo_autre n'est pas suivi/],
    [{ ...bon, messages: [...bon.messages, lui('demo_final', 'x', '2026-12-21 18:19')] }, /futur/],
    [{ ...bon, messages: [...bon.messages, lui('demo_final', 'x', 'Dim 18:19')] }, /date illisible/],
    [{ ...bon, messages: [...bon.messages, lui('demo_final', 'x')] }, /date du message manque/],
    [{ ...bon, faits: ['repasser le linge'] }, /n'est pas dans la to-do/],
    [{ ...bon, propositions: [prop('demo_final', { versions: versions('dis-moi 🔥') })] }, /A : 🔥.*A : « dis-moi »/],
    [{ ...bon, propositions: [prop('demo_final', { versions: versions('même', 'même') })] }, /différentes/],
    [{ ...bon, propositions: [prop('demo_final', { versions: { A: versions().A, B: versions().B } })] }, /la C manque/],
    [{ ...bon, propositions: [prop('demo_final'), prop('@demo_final')] }, /une seule proposition/],
    [{ ...bon, prods: [{ pseudo: 'demo_final', nom: 'n', prix: 'cher' }] }, /« Prix » illisible \(cher\)/],
  ];
  for (const [lot, motif] of mauvais) refus(() => s.enregistrer(lot), motif);
  assert.equal(photo(), avant);
  assert.equal(appels, 0);
  s.enregistrer(bon);
  assert.equal(appels, 1);
});

test('comptes interdits : refusés partout, ignorés parmi les inconnus', (t) => {
  const { s } = neuf(t);
  conversation(s);
  s.changerReglages({ comptes_interdits: ['demo_prive', '@Demo_Final'] });
  assert.deepEqual(s.reglages().comptes_interdits, ['demo_prive', 'demo_final']);
  const non = /compte interdit/;
  refus(() => s.enregistrer({ messages: [lui('demo_prive', 'x', '2026-12-21 10:00')] }), non);
  refus(() => s.enregistrer({ artistes: [{ pseudo: '@demo_prive', nouveau: true }] }), non);
  refus(() => s.enregistrer({ propositions: [prop('demo_prive')] }), non);
  refus(() => s.enregistrer({ taches: [{ titre: 'x', pseudo: 'demo_prive' }] }), non);
  refus(() => s.enregistrer({ prods: [{ pseudo: 'demo_prive', nom: 'x' }] }), non);
  refus(() => s.creerArtiste({ pseudo: 'https://instagram.com/demo_prive' }), non);
  refus(() => s.valider({ pseudo: 'demo_final', texte: 'yo' }), non);
  assert.equal(s.enregistrer({ inconnus: ['demo_prive', 'demo_curieux'] }).texte, '1 inconnu à décider.');
  assert.deepEqual(s.jour().inconnus.map((i) => i.pseudo), ['demo_curieux']);
});

test('inconnus : ajouter, ignorer, personnel', (t) => {
  const { s } = neuf(t);
  s.enregistrer({ inconnus: ['demo_x', 'demo_y', 'demo_z'] });
  s.deciderInconnu({ pseudo: 'demo_x', choix: 'ajouter' });
  s.deciderInconnu({ pseudo: 'demo_y', choix: 'ignorer' });
  s.deciderInconnu({ pseudo: 'demo_z', choix: 'personnel' });
  assert.equal(s.artiste({ pseudo: 'demo_x' }).invitation, 1);
  assert.ok(s.reglages().comptes_interdits.includes('demo_z'));
  assert.ok(s.reglages().comptes_interdits.length === 7);
  s.enregistrer({ inconnus: ['demo_x', 'demo_y', 'demo_z'] });
  assert.equal(s.jour().inconnus.length, 0);
});

test('to-do : retard, week-end, lundi, alternance, case cochée la veille', (t) => {
  const { s, a } = neuf(t);
  const cles = () => s.todo().taches.filter((x) => x.type === 'routine').map((x) => x.cle);
  s.enregistrer({ taches: [{ titre: 'Appeler le studio', date: '2026-12-21' }, { titre: 'Trouver un micro' }, { titre: 'Session', date: '2026-12-23' }] });
  assert.deepEqual(cles(), ['cafe', 'tri', 'semaine', 'paquets', 'bonjour', 'video_courte', 'carnet']); // lundi
  assert.deepEqual(s.todo().taches.slice(0, 2).map((x) => [x.quand, x.titre]), [["Aujourd'hui", 'Appeler le studio'], ['Sans date', 'Trouver un micro']]);
  assert.match(s.enregistrer({ faits: ['vidéo', 'paquets', 'micro'] }).texte, /Coché : Vidéo courte, Faire 2 paquets, Trouver un micro/);
  assert.deepEqual([s.todo().faites, s.todo().total], [3, 9]);
  a('2026-12-22 09:00'); // mardi, jour 0
  assert.deepEqual(cles(), ['cafe', 'tri', 'paquets', 'bonjour', 'video_longue', 'carnet']);
  assert.equal(s.todo().faites, 0); // rien ne se reporte
  assert.deepEqual(s.todo().taches.filter((x) => x.type === 'tache').map((x) => [x.quand, x.titre, x.en_retard]), [['En retard', 'Appeler le studio', true]]);
  assert.deepEqual(s.avenir().map((x) => x.titre), ['Session']);
  a('2026-12-25 09:00');
  assert.deepEqual(cles(), ['cafe', 'tri', 'bonjour', 'video_courte', 'carnet']); // vendredi : pas de paquets
  a('2026-12-26 09:00');
  assert.deepEqual(cles(), ['cafe', 'tri', 'video_longue', 'carnet']); // samedi
  a('2026-12-27 09:00');
  assert.deepEqual(cles(), ['cafe', 'tri', 'paquets', 'video_courte', 'carnet']); // dimanche
  a('2027-01-01 09:00');
  assert.ok(cles().includes('video_longue')); // 10 jours après, l'année passée
  assert.equal(s.todo({ date: '2026-12-21' }).faites, 3);
  const tache = s.todo().taches[0];
  s.cocher({ type: 'tache', id: tache.id, fait: true });
  assert.equal(s.todo().taches[0].fait, true);
  s.cocher({ type: 'tache', id: tache.id, fait: false });
  assert.equal(s.todo().taches[0].en_retard, true);
  s.modifierTache({ id: tache.id, date: '2027-01-04' });
  assert.equal(s.avenir({ jours: 7 }).length, 1);
  s.supprimerTache({ id: tache.id });
  assert.equal(s.avenir().length, 0);
});

test('faits : ambigu refusé, tâche déjà notée pas doublée, routine modifiée', (t) => {
  const { s } = neuf(t);
  s.enregistrer({ taches: [{ titre: 'Relancer le studio', date: '2026-12-21' }, { titre: 'Relancer la banque', date: '2026-12-21' }] });
  refus(() => s.enregistrer({ faits: ['relancer'] }), /peut être : Relancer le studio \/ Relancer la banque/);
  assert.match(s.enregistrer({ taches: [{ titre: 'relancer LE studio', date: '2026-12-21' }] }).texte, /déjà dans la to-do/);
  const paquets = s.routines().find((r) => r.cle === 'paquets');
  s.modifierRoutine({ id: paquets.id, jours: [2], titre: 'Colis' });
  assert.equal(s.todo().taches.some((x) => x.titre === 'Colis'), false);
  refus(() => s.modifierRoutine({ id: paquets.id, jours: [8] }), /de 1/);
});

test('corrections : 15 au plus, les épinglées restent', (t) => {
  const { s } = neuf(t);
  s.enregistrer({ corrections: [{ avant: 'a0', apres: 'b0' }] });
  s.epinglerCorrection({ id: s.corrections()[0].id, epingle: true });
  s.enregistrer({ corrections: Array.from({ length: 20 }, (_, i) => ({ avant: `a${i + 1}`, apres: 'b' })) });
  const c = s.corrections();
  assert.deepEqual([c.length, c[0].avant, c[1].avant, c.at(-1).avant], [15, 'a0', 'a20', 'a7']);
});

test('prods : ventes du mois et de l’année', (t) => {
  const { s, a } = neuf(t);
  conversation(s);
  s.enregistrer({ prods: [{ pseudo: 'demo_final', nom: 'Skyline', prix: 60, validee: true }, { pseudo: 'demo_final', nom: 'Nuit', prix: '120 €', validee: true }] });
  assert.equal(s.prods().a_encaisser, 180);
  s.enregistrer({ prods: [{ pseudo: 'demo_final', nom: 'skyline', payee: true }] });
  let p = s.prods();
  assert.deepEqual([p.lignes.length, p.mois.encaisse, p.mois.objectif, p.total_annee, p.a_encaisser], [2, 60, 800, 60, 120]);
  a('2027-01-02 12:00');
  assert.deepEqual([s.prods().mois.encaisse, s.prods().total_annee], [0, 0]);
  s.enregistrerProd({ id: p.lignes.find((x) => x.nom === 'Nuit').id, payee: true });
  p = s.prods({ pseudo: 'demo_final' });
  assert.deepEqual([p.mois.encaisse, p.total_annee], [120, 120]);
  s.supprimerProd({ id: p.lignes[0].id });
  assert.equal(s.prods().lignes.length, 1);
});

test('réglages, thème, textes', (t) => {
  const { s } = neuf(t);
  s.changerReglages({ theme: { accent: '#123456', couleurs: { sno: '#00ff00' } }, contacts_par_jour: 2 });
  s.changerReglages({ theme: { nom: 'jour' } });
  const r = s.reglages();
  assert.deepEqual([r.theme.nom, r.theme.accent, r.theme.couleurs.sno, r.theme.densite, r.contacts_par_jour, r.delai_relance], ['jour', '#123456', '#00ff00', 'confort', 2, 3]);
  refus(() => s.changerReglages({ bidule: 1 }), /inconnu/);
  refus(() => s.changerReglages({ delai_relance: 'x' }), /nombre/);
  s.changerTexte({ cle: 'dm', texte: 'mes règles' });
  assert.equal(s.textes().dm, 'mes règles');
  s.changerTexte({ cle: 'dm', texte: '' });
  assert.equal(s.textes().dm, REGLES.textes.dm);
});

test('supprimer un message saisi par erreur', (t) => {
  const { s, a } = neuf(t);
  conversation(s);
  a('2026-12-24 12:00');
  const { id } = s.ajouterMessage({ pseudo: 'demo_final', auteur: '2ksno', texte: 'relance' });
  assert.equal(etat(s, 'demo_final').relances, 1);
  s.supprimerMessage({ id });
  assert.deepEqual(etat(s, 'demo_final'), { etape: 'Écoute OK', relances: 0, types: ['relance'] });
  assert.equal(s.artiste({ pseudo: 'demo_final' }).historique[0].action, 'message_supprime');
  refus(() => s.supprimerMessage({ id }), /n'existe plus/);
});

test('recherche d’artistes', (t) => {
  const { s } = neuf(t);
  s.creerArtiste({ pseudo: 'demo_a', nom: 'Éloïse', style: 'Drill', femme: true, auditeurs: '1 200' });
  s.creerArtiste({ pseudo: 'demo_b' });
  assert.deepEqual(s.artistes({ recherche: 'eloise' }).map((x) => x.pseudo), ['demo_a']);
  assert.deepEqual(s.artistes({ recherche: '@demo_b' }).map((x) => x.pseudo), ['demo_b']);
  assert.equal(s.artistes({ etape: 'Pause' }).length, 0);
  assert.equal(s.artiste({ pseudo: 'demo_a' }).auditeurs, 1200);
  refus(() => s.creerArtiste({ pseudo: 'demo_a' }), /déjà suivi/);
  assert.match(s.enregistrer({ artistes: [{ pseudo: 'demo_a', nouveau: true, nom: 'autre' }] }).texte, /déjà suivi/);
  assert.equal(s.artiste({ pseudo: 'demo_a' }).nom, 'Éloïse');
});

test('fichier : réouverture, sauvegarde, version plus récente et fichier abîmé', (t) => {
  const { dossier } = dossierTemp(t);
  const fichier = path.join(dossier, 'données', "l'app", '2ksno.db');
  const un = ouvrir({ fichier, maintenant: () => '2026-12-21 12:00' });
  assert.equal(un.estVide(), true);
  conversation(un);
  assert.equal(un.estVide(), false);
  const destination = path.join(dossier, 'sauvegardes', "copie d'hier.db");
  un.sauvegarder({ destination });
  un.sauvegarder({ destination }); // une copie peut en remplacer une autre
  un.fermer();
  assert.equal(ouvertPuisLu(fichier), 3);
  assert.equal(ouvertPuisLu(destination), 3);

  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(destination);
  db.exec('PRAGMA user_version=99');
  db.close();
  refus(() => ouvrir({ fichier: destination }), /version plus récente/);
  fs.writeFileSync(destination, 'pas une base du tout'.repeat(100));
  refus(() => ouvrir({ fichier: destination }), /abîmé/);

  function ouvertPuisLu(f) {
    const s = ouvrir({ fichier: f });
    const n = s.artiste({ pseudo: 'demo_final' }).messages.length;
    s.fermer();
    return n;
  }
});

test('un écouteur en panne n’empêche pas l’écriture', (t) => {
  const { s } = neuf(t);
  const erreurs = t.mock.method(console, 'error', () => {});
  s.surChangement(() => { throw new Error('panne'); });
  let vu = 0;
  const arreter = s.surChangement(() => vu++);
  s.creerArtiste({ pseudo: 'demo_a' });
  arreter();
  s.trier({ pseudo: 'demo_a' });
  assert.deepEqual([vu, erreurs.mock.callCount()], [1, 2]);
});

// ---------- Annuler ----------

/** Tout ce qu'un geste peut changer chez un artiste, sauf le journal et l'heure de modification. */
const complet = (s, pseudo) => { const { historique, maj_le, ...a } = s.artiste({ pseudo }); return a; };

test('annuler un abandon ou une pause : exactement l’état d’avant, même déjà relancé ou validé', (t) => {
  const { s, a } = neuf(t);
  conversation(s, 'demo_a');
  conversation(s, 'demo_b');
  a('2026-12-24 12:00');
  s.enregistrer({ messages: [sno('demo_a', 'alors ?', '2026-12-24 12:00')] });
  a('2026-12-27 12:00');
  s.enregistrer({ propositions: [prop('demo_a'), prop('demo_b')] });
  s.valider({ pseudo: 'demo_b', version: 'B', texte: 'mon texte à moi' });
  const avant = [complet(s, 'demo_a'), complet(s, 'demo_b'), s.aEnvoyer()];
  assert.deepEqual([avant[0].relances, avant[0].raisons[0].type, avant[2].length], [1, 'abandon', 1]);
  const gestes = [
    () => s.abandonner({ pseudos: ['demo_a', 'demo_b', '@demo_a'] }),
    () => s.mettreEnPause({ pseudo: 'demo_a', reprise_le: '2027-01-04' }),
  ];
  for (const geste of gestes) {
    const { annulation } = geste();
    assert.notDeepEqual(complet(s, 'demo_a'), avant[0]);
    a('2026-12-27 12:01');
    s.annulerAction({ annulation });
    a('2026-12-27 12:00');
    assert.deepEqual([complet(s, 'demo_a'), complet(s, 'demo_b'), s.aEnvoyer()], avant);
    refus(() => s.annulerAction({ annulation }), /Trop tard/); // une seule fois
  }
  // Changer la date d'une pause puis annuler : l'ancienne date revient. Pareil pour « réactiver ».
  s.mettreEnPause({ pseudo: 'demo_a', reprise_le: '2027-01-04' });
  const enPause = complet(s, 'demo_a');
  s.annulerAction(s.mettreEnPause({ pseudo: 'demo_a', reprise_le: '2027-01-20' }));
  assert.deepEqual(complet(s, 'demo_a'), enPause);
  s.annulerAction(s.reactiver({ pseudo: 'demo_a' }));
  assert.deepEqual(complet(s, 'demo_a'), enPause);
  assert.equal(s.artiste({ pseudo: 'demo_a' }).historique[0].action, 'annulation');
});

test('annuler trop tard : l’artiste a réécrit ou la fiche a changé, rien n’est touché', (t) => {
  const { s, a } = neuf(t);
  for (const p of ['demo_a', 'demo_b', 'demo_c']) conversation(s, p);
  const { annulation } = s.abandonner({ pseudos: ['demo_a', 'demo_b'] });
  a('2026-12-21 13:00');
  s.enregistrer({ messages: [lui('demo_b', 'attends', '2026-12-21 12:30')] });
  const avant = complet(s, 'demo_a');
  refus(() => s.annulerAction({ annulation }), /@demo_b a réécrit depuis : rien n'a été annulé/);
  assert.deepEqual(complet(s, 'demo_a'), avant); // tout ou rien
  const pause = s.mettreEnPause({ pseudo: 'demo_c', reprise_le: '2027-01-04' });
  s.modifierArtiste({ pseudo: 'demo_c', nom: 'C' }); // sans rapport : n'empêche pas
  s.modifierArtiste({ pseudo: 'demo_c', reprise_le: '2027-01-10' });
  refus(() => s.annulerAction(pause), /a changé depuis/);
  refus(() => s.annulerAction({ annulation: 'x' }), /Trop tard/);
  refus(() => s.annulerAction(), /Trop tard/);
});

test('annuler la suppression d’une tâche : elle revient cochée ; 50 annulations gardées', (t) => {
  const { s } = neuf(t);
  const { id } = s.ajouterTache({ titre: 'Appeler', detail: 'au tél' });
  s.cocher({ type: 'tache', id, fait: true });
  const avant = s.todo().taches[0];
  const { annulation } = s.supprimerTache({ id });
  s.ajouterTache({ titre: 'Autre' }); // reprend le numéro libéré
  s.annulerAction({ annulation });
  const { id: _, ...retour } = s.todo().taches.find((x) => x.titre === 'Appeler');
  assert.deepEqual(retour, (({ id: __, ...x }) => x)(avant));
  assert.ok(s.todo().taches.some((x) => x.titre === 'Autre'));
  const premiere = s.supprimerTache({ id: 999 }).annulation;
  for (let i = 0; i < 50; i++) s.supprimerTache({ id: 999 });
  refus(() => s.annulerAction({ annulation: premiere }), /Trop tard/);
});

test('message rangé chez le mauvais artiste puis retiré : la validation revient', (t) => {
  const { s, a } = neuf(t);
  conversation(s);
  s.enregistrer({ propositions: [prop('demo_final')] });
  s.valider({ pseudo: 'demo_final', version: 'A' });
  const avant = complet(s, 'demo_final').proposition;
  a('2026-12-21 13:00');
  const m1 = s.ajouterMessage({ pseudo: 'demo_final', auteur: 'lui', texte: 'pas pour lui' });
  const m2 = s.ajouterMessage({ pseudo: 'demo_final', auteur: 'lui', texte: 'ni ça' });
  assert.equal(s.aEnvoyer().length, 0);
  s.supprimerMessage({ id: m1.id });
  assert.equal(s.aEnvoyer().length, 0); // l'autre message est toujours là
  const { annulation } = s.supprimerMessage({ id: m2.id });
  assert.deepEqual(complet(s, 'demo_final').proposition, avant);
  assert.equal(s.aEnvoyer().length, 1);
  // Et si le message était le bon : il revient, et rien ne part.
  s.annulerAction({ annulation });
  assert.deepEqual([s.aEnvoyer().length, s.artiste({ pseudo: 'demo_final' }).messages.at(-1).texte], [0, 'ni ça']);
});

test('annuler une validation rend le texte de Sno ; vérifier ne change rien', (t) => {
  const { s } = neuf(t);
  conversation(s);
  s.valider({ pseudo: 'demo_final', texte: 'mon long texte' });
  assert.deepEqual(s.annulerValidation({ pseudo: 'demo_final' }), { pseudo: 'demo_final', texte: 'mon long texte', version: null });
  s.enregistrer({ propositions: [prop('demo_final')] });
  s.valider({ pseudo: 'demo_final', version: 'A', texte: 'ça part sur la 3 ?' });
  assert.deepEqual(s.annulerValidation({ pseudo: 'demo_final' }), { pseudo: 'demo_final', texte: 'ça part sur la 3 ?', version: 'A' });
  let ecritures = 0;
  s.surChangement(() => ecritures++);
  const r = s.verifierTexte({ pseudo: 'demo_final', texte: 'Dis-moi pour 40 €' });
  assert.match(r.erreurs.join(), /dis-moi.*40 €/);
  assert.match(r.avertissements.join(), /majuscule/);
  assert.equal(ecritures, 0);
});

// ---------- Relances, envoi, action ----------

test('date annoncée passée, il a parlé en dernier, Sno répond : relances reste à 0', (t) => {
  const { s, a } = neuf(t, '2027-01-05 19:00');
  s.enregistrer({ artistes: [{ pseudo: 'demo_a', nouveau: true, etape: 'Écoute OK' }], messages: [sno('demo_a', 'le pack', '2027-01-04 11:00'), lui('demo_a', 'jpose dessus ce soir', '2027-01-05 18:00')] });
  s.enregistrer({ artistes: [{ pseudo: 'demo_a', date_annoncee: '2027-01-05' }] });
  a('2027-01-06 12:00');
  assert.deepEqual(etat(s, 'demo_a').types, ['repondre']);
  s.valider({ pseudo: 'demo_a', texte: 'trop content' });
  s.envoye({ pseudo: 'demo_a' });
  assert.equal(etat(s, 'demo_a').relances, 0);
  a('2027-01-09 12:00');
  assert.deepEqual(etat(s, 'demo_a').types, ['relance']);
});

test('envoi noté sans l’heure de la bulle : recalé au relevé, et sa réponse reste visible', (t) => {
  const { s, a } = neuf(t);
  for (const p of ['demo_a', 'demo_b']) {
    conversation(s, p);
    s.valider({ pseudo: p, texte: 'top frérot' });
  }
  a('2026-12-21 12:25');
  s.envoye({ pseudo: 'demo_a' });
  s.envoye({ pseudo: 'demo_b' });
  a('2026-12-22 12:00');
  s.enregistrer({ messages: [sno('demo_a', 'top frérot', '2026-12-21 12:02'), lui('demo_a', 'ok je prends', '2026-12-21 12:10')] });
  assert.deepEqual(s.artiste({ pseudo: 'demo_a' }).messages.slice(-2).map((m) => m.date.slice(11)), ['12:02', '12:10']);
  assert.deepEqual(etat(s, 'demo_a').types, ['repondre']);
  // Même sans relire le message de Sno.
  s.enregistrer({ messages: [lui('demo_b', 'ok je prends', '2026-12-21 12:10')] });
  assert.deepEqual(etat(s, 'demo_b').types, ['repondre']);
  // Deux envois identiques à la suite restent deux messages.
  a('2026-12-23 12:00');
  for (const h of ['2026-12-23 12:00', '2026-12-24 12:00']) {
    a(h);
    s.valider({ pseudo: 'demo_a', texte: 'alors ?' });
    s.envoye({ pseudo: 'demo_a' });
  }
  assert.equal(s.artiste({ pseudo: 'demo_a' }).messages.filter((m) => m.texte === 'alors ?').length, 2);
});

test('action faite par l’envoi : trié ; la promesse reste, et l’envoi la rappelle', (t) => {
  const { s, a } = neuf(t);
  conversation(s);
  s.enregistrer({ messages: [lui('demo_final', 'le lien ?', '2026-12-21 11:30')], artistes: [{ pseudo: 'demo_final', action: 'lui envoyer un mot', action_date: '2026-12-21' }] });
  s.valider({ pseudo: 'demo_final', texte: 'tiens' });
  assert.deepEqual(s.envoye({ pseudo: 'demo_final' }).reste, { du: null, action: 'lui envoyer un mot' });
  assert.deepEqual(etat(s, 'demo_final').types, []);
  // Notée après le message du même jour : elle se voit.
  s.modifierArtiste({ pseudo: 'demo_final', action: 'faire son pack 2' });
  assert.deepEqual(etat(s, 'demo_final').types, ['action']);
  a('2026-12-21 13:00');
  s.modifierArtiste({ pseudo: 'demo_final', du: '3 prods' });
  s.valider({ pseudo: 'demo_final', texte: 'jte fais ça' });
  assert.equal(s.envoye({ pseudo: 'demo_final' }).reste.du, '3 prods');
  assert.deepEqual(etat(s, 'demo_final').types, ['promesse']);
});

test('écrire hors des règles de relance : averti, jamais bloqué', (t) => {
  const { s, a } = neuf(t);
  conversation(s, 'demo_deja');
  s.enregistrer({ artistes: [{ pseudo: 'demo_froid', nouveau: true }], messages: [sno('demo_froid', 'yoo', '2026-12-21 11:00')] });
  assert.match(s.enregistrer({ propositions: [prop('demo_froid')] }).texte, /@demo_froid jamais répondu : pas de relance/);
  assert.match(s.valider({ pseudo: 'demo_froid', version: 'A' }).avertissements.join(), /jamais répondu/);
  assert.match(s.valider({ pseudo: 'demo_deja', texte: 'alors ?' }).avertissements.join(), /relance prévue le 24\/12, pas avant/);
  a('2026-12-24 12:00');
  assert.deepEqual(s.verifierTexte({ pseudo: 'demo_deja', texte: 'alors ?' }).avertissements, []);
  s.envoye({ pseudo: 'demo_deja' });
  assert.match(s.verifierTexte({ pseudo: 'demo_deja', texte: 'alors ?' }).avertissements.join(), /déjà relancé une fois/);
  // Une promesse du jour est une vraie raison d'écrire.
  s.modifierArtiste({ pseudo: 'demo_deja', du: '3 prods' });
  assert.deepEqual(s.verifierTexte({ pseudo: 'demo_deja', texte: 'tiens' }).avertissements, []);
});

// ---------- Inconnus ----------

test('inconnus : déjà suivi → dit ; décidés dans le chat ; ajouté → visible même le week-end', (t) => {
  const { s, a } = neuf(t, '2026-12-26 12:00'); // samedi
  conversation(s, 'demo_mort');
  s.abandonner({ pseudos: ['demo_mort'] });
  const r = s.enregistrer({ connexion: true, inconnus: ['demo_mort', 'demo_pub', 'demo_perso', 'demo_chaud'] }).texte;
  assert.match(r, /3 inconnus à décider/);
  assert.match(r, /@demo_mort est déjà suivi \(Abandonné\) : ouvre sa conversation/);
  assert.equal(s.enregistrer({ inconnus_decides: [{ pseudo: 'demo_pub', choix: 'ignorer' }, { pseudo: 'demo_perso', choix: 'personnel' }, { pseudo: 'demo_chaud', choix: 'ajouter' }] }).texte, '3 inconnus décidés.');
  assert.deepEqual([s.jour().inconnus.length, s.reglages().comptes_interdits.includes('demo_perso')], [0, true]);
  refus(() => s.enregistrer({ inconnus_decides: [{ pseudo: 'demo_pub', choix: 'non' }] }), /ajouter, ignorer ou personnel/);
  refus(() => s.enregistrer({ inconnus_decides: [{ pseudo: 'demo_pub', avis: 'non' }] }), /« avis »/);
  const l = ligne(s, 'demo_chaud');
  assert.deepEqual([l.statut, l.a_trier], ['Suite de conversation', true]);
  assert.match(l.remarque, /Il t'a écrit/);
  // Le lundi, il ne prend la place d'aucun contact à froid. Son message lu, la note s'efface.
  s.enregistrer({ artistes: [1, 2, 3, 4].map((i) => ({ pseudo: `demo_${i}`, nouveau: true })) });
  a('2026-12-28 12:00');
  assert.equal(s.jour().a_trier, 5);
  s.enregistrer({ messages: [lui('demo_chaud', 'yo tu fais des prods ?', '2026-12-25 20:00')] });
  assert.deepEqual([etat(s, 'demo_chaud').types, ligne(s, 'demo_chaud').remarque], [['repondre'], null]);
});

test('message collé déjà connu : ignoré, et c’est dit', (t) => {
  const { s, a } = neuf(t);
  conversation(s);
  a('2026-12-21 15:00');
  assert.match(s.enregistrer({ messages: [{ pseudo: 'demo_final', auteur: 'lui', texte: 'la 2 est chaude', colle: true }] }).texte, /1 doublon ignoré\.\nAttention, @demo_final : ce message collé est déjà rangé \(21\/12 10:00\)/);
});

// ---------- Prods ----------

test('prods : une vente payée n’est jamais écrasée', (t) => {
  const { s, a } = neuf(t);
  conversation(s);
  const vues = () => s.prods().lignes.map((p) => [p.nom, p.prix, p.payee, p.payee_le]).reverse();
  const un = s.enregistrerProd({ pseudo: 'demo_final', nom: 'Mix', prix: 75, payee: true });
  a('2027-01-15 12:00');
  // L'application : sans id, toujours une nouvelle.
  const deux = s.enregistrerProd({ pseudo: 'demo_final', nom: 'mix', prix: 160 });
  assert.notEqual(deux.id, un.id);
  assert.deepEqual(vues(), [['Mix', 75, 1, '2026-12-21'], ['mix', 160, 0, null]]);
  // Claude : complète celle qui n'est pas payée.
  assert.equal(s.enregistrer({ prods: [{ pseudo: 'demo_final', nom: 'mix', payee: true }] }).texte, '1 prod complétée.');
  assert.deepEqual(vues(), [['Mix', 75, 1, '2026-12-21'], ['mix', 160, 1, '2027-01-15']]);
  // Toutes payées, autre prix : une nouvelle, et c'est dit. Rejouer n'ajoute rien.
  const lot = { prods: [{ pseudo: 'demo_final', nom: 'mix', prix: 520 }] };
  assert.match(s.enregistrer(lot).texte, /^1 prod notée\.\nAttention, @demo_final a déjà « mix » payée/);
  assert.equal(s.enregistrer(lot).texte, '1 prod complétée.');
  assert.equal(s.enregistrer({ prods: [{ pseudo: 'demo_final', nom: 'Mix', prix: 75, payee: true, lien: 'x', date: '' }] }).texte, '1 prod complétée.');
  assert.deepEqual(vues(), [['Mix', 75, 1, '2026-12-21'], ['mix', 160, 1, '2027-01-15'], ['mix', 520, 0, null]]);
  assert.deepEqual([s.prods().lignes.at(-1).lien, s.prods().lignes.at(-1).date], ['x', '2026-12-21']);
});

// ---------- To-do la nuit ----------

test('cocher après minuit : le jour est dit, et on peut donner la veille', (t) => {
  const { s, a } = neuf(t, '2026-12-23 00:40');
  const r = s.enregistrer({ faits: ['vidéo'] }).texte;
  assert.match(r, /^Coché pour le 23\/12 : Vidéo courte/);
  assert.match(r, /la date 2026-12-22/);
  assert.equal(s.enregistrer({ faits: ['vidéo', 'paquets'], faits_le: '2026-12-22' }).texte, 'Coché pour le 22/12 : Vidéo longue, Faire 2 paquets.');
  assert.equal(s.todo({ date: '2026-12-22' }).faites, 2);
  refus(() => s.enregistrer({ faits: ['vidéo'], faits_le: '2026-12-24' }), /à venir/);
  a('2026-12-23 12:00');
  assert.match(s.enregistrer({ faits: ['paquets'] }).texte, /^Coché : /);
});

// ---------- Réglages et textes ----------

test('erreurs de saisie : le nom vu à l’écran, et les espaces dans les nombres', (t) => {
  const { s } = neuf(t);
  s.creerArtiste({ pseudo: 'demo_a' });
  const cas = [
    [() => s.changerReglages({ delai_relance: 'trois' }), /^Relance après : « trois » ne va pas/],
    [() => s.changerReglages({ contacts_par_jour: null }), /^Nouveaux contacts : la case est vide/],
    [() => s.changerReglages({ prix_autorises: ['50', 'gratuit'] }), /^Prix autorisés : « gratuit » ne va pas, il faut un montant/],
    [() => s.modifierArtiste({ pseudo: 'demo_a', auditeurs: 'beaucoup' }), /« Auditeurs » illisible \(beaucoup\)/],
    [() => s.modifierArtiste({ pseudo: 'demo_a', du_date: 'samedi' }), /« Tu lui dois, pour le »/],
  ];
  for (const [fn, motif] of cas) assert.throws(fn, (e) => { assert.match(e.message, motif); assert.doesNotMatch(e.message, /du_date|delai_|contacts_par|prix_aut/); return true; });
  assert.equal(s.changerReglages({ objectif_mois: '1 500', jours_tries: '10' }).objectif_mois, 1500);
});

test('un ancien texte de départ enregistré tel quel suit le nouveau ; un texte de Sno reste', (t) => {
  const { estTexteDeDepart, empreinte, lireRegles } = require('../src/core/regles');
  const { FICHIER } = require('./essai');
  const [ancien, precedent] = ['# Vieux ordres\n\n- un', '# Vieux ordres\n\n- un et deux'];
  const regles = { ...FICHIER, anciens_textes: { propositions: [ancien, precedent].map(empreinte) } };
  const s = ouvrir({ fichier: ':memory:', regles });
  t.after(() => s.fermer());
  for (const x of [ancien, precedent]) assert.equal(estTexteDeDepart('propositions', x, lireRegles(regles)), true);
  assert.equal(estTexteDeDepart('propositions', `${ancien} et moi`, lireRegles(regles)), false);
  s.changerTexte({ cle: 'propositions', texte: ancien });
  s.importerDonnees({ textes: { propositions: ancien } });
  assert.equal(s.textes().propositions, REGLES.textes.propositions);
  s.changerTexte({ cle: 'propositions', texte: 'mes ordres' });
  assert.equal(s.textes().propositions, 'mes ordres');
});

test('base de la version précédente : mise à jour sans rien perdre', (t) => {
  const { dossier, fermer } = dossierTemp(t);
  const fichier = path.join(dossier, '2ksno.db');
  const un = ouvrir({ fichier, maintenant: () => '2026-12-21 12:00' });
  conversation(un);
  un.valider({ pseudo: 'demo_final', texte: 'prêt' });
  un.fermer();
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(fichier);
  db.exec('ALTER TABLE artistes DROP COLUMN action_notee_le; ALTER TABLE propositions DROP COLUMN perimee_par; ALTER TABLE messages DROP COLUMN effets; ALTER TABLE propositions DROP COLUMN correction_id; PRAGMA user_version=1');
  db.close();
  const { s } = neuf(t, '2026-12-21 13:00', fichier);
  fermer(() => s.fermer());
  assert.equal(s.aEnvoyer()[0].texte, 'prêt');
  s.annulerAction(s.abandonner({ pseudos: ['demo_final'] }));
  assert.equal(s.aEnvoyer().length, 1);
});

// ---------- Tri annulé, abandon protégé, accord ----------

test('annuler « trié » : l’ancien tri revient, pas une remise à zéro', (t) => {
  const { s, a } = neuf(t);
  conversation(s);
  s.modifierArtiste({ pseudo: 'demo_final', du: '3 prods' });
  s.trier({ pseudo: 'demo_final' });
  a('2026-12-21 13:00');
  s.enregistrer({ messages: [lui('demo_final', 'yo', '2026-12-21 12:30')] });
  const avant = complet(s, 'demo_final');
  assert.deepEqual(avant.raisons.map((r) => r.type), ['repondre']); // la promesse était déjà triée
  const r = s.trier({ pseudo: 'demo_final' });
  assert.equal(r.pseudo, 'demo_final');
  assert.equal(s.jour().a_trier, 0);
  s.annulerAction(r);
  assert.deepEqual(complet(s, 'demo_final'), avant);
});

test('abandonner garde celui qui vient d’écrire, et le dit', (t) => {
  const { s, a } = neuf(t);
  for (const p of ['demo_a', 'demo_b', 'demo_c']) conversation(s, p);
  s.creerArtiste({ pseudo: 'demo_vide' });
  const vus = Object.fromEntries(['demo_a', 'demo_b', 'demo_c', 'demo_vide'].map((p) => [p, s.artiste({ pseudo: p }).messages.at(-1)?.id ?? null]));
  a('2026-12-21 13:00');
  s.enregistrer({ messages: [lui('demo_b', 'attends', '2026-12-21 12:30'), lui('demo_vide', 'yo', '2026-12-21 12:30'), sno('demo_c', 'alors ?', '2026-12-21 12:30')] });
  const r = s.abandonner({ pseudos: ['demo_a', '@demo_b', 'demo_c', 'demo_vide'], sauf_si_ecrit_depuis: vus });
  assert.deepEqual([r.pseudos, r.gardes], [['demo_a', 'demo_c'], ['demo_b', 'demo_vide']]);
  assert.deepEqual([etat(s, 'demo_b').types, etat(s, 'demo_a').etape], [['repondre'], 'Abandonné']);
  s.annulerAction(r);
  assert.equal(etat(s, 'demo_a').etape, 'Écoute OK');
  // Tous gardés : rien à annuler. Sans l'option, comme avant.
  assert.deepEqual(s.abandonner({ pseudos: ['demo_b'], sauf_si_ecrit_depuis: vus }), { pseudos: [], gardes: ['demo_b'], annulation: null });
  assert.deepEqual(s.abandonner({ pseudos: ['demo_b'] }).gardes, []);
  // Un vieux message relevé dans le désordre n'est pas une réponse récente.
  s.enregistrer({ messages: [lui('demo_a', 'vieux', '2026-12-20 19:00')] });
  assert.deepEqual(s.abandonner({ pseudos: ['demo_a'], sauf_si_ecrit_depuis: { '@Demo_A': vus.demo_a } }).gardes, []);
});

test('artiste femme : les textes du service sont accordés', (t) => {
  const { s, a } = neuf(t);
  conversation(s, 'demo_elle');
  conversation(s, 'demo_lui');
  s.modifierArtiste({ pseudo: 'demo_elle', femme: true });
  assert.deepEqual(s.jour().lignes.map((l) => [l.pseudo, l.femme]).sort(), [['demo_elle', 1], ['demo_lui', 0]]);
  a('2026-12-24 12:00');
  for (const p of ['demo_elle', 'demo_lui']) s.enregistrer({ messages: [sno(p, 'alors ?', '2026-12-24 12:00')] });
  assert.match(s.verifierTexte({ pseudo: 'demo_elle', texte: 'yo' }).avertissements.join(), /déjà relancée une fois/);
  assert.match(s.voir({ pseudo: 'demo_elle' }), /relancée 1 fois/);
  a('2026-12-27 12:00');
  assert.match(ligne(s, 'demo_elle').remarque, /^Déjà relancée une fois/);
  assert.match(ligne(s, 'demo_lui').remarque, /^Déjà relancé une fois/);
  s.enregistrer({ propositions: [prop('demo_elle')] });
  s.enregistrer({ messages: [lui('demo_elle', 'yo', '2026-12-27 11:00')] });
  assert.match(ligne(s, 'demo_elle').remarque, /Elle a réécrit/);
  s.abandonner({ pseudos: ['demo_elle'] });
  refus(() => s.valider({ pseudo: 'demo_elle', texte: 'yo' }), /est abandonnée : réactive-la d'abord/);
  refus(() => s.enregistrer({ propositions: [prop('demo_elle')] }), /est abandonnée : réactive-la/);
  s.deciderInconnu({ pseudo: 'demo_neuve', choix: 'ajouter' });
  s.modifierArtiste({ pseudo: 'demo_neuve', femme: true });
  assert.match(ligne(s, 'demo_neuve').remarque, /^Elle t'a écrit/);
});

// ---------- Corrections, message collé, message retiré ----------

test('validation annulée : la correction qu’elle avait notée s’en va, les autres restent', (t) => {
  const { s } = neuf(t);
  conversation(s);
  s.enregistrer({ propositions: [prop('demo_final')] });
  const vues = () => s.corrections().map((c) => c.apres);
  const essayer = (texte) => s.valider({ pseudo: 'demo_final', version: 'A', texte });
  essayer('essai raté');
  essayer('deuxième essai'); // validé par-dessus, sans annuler
  assert.deepEqual(vues(), ['deuxième essai']);
  s.annulerValidation({ pseudo: 'demo_final' });
  assert.deepEqual(vues(), []);
  essayer('le bon');
  s.epinglerCorrection({ id: s.corrections()[0].id, epingle: true });
  s.annulerValidation({ pseudo: 'demo_final' });
  essayer('le bon'); // elle existait avant : cette validation ne l'a pas créée
  s.annulerValidation({ pseudo: 'demo_final' });
  assert.deepEqual(vues(), ['le bon']);
  essayer('refusé ensuite');
  s.refuser({ pseudo: 'demo_final' });
  assert.deepEqual(vues(), ['le bon']);
  assert.equal('correction_id' in (s.artiste({ pseudo: 'demo_final' }).proposition ?? {}), false);
});

test('message collé et ses 3 versions dans le même lot : « 1B » marche', (t) => {
  const { s } = neuf(t);
  conversation(s);
  s.enregistrer({ messages: [{ pseudo: 'demo_final', auteur: 'lui', texte: 'c’est combien ?', colle: true }], propositions: [prop('demo_final')] });
  assert.equal(s.valider({ pseudo: 'demo_final', version: 'B' }).texte, versions().B.texte);
});

test('message retiré : ce qu’il avait changé chez l’artiste revient', (t) => {
  const { s, a } = neuf(t);
  s.enregistrer({ artistes: [{ pseudo: 'demo_froid', nouveau: true }, { pseudo: 'demo_neuf', nouveau: true }], messages: [sno('demo_froid', 'yoo', '2026-12-21 11:00')] });
  s.deciderInconnu({ pseudo: 'demo_inconnu', choix: 'ajouter' });
  conversation(s, 'demo_mort');
  s.trier({ pseudo: 'demo_mort' });
  s.abandonner({ pseudos: ['demo_mort'] });
  a('2026-12-21 13:00');
  // Un seul message, ou deux retirés dans n'importe quel ordre : même retour.
  for (const [pseudo, auteur] of [['demo_froid', 'lui'], ['demo_neuf', '2ksno'], ['demo_neuf', 'lui'], ['demo_mort', 'lui'], ['demo_inconnu', 'lui']]) {
    const avant = complet(s, pseudo);
    for (const ordre of [[0], [0, 1], [1, 0]]) {
      const ids = ordre.map((i) => s.ajouterMessage({ pseudo, auteur, texte: `pas pour lui ${i}`, date: `2026-12-21 11:5${i}` }).id);
      assert.notDeepEqual(complet(s, pseudo), avant);
      const [premier, dernier] = [ids[0], ids.at(-1)];
      if (ids.length > 1) {
        s.supprimerMessage({ id: premier });
        assert.equal(s.artiste({ pseudo }).etape_avant, auteur === 'lui' && pseudo === 'demo_mort' ? null : avant.etape_avant);
        if (auteur === 'lui') assert.equal(s.artiste({ pseudo }).invitation, 1, 'l’autre message est toujours là');
      }
      const plein = complet(s, pseudo);
      const { annulation } = s.supprimerMessage({ id: dernier });
      assert.deepEqual(complet(s, pseudo), avant, `${pseudo} ${auteur} ${ordre}`);
      s.annulerAction({ annulation });
      assert.deepEqual(complet(s, pseudo), plein);
      s.supprimerMessage({ id: dernier });
    }
  }
  a('2026-12-28 12:00');
  assert.deepEqual(etat(s, 'demo_froid').types, []); // jamais répondu : pas de relance
  // Sno a changé l'étape depuis : on n'y touche pas.
  const { id } = s.ajouterMessage({ pseudo: 'demo_neuf', auteur: '2ksno', texte: 'yoo' });
  s.modifierArtiste({ pseudo: 'demo_neuf', etape: 'Écoute OK' });
  s.supprimerMessage({ id });
  assert.equal(etat(s, 'demo_neuf').etape, 'Écoute OK');
});

test('message remis sous un autre numéro : le retirer encore rend la validation', (t) => {
  const { s } = neuf(t);
  conversation(s, 'demo_b');
  conversation(s, 'demo_a');
  s.valider({ pseudo: 'demo_a', texte: 'prêt' });
  const { id } = s.ajouterMessage({ pseudo: 'demo_a', auteur: 'lui', texte: 'pas pour lui' });
  const { annulation } = s.supprimerMessage({ id });
  assert.equal(s.ajouterMessage({ pseudo: 'demo_b', auteur: 'lui', texte: 'yo' }).id, id, 'le numéro est repris');
  s.annulerAction({ annulation });
  assert.equal(s.aEnvoyer().length, 0);
  const remis = s.artiste({ pseudo: 'demo_a' }).messages.at(-1).id;
  assert.notEqual(remis, id);
  s.supprimerMessage({ id: remis });
  assert.equal(s.aEnvoyer().length, 1);
});

test('premier contact prévu à une date, invitation acceptée : reste un nouveau contact', (t) => {
  const { s } = neuf(t);
  s.creerArtiste({ pseudo: 'demo_a', invitation: true, action: 'premier contact', action_date: '2026-12-21' });
  assert.deepEqual([ligne(s, 'demo_a').statut, etat(s, 'demo_a').types], ['Nouveau contact', ['contact']]);
  s.enregistrer({ artistes: [1, 2, 3, 4].map((i) => ({ pseudo: `demo_${i}`, nouveau: true })) });
  assert.equal(s.jour().a_trier, 4); // il compte dans les 4 du jour
});

test('tâches : la réponse dit le jour, et faits_le sans faits est refusé', (t) => {
  const { s } = neuf(t);
  assert.equal(s.enregistrer({ taches: [{ titre: 'a', date: '2026-12-27' }] }).texte, '1 tâche ajoutée (27/12).');
  assert.equal(s.enregistrer({ taches: [{ titre: 'b' }, { titre: 'c', date: '2027-01-03' }] }).texte, '2 tâches ajoutées (sans date, 03/01/2027).');
  refus(() => s.enregistrer({ taches: [{ titre: 'd' }], faits_le: '2026-12-27' }), /donne aussi « faits »/);
});
