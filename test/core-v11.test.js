'use strict';
// Les défauts corrigés dans la 1.1.0 : chacun a son test, en plus de l'autotest livré quand il y en a un.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { ouvrir, ErreurMetier, dossierTemp } = require('./essai');
const { ouvrirAvecSecours } = require('../src/main/ouverture');
const { preparerRemise } = require('../src/main/sauvegardes');
const D = require('../src/core/dates');

function neuf(t, depart = '2026-12-21 14:00', fichier = ':memory:') {
  let h = depart;
  const s = ouvrir({ fichier, maintenant: () => h });
  t.after(() => s.fermer());
  return { s, a: (heure) => { h = heure; } };
}
const refus = (fn, motif) => assert.throws(fn, (e) => e instanceof ErreurMetier && (assert.match(e.message, motif), true));
const lui = (texte, date, plus) => ({ pseudo: 'demo_a', auteur: 'lui', texte, date, ...plus });
const sno = (texte, date, plus) => ({ pseudo: 'demo_a', auteur: '2ksno', texte, date, ...plus });
const fiche = (s) => s.artiste({ pseudo: 'demo_a' });
const types = (s) => fiche(s).raisons.map((r) => r.type);
const suivre = (s, messages = [], etape = 'Écoute OK') => s.enregistrer({ artistes: [{ pseudo: 'demo_a', nouveau: true, etape }], messages });

test('pause : une reprise plus tôt mais à venir le fait remonter ce jour-là, sans date elle est refusée', (t) => {
  const { s, a } = neuf(t);
  suivre(s, [lui('yo', '2026-12-10 10:00'), sno('ok', '2026-12-10 11:00')]);
  s.mettreEnPause({ pseudo: 'demo_a', reprise_le: '2027-01-05' });
  s.modifierArtiste({ pseudo: 'demo_a', reprise_le: '2026-12-23' });
  assert.deepEqual(types(s), []);
  a('2026-12-23 08:00');
  assert.deepEqual(types(s), ['pause']);
  refus(() => s.enregistrer({ artistes: [{ pseudo: 'demo_a', reprise_le: null }] }), /réactive-le/);
  // Le reste de la fiche se modifie toujours, et sortir de pause vide la date.
  s.modifierArtiste({ pseudo: 'demo_a', style: 'plug', reprise_le: '2026-12-23' });
  s.modifierArtiste({ pseudo: 'demo_a', etape: 'Écoute OK', reprise_le: '' });
  assert.equal(fiche(s).etape, 'Écoute OK');
});

test('base de la 1.0.0 avec des nombres énormes : elle se rouvre, ses sauvegardes aussi', async (t) => {
  const { dossier: donnees, fermer } = dossierTemp(t);
  const chemins = { donnees, base: path.join(donnees, '2ksno.db'), sauvegardes: path.join(donnees, 'sauvegardes') };
  const un = ouvrir({ fichier: chemins.base, maintenant: () => '2026-12-21 14:00' });
  suivre(un, [lui('yo', '2026-12-20 10:00'), sno('ok', '2026-12-20 11:00')]);
  un.fermer();
  const db = new DatabaseSync(chemins.base);
  db.exec(`UPDATE artistes SET auditeurs=100000000000000000, relances=100000000000000000;
    INSERT INTO reglages VALUES ('delai_relance','100000000'), ('jours_tries','2.5'), ('contacts_par_jour','6')`);
  db.close();
  const copie = path.join(donnees, 'copie.db');
  fs.copyFileSync(chemins.base, copie);

  const s = await ouvrirAvecSecours({ chemins, demander: () => assert.fail('elle doit s’ouvrir sans question'), surErreur: (e) => { throw e; } });
  fermer(() => s.fermer());
  const { delai_relance: relance, jours_tries: tries, contacts_par_jour: contacts } = s.reglages();
  assert.deepEqual([relance, tries, contacts], [3, 7, 6]);
  assert.equal(s.artistes()[0].auditeurs, 1e9);
  s.modifierArtiste({ pseudo: 'demo_a', auditeurs: 500 });
  assert.equal(fiche(s).auditeurs, 500);
  const remise = preparerRemise(chemins, copie);
  assert.equal(remise.artistes, 1);
  remise.jeter?.();
});

