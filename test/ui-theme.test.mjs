import test from 'node:test';
import assert from 'node:assert/strict';
import { CHOIX_THEME, COULEURS, THEMES, contraste, estCouleur, lisible, melanger, nomDeTheme, themeDisparu, variables } from '../src/renderer/js/theme.js';

const FONDS = ['--fond', '--piste', '--haut', '--carte'];
const ETATS = ['a-trier', 'trie', 'nouveau', 'relance']; // écrits en toutes lettres ; les deux autres couleurs sont des fonds de bulles
const verifier = (reglage, sombre) => {
  const v = variables(reglage, sombre);
  const nom = JSON.stringify([reglage, sombre]);
  for (const [cle, val] of Object.entries(v)) assert.ok(estCouleur(val), `${nom} ${cle} : ${val}`);
  const lit = (texte, fond, min = 4.5) => assert.ok(contraste(v[texte], v[fond]) >= min, `${nom} : ${texte} sur ${fond} = ${contraste(v[texte], v[fond]).toFixed(2)}`);
  for (const f of FONDS) {
    for (const t of ['--texte', '--second', '--faible', '--accent']) lit(t, f);
    for (const c of ETATS) { lit(`--${c}`, f); lit(`--rond-${c}`, f, 3); }
    lit('--pastille', f, 3);
    lit('--point', f, 3);
  }
  for (const t of ['--texte', '--accent-survol', '--a-trier-survol']) lit(t, '--survol');
  lit('--texte', '--bulle-lead');
  lit('--sur-bulle-sno', '--bulle-sno');
  lit('--texte', '--bulle-prete');
  lit('--sur-pastille', '--pastille');
  lit('--sur-plein', '--plein');
  lit('--sur-plein', '--plein-survol');
};

for (const [nom] of CHOIX_THEME) {
  test(`thème ${nom} : tout se lit (AA)`, () => { for (const sombre of [true, false]) verifier({ nom }, sombre); });
  test(`thème ${nom} : même avec des couleurs impossibles`, () => {
    for (const c of ['#000000', '#ffffff', '#808080', '#0000ff', '#ffff00', '#1a2024']) for (const sombre of [true, false]) verifier({ nom, accent: c, couleurs: Object.fromEntries(Object.keys(COULEURS).map((k) => [k, c])) }, sombre);
  });
}

test('« Système » suit Windows', () => {
  assert.deepEqual(variables({ nom: 'systeme' }, true), variables({ nom: 'noir' }));
  assert.deepEqual(variables({ nom: 'systeme' }, false), variables({ nom: 'clair' }));
  assert.equal(THEMES.noir.fond, '#000000');
});
test('un thème de la 1.0 ou un réglage abîmé retombe sur Noir, sans planter', () => {
  for (const nom of ['nuit', 'papier', 'inconnu', undefined, null]) {
    assert.equal(nomDeTheme(nom), 'noir');
    assert.deepEqual(variables({ nom, fond: 'data:image/jpeg;base64,AAAA', accent: 'url(x)', couleurs: { lead: 'rouge' } }), variables({ nom: 'noir' }));
  }
  assert.deepEqual(variables(), variables({ nom: 'noir' }));
});
test('« Jour » de la 1.0 devient Clair, et seul un vrai choix disparu est annoncé', () => {
  assert.deepEqual(variables({ nom: 'jour' }), variables({ nom: 'clair' }));
  for (const t of [{ nom: 'jour' }, { nom: 'rack' }, { nom: 'nuit', fond: 'data:image/png;base64,AAAA' }]) assert.equal(themeDisparu(t), true, t.nom);
  for (const t of [{ nom: 'nuit', fond: null }, { nom: 'noir' }, { nom: 'systeme' }, undefined]) assert.equal(themeDisparu(t), false);
});
test('une couleur déjà lisible ne change pas', () => {
  assert.equal(lisible('#ffffff', ['#000000'], 4.5, false), '#ffffff');
  assert.equal(melanger('#000000', '#ffffff', 0.5), '#808080');
});
