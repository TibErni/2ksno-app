'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core/calculs');
const { REGLAGES } = require('./essai');

const lui = (date, texte = 'yo') => ({ auteur: 'lui', texte, date });
const sno = (date, texte = 'salut') => ({ auteur: '2ksno', texte, date });
const base = { id: 1, etape: 'Pack envoyé', invitation: null, relances: 0, cree_le: '2026-12-01 10:00', trie_le: null };
const calc = (a, messages, jour, options) => C.calculer({ ...base, ...a }, messages, jour.length > 10 ? jour : `${jour} 12:00`, REGLAGES, options);
const types = (...x) => calc(...x).raisons.map((r) => r.type);

test('jamais répondu : aucune relance, on attend', () => {
  const r = calc({}, [sno('2026-12-01 20:00')], '2026-12-30');
  assert.deepEqual([r.raisons, r.en_attente, r.relance_le, r.a_trier], [[], true, null, false]);
  assert.equal(calc({ invitation: 0 }, [sno('2026-12-01 20:00')], '2026-12-30').en_attente, true);
});

test('invitation refusée puis acceptée : il entre dans les relances', () => {
  assert.deepEqual(types({ invitation: 0 }, [sno('2026-12-01 20:00')], '2026-12-04'), []);
  assert.deepEqual(types({ invitation: 1 }, [sno('2026-12-01 20:00')], '2026-12-04'), ['relance']);
});

test('déjà répondu : une relance 3 jours après, pas avant', () => {
  const m = [lui('2026-12-01 10:00'), sno('2026-12-02 23:50')];
  assert.deepEqual(types({}, m, '2026-12-04 23:59'), []);
  assert.deepEqual(calc({}, m, '2026-12-05 00:00').raisons, [{ type: 'relance', depuis: '2026-12-05' }]);
  assert.equal(calc({}, m, '2026-12-05').statut, 'Relance');
});

test('relance déjà faite : jamais de deuxième, abandon proposé 3 jours après', () => {
  const m = [lui('2026-12-01 10:00'), sno('2026-12-02 20:00'), sno('2026-12-05 20:00')];
  assert.deepEqual(types({ relances: 1 }, m, '2026-12-07'), []);
  assert.deepEqual(types({ relances: 1 }, m, '2026-12-08'), ['abandon']);
});

test('date donnée : le lendemain, jamais avant', () => {
  const m = [lui('2026-12-01 10:00', 'je pose samedi 12'), sno('2026-12-01 11:00')];
  const a = { date_annoncee: '2026-12-12' };
  assert.deepEqual(types(a, m, '2026-12-05'), []);
  assert.deepEqual(types(a, m, '2026-12-12'), []);
  assert.deepEqual(calc(a, m, '2026-12-13').raisons, [{ type: 'relance', depuis: '2026-12-13' }]);
  // Il a réécrit après la date : elle ne compte plus.
  assert.equal(C.dateAnnonceeValable({ ...base, ...a }, [...m, lui('2026-12-13 09:00')]), false);
  // Sno a écrit après la date : retour au délai normal.
  assert.equal(calc(a, [...m, sno('2026-12-14 09:00')], '2026-12-14').relance_le, '2026-12-17');
  // Sans réponse de Sno, trié, la date tient quand même.
  assert.deepEqual(types({ ...a, trie_le: '2026-12-01 12:00' }, [m[0]], '2026-12-13'), ['relance']);
});

test('il écrit : à répondre, et rien d’autre avant', () => {
  const r = calc({}, [sno('2026-12-01 10:00'), lui('2026-12-20 10:00')], '2026-12-21');
  assert.deepEqual(r.raisons, [{ type: 'repondre', depuis: '2026-12-20 10:00' }]);
  assert.equal(r.statut, 'Suite de conversation');
});

test('pause : rien avant la reprise, sauf s’il écrit', () => {
  const a = { etape: 'Pause', reprise_le: '2026-12-25', du: 'un pack', du_date: '2026-12-01' };
  const m = [lui('2026-12-01 10:00'), sno('2026-12-02 10:00')];
  assert.deepEqual(types(a, m, '2026-12-24'), []);
  assert.deepEqual(types(a, m, '2026-12-25'), ['pause']);
  assert.deepEqual(types(a, [...m, lui('2026-12-10 10:00')], '2026-12-11'), ['repondre']);
});

test('promesse, action, payé et abandonné', () => {
  const m = [lui('2026-12-01 10:00'), sno('2026-12-02 10:00')];
  assert.deepEqual(types({ du: '3 prods', du_date: '2026-12-04' }, m, '2026-12-03'), []);
  assert.deepEqual(types({ du: '3 prods', du_date: '2026-12-04' }, m, '2026-12-04'), ['promesse']);
  assert.deepEqual(types({ du: '3 prods', du_date: '2026-12-04', action_date: '2026-12-05' }, m, '2026-12-05'), ['promesse', 'action', 'relance']);
  assert.deepEqual(types({ etape: 'Payé / livré', du: 'les pistes', du_date: '2026-12-04' }, m, '2026-12-20'), ['promesse']);
  assert.deepEqual(types({ etape: 'Abandonné', du: 'x', du_date: '2026-12-01' }, [lui('2026-12-01 10:00')], '2026-12-20'), []);
});

