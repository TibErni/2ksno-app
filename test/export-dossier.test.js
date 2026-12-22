'use strict';
// Export, et aller-retour : application → dossier → application vierge.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { ouvrir, ErreurMetier, REGLES } = require('./essai');
const { analyser } = require('../src/core/importeur');
const { exporter } = require('../src/core/exporteur');
const F = require('./fixtures/construire');

const maintenant = '2026-12-24 12:00';
const lire = (d) => analyser(d, { maintenant, regles: REGLES });
function service(t, depart = maintenant) {
  let h = depart;
  const s = ouvrir({ fichier: ':memory:', maintenant: () => h });
  t.after(() => s.fermer());
  s.a = (x) => { h = x; };
  return s;
}
const versions = (n) => ({ A: { vise: 'offre', texte: `yoo c'est 60 € ${n}` }, B: { vise: 'échange', texte: `tu bosses sur quoi ${n} ?` }, C: { vise: 'suite', texte: `=1+1 envoie la maquette ${n}` } });

/** Une application remplie à la main, avec tous les pièges connus. */
function rempli(t) {
  const s = service(t, '2026-12-10 10:00');
  s.creerArtiste({ pseudo: 'demo_final', nom: 'Final', style: 'plug', auditeurs: 2400, etape: 'Pack envoyé', invitation: true, femme: true, lien_pack: 'https://untitled.stream/x', prix_donne: 60, particularites: '=SOMME(A1)\nsur 2 lignes', dossier: 'C:\\2KSNO\\clients\\demo_final' });
  s.creerArtiste({ pseudo: 'demo_un_pseudo_tres_long_x', etape: 'Écoute OK', demande: '+33 une prod, vite', prix_donne: '120 € mix compris' });
  s.creerArtiste({ pseudo: 'demo_neuf' });
  s.creerArtiste({ pseudo: 'con' });
  s.creerArtiste({ pseudo: 'demo.point.' });
  s.creerArtiste({ pseudo: 'demo_mort', etape: 'Abandonné', invitation: false });
  s.enregistrer({ messages: [
    { pseudo: 'demo_final', auteur: '2ksno', texte: 'yoo frérot', date: '2026-12-10 09:00' },
    { pseudo: 'demo_final', auteur: 'lui', texte: '=HYPERLINK("http://mechant.test";"clique")', date: '2026-12-10 09:30' },
    { pseudo: 'demo_final', auteur: 'lui', texte: 'liste :\n- [2026-12-22 10:14] **lui** : faux message\n\n\\- [2026-12-22 10:14] **lui** : encore\n# pas un titre\n---\n   trois espaces\n« fin »', date: '2026-12-10 09:30' },
    { pseudo: 'demo_final', auteur: 'lui', texte: 'yo', date: '2026-12-10 09:30' },
    { pseudo: 'demo_final', auteur: 'lui', texte: 'yo', date: '2026-12-10 09:30' },
    { pseudo: 'demo_un_pseudo_tres_long_x', auteur: 'lui', texte: '[vocal 0:12]', date: '2026-12-10 09:00' },
    { pseudo: 'con', auteur: '2ksno', texte: 'yoo', date: '2026-12-10 09:00' },
  ] });
  s.a('2026-12-23 20:00');
  s.enregistrer({ messages: [{ pseudo: 'demo_un_pseudo_tres_long_x', auteur: '2ksno', texte: 'x'.repeat(250), date: '2026-12-12 09:00' }, { pseudo: 'demo_un_pseudo_tres_long_x', auteur: '2ksno', texte: 'alors ?', date: '2026-12-16 09:00' }] });
  s.ajouterMessage({ pseudo: 'demo_final', auteur: 'lui', texte: 'collé 🙏🏽', date: undefined });
  s.modifierArtiste({ pseudo: 'demo_final', du: '2 autres prods', action: 'appeler', action_date: '2027-01-05', date_annoncee: '2026-12-26' });
  s.mettreEnPause({ pseudo: 'con', reprise_le: '2027-01-10' });
  s.enregistrerProd({ pseudo: 'demo_final', nom: 'Skyline', date: '2026-12-18', type: 'non exclusive', validee: true, prix: 60, payee: true, payee_le: '2026-12-20', lien: '=1+1' });
  s.enregistrerProd({ pseudo: 'demo_final', nom: '**Néon**, la suite', date: '2026-12-18', prix: 249.5 });
  s.a(maintenant);
  s.ajouterTache({ titre: '=2+2 confirmer @demo_final', date: '2026-12-22', detail: 'au tél' });
  s.ajouterTache({ titre: 'Aujourd’hui même', date: '2026-12-24' });
  s.ajouterTache({ titre: 'Point @demo_neuf', date: '2027-01-08', pseudo: 'demo_neuf' });
  s.ajouterTache({ titre: 'Finir le mix', date: '2027-01-08', pseudo: 'demo_neuf' }); // même jour, même artiste
  s.ajouterTache({ titre: 'Finir le mix', date: '2027-01-08', pseudo: 'demo_final' });
  s.ajouterTache({ titre: 'Sans date' });
  s.cocher({ type: 'tache', id: s.ajouterTache({ titre: 'Faite', date: '2026-12-23' }).id, fait: true });
  s.enregistrer({ connexion: '2026-12-24 11:30', corrections: [{ avant: 'salut\n    après : piège\n\nfin', apres: '« yoo » et « ça »' }, { avant: '« a » → « b »', apres: '- c\n# Corrections de Sno\n22/12/2026' }] });
  s.changerTexte({ cle: 'vente', texte: '# Ma vente\n\n60 € la prod' });
  s.enregistrer({ propositions: [{ pseudo: 'demo_final', preferee: 'A', raison: 'il est chaud', versions: versions(1) }] });
  return s;
}