test('nombres et dates : refusés hors bornes avec un message clair, gardés aux bornes', (t) => {
  const { s } = neuf(t);
  suivre(s);
  refus(() => s.changerReglages({ delai_relance: '366' }), /^Relance après : « 366 » ne va pas, 365 au plus\.$/);
  refus(() => s.changerReglages({ contacts_par_jour: 101 }), /100 au plus/);
  refus(() => s.changerReglages({ objectif_mois: 1e12 }), /Objectif du mois/);
  assert.equal(s.changerReglages({ delai_relance: 0, delai_abandon: 365, contacts_par_jour: 100 }).delai_abandon, 365);
  refus(() => s.enregistrerProd({ pseudo: 'demo_a', nom: 'x', prix: 1e300 }), /Prix/);
  for (const date of ['1999-12-31', '2101-01-01', '9999-12-31', '0001-01-01']) {
    refus(() => s.modifierArtiste({ pseudo: 'demo_a', date_annoncee: date }), /2000 à 2100/);
    refus(() => s.ajouterMessage({ pseudo: 'demo_a', auteur: 'lui', texte: 'yo', date: `${date} 10:00` }), /illisible/);
  }
  assert.equal(D.lireDate('2100-12-31'), '2100-12-31');
  // Une vieille base peut encore contenir 9999 : les calculs restent comparables.
  assert.equal(D.ajouterJours('9999-12-31', 3), '9999-12-31');
  assert.equal(D.ajouterJours('2026-12-31', 100000000), '9999-12-31');
});

test('tâches : un autre détail est gardé et dit à Claude', (t) => {
  const { s } = neuf(t);
  s.ajouterTache({ titre: 'Envoyer le pack', detail: 'les 3 prods' });
  const r = s.enregistrer({ taches: [{ titre: 'envoyer le pack', detail: 'et la facture' }] });
  assert.match(r.texte, /déjà dans la to-do, avec un autre détail gardé tel quel \(« les 3 prods »\)/);
  assert.equal(s.todo().taches[0].detail, 'les 3 prods');
});

test('message en avance : tri, pause, envoi et message collé passent après lui', (t) => {
  // La nuit où 2 h se répète : 02:50 puis 02:10.
  for (const [depart, arrive] of [['2027-10-31 02:55', '2027-10-31 02:10'], ['2026-12-21 13:59', '2026-12-21 14:00']]) {
    const date = depart.replace('02:55', '02:50').replace('13:59', '14:10');
    const actions = {
      tri: (s) => s.trier({ pseudo: 'demo_a' }),
      'tri par Claude': (s) => s.enregistrer({ artistes: [{ pseudo: 'demo_a', trie: true }] }),
      pause: (s) => s.mettreEnPause({ pseudo: 'demo_a', reprise_le: '2028-01-01' }),
      envoi: (s) => { s.valider({ pseudo: 'demo_a', texte: 'bien et toi' }); s.envoye({ pseudo: 'demo_a' }); },
      'envoi noté': (s) => s.ajouterMessage({ pseudo: 'demo_a', auteur: '2ksno', texte: 'bien et toi' }),
    };
    for (const [nom, faire] of Object.entries(actions)) {
      const { s, a } = neuf(t, depart);
      suivre(s, [lui('yo', date)]);
      a(arrive);
      faire(s);
      assert.deepEqual(types(s), [], `${nom} ${arrive}`);
      a(`${arrive.slice(0, 10)} 16:00`);
      assert.deepEqual(types(s), [], `${nom}, plus tard`);
    }
  }
});