test('trié : masqué, puis de retour à la relance ; vert pendant 7 jours', () => {
  const m = [sno('2026-12-01 10:00'), lui('2026-12-02 10:00')];
  const a = { trie_le: '2026-12-02 11:00' };
  assert.deepEqual([types(a, m, '2026-12-03'), calc(a, m, '2026-12-03').trie], [[], true]);
  assert.equal(calc(a, m, '2026-12-08').trie, true);
  assert.equal(calc(a, m, '2026-12-09').trie, false);
  assert.deepEqual(types(a, [...m, lui('2026-12-02 11:01')], '2026-12-03'), ['repondre']);
  const n = [lui('2026-12-01 10:00'), sno('2026-12-02 10:00')];
  assert.deepEqual(types({ trie_le: '2026-12-04 10:00' }, n, '2026-12-05'), ['relance']);
  assert.deepEqual(types({ trie_le: '2026-12-05 10:00' }, n, '2026-12-05 11:00'), []);
});

test('un texte qui attend Sno remonte toujours l’artiste', () => {
  const m = [lui('2026-12-01 10:00'), sno('2026-12-02 10:00')];
  assert.deepEqual(types({}, m, '2026-12-03', { proposition: { statut: 'proposee', cree_le: '2026-12-03 09:00' } }), ['action']);
});

test('nouveaux contacts : plafond, week-end, dates et propositions', () => {
  const contact = (id, plus = {}, proposition = null, messages = []) =>
    ({ artiste: { ...base, id, etape: 'À contacter', cree_le: `2026-12-0${id} 10:00`, ...plus }, messages, proposition });
  const du = (fiches, jour) => [...C.contactsDuJour(fiches, `${jour} 12:00`, REGLAGES)].sort();
  const six = [6, 5, 4, 3, 2, 1].map((i) => contact(i));
  assert.deepEqual(du(six, '2026-12-21'), [1, 2, 3, 4]); // lundi : les plus anciens
  assert.deepEqual(du(six, '2026-12-26'), []); // samedi
  assert.deepEqual(du(six, '2026-12-27'), []); // dimanche
  const envoye = contact(9, { etape: 'Pack envoyé' }, null, [sno('2026-12-21 09:00')]);
  assert.deepEqual(du([...six, envoye], '2026-12-21'), [1, 2, 3]);
  assert.deepEqual(du([...six, envoye], '2026-12-22'), [1, 2, 3, 4]); // compté seulement le jour même
  const prevu = contact(7, { action_date: '2026-12-26' });
  const pret = contact(8, {}, { statut: 'proposee' });
  assert.deepEqual(du([...six, prevu, pret], '2026-12-26'), [7, 8]);
  assert.deepEqual(du([...six, prevu, pret], '2026-12-21'), [1, 2, 3, 8]); // 7 attend sa date
});

test('doublons', () => {
  const e = (id, date, texte, plus) => ({ id, auteur: 'lui', texte, date, colle: 0, ...plus });
  const actions = (existants, entrants) => C.dedoublonner(existants, entrants).map((x) => x.action);
  // Lot rejoué, décalage de minutes, texte écrit un peu autrement
  assert.deepEqual(actions([e(1, '2026-12-01 10:00', 'J’aime  bien la 2')], [lui('2026-12-01 10:15', "j'aime bien la 2 ")]), ['ignorer']);
  assert.deepEqual(actions([e(1, '2026-12-01 10:00', 'yo')], [lui('2026-12-01 10:16', 'yo')]), ['ajouter']);
  assert.deepEqual(actions([e(1, '2026-12-01 23:55', 'yo')], [lui('2026-12-02 00:05', 'yo')]), ['ignorer']);
  // Deux « yo » réels
  assert.deepEqual(actions([], [lui('2026-12-01 10:00'), lui('2026-12-01 10:01')]), ['ajouter', 'ajouter']);
  assert.deepEqual(actions([e(1, '2026-12-01 10:00', 'yo'), e(2, '2026-12-01 10:01', 'yo')], [lui('2026-12-01 10:01'), lui('2026-12-01 10:00')]), ['ignorer', 'ignorer']);
  assert.deepEqual(actions([e(1, '2026-12-01 10:00', 'yo')], [lui('2026-12-01 10:00'), lui('2026-12-01 10:01')]), ['ignorer', 'ajouter']);
  // Pas le même auteur
  assert.deepEqual(actions([e(1, '2026-12-01 10:00', 'yo')], [sno('2026-12-01 10:00', 'yo')]), ['ajouter']);
  // Collé puis relevé
  const colle = [e(1, '2026-12-10 12:00', 'yo', { colle: 1 })];
  assert.deepEqual(actions(colle, [lui('2026-12-10 09:12')]), ['dater']);
  assert.deepEqual(actions(colle, [lui('2026-11-20 09:12')]), ['ajouter']);
  assert.deepEqual(actions(colle, [lui('2026-12-10 09:12'), lui('2026-12-10 09:13')]), ['dater', 'ajouter']);
  // Relevé puis collé
  assert.deepEqual(actions([e(1, '2026-12-10 09:12', 'la 2'), e(2, '2026-12-10 09:13', 'chaud')], [{ ...lui('2026-12-10 15:00', 'la 2'), colle: true }]), ['ignorer']);
});