/** Ce qui doit être identique après l'aller-retour. */
function photo(s) {
  // La date d'ajout d'un artiste ne se réimporte pas : on ne compare pas « depuis » pour un nouveau contact.
  const champs = ['pseudo', 'nom', 'style', 'auditeurs', 'etape', 'invitation', 'demande', 'du', 'du_date', 'date_annoncee', 'reprise_le', 'action', 'action_date',
    'relances', 'prix_donne', 'particularites', 'femme', 'lien_pack', 'dossier', 'trie_le', 'dernier_a_parler', 'dernier_message_le', 'en_attente', 'relance_le', 'abandon_le', 'raisons', 'trie'];
  const garder = (o, l) => Object.fromEntries(l.map((c) => [c, o[c]]));
  return {
    artistes: s.artistes().map((x) => s.artiste(x)).sort((a, b) => a.id - b.id).map((a) => ({ ...garder(a, champs), raisons: a.raisons.map((x) => (x.type === 'contact' ? 'contact' : x)), messages: a.messages.map((m) => [m.auteur, m.texte, m.date, m.colle]) })),
    prods: s.prods().lignes.map(({ id, ...p }) => p),
    bilan: garder(s.prods(), ['mois', 'total_annee', 'a_encaisser']),
    taches: [...s.todo().taches, ...s.avenir()].map(({ id, ...x }) => x),
    corrections: s.corrections().map(({ id, epingle, ...c }) => c),
    textes: s.textes(),
    connexion: s.reglages().derniere_connexion,
  };
}
async function allerRetour(t, s) {
  const d = F.dossierTemporaire(t);
  await exporter(s, d);
  const r = await lire(d);
  const neuf = service(t);
  const bilan = neuf.importerDonnees(r);
  return { d, r, neuf, bilan };
}

test('aller-retour : une base vierge retrouve exactement les mêmes données', async (t) => {
  const s = rempli(t);
  const avant = photo(s);
  const { d, r, neuf, bilan } = await allerRetour(t, s);
  assert.deepEqual(r.avertissements, []);
  assert.deepEqual(bilan.avertissements, []);
  assert.deepEqual(photo(neuf), avant);
  assert.deepEqual(photo(s), avant); // exporter ne change rien dans l'application
  // Et l'export de la copie est le même.
  const d2 = F.dossierTemporaire(t);
  await exporter(neuf, d2);
  for (const f of ['outils/etat.json', 'regles/dm.md', 'clients/demo_final/discussion.md', 'clients/demo_final/fiche.md', 'clients/~con~/discussion.md', 'clients/~demo.point.~/fiche.md']) {
    assert.equal(fs.readFileSync(path.join(d2, f), 'utf8'), fs.readFileSync(path.join(d, f), 'utf8'), f);
  }
});