test('tri juste avant minuit : ce qui est dû demain se voit demain', (t) => {
  const { s, a } = neuf(t, '2026-12-21 23:55');
  suivre(s, [lui('yo', '2026-12-22 00:05')]);
  s.modifierArtiste({ pseudo: 'demo_a', du: 'le pack', du_date: '2026-12-22' });
  s.trier({ pseudo: 'demo_a' });
  a('2026-12-22 09:00');
  assert.ok(types(s).includes('promesse'));
});

test('il a répondu après la validation : l’envoi noté sans heure ne cache pas sa réponse', (t) => {
  const { s, a } = neuf(t);
  suivre(s, [lui('yo', '2026-12-21 13:00')]);
  s.valider({ pseudo: 'demo_a', texte: 'bien et toi' });
  a('2026-12-21 14:02');
  s.enregistrer({ messages: [lui('allô', '2026-12-21 14:05')] });
  s.envoye({ pseudo: 'demo_a' });
  assert.deepEqual(types(s), ['repondre']);
});

test('mêmes messages, arrivés dans l’ordre ou non : même compte de relances', (t) => {
  let graine = 7; // hasard rejouable
  const hasard = (n) => { graine = (graine * 1103515245 + 12345) % 2147483648; return Math.floor((graine / 2147483648) * n); };
  for (let k = 0; k < 250; k++) {
    const messages = Array.from({ length: 2 + hasard(4) }, (_, i) => (hasard(10) < 4 ? lui : sno)(`m${i}`, D.ajouterMinutes('2026-12-01 10:00', hasard(16 * 1440))))
      .sort((x, y) => (x.date < y.date ? -1 : 1));
    const bilan = (liste) => {
      const s = ouvrir({ fichier: ':memory:', maintenant: () => '2026-12-20 12:00' });
      suivre(s);
      for (const m of liste) s.enregistrer({ messages: [m] });
      const f = fiche(s);
      s.fermer();
      return [f.relances, f.raisons, f.messages.map((m) => m.texte)];
    };
    const tard = messages[hasard(messages.length)];
    assert.deepEqual(bilan([...messages.filter((m) => m !== tard), tard]), bilan(messages), JSON.stringify(messages.map((m) => `${m.auteur} ${m.date}`)));
  }
});

test('un message en retard ne refait pas un compte remis à zéro par une pause', (t) => {
  const { s } = neuf(t);
  suivre(s, [lui('yo', '2026-12-10 10:00'), sno('ok', '2026-12-10 11:00'), sno('alors ?', '2026-12-14 11:00')]);
  assert.equal(fiche(s).relances, 1);
  s.mettreEnPause({ pseudo: 'demo_a', reprise_le: '2027-01-05' });
  s.reactiver({ pseudo: 'demo_a' });
  s.enregistrer({ messages: [sno('au fait', '2026-12-12 11:00')] });
  assert.equal(fiche(s).relances, 0);
});

test('retirer un message : le compte revient, même pour un message rangé par la 1.0.0', (t) => {
  const { dossier, fermer } = dossierTemp(t);
  const fichier = path.join(dossier, '2ksno.db');
  const { s } = neuf(t, '2026-12-18 12:00', fichier);
  fermer(() => s.fermer());
  suivre(s, [lui('yo', '2026-12-10 10:00'), sno('ok', '2026-12-10 11:00'), sno('alors ?', '2026-12-14 11:00')]);
  const { id } = s.ajouterMessage({ pseudo: 'demo_a', auteur: 'lui', texte: 'faux', date: '2026-12-13 18:00' });
  assert.equal(fiche(s).relances, 0);
  const db = new DatabaseSync(fichier);
  db.exec('UPDATE messages SET effets=NULL'); // la 1.0.0 ne gardait pas le compte
  db.close();
  s.supprimerMessage({ id });
  assert.deepEqual([fiche(s).relances, types(s), fiche(s).messages.map((m) => m.relance)], [1, ['abandon'], [0, 0, 1]]);
  // Retirer la relance elle-même : elle n'est plus faite.
  s.supprimerMessage({ id: fiche(s).messages.at(-1).id });
  assert.deepEqual([fiche(s).relances, types(s)], [0, ['relance']]);
});