test('pseudos', () => {
  assert.equal(C.normaliserPseudo(' @Demo_Final '), 'demo_final');
  assert.equal(C.normaliserPseudo('https://www.instagram.com/Demo.Final/?hl=fr'), 'demo.final');
  assert.equal(C.normaliserPseudo('instagram.com/demo'), 'demo');
  for (const x of ['', null, 'a b', 'é', 'https://instagram.com/p/XYZ', 'a'.repeat(31)]) assert.equal(C.normaliserPseudo(x), null);
});

test('to-do : même tâche', () => {
  const t = (titre, date, pseudo = null) => ({ titre, date, pseudo });
  assert.equal(C.memeTache(t('Point @demo_a', '2026-12-28'), t('point  @demo_a', '2026-12-28')), true);
  assert.equal(C.memeTache(t('Appeler', '2026-12-28', 'demo_a'), t('Point', '2026-12-28', 'demo_a')), true);
  assert.equal(C.memeTache(t('Tenir @demo_b et @demo_a', '2026-12-28'), t('promesses @demo_a, @demo_b', '2026-12-28')), true);
  assert.equal(C.memeTache(t('Appeler', '2026-12-28'), t('Point', '2026-12-28')), false);
  assert.equal(C.memeTache(t('Appeler', '2026-12-28'), t('Appeler', '2026-12-29')), false);
});

test('date annoncée passée mais il a parlé en dernier : lui répondre n’est pas une relance', () => {
  const m = [sno('2026-12-01 10:00'), lui('2026-12-05 18:00', 'jpose dessus ce soir')];
  const a = { ...base, date_annoncee: '2026-12-05' };
  assert.deepEqual(types(a, m, '2026-12-06'), ['repondre']); // ni relance ni abandon en plus
  assert.equal(C.estRelance(a, m, '2026-12-06 12:00', REGLAGES), false);
  // Trié en attendant sa date : le message du lendemain est bien la relance.
  assert.equal(C.estRelance({ ...a, trie_le: '2026-12-05 19:00' }, m, '2026-12-06 12:00', REGLAGES), true);
  // Trié seulement après être parti : c'était une réponse.
  assert.equal(C.estRelance({ ...a, trie_le: '2026-12-06 12:05' }, m, '2026-12-06 12:00', REGLAGES), false);
});

test('action : passée quand Sno a écrit après l’avoir notée, pas avant', () => {
  const a = { action: 'lui envoyer un mot', action_date: '2026-12-04', action_notee_le: '2026-12-04 11:00' };
  const m = [lui('2026-12-04 09:00')];
  assert.deepEqual(types(a, [...m, sno('2026-12-04 10:00')], '2026-12-04'), ['action']);
  assert.deepEqual(types(a, [...m, sno('2026-12-04 12:00')], '2026-12-04'), []);
  // Sans l'heure de la note (import) : le doute profite à l'action.
  assert.deepEqual(types({ ...a, action_notee_le: null }, [...m, sno('2026-12-04 12:00')], '2026-12-04'), ['action']);
  assert.deepEqual(types({ ...a, action_notee_le: null }, [...m, sno('2026-12-05 12:00')], '2026-12-05'), []);
});

test('doublons : message collé, déjà recalé ou déjà répondu', () => {
  const e = (id, date, texte, auteur = 'lui') => ({ id, auteur, texte, date, colle: 0 });
  const colle = (date, texte = 'yo') => [{ ...lui(date, texte), colle: true }];
  const action = (existants, entrants) => C.dedoublonner(existants, entrants).map((x) => x.action);
  // Import rejoué : le collé garde son ancienne heure, la conversation a continué.
  const suite = [e(1, '2026-12-22 18:19', 'jprends skyline'), e(2, '2026-12-22 21:00', 'top', '2ksno'), e(3, '2026-12-23 10:00', 'et le lien ?')];
  assert.deepEqual(action(suite, colle('2026-12-22 20:00', 'jprends skyline')), ['ignorer']);
  // Un vieux « yo » déjà répondu n'est pas le « yo » d'aujourd'hui.
  assert.deepEqual(action([e(1, '2026-12-02 11:00', 'yo'), e(2, '2026-12-02 12:00', 'yoo', '2ksno')], colle('2026-12-20 12:00')), ['ajouter']);
  assert.deepEqual(action([e(1, '2026-12-02 11:00', 'yo')], colle('2026-12-20 12:00')), ['ignorer']);
});