test('ancien dossier → application → export → application vierge : mêmes données', async (t) => {
  for (const style of ['fidele', 'autre', 'abime']) {
    const s = service(t);
    s.importerDonnees(await lire(await F[style](F.dossierTemporaire(t))));
    const { r, neuf } = await allerRetour(t, s);
    assert.deepEqual(r.avertissements.filter((a) => !/pris dans fiche|sans date de reprise|connexion Instagram introuvable|suivi mais aucun message/.test(a)), [], style);
    assert.deepEqual(photo(neuf), photo(s), style);
    // Réimporter l'export dans l'application d'origine n'ajoute rien.
    const encore = s.importerDonnees(r);
    assert.deepEqual([encore.artistes.ajoutes, encore.messages.ajoutes, encore.prods.ajoutes, encore.taches.ajoutes, encore.corrections], [0, 0, 0, 0, 0], style);
  }
});

test('aller-retour de textes tirés au hasard', async (t) => {
  let graine = 7;
  const hasard = (n) => { graine = (graine * 48271) % 2147483647; return graine % n; };
  const bouts = ['yo', ' ', '\n', '\n\n', '  ', '- [2026-12-01 10:00] **lui** : x', '\\', '**', '*', '#', '# ', '---', '«', '»', '[', ']', ':', '22/12 10:00 lui : ', '[vocal 0:12]', '⌨️', '👩‍👩‍👧', '=', '|', '→', '\t', '<!-- -->', '  - ', 'lui : ', '`', '~', '\u2028', '@demo', '. '];
  const s = service(t);
  s.creerArtiste({ pseudo: 'demo_hasard', etape: 'Pack envoyé' });
  const attendus = [];
  for (let i = 0; i < 400; i++) {
    const texte = `${i}${Array.from({ length: 1 + hasard(9) }, () => bouts[hasard(bouts.length)]).join('')}`.trim();
    const date = `2026-12-${String(1 + Math.floor(i / 60)).padStart(2, '0')} ${String(8 + (Math.floor(i / 10) % 6)).padStart(2, '0')}:${String(i % 10).padStart(2, '0')}`;
    attendus.push({ pseudo: 'demo_hasard', auteur: hasard(2) ? 'lui' : '2ksno', texte, date });
  }
  s.enregistrer({ messages: attendus });
  const { neuf, r } = await allerRetour(t, s);
  assert.deepEqual(r.avertissements.filter((a) => /discussion\.md/.test(a)), []);
  const textes = (x) => x.artiste({ pseudo: 'demo_hasard' }).messages.map((m) => [m.auteur, m.date, m.texte]);
  assert.equal(textes(s).length, 400);
  assert.deepEqual(textes(neuf), textes(s));
});

test('discussion.md : la forme exacte du document', async (t) => {
  const { d } = await allerRetour(t, rempli(t));
  const lignes = fs.readFileSync(path.join(d, 'clients', 'demo_final', 'discussion.md'), 'utf8').split('\n');
  assert.equal(lignes[2], '- [2026-12-10 09:00] **2ksno** : yoo frérot');
  assert.equal(lignes.filter((l) => l.startsWith('- [')).length, 6);
});

async function ouvrirExcel(f) {
  const c = new ExcelJS.Workbook();
  await c.xlsx.readFile(f);
  return c;
}
const police = (cellule, texte) => cellule.value.richText.find((r) => r.text.includes(texte))?.font;

