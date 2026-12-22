'use strict';
// Le contrôle des vraies données : chaque défaut est vu, avec son code, sans pseudo, et rien n'est écrit.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { ouvrir, vider } = require('./essai');
const { controlerDonnees, lirePrive } = require('../src/core/controles');

const M = '2026-12-21 12:00';
const V = { A: { vise: 'a', texte: 'un' }, B: { vise: 'b', texte: 'deux' }, C: { vise: 'c', texte: 'trois' } };

/** Une base normale, fermée, avec un peu de tout. `defaut` : du SQL qui l'abîme. */
function base(t, defaut = '') {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), '2ksno-controles-'));
  t.after(() => vider(dossier));
  const fichier = path.join(dossier, '2ksno.db');
  const s = ouvrir({ fichier, maintenant: () => M });
  for (const pseudo of ['demo_un', 'demo_deux', 'demo_trois']) s.creerArtiste({ pseudo, etape: 'Écoute OK' });
  s.enregistrer({
    messages: [{ pseudo: 'demo_un', auteur: 'lui', texte: 'yo', date: '2026-12-20 10:00' }, { pseudo: 'demo_un', auteur: 'lui', texte: 'yo', date: '2026-12-20 10:00' }, { pseudo: 'demo_un', auteur: 'lui', texte: 'je pose dessus ce week-end promis', date: '2026-12-20 10:00' }],
    propositions: ['demo_un', 'demo_deux'].map((pseudo) => ({ pseudo, preferee: 'A', raison: 'r', versions: V })),
    taches: [{ titre: 'x', date: '2026-12-23' }], corrections: [{ avant: 'a', apres: 'b' }],
  });
  s.valider({ pseudo: 'demo_un', version: 'A' });
  s.valider({ pseudo: 'demo_trois', texte: 'dicté' });
  s.enregistrerProd({ pseudo: 'demo_un', nom: 'Orbite', prix: 60, payee: true });
  s.mettreEnPause({ pseudo: 'demo_deux', reprise_le: '2027-01-05' });
  s.cocher({ type: 'tache', id: s.ajouterTache({ titre: 'faite' }).id, fait: true, date: '2026-12-20' });
  s.changerReglages({ theme: { accent: '#fff' }, copie_dossier: null });
  s.fermer();
  if (defaut) {
    const db = new DatabaseSync(fichier, { enableForeignKeyConstraints: false });
    db.exec(defaut);
    db.close();
  }
  return fichier;
}
const rates = (fichier, plus) => controlerDonnees({ fichier, maintenant: M, ...plus }).filter((c) => !c.ok);
const empreinte = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

test('une base saine : tout est bon, et le fichier ne change pas d\'un octet', (t) => {
  const fichier = base(t);
  const avant = empreinte(fichier);
  assert.deepEqual(rates(fichier), []);
  assert.equal(controlerDonnees({ fichier, maintenant: M }).length, 16);
  assert.ok(!controlerDonnees({ fichier, maintenant: M, complet: false }).some((c) => c.code === 'DON-01'));
  lirePrive({ fichier });
  assert.equal(empreinte(fichier), avant);
});