test('envoi retiré : pas de texte rendu si l’artiste a répondu ou s’il est abandonné', (t) => {
  const envoyer = () => {
    const { s, a } = neuf(t);
    suivre(s, [lui('yo', '2026-12-21 13:00')]);
    s.valider({ pseudo: 'demo_a', texte: 'bien et toi' });
    s.envoye({ pseudo: 'demo_a', date: '2026-12-21 14:00' });
    a('2026-12-21 14:30');
    return { s, id: fiche(s).messages.at(-1).id };
  };
  const simple = envoyer();
  simple.s.supprimerMessage({ id: simple.id });
  assert.deepEqual(simple.s.aEnvoyer().map((x) => x.texte), ['bien et toi']);
  simple.s.envoye({ pseudo: 'demo_a' }); // et il peut repartir
  assert.equal(simple.s.aEnvoyer().length, 0);
  const repondu = envoyer();
  repondu.s.enregistrer({ messages: [lui('nickel', '2026-12-21 14:20')] });
  repondu.s.supprimerMessage({ id: repondu.id });
  assert.equal(repondu.s.aEnvoyer().length, 0);
  // Périmée avant d'être notée envoyée : elle redevient périmée, pas prête.
  const { s, a } = neuf(t);
  suivre(s, [lui('yo', '2026-12-21 13:00')]);
  s.valider({ pseudo: 'demo_a', texte: 'bien et toi' });
  a('2026-12-21 14:10');
  s.enregistrer({ messages: [lui('allô', '2026-12-21 14:05')] });
  s.envoye({ pseudo: 'demo_a', date: '2026-12-21 14:08' });
  s.supprimerMessage({ id: fiche(s).messages.at(-1).id });
  assert.deepEqual([s.aEnvoyer().length, fiche(s).proposition.statut], [0, 'perimee']);
  const abandon = envoyer();
  abandon.s.abandonner({ pseudos: ['demo_a'] });
  abandon.s.supprimerMessage({ id: abandon.id });
  assert.equal(abandon.s.aEnvoyer().length, 0);
});

test('caractères piégés à l’import et dans un texte dicté', (t) => {
  const { s } = neuf(t);
  const d = { messages: [lui('a\u0000b', '2026-12-20 10:00'), lui('\u0000', '2026-12-20 11:00')] };
  s.importerDonnees(d);
  assert.equal(s.importerDonnees(d).messages.ajoutes, 0);
  assert.deepEqual(fiche(s).messages.map((m) => m.texte), ['ab']);
  refus(() => s.enregistrer({ messages: [lui('\u0000', '2026-12-20 11:00')] }), /vide/);
  s.valider({ pseudo: 'demo_a', texte: 'bien\u0000 et toi' });
  assert.equal(s.aEnvoyer()[0].texte, 'bien et toi');
});

test('import : pause ou abandon gardent l’étape d’avant, et la reprise se voit même trié', (t) => {
  for (const etape of ['Pause', 'Abandonné']) {
    const { s } = neuf(t);
    suivre(s, [lui('yo', '2026-12-10 10:00'), sno('ok', '2026-12-10 11:00')], 'Maquette reçue');
    s.trier({ pseudo: 'demo_a' });
    s.importerDonnees({ artistes: [{ pseudo: 'demo_a', etape: 'Maquette reçue' }] });
    s.importerDonnees({ artistes: [{ pseudo: 'demo_a', etape, ...(etape === 'Pause' && { reprise_le: '2026-12-21' }) }] });
    assert.deepEqual([fiche(s).etape, fiche(s).etape_avant, types(s)], [etape, 'Maquette reçue', etape === 'Pause' ? ['pause'] : []]);
    s.reactiver({ pseudo: 'demo_a' });
    assert.equal(fiche(s).etape, 'Maquette reçue');
  }
});