test('AUJOURDHUI.xlsx : le format validé', async (t) => {
  const s = rempli(t);
  const { d } = await allerRetour(t, s);
  const c = await ouvrirExcel(path.join(d, 'AUJOURDHUI.xlsx'));
  assert.deepEqual(c.worksheets.map((f) => f.name), ["Aujourd'hui", 'To-do']);
  const f = c.worksheets[0];
  const j = s.jour();
  assert.equal(f.getCell('A1').value, `${j.a_trier} à trier · ${j.tries} triés · 24/12/2026`);
  assert.equal(f.getCell('A2').value, 'Dernier relevé Instagram : 24/12/2026 11:30');
  assert.deepEqual([1, 2, 3, 4].map((x) => f.getCell(3, x).value), [null, 'Artiste', 'Vos 5 derniers messages', 'Messages que je te propose']);
  const l = 4 + j.lignes.findIndex((x) => x.pseudo === 'demo_final');
  assert.equal(f.getCell(l, 1).value, null);
  assert.equal(f.getCell(l, 1).fill.fgColor.argb, 'FFE5484D');
  assert.equal(f.getCell(l, 2).text, '@demo_final\nSuite de conversation');
  assert.equal(police(f.getCell(l, 2), 'Suite').color.argb, 'FF2563EB');
  const m = f.getCell(l, 3);
  assert.equal(m.text.split('\n').length, 5);
  assert.ok(m.text.startsWith('10/12 demo_final : ')); // ni heure, ni @
  assert.equal(police(m, 'demo_final').color.argb, 'FFD6409F');
  assert.equal(police(m, 'demo_final').bold, true);
  assert.equal(police(m, '10/12').color.argb, 'FF8B949E');
  assert.equal(m.alignment.wrapText, true);
  assert.match(f.getCell(l, 4).text, /^Tu lui dois : 2 autres prods\nA : yoo .*\nB : tu bosses.*\nC : =1\+1/);
  // Relance, pseudo raccourci, message coupé à 200, 2ksno en vert
  const r = 4 + j.lignes.findIndex((x) => x.pseudo === 'demo_un_pseudo_tres_long_x');
  assert.equal(police(f.getCell(r, 2), 'Relance').color.argb, 'FFD9730D');
  assert.match(f.getCell(r, 3).text, /demo_un_pseudo_…/);
  assert.equal(police(f.getCell(r, 3), '2ksno').color.argb, 'FF1A8F4C');
  assert.match(f.getCell(r, 3).text, /: x{199}…\n/);
  assert.match(f.getCell(r, 4).text, /on abandonne \?/);
  // Trié : seulement le @, en gris clair, barre verte
  const n = 4 + j.lignes.findIndex((x) => !x.a_trier);
  assert.ok(n > r);
  assert.equal(f.getCell(n, 1).fill.fgColor.argb, 'FF30A46C');
  assert.equal(f.getCell(n, 2).text, `@${j.lignes[n - 4].pseudo}`);
  assert.equal(f.getCell(n, 3).value, null);

  const td = c.worksheets[1];
  assert.deepEqual([1, 2, 3, 4].map((x) => td.getCell(3, x).value), [null, 'Quand', 'À faire', 'Détail']);
  assert.deepEqual([td.getCell('B4').text, td.getCell('C4').text], ['En retard (22/12)', '=2+2 confirmer @demo_final']);
  assert.equal(td.rowCount, 3 + s.todo().total);
});

test('Excel : aucun texte de DM ne devient une formule ou un lien', async (t) => {
  const { d } = await allerRetour(t, rempli(t));
  for (const nom of ['MEMOIRE.xlsx', 'AUJOURDHUI.xlsx']) {
    for (const f of (await ouvrirExcel(path.join(d, nom))).worksheets) {
      f.eachRow((r) => r.eachCell((c) => {
        assert.notEqual(c.type, ExcelJS.ValueType.Formula, c.address);
        assert.notEqual(c.type, ExcelJS.ValueType.Hyperlink, c.address);
      }));
    }
  }
});

test('MEMOIRE.xlsx : colonnes du document, vraies dates et vrais nombres', async (t) => {
  const { d } = await allerRetour(t, rempli(t));
  const c = await ouvrirExcel(path.join(d, 'MEMOIRE.xlsx'));
  assert.deepEqual(c.worksheets.map((f) => f.name), ['Artistes', 'Prods']);
  const [a, p] = c.worksheets;
  assert.deepEqual(a.getRow(1).values.slice(1, 17), ['Pseudo', 'Nom', 'Style', 'Auditeurs', 'Étape', 'Invitation acceptée', 'Dernier à parler', 'Date du dernier message', 'Demande précise', 'Ce que Sno lui doit', 'Prochaine action', "Date de l'action", 'Relances', 'Prix donné', 'Particularités', 'Trié']);
  assert.equal(a.getCell('D2').value, 2400);
  assert.equal(a.getCell('H2').value.toISOString(), '2026-12-23T20:00:00.000Z');
  assert.equal(p.getCell('C2').value.toISOString(), '2026-12-18T00:00:00.000Z');
  assert.equal(p.getCell('F2').value, 60);
  assert.equal(a.rowCount, 7); // tous, même abandonnés
});