const DEFAUTS = [
  ['DON-16', "DELETE FROM reglages WHERE cle='regles'", /^absentes : Paramètres/],
  ['DON-02', 'UPDATE prods SET artiste_id=99', /prods ligne 1 → artistes/],
  ['DON-03', 'ALTER TABLE messages DROP COLUMN effets', /messages/],
  ['DON-04', "UPDATE artistes SET etape='Bidule' WHERE id=2", /^artiste-2$/],
  ['DON-05', "UPDATE artistes SET pseudo='Demo Un' WHERE id=1", /^artiste-1$/],
  ['DON-06', "UPDATE artistes SET reprise_le='2027-02-30' WHERE id=2", /artistes ligne 2, reprise_le/],
  ['DON-06', "UPDATE taches SET fait_le='hier'", /taches ligne 1, fait_le ; taches ligne 2, fait_le/],
  ['DON-07', "UPDATE messages SET date='2026-12-25 10:00' WHERE id=1", /artiste-1, message 1 dans le futur/],
  ['DON-07', "UPDATE messages SET texte=' ' WHERE id=1", /message 1 vide/],
  ['DON-08', 'UPDATE artistes SET relances=-1 WHERE id=3', /artiste-3 : -1/],
  ['DON-09', "UPDATE artistes SET etape='Abandonné' WHERE id=1", /artiste-1, proposition 1 : l'artiste est abandonné/],
  ['DON-09', "INSERT INTO propositions (artiste_id,statut,cree_le,versions,preferee) SELECT 1,'refusee',cree_le,versions,'A' FROM propositions WHERE id=1", /caché par/],
  ['DON-10', "UPDATE propositions SET versions='{\"A\":' WHERE id=2", /artiste-2, proposition 2/],
  ['DON-11', 'UPDATE prods SET prix=NULL', /artiste-1, prod 1/],
  ['DON-12', "INSERT INTO messages (artiste_id,auteur,texte,date,cree_le) SELECT artiste_id,auteur,upper(texte),'2026-12-20 10:09',cree_le FROM messages WHERE id=3", /artiste-1, messages 3 et 4/],
  ['DON-13', 'UPDATE artistes SET reprise_le=NULL WHERE id=2', /artiste-2/],
  ['DON-14', "UPDATE reglages SET valeur='{' WHERE cle='theme'", /theme/],
  ['DON-14', "INSERT OR REPLACE INTO reglages VALUES ('delai_relance','\"trois\"')", /delai_relance/],
  ['DON-15', "UPDATE routines SET jours='[9]' WHERE id=1", /routine 1/],
];
for (const [code, sql, motif] of DEFAUTS) {
  test(`${code} vu : ${sql.slice(0, 60)}`, (t) => {
    const r = rates(base(t, sql));
    const c = r.find((x) => x.code === code);
    assert.ok(c, `vu : ${JSON.stringify(r)}`);
    assert.match(c.detail, motif);
    assert.deepEqual(r.map((x) => x.code), [code]);
    assert.doesNotMatch(JSON.stringify(r), /demo_|Demo Un|promis/);
  });
}

test('DON-01 : fichier abîmé, illisible ou absent', (t) => {
  const fichier = base(t);
  const octets = fs.readFileSync(fichier);
  octets.fill(0x55, 4096 * 3, 4096 * 6);
  fs.writeFileSync(fichier, octets);
  assert.ok(rates(fichier).some((c) => c.code === 'DON-01'));
  fs.writeFileSync(fichier, 'pas une base');
  assert.deepEqual(rates(fichier).map((c) => c.code), ['DON-01']);
  assert.deepEqual(rates(`${fichier}-absent`).map((c) => c.code), ['DON-01']);
  assert.ok(!fs.existsSync(`${fichier}-absent`));
});

test('beaucoup de défauts : le détail reste court', (t) => {
  const fichier = base(t, "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<30) INSERT INTO prods (artiste_id,nom,payee) SELECT 1,'x',1 FROM n");
  assert.match(rates(fichier)[0].detail, / ; et 25 de plus$/);
});

test('20 000 messages : contrôlés vite', (t) => {
  const fichier = base(t, "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<20000) INSERT INTO messages (artiste_id,auteur,texte,date,cree_le) SELECT 1+i%3,'lui','message numéro '||i||' avec quelques mots en plus','2026-12-01 10:00','2026-12-01 10:00' FROM n");
  const debut = performance.now();
  assert.deepEqual(rates(fichier), []);
  const milieu = performance.now();
  lirePrive({ fichier });
  assert.ok(milieu - debut < 3000 && performance.now() - milieu < 1000, `${Math.round(milieu - debut)} ms, ${Math.round(performance.now() - milieu)} ms`);
});