test('Claude donne un objet là où il faut un texte, ou un oui/non illisible : refus', (t) => {
  const { s } = neuf(t);
  suivre(s, [lui('yo', '2026-12-21 13:00')]);
  const versions = { A: { vise: 'a', texte: 'yo ça va' }, B: { vise: 'b', texte: 'salut toi' }, C: { vise: 'c', texte: 'hey hey' } };
  refus(() => s.enregistrer({ propositions: [{ pseudo: 'demo_a', preferee: 'A', raison: { x: 1 }, versions }] }), /« raison » illisible/);
  refus(() => s.enregistrer({ corrections: [{ avant: {}, apres: 'b' }] }), /« avant » illisible/);
  refus(() => s.enregistrer({ artistes: [{ pseudo: 'demo_a', trie: 'peut-être' }] }), /« trie » illisible, il faut oui ou non/);
  s.enregistrer({ artistes: [{ pseudo: 'demo_a', trie: 'oui' }] });
  assert.deepEqual(types(s), []);
  s.enregistrer({ artistes: [{ pseudo: 'demo_a', trie: null }] }); // vide : rien ne change
  assert.deepEqual(types(s), []);
  s.enregistrer({ artistes: [{ pseudo: 'demo_a', trie: 'non' }] });
  assert.deepEqual(types(s), ['repondre']);
});

test('message noté sans heure puis retrouvé : le compte est celui des messages rangés à leur vraie date', (t) => {
  const vraies = [lui('yo', '2026-12-10 10:00'), sno('voilà', '2026-12-10 11:00')];
  for (const vraie of ['2026-12-11 09:00', '2026-12-12 20:00', '2026-12-13 11:00']) {
    const releve = sno('tu as pu écouter ?', vraie);
    const temoin = neuf(t, '2026-12-13 12:00');
    suivre(temoin.s, [...vraies, releve]);
    const { s, a } = neuf(t, '2026-12-13 12:00');
    suivre(s, vraies);
    s.valider({ pseudo: 'demo_a', texte: releve.texte });
    s.envoye({ pseudo: 'demo_a' });
    assert.equal(fiche(s).relances, 1);
    s.enregistrer({ messages: [releve] });
    for (const jour of ['2026-12-13 13:00', '2026-12-15 12:00', '2026-12-17 12:00']) {
      a(jour); temoin.a(jour);
      assert.deepEqual([fiche(s).relances, types(s)], [fiche(temoin.s).relances, types(temoin.s)], `${vraie}, vu le ${jour}`);
    }
    s.supprimerMessage({ id: fiche(s).messages.at(-1).id }); // le retirer rend le compte d'avant
    assert.deepEqual([fiche(s).relances, types(s)], [0, ['relance']]);
  }
});

test('message noté sans heure puis retrouvé : un compte remis à zéro par une pause n’est pas refait', (t) => {
  const { s } = neuf(t, '2026-12-20 12:00');
  suivre(s, [lui('yo', '2026-12-10 10:00'), sno('voilà', '2026-12-10 11:00'), sno('alors ?', '2026-12-15 11:00')]);
  s.mettreEnPause({ pseudo: 'demo_a', reprise_le: '2026-12-28' });
  s.reactiver({ pseudo: 'demo_a' });
  const { relances } = fiche(s);
  s.ajouterMessage({ pseudo: 'demo_a', auteur: '2ksno', texte: 'ça va ?' });
  const apres = fiche(s).relances;
  s.enregistrer({ messages: [sno('ça va ?', '2026-12-20 09:00')] });
  assert.deepEqual([relances, fiche(s).relances], [0, apres]);
});