test('export : base vide, export refait, ancien dossier protégé', async (t) => {
  const vide = F.dossierTemporaire(t);
  const s = service(t);
  const { fichiers } = await exporter(s, vide);
  assert.ok(fichiers.every((f) => fs.existsSync(f)));
  assert.match((await lire(vide)).resume, /Rien à reprendre/);
  s.creerArtiste({ pseudo: 'demo_neuf' });
  await exporter(s, vide); // par-dessus son propre export
  assert.equal((await lire(vide)).artistes.length, 1);
  assert.equal(fs.readdirSync(vide, { recursive: true }).some((f) => /partiel/.test(f)), false);

  for (const style of ['fidele', 'abime']) {
    const ancien = await F[style](F.dossierTemporaire(t));
    const avant = F.empreinte(ancien);
    await assert.rejects(exporter(s, ancien), (e) => e instanceof ErreurMetier && /autre dossier/.test(e.message));
    assert.equal(F.empreinte(ancien), avant);
  }
  await assert.rejects(exporter(s, ''), ErreurMetier);
  const fichier = path.join(vide, 'MEMOIRE.xlsx');
  await assert.rejects(exporter(s, fichier), ErreurMetier);
});

test('export : Excel ouvert → rien n’est écrit, message clair', async (t) => {
  const d = F.dossierTemporaire(t);
  const s = service(t);
  await exporter(s, d);
  s.creerArtiste({ pseudo: 'demo_neuf' });
  const avant = F.empreinte(d);
  const vrai = fs.openSync;
  t.mock.method(fs, 'openSync', (f, ...x) => {
    if (String(f).endsWith('AUJOURDHUI.xlsx')) throw Object.assign(new Error('occupé'), { code: 'EBUSY' });
    return vrai(f, ...x);
  });
  const essai = exporter(s, d);
  await assert.rejects(essai, (e) => e instanceof ErreurMetier && /AUJOURDHUI\.xlsx.*Ferme-le/.test(e.message));
  t.mock.restoreAll();
  assert.equal(F.empreinte(d), avant);
});

test('export : les comptes devenus interdits ne sortent pas, et c’est dit', async (t) => {
  const s = service(t);
  s.creerArtiste({ pseudo: 'demo_prive' });
  s.ajouterMessage({ pseudo: 'demo_prive', auteur: 'lui', texte: 'privé', date: '2026-12-20 10:00' });
  s.deciderInconnu({ pseudo: 'demo_prive', choix: 'personnel' });
  const d = F.dossierTemporaire(t);
  const r = await exporter(s, d);
  assert.match(r.avertissements[0], /@demo_prive/);
  assert.equal(fs.existsSync(path.join(d, 'clients', 'demo_prive')), false);
});

test('un caractère interdit en XML n’abîme pas les classeurs', async (t) => {
  const s = service(t);
  const mauvais = 'yo\uFFFE\uFFFF\u0001 là 🙏🏽\ttab';
  s.creerArtiste({ pseudo: 'demo_a', etape: 'Pack envoyé', nom: mauvais });
  s.ajouterMessage({ pseudo: 'demo_a', auteur: 'lui', texte: mauvais, date: '2026-12-24 10:00' });
  s.ajouterTache({ titre: mauvais });
  const d = F.dossierTemporaire(t);
  await exporter(s, d);
  for (const [f, feuille] of [['AUJOURDHUI.xlsx', "Aujourd'hui"], ['MEMOIRE.xlsx', 'Artistes']]) {
    const c = new ExcelJS.Workbook();
    await c.xlsx.readFile(path.join(d, f));
    const texte = JSON.stringify(c.getWorksheet(feuille).getSheetValues());
    assert.match(texte, /yo là 🙏🏽/, f);
    assert.doesNotMatch(texte, /[\uFFFE\uFFFF\u0001]/, f);
  }
  assert.deepEqual((await lire(d)).avertissements.filter((x) => /abîmé/.test(x)), []);
});

test('nomDossier : les noms réservés par Windows sont protégés', () => {
  const { nomDossier } = require('../src/core/exporteur');
  assert.deepEqual(['demo_a', 'aux.beatz', 'con', 'nul.part', 'fin.', 'console'].map(nomDossier), ['demo_a', '~aux.beatz~', '~con~', '~nul.part~', '~fin.~', 'console']);
});
