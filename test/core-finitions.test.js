// Les deux derniers défauts trouvés avant la livraison.
const test = require('node:test');
const assert = require('node:assert/strict');
const { ouvrir } = require('./essai');

test('annuler sur une prod payée sans date connue ne la compte pas ce mois-ci', () => {
  const s = ouvrir({ fichier: ':memory:', maintenant: () => '2026-12-28 12:00' });
  s.creerArtiste({ pseudo: 'demo_neon' });
  const vente = { pseudo: 'demo_neon', nom: 'néon', date: '2026-11-10', prix: 220, validee: 1, payee: 1, payee_le: null };
  const { id } = s.enregistrerProd(vente);
  assert.equal(s.prods().mois.encaisse, 0);
  s.enregistrerProd({ id, payee: 0 });
  s.enregistrerProd({ id, payee: 1, validee: 1, payee_le: null });
  assert.equal(s.prods().lignes[0].payee_le, null);
  s.supprimerProd({ id });
  s.enregistrerProd(vente);
  assert.equal(s.prods().mois.encaisse, 0);
  // Sans rien préciser, une vente est datée du jour.
  s.enregistrerProd({ pseudo: 'demo_neon', nom: 'autre', prix: 60, payee: 1 });
  assert.equal(s.prods().mois.encaisse, 60);
  s.fermer();
});

test('une vraie date du 1 au 5 est vue, une prod « la 2 » ne l’est pas', () => {
  const ecart = (texte) => {
    const s = ouvrir({ fichier: ':memory:', maintenant: () => '2026-12-28 12:00' });
    s.enregistrer({ artistes: [{ pseudo: 'demo_date', nouveau: true, etape: 'Écoute OK' }], messages: [
      { pseudo: 'demo_date', auteur: '2ksno', texte: 'yoo', date: '2026-12-26 10:00' },
      { pseudo: 'demo_date', auteur: 'lui', texte, date: '2026-12-27 10:00' },
      { pseudo: 'demo_date', auteur: '2ksno', texte: 'ok nickel', date: '2026-12-27 11:00' }] });
    const t = s.voir({ quoi: 'point' }); s.fermer();
    return /donné une date/.test(t.texte ?? t);
  };
  for (const x of ["jt'envoie le son le 4", 'jsuis dispo le 5', 'jpasse au studio le 4', 'le 5 au soir c bon', 'jpose sur la 2 le 4']) assert.equal(ecart(x), true, x);
  for (const x of ['le 2 est lourd', 'jprends le 3', 'je pose sur le 2', 'envoie le 2', 'je pose sur la 2']) assert.equal(ecart(x), false, x);
});
