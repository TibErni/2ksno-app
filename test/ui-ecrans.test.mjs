// L'interface dans un vrai navigateur, sur le vrai service, avec les données inventées de l'aperçu.
// Sauté si playwright ou son navigateur manque.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { servir, serviceDemo } from '../scripts/apercu-ui.mjs';

const require = createRequire(import.meta.url);
function trouverPlaywright() {
  for (const d of ['playwright', path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'playwright')]) {
    try { return require(d); } catch { /* pas là */ }
  }
  return null;
}
const navigateur = await trouverPlaywright()?.chromium.launch().catch(() => null);
test.after(() => navigateur?.close());

const c = (cle) => `[data-cle="${cle}"]`;
const D = '2026-12-21';

/** Un cas : un service neuf, une page neuve, aucune erreur dans la console. */
function cas(nom, fn, { taille = [1440, 900], heure = 14, preparer, problemes, vierge, fautesVoulues, claude, maj } = {}) {
  test(nom, { skip: navigateur ? false : 'playwright absent', timeout: 30000 }, async () => {
    const s = serviceDemo();
    preparer?.(s);
    const serveur = await servir({ service: s, problemes, vierge, claude, maj });
    const page = await navigateur.newPage({ viewport: { width: taille[0], height: taille[1] }, locale: 'fr-FR' });
    page.setDefaultTimeout(5000);
    const fautes = [];
    page.on('pageerror', (e) => fautes.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') fautes.push(m.text()); });
    await page.addInitScript((h) => { Date.prototype.getHours = () => h; }, heure);
    try {
      await page.goto(serveur.url);
      await page.waitForSelector('.pret-a-voir .artiste');
      await calme(page);
      await fn(page, s, serveur);
      if (!fautesVoulues) assert.deepEqual([...fautes, ...serveur.controle.etat().incidents.filter((x) => x.code !== 'INT-7F2A').map((x) => x.message)], []);
    } finally {
      await page.close();
      serveur.fermer();
    }
  });
}
const calme = (p) => p.waitForTimeout(250); // le temps d'un redessin
const degel = (p) => p.waitForTimeout(750); // le suivant vient de s'ouvrir : ses boutons attendent un instant
const annuler = async (p) => { await p.locator('.toast').getByText('Annuler', { exact: true }).click(); await calme(p); };
const etat = (s, pseudo) => { const { etape, etape_avant, reprise_le, relances, trie_le, raisons, proposition } = s.artiste({ pseudo }); return { etape, etape_avant, reprise_le, relances, trie_le, raisons, proposition }; };
/** Ouvre la conversation, comme Sno : Ctrl+K, le pseudo, Entrée. */
async function ouvrir(p, pseudo) {
  await p.keyboard.press('Control+k');
  await p.keyboard.type(pseudo);
  await p.keyboard.press('Enter');
  await p.waitForSelector(c(`conv-${pseudo}-nom`));
  await calme(p);
}
async function fiche(p, pseudo) {
  await ouvrir(p, pseudo);
  if (!await p.locator('.fiche-qui').count()) await p.click(c(`conv-${pseudo}-infos`));
  await p.locator('.fiche-qui', { hasText: pseudo }).waitFor();
}
/** Un geste rare, en bas des détails. */
async function geste(p, pseudo, cle) {
  await fiche(p, pseudo);
  await p.click(c(`fiche-${pseudo}-${cle}`));
}
/** Un choix d'un menu « ··· ». */
async function choisir(p, cle, texte) {
  await p.click(c(cle));
  await p.locator('.menu').getByText(texte, { exact: true }).click();
}
const page4 = async (p, ...cles) => { await p.keyboard.press('4'); for (const x of cles) await p.click(c(x)); await calme(p); };
const montre = (p) => p.locator('.conv-nom b').innerText();
const deborde = (p) => p.evaluate(() => ['#scene', '.rouleau', '.liste-rouleau', '#volet-fiche', '.reponse', 'html'].map((x) => { const e = document.querySelector(x); return e ? e.scrollWidth - e.clientWidth : 0; }).filter((x) => x > 0));
const boiteDe = (p) => p.locator('dialog[open]');
const largeur = (p, id) => p.locator(id).evaluate((e) => Math.round(e.getBoundingClientRect().width));

// ---------- Épuré ----------

const COMMANDES = () => {
  const visible = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0;
  const tout = [...document.querySelectorAll('button, a, select, summary, [role=radiogroup], input[type=checkbox]')].filter((e) => visible(e) && !e.closest('.liste') && !(e.matches('button') && e.closest('[role=radiogroup]')));
  return { noms: tout.map((e) => e.getAttribute('aria-label') || e.innerText.trim()), pleins: [...document.querySelectorAll('.plein')].filter(visible).length };
};
cas('l’écran Messages reste épuré : 12 commandes au plus, un seul bouton plein', async (p) => {
  for (const pseudo of ['nuit.verte', 'pluie_acide', 'kobalt.77', 'mira.solene', 'vallon98', 'craie.noire']) {
    await ouvrir(p, pseudo);
    const { noms, pleins } = await p.evaluate(COMMANDES);
    assert.ok(noms.length <= 12, `${pseudo} : ${noms.length} commandes (${noms.join(', ')})`);
    assert.ok(pleins <= 1, `${pseudo} : ${pleins} boutons pleins`);
    assert.ok(noms.every(Boolean), `${pseudo} : une commande sans nom`);
  }
});

cas('jamais plus de trois icônes en haut, rien de trop petit à toucher', async (p) => {
  const petits = () => p.evaluate(() => [...document.querySelectorAll('button, summary, input[type=color]')].filter((e) => e.checkVisibility() && !e.closest('.bulle, .segments') && !e.matches('.interrupteur')).map((e) => [e.getAttribute('aria-label') || e.innerText.trim(), e.getBoundingClientRect()]).filter(([, r]) => r.width && (r.height < 36 || r.width < 36)).map(([n, r]) => `${n} ${Math.round(r.width)}×${Math.round(r.height)}`));
  await fiche(p, 'nuit.verte');
  for (const tete of ['.compte-tete', '.conv-tete', '.fiche-tete']) assert.ok(await p.locator(`${tete} button:not(.conv-nom):visible`).count() <= 3, tete);
  assert.deepEqual(await petits(), []);
  for (const touche of ['2', '3', '4']) {
    await p.keyboard.press(touche);
    await calme(p);
    assert.ok(await p.locator('.page-tete button:visible').count() <= 3);
    assert.deepEqual(await petits(), [], `écran ${touche}`);
  }
});

cas('la liste se lit comme une messagerie : point bleu à trier, anneau pour les réponses prêtes, une ligne d’aperçu', async (p, s) => {
  const lignes = await p.locator('.artiste:not(.prets)').evaluateAll((l) => l.map((e) => ({ pseudo: e.title, a: e.classList.contains('a-trier'), point: Boolean(e.querySelector('.point-bleu')), anneau: Boolean(e.querySelector('.anneau-pret')), gras: Number(getComputedStyle(e.querySelector('.artiste-nom')).fontWeight) >= 600, haut: e.getBoundingClientRect().height })));
  for (const l of lignes) {
    assert.deepEqual([l.point, l.gras, l.haut], [l.a, l.a, 72], l.pseudo);
    const p1 = s.artiste({ pseudo: l.pseudo }).proposition;
    assert.equal(l.anneau, l.a && p1?.statut === 'proposee', `${l.pseudo} : anneau`);
  }
  assert.ok(lignes.some((l) => l.anneau) && lignes.some((l) => l.a && !l.anneau) && lignes.some((l) => !l.a));
  const info = (x) => p.locator(`${c(`artiste-${x}`)} .artiste-info`).innerText().then((t) => t.replace(/\s+/gu, ' '));
  assert.match(await info('nuit.verte'), /^c’est combien la prod \? ?2 h$/);
  assert.match(await info('craie.noire'), /^Vous : merci/);
  assert.match(await info('kobalt.77'), /^Prêt à envoyer/);
  assert.match(await info('aube.lente'), /^Relance à faire/);
  assert.match(await info('oz_fantome'), /^Nouveau contact/);
  assert.equal(await p.locator('.liste-sous').innerText(), 'Relevé aujourd’hui à 14:05');
  // Trié : un petit point vert, seulement dans « Tous ». Jamais deux signes pour dire la même chose.
  assert.equal(await p.locator('.artiste .pastille').count(), 0);
  await p.click(c('onglet-tous'));
  await calme(p);
  const signes = (x) => p.locator(c(`artiste-${x}`)).evaluate((e) => [e.querySelectorAll('.point-bleu').length, e.querySelectorAll('.pastille').length]);
  assert.deepEqual([await signes('nuit.verte'), await signes('craie.noire'), await signes('kobalt.77')], [[1, 0], [0, 1], [0, 0]]);
  assert.ok(await p.locator('.artiste').count() > lignes.length);
});

cas('la conversation : une photo par groupe de bulles, le temps au milieu, qui parle de quel côté', async (p) => {
  await ouvrir(p, 'nuit.verte');
  const lu = await p.locator('.fil .bulle-ligne').evaluateAll((l) => l.map((e) => ({ moi: getComputedStyle(e).justifyContent === 'flex-end' || e.querySelector('.bulle').getBoundingClientRect().right > e.closest('.rouleau').getBoundingClientRect().right - 40, photo: Boolean(e.querySelector('.rond-28')), large: e.querySelector('.bulle').getBoundingClientRect().width / e.closest('.rouleau').clientWidth })));
  assert.ok(lu.every((x) => x.large <= 0.62));
  assert.ok(lu.every((x) => !(x.moi && x.photo)), 'pas de photo à côté de ses propres bulles');
  assert.ok(lu.at(-1).photo && !lu.at(-2).photo, 'la photo est à côté de la dernière du groupe');
  assert.ok(await p.locator('.jour-fil').count() >= 3);
  assert.equal(await p.locator('.fil-qui h2').innerText(), 'Nuit Verte');
});

// ---------- Panneaux ----------

async function tirer(p, cle, dx) {
  const b = await p.locator(c(`poignee-${cle}`)).boundingBox();
  await p.mouse.move(b.x + b.width / 2, 200);
  await p.mouse.down();
  for (let i = 1; i <= 8; i += 1) await p.mouse.move(b.x + b.width / 2 + (dx * i) / 8, 200);
  await p.mouse.up();
}
cas('les panneaux se tirent, se replient, se rouvrent, et restent comme on les a laissés', async (p) => {
  await p.click(c('conv-nuit.verte-infos'));
  assert.deepEqual([await largeur(p, '#rail'), await largeur(p, '#volet-liste'), await largeur(p, '#volet-fiche')], [72, 397, 360]);
  await tirer(p, 'liste', -60);
  assert.equal(await largeur(p, '#volet-liste'), 337);
  await tirer(p, 'fiche', -58);
  assert.equal(await largeur(p, '#volet-fiche'), 418);
  await p.locator(c('poignee-rail')).dblclick({ position: { x: 6, y: 60 } });
  assert.equal(await largeur(p, '#rail'), 244);
  assert.ok(await p.locator('.rail-nom').first().isVisible());

  await p.reload();
  await p.waitForSelector('.fiche-qui');
  assert.deepEqual([await largeur(p, '#rail'), await largeur(p, '#volet-liste'), await largeur(p, '#volet-fiche')], [244, 337, 418]);

  await tirer(p, 'liste', -400); // jusqu'au bout : repliée, seulement les ronds
  assert.equal(await largeur(p, '#volet-liste'), 103);
  assert.equal(await p.locator('.artiste-nom:visible').count(), 0);
  assert.ok(await p.locator('.artiste .rond').first().isVisible());
  await tirer(p, 'fiche', 420);
  assert.equal(await p.locator('#volet-fiche').isVisible(), false);
  await p.reload();
  await p.waitForSelector('.artiste');
  assert.equal(await largeur(p, '#volet-liste'), 103);
  assert.equal(await p.locator('#volet-fiche').isVisible(), false);
  await p.locator(c('poignee-liste')).click({ position: { x: 6, y: 90 } }); // un clic sur le bord rouvre
  assert.equal(await largeur(p, '#volet-liste'), 337);
  assert.deepEqual(await deborde(p), []);
});

cas('les panneaux au clavier', async (p) => {
  const bord = p.locator(c('poignee-liste'));
  assert.equal(await bord.getAttribute('role'), 'separator');
  await bord.focus();
  await p.keyboard.press('ArrowRight');
  assert.equal(await largeur(p, '#volet-liste'), 421);
  assert.equal(await bord.getAttribute('aria-valuenow'), '421');
  await p.keyboard.press('Enter');
  assert.equal(await largeur(p, '#volet-liste'), 103);
  await p.keyboard.press('Enter');
  assert.equal(await largeur(p, '#volet-liste'), 421);
  for (let i = 0; i < 12; i += 1) await p.keyboard.press('ArrowLeft');
  assert.equal(await largeur(p, '#volet-liste'), 103);
  // Ctrl+K rouvre la liste repliée pour chercher
  await p.keyboard.press('Control+k');
  assert.equal(await p.locator(c('recherche')).evaluate((e) => e === document.activeElement), true);
});

cas('petite fenêtre : un compartiment à la fois, avec un retour', async (p) => {
  const vus = () => p.evaluate(() => ['liste', 'conversation', 'fiche'].filter((x) => document.querySelector(`#volet-${x}`).checkVisibility()).join());
  assert.equal(await vus(), 'liste');
  assert.ok(await p.locator('#rail').isVisible());
  await p.click(c('artiste-nuit.verte'));
  assert.equal(await vus(), 'conversation');
  assert.equal(await p.locator('#rail').isVisible(), false);
  assert.ok(await p.locator(c('valider-nuit.verte')).isVisible());
  await p.click(c('conv-nuit.verte-infos'));
  assert.equal(await vus(), 'fiche');
  assert.deepEqual(await deborde(p), []);
  await p.getByLabel('Revenir à la conversation').click();
  assert.equal(await vus(), 'conversation');
  await p.keyboard.press('Escape');
  assert.equal(await vus(), 'liste');
  await p.click(c('demandes'));
  assert.equal(await vus(), 'conversation');
  await p.click(c('demande-ajouter'));
  await p.locator('.demande h2', { hasText: 'basse.ville' }).waitFor({ state: 'detached' });
  for (const x of ['todo', 'prods', 'parametres']) { await p.getByLabel('Revenir à la liste').click({ timeout: 300 }).catch(() => {}); await p.click(c(`rail-${x}`)); await calme(p); assert.deepEqual(await deborde(p), [], x); }
}, { taille: [420, 760] });

// ---------- Répondre ----------

cas('une version à la fois : flèches, choix, et l’artiste suivant après « Valider »', async (p, s) => {
  await ouvrir(p, 'nuit.verte');
  const zone = p.locator(c('texte-nuit.verte'));
  const { versions } = s.artiste({ pseudo: 'nuit.verte' }).proposition;
  assert.equal(await zone.inputValue(), versions.A.texte);
  await p.locator('.rouleau').focus();
  await p.keyboard.press('ArrowRight');
  assert.equal(await zone.inputValue(), versions.B.texte);
  await p.keyboard.press('ArrowLeft');
  await p.click(c('version-nuit.verte-C'));
  assert.equal(await zone.inputValue(), versions.C.texte);
  await p.click(c('valider-nuit.verte'));
  await p.waitForSelector(c('conv-vallon98-nom'));
  assert.equal(s.artiste({ pseudo: 'nuit.verte' }).proposition.version_choisie, 'C');
  assert.match(await p.locator(c('artiste-nuit.verte')).innerText(), /Prêt à envoyer/);
  await annuler(p);
  assert.equal(await montre(p), 'nuit.verte');
  assert.equal(s.artiste({ pseudo: 'nuit.verte' }).proposition.statut, 'proposee');
});

cas('la bulle « Prêt à envoyer » se modifie, s’annule, ou se note comme déjà partie', async (p, s) => {
  await ouvrir(p, 'kobalt.77');
  await choisir(p, 'conv-kobalt.77-pret', 'Annuler ce message');
  await calme(p);
  assert.equal(s.aEnvoyer().length, 0);
  assert.equal(await p.locator(c('conv-kobalt.77-pret')).count(), 0);
  await degel(p);
  await p.click(c('valider-kobalt.77'));
  await calme(p);
  await ouvrir(p, 'kobalt.77');
  await choisir(p, 'conv-kobalt.77-pret', 'Je l’ai déjà envoyé');
  await calme(p);
  assert.equal(s.artiste({ pseudo: 'kobalt.77' }).messages.at(-1).auteur, '2ksno');
  assert.equal(s.aEnvoyer().length, 0);
});

cas('tout trier mène à un écran vide, et un nouveau message rouvre la conversation', async (p, s) => {
  for (let i = 0; i < 20 && await p.locator('.conv-nom').count(); i += 1) {
    const pseudo = await montre(p);
    const geste = p.locator(c(`conv-${pseudo}-trier`)).or(p.locator('.remarque').getByText('Garder', { exact: true }));
    if (!await geste.count()) break;
    await geste.click();
    await degel(p);
  }
  await p.locator('.vide').waitFor();
  s.ajouterMessage({ pseudo: 'craie.noire', auteur: 'lui', texte: 're', date: `${D} 14:32` });
  await p.waitForSelector(c('conv-craie.noire-nom'));
});

cas('demandes : une ligne, puis un choix à la fois', async (p, s) => {
  await p.click(c('demandes'));
  const avant = s.jour().inconnus.map((x) => x.pseudo);
  assert.equal(await p.locator('.demande h2').innerText(), avant[0]);
  assert.deepEqual(await p.locator('.demande-choix button').allInnerTexts(), ['C’est perso', 'Ignorer', 'Ajouter']);
  assert.deepEqual(await p.locator('.liste .artiste').evaluateAll((l) => l.map((e) => e.title)), avant, 'la liste montre les demandes');
  await p.click(c('demande-perso'));
  await p.locator('.demande h2', { hasText: avant[1] }).waitFor();
  assert.ok(s.reglages().comptes_interdits.includes(avant[0]));
  await degel(p);
  await p.click(c('demande-ajouter'));
  await p.locator('.demande').waitFor({ state: 'detached' });
  await calme(p);
  assert.equal(s.jour().inconnus.length, 0);
  assert.equal(await p.locator(c('demandes')).count(), 0);
  assert.equal(s.artiste({ pseudo: avant[1] }).pseudo, avant[1]);
});

cas('chercher : n’importe quel artiste, et l’ajouter s’il n’existe pas', async (p, s) => {
  await ouvrir(p, 'sirop_de_minuit');
  assert.equal(await p.locator(c('recherche')).inputValue(), '', 'la recherche se vide une fois l’artiste ouvert');
  await p.keyboard.press('Control+k');
  await p.keyboard.type('tout.neuf');
  await p.getByText('Personne ne correspond').waitFor();
  await p.getByText('Ajouter cet artiste').click();
  await boiteDe(p).getByRole('button', { name: 'Ajouter' }).click();
  await p.waitForSelector(c('conv-tout.neuf-nom'));
  assert.equal(s.artiste({ pseudo: 'tout.neuf' }).etape, 'À contacter');
});

cas('le tri par étape vit dans « ··· » et se retire d’un clic', async (p, s) => {
  await choisir(p, 'menu-liste', 'Filtrer');
  await p.locator('.menu').getByText('Pause', { exact: true }).click();
  await calme(p);
  assert.deepEqual(await p.locator('.artiste-nom').evaluateAll((l) => l.map((e) => e.firstChild.textContent)), s.artistes({ etape: 'Pause' }).map((a) => a.pseudo));
  await p.getByLabel('Tout montrer').click();
  await calme(p);
  assert.ok(await p.locator('.artiste').count() > 8);
});

cas('30, 31 : annuler un abandon ou une pause remet exactement l’état d’avant', async (p, s) => {
  const relancee = etat(s, 'mira.solene');
  assert.equal(relancee.relances, 1);
  await ouvrir(p, 'mira.solene');
  await p.locator('.remarque').getByText('Abandonner', { exact: true }).click();
  await calme(p);
  assert.equal(s.artiste({ pseudo: 'mira.solene' }).etape, 'Abandonné');
  assert.notEqual(await montre(p), 'mira.solene', 'on passe au suivant');
  await annuler(p);
  assert.equal(await montre(p), 'mira.solene', 'et on revient dessus');
  assert.deepEqual(etat(s, 'mira.solene'), relancee);

  const prete = etat(s, 'kobalt.77');
  assert.equal(prete.proposition.statut, 'validee');
  await ouvrir(p, 'kobalt.77');
  await geste(p, 'kobalt.77', 'abandonner');
  await boiteDe(p).getByText('Le message que tu as validé ne partira pas.').waitFor();
  await boiteDe(p).getByRole('button', { name: 'Abandonner' }).click();
  await calme(p);
  await annuler(p);
  assert.deepEqual(etat(s, 'kobalt.77'), prete);

  await ouvrir(p, 'mira.solene');
  await geste(p, 'mira.solene', 'pause');
  await boiteDe(p).getByRole('button', { name: 'OK' }).click();
  await calme(p);
  assert.equal(s.artiste({ pseudo: 'mira.solene' }).etape, 'Pause');
  await annuler(p);
  assert.deepEqual(etat(s, 'mira.solene'), relancee);
});

cas('36 : annuler un changement de date remet l’ancienne date de reprise', async (p, s) => {
  await ouvrir(p, 'orage.sec');
  await geste(p, 'orage.sec', 'reprise');
  await boiteDe(p).locator('input[type=date]').fill('2027-01-20');
  await boiteDe(p).getByRole('button', { name: 'OK' }).click();
  await calme(p);
  assert.equal(s.artiste({ pseudo: 'orage.sec' }).reprise_le, '2027-01-20');
  await annuler(p);
  const a = s.artiste({ pseudo: 'orage.sec' });
  assert.deepEqual([a.etape, a.reprise_le], ['Pause', '2027-01-05']);
});

cas('32 : annuler une validation rend le texte de Sno', async (p, s) => {
  await ouvrir(p, 'nuit.verte');
  const zone = p.locator(c('texte-nuit.verte'));
  await zone.fill('la prod c’est 60 €, tu poses quand ?');
  await zone.press('Control+Enter');
  await p.waitForSelector(c('conv-vallon98-nom'));
  await ouvrir(p, 'nuit.verte');
  await choisir(p, 'conv-nuit.verte-pret', 'Modifier');
  await calme(p);
  assert.equal(await zone.inputValue(), 'la prod c’est 60 €, tu poses quand ?');
  await p.click(c('origine-nuit.verte'));
  assert.match(await zone.inputValue(), /^trop chaud/);

  await ouvrir(p, 'aube.lente');
  const dicte = p.locator(c('texte-aube.lente'));
  await dicte.fill('mon long texte dicté');
  await dicte.press('Control+Enter');
  await calme(p);
  assert.ok(s.aEnvoyer().some((x) => x.pseudo === 'aube.lente'));
  await annuler(p);
  assert.equal(await dicte.inputValue(), 'mon long texte dicté');
  assert.equal(s.aEnvoyer().some((x) => x.pseudo === 'aube.lente'), false);
});

cas('ce qui est tapé reste, d’un artiste et d’un écran à l’autre', async (p) => {
  await ouvrir(p, 'nuit.verte');
  await p.fill(c('texte-nuit.verte'), 'pas fini');
  await ouvrir(p, 'aube.lente');
  await p.locator('.rouleau').focus();
  await p.keyboard.press('2');
  await p.waitForSelector('.tache');
  await p.keyboard.press('1');
  await ouvrir(p, 'nuit.verte');
  assert.equal(await p.locator(c('texte-nuit.verte')).inputValue(), 'pas fini');
  // Échap le met de côté, sans limite de temps : il reste sous « Ton texte »
  await p.press(c('texte-nuit.verte'), 'Escape');
  assert.match(await p.locator(c('texte-nuit.verte')).inputValue(), /^trop chaud/);
  await ouvrir(p, 'aube.lente');
  await ouvrir(p, 'nuit.verte');
  await p.click(c('version-nuit.verte-libre'));
  assert.equal(await p.locator(c('texte-nuit.verte')).inputValue(), 'pas fini');
});

cas('Échap sans réponse prête : le texte attend à côté de « Proposer des réponses »', async (p) => {
  await ouvrir(p, 'aube.lente');
  const zone = p.locator(c('texte-aube.lente'));
  await zone.fill('je finis plus tard');
  await zone.press('Escape');
  assert.equal(await zone.inputValue(), '');
  assert.deepEqual(await p.locator('.versions .puce').allInnerTexts(), ['Demander à Claude', 'Ton texte']);
  // Un autre texte commencé, mis de côté lui aussi : aucun des deux n'est perdu
  await zone.fill('un deuxième');
  await zone.press('Escape');
  await p.click(c('repris-aube.lente'));
  assert.equal(await zone.inputValue(), 'un deuxième');
  await p.getByText('Le reprendre').click();
  assert.equal(await zone.inputValue(), 'je finis plus tard');
});

// ---------- Le double-clic ----------

cas('double-clic sur « Valider » : un seul message validé, le suivant n’est pas touché', async (p, s) => {
  await ouvrir(p, 'nuit.verte');
  const avant = s.aEnvoyer().length;
  await p.locator(c('valider-nuit.verte')).dblclick({ delay: 20 });
  await p.waitForSelector(c('conv-vallon98-nom'));
  assert.equal(s.aEnvoyer().length, avant + 1);
  // Deux clics lents, au même endroit
  const b = await p.locator(c('valider-vallon98')).boundingBox();
  await p.waitForTimeout(150);
  await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await calme(p);
  assert.equal(s.aEnvoyer().length, avant + 1, 'vallon98 vient d’apparaître : Sno ne l’a pas lu');
  await degel(p);
  await p.click(c('valider-vallon98'));
  await calme(p);
  assert.equal(s.aEnvoyer().length, avant + 2, 'ensuite, le bouton remarche');
}, { preparer: (s) => s.enregistrer({ propositions: [{ pseudo: 'vallon98', preferee: 'A', raison: 'neuve', versions: Object.fromEntries(['A', 'B', 'C'].map((v) => [v, { vise: 'répondre', texte: `elle est libre, ${v.toLowerCase()}` }])) }] }) });

cas('double-clic sur « Marquer comme trié » : un seul est trié', async (p, s) => {
  await ouvrir(p, 'nuit.verte');
  const reste = () => s.jour().a_trier;
  const avant = reste();
  await p.locator(c('conv-nuit.verte-trier')).dblclick({ delay: 20 });
  await calme(p);
  assert.notEqual(await montre(p), 'nuit.verte');
  assert.equal(reste(), avant - 1);
});

for (const choix of ['ajouter', 'ignorer', 'perso']) {
  cas(`demandes, double-clic sur « ${choix} » : une seule est décidée`, async (p, s) => {
    await p.click(c('demandes'));
    const [, deuxieme] = s.jour().inconnus.map((x) => x.pseudo);
    await p.locator(c(`demande-${choix}`)).dblclick({ delay: 20 });
    await p.locator('.demande h2', { hasText: deuxieme }).waitFor();
    await calme(p);
    assert.deepEqual(s.jour().inconnus.map((x) => x.pseudo), [deuxieme]);
  });
}

cas('33 : Claude remplace les versions pendant la modification', async (p, s) => {
  await ouvrir(p, 'nuit.verte');
  const zone = p.locator(c('texte-nuit.verte'));
  await zone.fill('mon texte à moi');
  const avant = s.corrections().length;
  const versions = Object.fromEntries(['A', 'B', 'C'].map((v) => [v, { vise: 'autre', texte: `version ${v.toLowerCase()} toute neuve` }]));
  s.enregistrer({ propositions: [{ pseudo: 'nuit.verte', preferee: 'A', raison: 'neuve', versions }] });
  await p.getByText('Claude a proposé d’autres versions pendant que tu écrivais').waitFor();
  assert.equal(await zone.inputValue(), 'mon texte à moi');
  await p.click(c('version-nuit.verte-A'));
  assert.equal(await zone.inputValue(), 'version a toute neuve', 'les nouvelles versions se lisent');
  await p.click(c('version-nuit.verte-libre'));
  assert.equal(await zone.inputValue(), 'mon texte à moi');
  await zone.press('Control+Enter');
  await calme(p);
  assert.equal(s.artiste({ pseudo: 'nuit.verte' }).proposition.version_choisie, null);
  assert.equal(s.corrections().length, avant, 'pas de fausse correction');
});

cas('34 : « Coller un message reçu » et « Noter un message envoyé »', async (p, s) => {
  await ouvrir(p, 'nuit.verte');
  await choisir(p, 'plus-nuit.verte', 'Noter un message envoyé');
  await boiteDe(p).locator('textarea').fill('réponse de moi');
  await boiteDe(p).getByText('Ranger').click();
  await p.locator('.toast', { hasText: 'Rangé : écrit par toi.' }).waitFor();
  await choisir(p, 'plus-nuit.verte', 'Coller un message reçu');
  await boiteDe(p).locator('textarea').fill('et moi');
  await boiteDe(p).getByText('Ranger').click();
  await p.locator('.toast', { hasText: 'Rangé : écrit par @nuit.verte.' }).waitFor();
  assert.deepEqual(s.artiste({ pseudo: 'nuit.verte' }).messages.slice(-2).map((m) => m.auteur), ['2ksno', 'lui']);
});

cas('24 : un message collé chez le mauvais artiste, retiré puis remis', async (p, s) => {
  await ouvrir(p, 'nuit.verte');
  await choisir(p, 'plus-nuit.verte', 'Coller un message reçu');
  await boiteDe(p).locator('textarea').fill('message d’un autre');
  await boiteDe(p).getByText('Ranger').click();
  await calme(p);
  await p.locator('.bulle-ligne').last().hover();
  await p.getByLabel('Retirer ce message collé').click();
  await boiteDe(p).getByRole('button', { name: 'Retirer' }).click();
  await calme(p);
  assert.equal(s.artiste({ pseudo: 'nuit.verte' }).proposition.statut, 'proposee');
  await annuler(p);
  assert.equal(s.artiste({ pseudo: 'nuit.verte' }).messages.at(-1).texte, 'message d’un autre');
});

cas('35, 44, 17 : une prod payée a une date, un prix, et n’écrase personne', async (p, s) => {
  await p.keyboard.press('3');
  await p.click(c('ajouter-prod'));
  const boite = boiteDe(p);
  const champ = (nom) => boite.getByLabel(nom, { exact: true });
  await champ('Nom').fill('velours');
  await champ('Artiste').fill('craie.noire');
  await champ('Prix en €').fill('120');
  await champ('Payée').check();
  assert.ok(await champ('Prise par l’artiste').isChecked());
  assert.equal(await champ('Payée le').inputValue(), D);
  await champ('Payée').uncheck();
  assert.equal(await champ('Payée le').isVisible(), false);
  await champ('Payée').check();
  await boite.getByRole('button', { name: 'Ajouter' }).click();
  await p.locator('.toast', { hasText: 'ajoutée en plus' }).waitFor();
  const velours = s.prods().lignes.filter((x) => x.nom === 'velours');
  assert.deepEqual(velours.map((x) => [x.prix, x.payee, x.payee_le]), [[120, 1, D], [120, 1, '2026-12-20']]);

  const { id } = s.prods().lignes.find((x) => x.nom === 'dernier métro');
  const { encaisse } = s.prods().mois;
  await p.click(c(`prod-${id}`));
  await champ('Payée').check();
  await boite.getByRole('button', { name: 'OK' }).click();
  await boite.getByText('Elle a été payée combien ?').waitFor();
  assert.equal(await champ('Prix en €').evaluate((e) => e === document.activeElement), true);
  assert.equal(s.prods().lignes.find((x) => x.id === id).payee, 0, 'rien tant que ce n’est pas confirmé');
  await p.keyboard.type('60');
  await p.keyboard.press('Enter');
  await calme(p);
  assert.equal(s.prods().mois.encaisse, encaisse + 60);
  await choisir(p, 'menu-prods', 'À encaisser');
  assert.deepEqual(await p.locator('.prod .ligne-nom').allInnerTexts(), s.prods().lignes.filter((x) => x.validee && !x.payee).map((x) => x.nom));
});

cas('to-do : ajouter, toucher pour modifier, replier', async (p, s) => {
  await p.keyboard.press('2');
  await p.click(c('ajouter-tache'));
  await boiteDe(p).getByLabel('Titre').fill('Rappeler le studio');
  await p.click(c('choix-quand-demain'));
  await boiteDe(p).getByRole('button', { name: 'Ajouter' }).click();
  await calme(p);
  const t = s.avenir().find((x) => x.titre === 'Rappeler le studio');
  assert.equal(t.date, '2026-12-22');
  assert.equal(await p.locator('.tache', { hasText: t.titre }).isVisible(), false, '« À venir » est replié');
  await p.click(c('groupe-avenir'));
  await p.click(c(`ouvrir-tache-${t.id}`));
  await p.click(c('choix-quand-auj'));
  await boiteDe(p).getByRole('button', { name: 'OK' }).click();
  await calme(p);
  assert.equal(s.todo().taches.find((x) => x.id === t.id).date, D);
  assert.match(await p.locator('.tache-quand.en-retard').first().innerText(), /^En retard/);
});

cas('37 : une tâche cochée puis supprimée revient cochée', async (p, s) => {
  await p.keyboard.press('2');
  const t = s.todo().taches.find((x) => x.titre === 'Racheter un câble jack');
  await p.click(c(`case-tache-${t.id}`));
  await calme(p);
  await p.click(c(`ouvrir-tache-${t.id}`));
  await boiteDe(p).getByText('Supprimer la tâche').click();
  await calme(p);
  assert.equal(s.todo().taches.some((x) => x.titre === t.titre), false);
  await annuler(p);
  assert.equal(s.todo().taches.find((x) => x.titre === t.titre).fait, true);
});

cas('38 : une valeur refusée reste, en rouge', async (p, s) => {
  await fiche(p, 'sirop_de_minuit');
  const auditeurs = p.locator(c('fiche-sirop_de_minuit-auditeurs'));
  await auditeurs.fill('beaucoup');
  await auditeurs.press('Enter');
  await p.locator('.toast-erreur').waitFor();
  await ouvrir(p, 'nuit.verte');
  await ouvrir(p, 'sirop_de_minuit');
  assert.deepEqual([await auditeurs.inputValue(), await auditeurs.getAttribute('aria-invalid')], ['beaucoup', 'true']);
  await auditeurs.press('Escape');
  assert.deepEqual([(await auditeurs.inputValue()).replace(/\s/gu, ' '), await auditeurs.getAttribute('aria-invalid')], ['4 650', null]);
  // Le nombre s'affiche avec son espace, et se relit pareil
  await auditeurs.fill('12 300');
  await auditeurs.press('Enter');
  await calme(p);
  assert.equal(s.artiste({ pseudo: 'sirop_de_minuit' }).auditeurs, 12300);
  assert.equal((await auditeurs.inputValue()).replace(/\s/gu, ' '), '12 300');
});

cas('la fiche ne montre que ce qui est rempli ; le reste est sous « Ajouter une info »', async (p, s) => {
  await fiche(p, 'nuit.verte');
  const action = p.locator(c('fiche-nuit.verte-action'));
  assert.equal(await action.count(), 0);
  await choisir(p, 'fiche-nuit.verte-ajouter', 'Prochaine action');
  await action.fill('finir le mix');
  await action.blur();
  await calme(p);
  assert.equal(s.artiste({ pseudo: 'nuit.verte' }).action, 'finir le mix');
  await choisir(p, 'fiche-nuit.verte-etape', 'Maquette reçue');
  await calme(p);
  assert.equal(s.artiste({ pseudo: 'nuit.verte' }).etape, 'Maquette reçue');
  await annuler(p);
  assert.equal(s.artiste({ pseudo: 'nuit.verte' }).etape, 'Écoute OK');
});

cas('39 : les réglages se lisent avec des espaces et nomment le champ', async (p, s) => {
  await page4(p, 'page-regles');
  const ecrire = async (cle, v) => { await p.fill(c(`reg-${cle}`), v); await p.locator(c(`reg-${cle}`)).blur(); await calme(p); };
  await ecrire('objectif_mois', '1 500');
  assert.equal(s.reglages().objectif_mois, 1500);
  for (const [cle, v, attendu] of [['delai_relance', 'trois', /^Relance après : « trois »/], ['contacts_par_jour', '', /^Nouveaux contacts : la case est vide/], ['prix_autorises', '60, gratuit', /^Prix autorisés : « gratuit »/]]) {
    const avant = s.reglages()[cle];
    await ecrire(cle, v);
    assert.match(await p.locator('.toast-erreur').innerText(), attendu);
    assert.deepEqual(s.reglages()[cle], avant);
  }
});

cas('40 : un message ne cache aucun bouton, et un seul se voit', async (p) => {
  await ouvrir(p, 'nuit.verte');
  for (let i = 0; i < 3; i += 1) { await p.click(c(`conv-${await montre(p)}-trier`)); await calme(p); }
  assert.equal(await p.locator('.toast').count(), 1);
  const caches = await p.evaluate(() => [...document.querySelectorAll('.reponse button, .conv-tete button, .rail-ecran')].filter((b) => {
    const r = b.getBoundingClientRect();
    if (!r.height) return false;
    const la = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !(b.contains(la) || la?.contains(b));
  }).map((b) => b.textContent));
  assert.deepEqual(caches, []);
}, { taille: [900, 640] });

const LONG = 'x'.repeat(300);
for (const taille of [[1440, 900], [1100, 700], [760, 640], [420, 760]]) {
  cas(`43 : un mot très long ne fait pas défiler sur le côté (${taille.join('×')})`, async (p) => {
    assert.deepEqual(await deborde(p), []);
    await p.click(c('artiste-nuit.verte'));
    await calme(p);
    assert.deepEqual(await deborde(p), []);
    await p.click(c('conv-nuit.verte-infos'));
    await calme(p);
    assert.deepEqual(await deborde(p), []);
    await p.keyboard.press('2');
    await p.waitForSelector('.tache');
    assert.deepEqual(await deborde(p), []);
    await p.keyboard.press('3');
    await p.waitForSelector('.prod');
    assert.deepEqual(await deborde(p), []);
    for (const x of ['apparence', 'regles', 'routine', 'claude', 'donnees', 'console', 'apropos']) {
      await page4(p, `page-${x}`);
      assert.deepEqual(await deborde(p), [], x);
      await p.keyboard.press('Escape');
      await calme(p);
    }
  }, { taille, preparer(s) {
    const versions = Object.fromEntries(['A', 'B', 'C'].map((v) => [v, { vise: `${v}${LONG}`, texte: `${v}${LONG}` }]));
    s.enregistrer({ propositions: [{ pseudo: 'nuit.verte', preferee: 'A', raison: `https://exemple.fr/${LONG}`, remarque: LONG, versions }] });
    s.modifierArtiste({ pseudo: 'nuit.verte', nom: LONG, particularites: LONG, demande: LONG });
    s.ajouterTache({ titre: LONG, detail: LONG, date: D });
    s.enregistrerProd({ pseudo: 'nuit.verte', nom: LONG, prix: 60 });
  } });
}

cas('45 : 500 artistes et 2000 messages restent fluides', async (p) => {
  assert.ok(await p.locator('.artiste').count() > 300);
  const t = Date.now();
  await p.click(c('onglet-tous'));
  await p.waitForFunction(() => document.querySelectorAll('.artiste').length > 500);
  await ouvrir(p, 'nuit.verte');
  assert.ok(Date.now() - t < 5000);
  assert.ok(await p.locator('.bulle').count() < 200, 'seule la fin du fil est dessinée');
  await p.locator('.rouleau').evaluate((e) => { e.scrollTop = 0; });
  await calme(p);
  assert.ok(await p.locator('.bulle').count() > 200, 'le reste vient en remontant');
  assert.deepEqual(await deborde(p), []);
}, { taille: [1240, 820], preparer(s) {
  const pseudos = Array.from({ length: 500 }, (_, i) => `faux_${i}`);
  s.importerDonnees({ artistes: pseudos.map((pseudo) => ({ pseudo, etape: 'Pack envoyé' })), messages: pseudos.slice(0, 310).map((pseudo) => ({ pseudo, auteur: 'lui', texte: 'yo', date: `${D} 10:00` })) });
  s.importerDonnees({ artistes: [], messages: Array.from({ length: 2000 }, (_, i) => ({ pseudo: 'nuit.verte', auteur: i % 3 ? 'lui' : '2ksno', texte: `message ${i}`, date: `2026-10-${String(1 + Math.floor(i / 80)).padStart(2, '0')} ${String(Math.floor((i % 80) / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}` })) });
} });

cas('relecture pendant la frappe : elle prévient, seuls les crochets bloquent', async (p, s) => {
  await ouvrir(p, 'aube.lente');
  const zone = p.locator(c('texte-aube.lente'));
  const ok = p.locator(c('valider-aube.lente'));
  await zone.fill('je te la fais à 70 €');
  await p.locator('.relecture', { hasText: /70 €/ }).waitFor();
  assert.equal(await ok.innerText(), 'Valider');
  await zone.press('End');
  await zone.type(' [lien]');
  assert.equal(await ok.innerText(), 'Remplir');
  await ok.click();
  await calme(p);
  assert.equal(await zone.evaluate((e) => e.value.slice(e.selectionStart, e.selectionEnd)), '[lien]', 'le crochet à remplir est choisi');
  assert.equal(s.aEnvoyer().some((x) => x.pseudo === 'aube.lente'), false);
  await zone.fill('je te la fais à 70 €');
  await zone.press('Control+Enter');
  await p.locator('.toast', { hasText: /70 €/ }).waitFor();
  assert.equal(s.aEnvoyer().find((x) => x.pseudo === 'aube.lente').texte, 'je te la fais à 70 €');
  await ouvrir(p, 'aube.lente');
  await p.locator('.remarque', { hasText: /70 €/ }).waitFor();
});

/** Un deuxième inactif, relancé une fois sans réponse. */
function autreCalme(s, champs = {}) {
  s.creerArtiste({ pseudo: 'autre_calme', etape: 'Pack envoyé', ...champs });
  for (const [auteur, date] of [['2ksno', '2026-12-01 10:00'], ['lui', '2026-12-02 10:00'], ['2ksno', '2026-12-03 10:00'], ['2ksno', '2026-12-10 10:00']]) s.ajouterMessage({ pseudo: 'autre_calme', auteur, texte: `le ${date}`, date });
}

cas('supprimer les inactifs : la liste, puis l’ok', async (p, s) => {
  await choisir(p, 'menu-liste', 'Supprimer les inactifs');
  const boite = boiteDe(p);
  assert.equal(await boite.locator('li').count(), 2);
  const reserve = boite.locator('li', { hasText: 'autre_calme' });
  assert.equal(await reserve.locator('input').isChecked(), false, 'une promesse : à Sno de cocher');
  await boite.getByText('Annuler').click();
  assert.equal(s.artiste({ pseudo: 'mira.solene' }).etape, 'Pack envoyé');
  await choisir(p, 'menu-liste', 'Supprimer les inactifs');
  await boite.getByText('Abandonner 1 artiste').click();
  await calme(p);
  assert.deepEqual(['mira.solene', 'autre_calme'].map((x) => s.artiste({ pseudo: x }).etape), ['Abandonné', 'Pack envoyé']);
  await annuler(p);
  assert.equal(s.artiste({ pseudo: 'mira.solene' }).relances, 1);
}, { preparer: (s) => autreCalme(s, { du: 'un retour', du_date: D }) });

cas('après minuit, la journée de la veille se coche', async (p, s) => {
  await p.keyboard.press('2');
  const veille = '2026-12-20';
  await p.click(c('veille'));
  await p.locator('.page-sous', { hasText: 'dimanche 20 décembre' }).waitFor();
  const t = s.todo({ date: veille }).taches.find((x) => x.type === 'routine');
  await p.click(c(`case-routine-${t.id}`));
  await calme(p);
  assert.equal(s.todo({ date: veille }).taches.find((x) => x.id === t.id).fait, true);
  assert.equal(s.todo().faites, 1, 'aujourd’hui n’a pas bougé');
  await p.click(c('veille'));
  assert.equal(await p.locator(c('ajouter-tache')).isVisible(), true);
}, { heure: 1 });

cas('de jour, pas de veille', async (p) => {
  await p.keyboard.press('2');
  await p.waitForSelector('.tache');
  assert.equal(await p.locator('.veille').count(), 0);
}, { heure: 5 });

cas('« elle » pour une artiste femme', async (p) => {
  await ouvrir(p, 'mira.solene');
  await p.click(c('plus-mira.solene'));
  await p.getByText('Coller un message reçu').click();
  assert.equal(await boiteDe(p).locator('textarea').getAttribute('placeholder'), 'Colle ici ce qu’elle t’a écrit');
  await boiteDe(p).getByText('Annuler').click();
  await geste(p, 'mira.solene', 'abandonner');
  await boiteDe(p).getByText('Elle sort des contrôles et des relances. Sa discussion reste là, et elle revient toute seule si elle écrit.').waitFor();
  await boiteDe(p).getByText('Annuler').click();
  assert.equal(await p.locator(c('conv-mira.solene-trier')).count(), 0, 'la question a ses deux réponses, sans la coche en plus');
  await p.locator('.remarque').getByText('Garder', { exact: true }).click();
  await p.locator('.toast', { hasText: 'Elle reviendra si elle écrit.' }).waitFor();
});

cas('19 : remettre une sauvegarde', async (p) => {
  await p.evaluate(() => { window.demandes = []; const vraie = window.api; window.api = new Proxy({}, { get: (_, nom) => (nom === 'remettreSauvegarde' ? async (x) => { window.demandes.push(x); return null; } : vraie[nom]) }); });
  await page4(p, 'page-donnees', 'retour');
  await p.locator('button', { hasText: 'avant un import' }).click();
  await p.getByText('Choisir un fichier…').click();
  assert.deepEqual(await p.evaluate(() => window.demandes), [{ nom: '2ksno-avant-import 2026-12-19.db' }, { choisir: true }]);
});

cas('« Trié » puis « Annuler » remet l’état d’avant', async (p, s) => {
  s.heure.t = `${D} 14:33`;
  s.trier({ pseudo: 'pluie_acide' }); // sa promesse est déjà triée
  s.heure.t = `${D} 14:40`;
  s.ajouterMessage({ pseudo: 'pluie_acide', auteur: 'lui', texte: 'alors ?', date: `${D} 14:39` });
  const avant = etat(s, 'pluie_acide');
  assert.deepEqual(avant.raisons.map((r) => r.type), ['repondre']);
  await ouvrir(p, 'pluie_acide');
  await p.locator('.fil').getByText('alors ?').waitFor();
  await p.click(c('conv-pluie_acide-trier'));
  await calme(p);
  assert.equal(s.artiste({ pseudo: 'pluie_acide' }).a_trier, false);
  await annuler(p);
  assert.equal(await montre(p), 'pluie_acide');
  assert.deepEqual(etat(s, 'pluie_acide'), avant);
});

cas('un artiste qui écrit pendant l’abandon est gardé', async (p, s) => {
  // Seul
  await ouvrir(p, 'nuit.verte');
  await geste(p, 'nuit.verte', 'abandonner');
  s.ajouterMessage({ pseudo: 'nuit.verte', auteur: 'lui', texte: 'yo t’es là ?', date: `${D} 14:32` });
  await calme(p);
  await boiteDe(p).getByRole('button', { name: 'Abandonner' }).click();
  await p.locator('.toast', { hasText: '@nuit.verte vient d’écrire : tu le gardes. Rien n’a changé.' }).waitFor();
  assert.equal(await montre(p), 'nuit.verte');
  assert.equal(await p.locator('.toast').getByText('Annuler', { exact: true }).count(), 0);
  assert.equal(s.artiste({ pseudo: 'nuit.verte' }).etape, 'Écoute OK');
  // Dans la liste des inactifs
  await choisir(p, 'menu-liste', 'Supprimer les inactifs');
  const boite = boiteDe(p);
  assert.equal(await boite.locator('li').count(), 2);
  s.ajouterMessage({ pseudo: 'mira.solene', auteur: 'lui', texte: 'désolée du retard', date: `${D} 14:32` });
  await calme(p);
  await boite.getByText('Abandonner 2 artistes').click();
  await p.locator('.toast', { hasText: '@autre_calme est abandonné. Sa discussion est gardée. @mira.solene vient d’écrire : tu la gardes.' }).waitFor();
  assert.deepEqual(['mira.solene', 'autre_calme'].map((x) => s.artiste({ pseudo: x }).etape), ['Pack envoyé', 'Abandonné']);
  assert.ok(s.artiste({ pseudo: 'mira.solene' }).raisons.some((r) => r.type === 'repondre'));
  await annuler(p);
  assert.equal(s.artiste({ pseudo: 'autre_calme' }).etape, 'Pack envoyé');
}, { preparer: (s) => autreCalme(s) });

cas('les dates vidées d’une prod', async (p, s) => {
  const lire = (nom) => { const x = s.prods().lignes.find((l) => l.nom === nom); return [x.date, x.payee, x.payee_le]; };
  const { id } = s.prods().lignes.find((l) => l.nom === 'parking -3');
  const boite = boiteDe(p);
  const champ = (nom) => boite.getByLabel(nom, { exact: true });
  await p.keyboard.press('3');
  // Payée : la date du jour revient sous les yeux de Sno
  await p.click(c(`prod-${id}`));
  await champ('Date').fill('');
  await champ('Payée le').fill('');
  await champ('Nom').focus();
  assert.equal(await champ('Payée le').inputValue(), D);
  await boite.getByRole('button', { name: 'OK' }).click();
  await calme(p);
  assert.deepEqual(lire('parking -3'), [null, 1, D]);
  // Vidée puis Entrée tout de suite : pareil
  s.enregistrerProd({ id, payee_le: '2026-12-14' });
  await calme(p);
  await p.click(c(`prod-${id}`));
  await champ('Payée le').fill('');
  await champ('Payée le').evaluate((e) => e.form.requestSubmit());
  await calme(p);
  assert.deepEqual(lire('parking -3'), [null, 1, D]);
  // Pas payée : pas de date de paiement à l'écran
  const brume = s.prods().lignes.find((l) => l.nom === 'brume 140');
  await p.click(c(`prod-${brume.id}`));
  assert.equal(await champ('Payée le').isVisible(), false);
  await boite.getByRole('button', { name: 'OK' }).click();
  await calme(p);
  assert.deepEqual(lire('brume 140'), ['2026-12-16', 0, null]);
});

cas('une prod supprimée revient entière', async (p, s) => {
  const lire = () => { const { id, ...x } = s.prods().lignes.find((l) => l.nom === 'parking -3') ?? {}; return x; };
  const avant = lire();
  await p.keyboard.press('3');
  await p.locator('.prod', { hasText: 'parking -3' }).click();
  await boiteDe(p).getByText('Supprimer la prod').click();
  await calme(p);
  assert.deepEqual(lire(), {});
  await annuler(p);
  assert.deepEqual(lire(), avant);
});

// ---------- Paramètres et console ----------

cas('les cinq textes que Claude lit se changent dans Paramètres', async (p, s) => {
  await page4(p, 'page-regles');
  const lignes = p.locator('[data-cle^="texte-"]');
  assert.deepEqual(await lignes.allInnerTexts(), ['Style des messages', 'Vente, prix, relances', 'Ordres et versions', 'Instagram', 'La journée']);
  assert.deepEqual((await lignes.evaluateAll((l) => l.map((b) => b.dataset.cle.replace('texte-', '')))).sort(), Object.keys(s.textes()).sort(), 'aucun texte du service n’est oublié');
  await p.click(c('texte-instagram'));
  const zone = p.locator(c('regle-instagram'));
  const depart = s.textes().instagram;
  assert.equal(await zone.inputValue(), depart);
  assert.equal(await p.locator(c('texte-ok')).isVisible(), false);
  await zone.fill('ouvrir une seule conversation');
  await p.keyboard.press('Escape');
  await p.keyboard.press('Escape');
  await p.click(c('texte-instagram'));
  assert.equal(await zone.inputValue(), 'ouvrir une seule conversation', 'pas perdu en changeant de page');
  await p.click(c('texte-ok'));
  await calme(p);
  assert.equal(s.textes().instagram, 'ouvrir une seule conversation');
  await choisir(p, 'menu-texte', 'Remettre le texte de départ');
  await boiteDe(p).getByRole('button', { name: 'Remettre' }).click();
  await calme(p);
  assert.equal(await zone.inputValue(), depart);
  assert.deepEqual(await deborde(p), []);
}, { taille: [900, 640] });

cas('le thème change tout de suite, et un réglage de la 1.0 ne casse rien', async (p, s) => {
  const fond = () => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(await fond(), 'rgb(0, 0, 0)');
  await page4(p, 'page-apparence');
  assert.equal(await p.locator(c('nom-noir')).getAttribute('aria-checked'), 'true');
  await p.click(c('nom-clair'));
  await calme(p);
  assert.equal(await fond(), 'rgb(255, 255, 255)');
  assert.equal(s.reglages().theme.fond, null, 'l’ancienne image de fond est rangée');
  await p.click(c('nom-systeme'));
  await calme(p);
  await p.emulateMedia({ colorScheme: 'dark' });
  assert.equal(await fond(), 'rgb(0, 0, 0)');
}, { preparer: (s) => s.changerReglages({ theme: { nom: 'papier', fond: 'data:image/png;base64,AAAA', accent: '#ff00ff' } }) });

cas('Échap remonte d’une page, et chaque page revient à sa ligne', async (p) => {
  await page4(p, 'page-donnees', 'retour');
  assert.equal(await p.locator('h1').innerText(), 'Revenir en arrière');
  await p.keyboard.press('Escape');
  await calme(p);
  assert.equal(await p.locator('h1').innerText(), 'Données et sauvegardes');
  await p.click(c('retour-page'));
  await calme(p);
  assert.equal(await p.locator('h1').innerText(), 'Paramètres');
  assert.equal(await p.evaluate(() => document.activeElement.dataset.cle), 'page-donnees');
}, { taille: [900, 640] });

cas('Paramètres sur une grande fenêtre : la liste reste à gauche, la page change à droite', async (p) => {
  await page4(p);
  assert.equal(await p.locator('h1').innerText(), 'Apparence', 'jamais une moitié d’écran vide');
  await p.click(c('page-donnees'));
  await calme(p);
  assert.equal(await p.locator('h1').innerText(), 'Données et sauvegardes');
  assert.equal(await p.locator('.param-liste [aria-current]').getAttribute('data-cle'), 'page-donnees');
  await p.click(c('retour'));
  await calme(p);
  assert.equal(await p.locator('.param-liste [aria-current]').getAttribute('data-cle'), 'page-donnees', 'une sous-page garde sa ligne');
  await p.keyboard.press('Escape');
  await calme(p);
  assert.equal(await p.locator('h1').innerText(), 'Données et sauvegardes');
  await p.setViewportSize({ width: 900, height: 700 });
  await calme(p);
  assert.equal(await p.locator('.param-liste').isVisible(), false);
  assert.ok(await p.locator(c('retour-page')).isVisible());
});

cas('console : tout va bien', async (p) => {
  await p.evaluate(() => { const vraie = window.api; window.api = new Proxy({}, { get: (_, nom) => (nom === 'copier' ? async (x) => { window.copie = x; } : vraie[nom]) }); });
  assert.equal(await p.locator('.rail-alerte').count(), 0);
  await page4(p, 'page-console');
  assert.equal(await p.locator('.console h2').innerText(), 'Tout va bien');
  assert.match(await p.locator('.console-etat').innerText(), /142\stests réussis/);
  assert.equal(await p.locator('.plein:visible').count(), 1);
  await p.fill(c('console-note'), 'le bouton ne fait rien');
  await p.click(c('console-copier'));
  await p.locator('.toast', { hasText: 'Rapport copié' }).waitFor();
  const texte = await p.evaluate(() => window.copie);
  assert.match(texte, /^2KSNO 1\.2\.0/);
  assert.match(texte, /Ce que je faisais : le bouton ne fait rien/);
  await p.click(c('console-lancer'));
  await p.locator('.console-etat', { hasText: '14:32' }).waitFor();
  await p.getByText('Tests réussis', { exact: true }).click();
  await p.getByText('Relances', { exact: true }).click();
  await p.getByText('exemple 1 REL-01').waitFor();
});

cas('console : des problèmes, un point rouge, et on vide les erreurs', async (p) => {
  await p.waitForSelector('.rail-parametres .rail-alerte');
  await p.keyboard.press('4');
  await p.waitForSelector('[data-cle="page-console"] .point-rouge');
  await p.click(c('page-console'));
  await p.locator('.console h2', { hasText: '2 problèmes' }).waitFor();
  assert.match(await p.locator('.probleme').first().innerText(), /une date annoncée repousse la relance[\s\S]*attendu 2026-12-24, obtenu 2026-12-23 · calculs\.js:71[\s\S]*REL-03/);
  await p.getByText('Journal', { exact: true }).click();
  await p.locator('.journal', { hasText: 'tests réussis' }).waitFor();
  await p.getByText('Vider les erreurs').click();
  await p.locator('.console h2', { hasText: '1 problème' }).waitFor();
}, { problemes: true });

cas('un bug de l’interface part tout seul à la console, sans pseudo', async (p, s, serveur) => {
  await ouvrir(p, 'nuit.verte');
  await p.evaluate(() => { setTimeout(() => { throw new Error('bug inventé'); }, 0); Promise.reject(new Error('promesse inventée')); });
  await p.waitForSelector('.rail-parametres .rail-alerte');
  const { incidents } = serveur.controle.etat();
  assert.deepEqual(incidents.map((x) => x.message).sort(), ['bug inventé', 'promesse inventée']);
  assert.ok(incidents.every((x) => !/nuit\.verte/.test(x.ou)), incidents[0].ou);
  // Un refus normal de l'application n'est pas un bug
  await fiche(p, 'sirop_de_minuit');
  await p.fill(c('fiche-sirop_de_minuit-auditeurs'), 'beaucoup');
  await p.press(c('fiche-sirop_de_minuit-auditeurs'), 'Enter');
  await p.locator('.toast-erreur').waitFor();
  assert.equal(serveur.controle.etat().incidents.length, 2);
}, { fautesVoulues: true });

cas('sans console de contrôle, l’application marche quand même', async (p) => {
  await p.addInitScript(() => { const vraie = window.api; Object.defineProperty(window, 'api', { get: () => vraie, set() {} }); });
  await p.evaluate(() => { const vraie = window.api; window.api = new Proxy({}, { get: (_, nom) => (nom === 'console' ? undefined : vraie[nom]) }); });
  await page4(p, 'page-console');
  await p.getByText('La console n’est pas disponible.').waitFor();
});

cas('l’historique dit ce qui a été annulé, sans mot technique', async (p, s) => {
  s.annulerAction(s.mettreEnPause({ pseudo: 'nuit.verte', reprise_le: '2027-01-05' }));
  await fiche(p, 'nuit.verte');
  await p.getByText('Historique', { exact: true }).click();
  assert.match(await p.locator('.historique li').first().innerText(), /Pause annulée/);
  assert.doesNotMatch(await p.locator('.historique').innerText(), /annulation/);
});

cas('la bulle d’un envoi n’est pas « collée »', async (p, s) => {
  s.envoye({ pseudo: 'kobalt.77' });
  s.ajouterMessage({ pseudo: 'kobalt.77', auteur: 'lui', texte: 'collé par Sno' });
  await ouvrir(p, 'kobalt.77');
  const noms = await p.locator('.bulle-ligne').evaluateAll((l) => l.slice(-2).map((e) => e.querySelector('.bulle-quand button')?.getAttribute('aria-label')));
  assert.deepEqual(noms, ['Retirer ce message', 'Retirer ce message collé']);
});

cas('tout est au féminin pour une artiste femme, y compris la relecture', async (p, s) => {
  await ouvrir(p, 'mira.solene');
  const conv = p.locator('#volet-conversation');
  await conv.locator('.remarque', { hasText: 'Déjà relancée une fois' }).waitFor();
  await p.fill(c('texte-mira.solene'), 'tu avances bien ?');
  await conv.locator('.relecture', { hasText: 'Déjà relancée une fois' }).waitFor();
  assert.doesNotMatch(await conv.innerText(), /relancé une fois/);
  await p.press(c('texte-mira.solene'), 'Control+Enter');
  await p.locator('.toast', { hasText: 'déjà relancée une fois' }).waitFor();
  await ouvrir(p, 'mira.solene');
  s.ajouterMessage({ pseudo: 'mira.solene', auteur: 'lui', texte: 'coucou', date: `${D} 14:32` });
  await conv.locator('.remarque', { hasText: 'Elle a réécrit' }).waitFor();
  assert.doesNotMatch(await conv.innerText(), /\bIl a réécrit/);
});

// ---------- Défauts trouvés à la 3e relecture ----------

const positions = (p) => p.evaluate(() => ['.messages', '#volet-liste', '#volet-conversation', 'html', 'body'].map((x) => document.querySelector(x).scrollTop));
const actif = (p) => p.evaluate(() => document.activeElement.dataset.cle ?? document.activeElement.className);
const beaucoup = (n) => (s) => s.importerDonnees({ artistes: Array.from({ length: n }, (_, i) => ({ pseudo: `faux${i}`, etape: 'Écoute OK' })), messages: Array.from({ length: n }, (_, i) => ({ pseudo: `faux${i}`, auteur: 'lui', texte: `yo ${i}`, date: `${D} 10:00` })) });
for (const n of [13, 60]) {
  cas(`chercher puis cliquer ne fait pas remonter l’écran (${n} artistes de plus)`, async (p) => {
    await p.fill(c('recherche'), `faux${n - 2}`);
    await calme(p);
    await p.click(c(`artiste-faux${n - 2}`));
    await calme(p);
    assert.deepEqual(await positions(p), [0, 0, 0, 0, 0]);
    assert.ok((await p.locator('.liste-tete h1').boundingBox()).y > 0);
    // Au clavier aussi
    await p.keyboard.press('Control+k');
    await p.keyboard.type('faux1');
    await calme(p);
    await p.keyboard.press('ArrowDown');
    await p.keyboard.press('Enter');
    await calme(p);
    assert.deepEqual(await positions(p), [0, 0, 0, 0, 0]);
    // Même en forçant : rien d’autre que les listes ne défile
    await p.evaluate(() => { for (const x of document.querySelectorAll('.messages, .messages > section')) x.scrollTop = 200; document.querySelector('.liste li:last-child button').scrollIntoView({ block: 'center' }); });
    assert.deepEqual(await positions(p), [0, 0, 0, 0, 0]);
  }, { preparer: beaucoup(n) });
}

cas('Ctrl + Entrée enchaîne les réponses, sans toucher au champ', async (p, s) => {
  const premier = await montre(p);
  assert.equal(await p.evaluate(() => document.activeElement === document.body), true);
  await p.keyboard.press('Control+Enter'); // au démarrage, rien n’est choisi
  await calme(p);
  assert.ok(s.aEnvoyer().some((x) => x.pseudo === premier));
  const deuxieme = await montre(p);
  assert.notEqual(deuxieme, premier);
  await degel(p);
  await p.keyboard.press('ArrowRight'); // les flèches marchent encore
  assert.equal(await p.locator(c(`version-${deuxieme}-B`)).getAttribute('aria-checked'), 'true');
  await p.keyboard.press('Control+Enter');
  await calme(p);
  assert.ok(s.aEnvoyer().some((x) => x.pseudo === deuxieme));
  // Dans le champ : le curseur passe dans celui du suivant
  await ouvrir(p, 'aube.lente');
  await p.fill(c('texte-aube.lente'), 'tu poses quand ?');
  await p.keyboard.press('Control+Enter');
  await calme(p);
  assert.equal(await actif(p), `texte-${await montre(p)}`);
  // Trié à la souris : la discussion prend la main
  const ici = await montre(p);
  await degel(p);
  await p.locator(c(`conv-${ici}-trier`)).or(p.locator('.remarque').getByText('Garder', { exact: true })).click();
  await calme(p);
  assert.equal(await actif(p), 'rouleau');
}, { preparer: (s) => s.enregistrer({ propositions: [{ pseudo: 'vallon98', preferee: 'A', raison: 'neuve', versions: Object.fromEntries(['A', 'B', 'C'].map((v) => [v, { vise: 'répondre', texte: `elle est libre, ${v.toLowerCase()}` }])) }] }) });

cas('Ctrl + Entrée gardé enfoncé, ou tapé ailleurs, ne valide rien d’autre', async (p, s) => {
  const avant = s.aEnvoyer().length;
  await p.locator('.rouleau').focus();
  await p.keyboard.down('Control');
  await p.keyboard.down('Enter');
  for (let i = 0; i < 6; i += 1) { await p.keyboard.down('Enter'); await p.waitForTimeout(80); }
  await p.keyboard.up('Enter');
  await p.keyboard.up('Control');
  await calme(p);
  assert.equal(s.aEnvoyer().length, avant + 1, 'un seul message validé');
  await p.focus(c('recherche'));
  await p.keyboard.press('Control+Enter');
  await calme(p);
  assert.equal(s.aEnvoyer().length, avant + 1);
});

cas('valider fait avancer : compteur, plus d’anneau ni de point, et la ligne passe après celles à décider', async (p, s) => {
  const compte = async () => Number(await p.locator('.onglets .compte').innerText());
  const avant = await compte();
  assert.equal(avant, s.jour().lignes.filter((l) => l.a_trier && l.proposition?.statut !== 'validee').length);
  await ouvrir(p, 'nuit.verte');
  assert.equal(await p.locator(`${c('artiste-nuit.verte')} :is(.anneau-pret, .point-bleu)`).count(), 2);
  await p.click(c('valider-nuit.verte'));
  await calme(p);
  assert.equal(await compte(), avant - 1);
  assert.equal(await p.locator(`${c('artiste-nuit.verte')} :is(.anneau-pret, .point-bleu)`).count(), 0);
  assert.match(await p.locator(c('artiste-nuit.verte')).innerText(), /Prêt à envoyer/);
  const classes = await p.locator('.artiste:not(.prets)').evaluateAll((l) => l.map((e) => (e.classList.contains('a-trier') ? 0 : e.classList.contains('est-pret') ? 1 : 2)));
  assert.deepEqual(classes, classes.toSorted());
  await p.keyboard.press('2');
  await calme(p);
  assert.equal(await p.locator('.rail-compte').innerText(), String(avant - 1), 'le même compte sur le rail');
});

cas('un seul « copier l’ordre » par effet, et il dit ce qu’il copie', async (p, s) => {
  await p.evaluate(() => { const vraie = window.api; window.copies = []; window.api = new Proxy({}, { get: (_, nom) => (nom === 'copier' ? async (x) => { window.copies.push(x); } : vraie[nom]) }); });
  await ouvrir(p, 'kobalt.77');
  await p.getByRole('button', { name: 'Copier l’ordre d’envoi', exact: true }).click();
  await p.click(c('plus-pret-kobalt.77'));
  assert.equal(await p.locator('.menu').getByText(/Copier l’ordre/).count(), 0);
  await p.keyboard.press('Escape');
  assert.match(await p.locator(c('prets')).innerText(), /1\smessage prêt\s+Copier l’ordre d’envoi/);
  s.valider({ pseudo: 'nuit.verte', version: 'B' });
  await p.locator(c('prets'), { hasText: 'Copier l’ordre pour tous' }).click();
  assert.deepEqual(await p.evaluate(() => window.copies), ['envoie le message à @kobalt.77', 'envoie les messages validés']);
});

cas('une prod change d’artiste, et sans artiste la question est claire', async (p, s) => {
  await p.keyboard.press('3');
  const { id } = s.prods().lignes.find((x) => x.nom === 'velours');
  await p.click(c(`prod-${id}`));
  const champ = (nom) => boiteDe(p).getByLabel(nom, { exact: true });
  assert.equal(await champ('Artiste').inputValue(), 'craie.noire');
  await champ('Artiste').fill('aube.lente');
  await boiteDe(p).getByRole('button', { name: 'OK' }).click();
  await calme(p);
  const x = s.prods().lignes.find((l) => l.id === id);
  assert.deepEqual([x.pseudo, x.nom, x.prix, x.payee_le], ['aube.lente', 'velours', 120, '2026-12-20']);
  await p.click(c('ajouter-prod'));
  await champ('Nom').fill('brouillard');
  await p.keyboard.press('Enter');
  await boiteDe(p).getByText('Pour quel artiste ?').waitFor();
  assert.equal(await champ('Artiste').evaluate((e) => e === document.activeElement), true);
  await p.keyboard.type('craie.noire');
  await p.keyboard.press('Enter');
  await calme(p);
  assert.equal(s.prods().lignes.find((l) => l.nom === 'brouillard').pseudo, 'craie.noire');
});

cas('une erreur part quand le champ est corrigé, au changement d’écran, et toute seule', async (p) => {
  await page4(p, 'page-regles');
  const prix = c('reg-prix_autorises');
  const ecrire = async (v) => { await p.fill(prix, v); await p.locator(prix).blur(); await calme(p); };
  await ecrire('abc');
  assert.equal(await p.locator('.toast-erreur').count(), 1);
  await ecrire('60, 120');
  assert.equal(await p.locator('.toast-erreur').count(), 0, 'corrigé');
  await ecrire('abc');
  await p.waitForTimeout(1100);
  await p.keyboard.press('2');
  await p.waitForSelector('.tache');
  assert.equal(await p.locator('.toast-erreur').count(), 0, 'resté derrière');
  // Le refus tombe pendant qu’on part : il se voit quand même
  await page4(p, 'page-regles');
  await p.fill(c('reg-delai_relance'), 'trois');
  await p.click(c('rail-prods'));
  await calme(p);
  assert.match(await p.locator('.toast-erreur').innerText(), /^Relance après/);
  await p.locator('.toast-erreur button').focus();
  await p.waitForTimeout(8300);
  assert.equal(await p.locator('.toast-erreur').count(), 0, 'le focus ne la retient pas');
});

cas('le titre de la fenêtre suit ce qui est ouvert', async (p) => {
  await p.click(c('artiste-vallon98'));
  await calme(p);
  assert.equal(await p.title(), '@vallon98 · 2KSNO');
  await p.click(c('artiste-pluie_acide'));
  await calme(p);
  assert.equal(await p.title(), '@pluie_acide · 2KSNO');
  await p.click(c('demandes'));
  await calme(p);
  assert.equal(await p.title(), 'Demandes · 2KSNO');
  await p.keyboard.press('3');
  await calme(p);
  assert.equal(await p.title(), 'Prods · 2KSNO');
});

cas('« Texte de Claude » apparaît dès la première lettre changée', async (p) => {
  await ouvrir(p, 'nuit.verte');
  const zone = p.locator(c('texte-nuit.verte'));
  const origine = p.locator(c('origine-nuit.verte'));
  assert.equal(await origine.count(), 0);
  await zone.press('End');
  await zone.pressSequentially(' ok');
  assert.equal(await origine.count(), 1);
  assert.match(await zone.inputValue(), /quand \? ok$/, 'la frappe n’est pas coupée');
  for (let i = 0; i < 3; i += 1) await zone.press('Backspace');
  assert.equal(await origine.count(), 0);
});

cas('deux textes de Sno ne se collent jamais : le dernier reste, l’autre se reprend', async (p, s) => {
  await ouvrir(p, 'nuit.verte');
  const zone = p.locator(c('texte-nuit.verte'));
  await choisir(p, 'plus-nuit.verte', 'Écrire moi-même');
  await zone.fill('mon texte libre');
  await p.click(c('version-nuit.verte-A'));
  await zone.fill('la version a, changée');
  s.refuser({ pseudo: 'nuit.verte' });
  await p.locator('.remarque', { hasText: 'Ton autre texte est gardé' }).waitFor();
  assert.equal(await zone.inputValue(), 'la version a, changée');
  await p.getByText('Le reprendre').click();
  assert.equal(await zone.inputValue(), 'mon texte libre');
  await p.getByText('Le reprendre').click();
  assert.equal(await zone.inputValue(), 'la version a, changée', 'aucun des deux n’est perdu');
  await zone.press('Control+Enter');
  await calme(p);
  assert.equal(s.aEnvoyer().find((x) => x.pseudo === 'nuit.verte').texte, 'la version a, changée');
  await annuler(p);
  assert.equal(await p.locator('.remarque', { hasText: 'Ton autre texte est gardé' }).count(), 1);
});

cas('liste repliée : les demandes ont une icône, les mêmes initiales deux lettres', async (p) => {
  await p.locator(c('poignee-liste')).dblclick({ position: { x: 6, y: 90 } });
  assert.ok(await p.locator('.demande-icone').isVisible());
  assert.equal(await p.locator('.demande-icone .badge').innerText(), '2');
  assert.equal(await p.locator(c('demandes')).getAttribute('aria-label'), 'Demandes, 2');
  const lettres = (x) => p.locator(`${c(`artiste-${x}`)} .rond`).innerText();
  assert.deepEqual([await lettres('nuit.verte'), await lettres('nuage'), await lettres('vallon98')], ['NV', 'NU', 'V']);
  await p.locator(c('poignee-liste')).dblclick({ position: { x: 6, y: 90 } });
  assert.equal(await lettres('nuit.verte'), 'N');
}, { preparer: (s) => { s.creerArtiste({ pseudo: 'nuage' }); s.ajouterMessage({ pseudo: 'nuage', auteur: 'lui', texte: 'yo', date: `${D} 12:00` }); } });

cas('la prise des panneaux : rien au repos, un trait et un chevron au survol ou au clavier', async (p) => {
  const vu = (x) => p.locator(c(`poignee-${x}`)).evaluate((e) => ({ trait: getComputedStyle(e, '::before').backgroundColor, apres: getComputedStyle(e, '::after').content, chevron: Number(getComputedStyle(e.querySelector('.chevron')).opacity) }));
  for (const x of ['rail', 'liste', 'fiche']) {
    await p.mouse.move(900, 400);
    await calme(p);
    const repos = await vu(x);
    assert.deepEqual([repos.apres, repos.chevron], ['none', 0], x);
    await p.locator(c(`poignee-${x}`)).hover();
    await calme(p);
    const survol = await vu(x);
    assert.equal(survol.chevron, 1, x);
    assert.notEqual(survol.trait, repos.trait, x);
  }
});

cas('console jamais lancée : ni coche ni « Tout va bien »', async (p) => {
  await p.keyboard.press('4');
  await p.locator(c('page-console'), { hasText: 'Pas encore testé' }).waitFor();
  assert.equal(await p.locator('.rail-alerte').count(), 0);
  await p.click(c('page-console'));
  await p.locator('.console h2', { hasText: 'Pas encore testé' }).waitFor();
  assert.equal(await p.getByText('Tests réussis', { exact: true }).count(), 0);
  await p.getByText('Lancer les tests', { exact: true }).click();
  await p.locator('.console h2', { hasText: 'Tout va bien' }).waitFor();
  await p.getByText('Relancer les tests', { exact: true }).waitFor();
}, { vierge: true });

cas('un thème de la 1.0 : « Jour » devient Clair, et c’est dit une seule fois', async (p) => {
  assert.equal(await p.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(255, 255, 255)');
  await p.locator('.toast', { hasText: 'l’image de fond n’existent plus' }).getByText('Voir').click();
  await p.getByText('Nouveau dans la 1.2').waitFor();
  await p.reload();
  await p.waitForSelector('.pret-a-voir .artiste');
  await calme(p);
  assert.equal(await p.locator('.toast').count(), 0);
}, { preparer: (s) => s.changerReglages({ theme: { nom: 'jour', fond: 'data:image/png;base64,AAAA' } }) });

cas('le technique est derrière « Avancé », et y reste ouvert', async (p) => {
  await page4(p, 'page-apparence');
  assert.equal(await p.locator('input[type=color]:visible').count(), 0);
  await p.getByText('Avancé').click();
  assert.equal(await p.locator('input[type=color]:visible').count(), 8);
  await p.locator(c('coul-accent')).evaluate((e) => { e.value = '#ff00ff'; e.dispatchEvent(new Event('change', { bubbles: true })); });
  await calme(p);
  assert.equal(await p.locator('input[type=color]:visible').count(), 8, 'changer une couleur ne referme pas');
  await p.click(c('page-claude'));
  await calme(p);
  assert.equal(await p.locator('.commande').isVisible(), false);
  await p.click(c('page-donnees'));
  await calme(p);
  assert.equal(await p.locator('.parametres button', { hasText: /^Ouvrir/ }).count(), 1);
});

cas('import : le détail se déplie, et rien d’inutile sur un dossier vide', async (p) => {
  await p.evaluate(() => { const vraie = window.api; window.api = new Proxy({}, { get: (_, nom) => (nom === 'analyserImport' && window.dossierVide ? async () => ({ artistes: [], messages: [], prods: [], taches: [], corrections: [], avertissements: [] }) : vraie[nom]) }); });
  await page4(p, 'page-donnees', 'import');
  await p.getByText('Choisir mon dossier').click();
  await p.getByText('Tout importer').waitFor();
  assert.equal(await p.locator('.import summary .icone').count(), 1);
  assert.equal(await p.locator('.import .bascule').count(), 1);
  assert.equal(await p.locator('.import .plein').count(), 1);
  await p.evaluate(() => { window.dossierVide = true; });
  await p.getByText('Choisir un autre dossier').click();
  await p.getByText('Je n’ai rien trouvé à reprendre ici').waitFor();
  assert.equal(await p.locator('.import .bascule').count(), 0);
});

cas('la ligne qu’on remplit s’éclaire en entier', async (p) => {
  await p.keyboard.press('2');
  await p.click(c('ajouter-tache'));
  const fond = (sel) => boiteDe(p).locator(sel).evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).boxShadow]);
  assert.deepEqual(await fond('[data-champ=titre]'), ['rgb(60, 60, 60)', 'none']);
  assert.deepEqual(await fond('[data-champ=detail]'), ['rgba(0, 0, 0, 0)', 'none']);
});

cas('« À relier » devient « Relié » dès le premier appel de Claude', async (p, s) => {
  await p.evaluate(() => { const vraie = window.api; window.api = new Proxy({}, { get: (_, nom) => (nom === 'infosClaude' ? async () => ({ pont: true, dernier_appel: window.relie ? '2026-12-21 14:06' : null }) : vraie[nom]) }); window.dispatchEvent(new Event('focus')); });
  await p.locator('.rail-alerte').waitFor();
  await p.keyboard.press('4');
  await p.locator(c('page-claude'), { hasText: 'À relier' }).waitFor();
  await p.evaluate(() => { window.relie = true; });
  s.ajouterMessage({ pseudo: 'vallon98', auteur: 'lui', texte: 'et là ?', date: `${D} 14:00` });
  await p.locator(c('page-claude'), { hasText: /Relié/ }).waitFor();
  assert.equal(await p.locator('.rail-alerte').count(), 0);
});

// ---------- 1.2 : Claude répond dans l'application ----------

const espionnerCopies = (p) => p.evaluate(() => { const vraie = window.api; window.copies = []; window.api = new Proxy({}, { get: (_, nom) => (nom === 'copier' ? async (x) => { window.copies.push(x); } : vraie[nom]) }); });

cas('sans clé : l’ordre à copier, comme avant', async (p) => {
  await espionnerCopies(p);
  await ouvrir(p, 'vallon98');
  const puce = p.locator(c('proposer-vallon98'));
  assert.equal((await puce.innerText()).trim(), 'Demander à Claude');
  await puce.click();
  await p.locator('.toast').waitFor();
  assert.deepEqual(await p.evaluate(() => window.copies), ['prépare les réponses pour @vallon98']);
  await p.click(c('menu-liste'));
  assert.equal(await p.locator('.menu').getByText('Préparer toutes les réponses').count(), 0);
});

cas('avec une clé : la réponse s’écrit sous les yeux, puis se valide', async (p, s) => {
  await ouvrir(p, 'vallon98');
  const zone = p.locator(c('texte-vallon98'));
  await p.click(c('proposer-vallon98'));
  await p.waitForFunction((x) => document.querySelector(x).value.length > 5, c('texte-vallon98'));
  const debut = await zone.inputValue();
  assert.equal(await zone.evaluate((e) => e.readOnly), true);
  assert.equal(await p.locator(c('valider-vallon98')).isVisible(), false, 'une moitié de réponse ne se valide pas');
  assert.ok(await p.locator(c('arreter-vallon98')).isVisible());
  assert.match(await p.locator(c('artiste-vallon98')).innerText(), /Claude écrit/);
  await p.waitForFunction(([x, n]) => document.querySelector(x).value.length > n, [c('texte-vallon98'), debut.length]);
  await p.locator(c('valider-vallon98')).waitFor();
  await calme(p);
  const { versions } = s.artiste({ pseudo: 'vallon98' }).proposition;
  assert.equal(await zone.inputValue(), versions.A.texte);
  assert.equal(await zone.evaluate((e) => e.readOnly), false);
  assert.equal(await p.locator(`${c('artiste-vallon98')} .anneau-pret`).count(), 1);
  // Refaire, avec un mot de plus
  await choisir(p, 'plus-vallon98', 'Refaire les réponses');
  await p.locator('.menu').getByText('Plus court', { exact: true }).click();
  await p.locator('.remarque', { hasText: 'plus court' }).waitFor();
  await p.click(c('valider-vallon98'));
  await calme(p);
  assert.equal(s.aEnvoyer().find((x) => x.pseudo === 'vallon98').texte, versions.A.texte);
}, { claude: { cle: true, pas: 15 } });

cas('Sno écrit pendant que Claude écrit : son texte gagne, rien ne se perd', async (p, s) => {
  await ouvrir(p, 'vallon98');
  const zone = p.locator(c('texte-vallon98'));
  await p.click(c('proposer-vallon98'));
  await p.waitForFunction((x) => document.querySelector(x).value.length > 3, c('texte-vallon98'));
  await zone.focus();
  await p.keyboard.type('attends je réponds');
  assert.equal(await zone.inputValue(), 'attends je réponds');
  for (let i = 0; i < 40 && s.artiste({ pseudo: 'vallon98' }).proposition?.statut !== 'proposee'; i += 1) await calme(p);
  await calme(p);
  assert.equal(await zone.inputValue(), 'attends je réponds');
  assert.equal(await zone.evaluate((e) => e === document.activeElement), true);
  await p.click(c('version-vallon98-A'));
  assert.equal(await zone.inputValue(), s.artiste({ pseudo: 'vallon98' }).proposition.versions.A.texte);
  await p.click(c('version-vallon98-libre'));
  assert.equal(await zone.inputValue(), 'attends je réponds');
}, { claude: { cle: true, pas: 20 } });

cas('« Arrêter » arrête, et le champ est rendu', async (p, s) => {
  await ouvrir(p, 'vallon98');
  await p.click(c('proposer-vallon98'));
  await p.locator(c('arreter-vallon98')).click();
  await p.locator(c('proposer-vallon98')).waitFor({ timeout: 400 }); // tout de suite, sans « Claude écrit… » qui traîne
  assert.equal(await p.locator('#volet-conversation .remarque-claude').count(), 0);
  assert.equal(await p.locator(c('texte-vallon98')).inputValue(), '');
  assert.notEqual(s.artiste({ pseudo: 'vallon98' }).proposition?.statut, 'proposee');
}, { claude: { cle: true, pas: 5, figer: 4 } });

cas('une erreur de Claude est claire, et se réessaie', async (p) => {
  await ouvrir(p, 'vallon98');
  await p.click(c('proposer-vallon98'));
  const faute = p.locator('.remarque-faute');
  await faute.waitFor();
  assert.match(await faute.innerText(), /Pas d’internet/);
  assert.equal(await p.locator('.toast-erreur').count(), 0, 'dite une seule fois');
  await faute.getByText('Réessayer').click();
  await p.locator(c('arreter-vallon98')).waitFor();
  await faute.waitFor();
  await faute.getByText('Réglages').click();
  await p.locator('h1', { hasText: 'Claude' }).waitFor();
}, { claude: { cle: true, pas: 4, panne: { type: 'reseau', texte: 'Pas d’internet. Réessaie quand il est revenu.' } } });

cas('une clé refusée ou un plafond atteint : dit dans la discussion, avec « Réglages »', async (p) => {
  await ouvrir(p, 'vallon98');
  await p.click(c('proposer-vallon98'));
  const faute = p.locator('.remarque-faute');
  await faute.waitFor();
  assert.match(await faute.innerText(), /plafond du mois/);
  assert.equal(await faute.getByText('Réessayer').count(), 0, 'réessayer ne servirait à rien');
  assert.equal(await p.locator('.toast').count(), 0, 'dite une seule fois');
  // Elle vaut pour tous ceux qui attendent une réponse, pas pour ceux qui en ont
  await ouvrir(p, 'aube.lente');
  assert.equal(await faute.count(), 1);
  await ouvrir(p, 'nuit.verte');
  assert.equal(await faute.count(), 0);
  await ouvrir(p, 'vallon98');
  await faute.getByText('Réglages').click();
  await p.locator(c('claude-plafond')).waitFor();
}, { claude: { cle: true, pas: 4, panne: { type: 'plafond', texte: 'Le plafond du mois est atteint.', pourTous: true } } });

cas('la clé vient d’être posée : un bouton prépare les réponses qui manquent', async (p, s) => {
  const sans = () => s.jour().lignes.filter((l) => l.a_trier && l.proposition?.statut !== 'proposee').length;
  const avant = sans();
  assert.equal(await p.locator(c('preparer')).count(), 0, 'sans clé, rien de plus dans la liste');
  await page4(p, 'page-claude');
  await p.fill(c('cle-claude'), 'sk-invente-pour-le-test-9Zx4');
  await p.click(c('poser-cle'));
  const mot = p.locator('.toast', { hasText: 'Clé enregistrée.' });
  await mot.waitFor();
  assert.match(await mot.innerText(), /Préparer \d\sréponses/);
  await p.keyboard.press('Escape');
  await p.keyboard.press('1');
  assert.match(await p.locator(c('preparer')).innerText(), /^Préparer \d réponses$/); // le message parti, le bouton reste en haut de la liste
  await p.click(c('preparer'));
  for (let i = 0; i < 40 && sans() === avant; i += 1) await calme(p);
  assert.ok(sans() < avant);
}, { claude: { pas: 5 } });

cas('« Préparer toutes les réponses »', async (p, s) => {
  const sans = () => s.jour().lignes.filter((l) => l.a_trier && !l.proposition).length;
  const avant = sans();
  await choisir(p, 'menu-liste', 'Préparer toutes les réponses');
  await p.locator('.artiste .mot-claude').first().waitFor();
  for (let i = 0; i < 40 && sans() === avant; i += 1) await calme(p);
  assert.ok(sans() < avant);
}, { claude: { cle: true, pas: 5 } });

cas('la clé : posée une fois, jamais montrée en entier ; modèle, automatique, plafond', async (p, s, serveur) => {
  await page4(p, 'page-claude');
  const CLE = 'sk-invente-pour-le-test-9Zx4';
  await p.fill(c('cle-claude'), 'nimporte');
  await p.click(c('poser-cle'));
  await p.locator('.toast-erreur', { hasText: 'pas acceptée' }).waitFor();
  await p.fill(c('cle-claude'), CLE);
  await p.press(c('cle-claude'), 'Enter');
  await p.locator(c('retirer-cle'), { hasText: '…9Zx4' }).waitFor();
  const partout = await p.evaluate(() => document.documentElement.outerHTML + JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  assert.ok(!partout.includes(CLE));
  assert.equal(await p.locator(c('cle-claude')).count(), 0);
  assert.equal(await p.locator(c('claude-auto')).getAttribute('aria-checked') ?? await p.locator(c('claude-auto')).evaluate((e) => String(e.checked)), 'true', 'l’automatique est allumé, et ça se voit');
  await p.click(c('claude-modele-sonnet'));
  await p.click(c('claude-auto'));
  await calme(p);
  assert.deepEqual([serveur.claude.etat().modele, serveur.claude.etat().auto], ['sonnet', false]);
  const plafond = p.locator(c('claude-plafond'));
  await plafond.fill('35,5');
  await plafond.press('Enter');
  await calme(p);
  assert.equal(serveur.claude.etat().plafond, 35.5);
  await plafond.fill('beaucoup');
  await plafond.press('Enter');
  await p.locator('.toast-erreur', { hasText: 'Plafond du mois' }).waitFor();
  assert.equal(serveur.claude.etat().plafond, 35.5);
  await plafond.press('Escape');
  await p.click(c('retirer-cle'));
  await boiteDe(p).getByRole('button', { name: 'Retirer' }).click();
  await p.locator(c('cle-claude')).waitFor();
  assert.equal(serveur.claude.etat().cle, null);
});

// ---------- 1.2 : mises à jour ----------

const espionnerMaj = (p) => p.evaluate(() => { const vraie = window.api; window.installe = 0; const maj = { ...vraie.maj, installer: async () => { window.installe += 1; } }; window.api = new Proxy({}, { get: (_, nom) => (nom === 'maj' ? maj : vraie[nom]) }); });

cas('mise à jour prête : une ligne dans le rail, et rien sans l’accord de Sno', async (p) => {
  await espionnerMaj(p);
  const ligne = p.locator(c('rail-maj'));
  assert.match(await ligne.getAttribute('aria-label'), /redémarrer/);
  await ligne.click();
  await boiteDe(p).getByRole('button', { name: 'Plus tard' }).click();
  await calme(p);
  assert.equal(await p.evaluate(() => window.installe), 0);
  // Un texte commencé : c'est dit avant
  await ouvrir(p, 'aube.lente');
  await p.fill(c('texte-aube.lente'), 'pas fini');
  await ligne.click();
  await boiteDe(p).getByText('@aube.lente').waitFor();
  await boiteDe(p).getByRole('button', { name: 'Plus tard' }).click();
  await calme(p); // la boîte rend le curseur juste après s'être fermée : une touche plus rapide irait ailleurs
  assert.equal(await p.evaluate(() => window.installe), 0);
  // Mis de côté avec Échap : il compte toujours
  await p.press(c('texte-aube.lente'), 'Escape');
  await ligne.click();
  await boiteDe(p).getByText('@aube.lente').waitFor();
  await boiteDe(p).getByRole('button', { name: 'Plus tard' }).click();
  await p.click(c('repris-aube.lente'));
  await p.fill(c('texte-aube.lente'), '');
  await p.press(c('texte-aube.lente'), 'Escape');
  await page4(p, 'page-apropos');
  await p.getByText('La 1.2.1 est prête').waitFor();
  await p.click(c('maj-installer'));
  await boiteDe(p).getByRole('button', { name: 'Redémarrer' }).click();
  await calme(p);
  assert.equal(await p.evaluate(() => window.installe), 1);
}, { maj: { phase: 'prete' } });

cas('mises à jour : chercher, puis la ligne apparaît toute seule', async (p) => {
  assert.equal(await p.locator(c('rail-maj')).count(), 0);
  await page4(p, 'page-apropos');
  await p.getByText('À jour', { exact: true }).waitFor();
  await p.click(c('maj-chercher'));
  await p.locator(c('rail-maj')).waitFor();
});
cas('mises à jour pas encore branchées : c’est dit, sans bouton', async (p) => {
  await page4(p, 'page-apropos');
  await p.getByText('Pas encore branchées').waitFor();
  assert.equal(await p.locator(c('maj-chercher')).count(), 0);
}, { maj: { phase: 'debranchee' } });
cas('mise à jour ratée : une phrase, pas d’alarme', async (p) => {
  assert.equal(await p.locator('.rail-alerte').count(), 0);
  await page4(p, 'page-apropos');
  await p.getByText('Pas d’internet.').waitFor();
  assert.ok(await p.locator(c('maj-chercher')).isVisible());
}, { maj: { phase: 'erreur' } });
cas('après une mise à jour : « Mis à jour en… », une seule fois', async (p) => {
  await p.locator('.toast', { hasText: 'Mis à jour en 1.2.0' }).getByText('Voir').click();
  await p.locator('.notes').waitFor();
  await p.reload();
  await p.waitForSelector('.pret-a-voir .artiste');
  await calme(p);
  assert.equal(await p.locator('.toast').count(), 0);
}, { maj: { faite: true } });

// ---------- 1.2 : les règles de Sno ----------

cas('règles manquantes : un point rouge, la phrase, et le fichier à reprendre', async (p) => {
  await p.evaluate(() => {
    const vraie = window.api;
    const manque = { etat: 'manquantes', prises_le: null, message: 'Tes règles manquent : choisis le fichier.' };
    window.api = new Proxy({}, { get: (_, nom) => (nom === 'appel' ? async (n, a) => (n === 'etatRegles' && !window.reprises ? manque : vraie.appel(n, a)) : nom === 'reprendreRegles' ? async () => { window.reprises = true; return { etat: 'ok', prises_le: '2026-12-21 14:32', message: null }; } : vraie[nom]) });
    window.dispatchEvent(new Event('focus'));
  });
  await p.locator('.rail-alerte').waitFor();
  await page4(p, 'page-regles');
  await p.getByText('Tes règles manquent : choisis le fichier.').waitFor();
  await p.click(c('reprendre-regles'));
  await p.locator('.toast', { hasText: 'reprises' }).waitFor();
});

// ---------- 1.2 : les retouches ----------

cas('fenêtre de 900 px : la liste ne garde que les photos, et se rouvre à la demande', async (p) => {
  await ouvrir(p, 'nuit.verte');
  assert.ok(await largeur(p, '#volet-liste') <= 110);
  assert.ok(await largeur(p, '#volet-conversation') >= 700);
  await p.keyboard.press('Control+k');
  await calme(p);
  assert.ok(await largeur(p, '#volet-liste') >= 280);
  // Provisoire : en grand, le réglage de Sno est celui d'avant
  await p.setViewportSize({ width: 1440, height: 900 });
  await calme(p);
  assert.equal(await largeur(p, '#volet-liste'), 397);
  await p.setViewportSize({ width: 900, height: 700 });
  await calme(p);
  assert.ok(await largeur(p, '#volet-liste') <= 110);
}, { taille: [900, 700] });

cas('détails ouverts dans une petite fenêtre : les choix passent à la ligne, aucun n’est coupé', async (p) => {
  await fiche(p, 'nuit.verte');
  const coupes = await p.locator('.suggestions .segment span').evaluateAll((l) => l.filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.innerText));
  assert.deepEqual(coupes, []);
  assert.deepEqual(await p.locator('.suggestions .segment').allInnerTexts().then((l) => l.map((t) => t.replace(/\s+/gu, ' '))), ['A Donner le prix', 'B Parler de l’ep', 'C Préparer la suite']);
  assert.deepEqual(await deborde(p), []);
}, { taille: [1100, 700] });

cas('au-dessus du champ : tout part du même bord, en gris, et les crochets ne sont dits qu’une fois', async (p) => {
  await ouvrir(p, 'nuit.verte');
  const gauche = (x) => p.locator(x).first().evaluate((e) => Math.round(e.getBoundingClientRect().left));
  assert.deepEqual([await gauche('.remarque > span'), await gauche('.suggestions .segment')], Array(2).fill(await gauche('.champ-cadre')));
  assert.equal(await p.locator('.remarque').count(), 1, 'une seule ligne');
  assert.equal(await p.locator('.remarque-forte').count(), 0);
  await p.fill(c('texte-nuit.verte'), 'je te fais ça pour [prix]');
  await p.waitForTimeout(600);
  assert.equal(await p.locator(c('valider-nuit.verte')).innerText(), 'Remplir');
  assert.equal(await p.locator('.relecture li', { hasText: 'crochets' }).count(), 0);
});

cas('la même raison dans la liste et dans l’en-tête', async (p) => {
  await ouvrir(p, 'mira.solene');
  assert.match(await p.locator('.conv-nom').innerText(), /On abandonne \?/);
  assert.match(await p.locator(c('artiste-mira.solene')).innerText(), /On abandonne \?/);
});

cas('un seul petit message à la fois ; l’erreur s’en va dès que ça marche', async (p) => {
  await fiche(p, 'sirop_de_minuit');
  await p.evaluate(async () => { const { toast } = await import('./js/ui.js'); toast('un'); toast('raté', { erreur: true }); toast('deux'); });
  await p.waitForTimeout(500);
  assert.deepEqual(await p.locator('.toast .toast-texte').allInnerTexts(), ['deux']);
  await p.evaluate(async () => { const { toast, agir } = await import('./js/ui.js'); toast('raté', { erreur: true }); await agir(async () => true); });
  await p.waitForTimeout(500);
  assert.equal(await p.locator('.toast').count(), 0);
});

cas('dans Paramètres, les petits messages restent sur la page, pas sur la liste', async (p) => {
  await page4(p, 'page-claude');
  await p.fill(c('cle-claude'), 'nimporte');
  await p.click(c('poser-cle'));
  const [mot, page] = await Promise.all(['.toast', '.param-page'].map((x) => p.locator(x).first().boundingBox()));
  assert.ok(mot.x >= page.x - 1, `${mot.x} < ${page.x}`);
});

cas('les titres des écrans ont la même taille, et leur haut est aligné', async (p) => {
  const lus = [];
  for (const [touche, ou] of [['1', '.compte-nom h1'], ['2', '.page-tete h1'], ['3', '.page-tete h1'], ['4', '.param-liste > :is(h1, h2)']]) {
    await p.keyboard.press(touche);
    await calme(p);
    lus.push(await p.locator(ou).first().evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return { taille: Math.round(parseFloat(getComputedStyle(e).fontSize)), x: Math.round(b.left), milieu: b.top + b.height / 2 }; }));
  }
  assert.deepEqual([...new Set(lus.map((x) => x.taille))], [20]);
  assert.equal(lus[0].x, lus[3].x, 'Messages et Paramètres : même marge');
  const milieux = lus.map((x) => x.milieu);
  assert.ok(Math.max(...milieux.slice(1)) - Math.min(...milieux.slice(1)) <= 2, milieux.join(' '));
});

cas('nouvelle tâche : les quatre dates tiennent sur une ligne', async (p) => {
  await p.keyboard.press('2');
  await p.locator('.page-tete button').first().click();
  const hauts = await boiteDe(p).locator('.champ-choix .segment').evaluateAll((l) => l.map((e) => Math.round(e.getBoundingClientRect().top)));
  assert.equal(hauts.length, 4);
  assert.equal(new Set(hauts).size, 1);
});

test('la barre de défilement : fine, au survol, sans rien décaler', { skip: navigateur ? false : 'playwright absent', timeout: 30000 }, async () => {
  // Playwright cache les barres de Windows par défaut : ici on les veut, comme dans l'application.
  const vrai = await trouverPlaywright().chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  const serveur = await servir({ service: serviceDemo() });
  try {
    const p = await vrai.newPage({ viewport: { width: 1440, height: 700 } });
    await p.goto(serveur.url);
    await p.waitForSelector('.pret-a-voir .artiste');
    await calme(p);
    const place = await p.evaluate(() => ['.liste-rouleau', '.rouleau'].map((x) => { const e = document.querySelector(x); return e.offsetWidth - e.clientWidth; }));
    assert.deepEqual(place, [0, 0]);
    await p.mouse.move(700, 5);
    assert.equal(await p.locator('.barre').count(), 0, 'rien au repos');
    await p.locator('.liste .artiste').nth(2).hover();
    const barre = await p.locator('.barre').boundingBox();
    const liste = await p.locator('.liste-rouleau').boundingBox();
    assert.ok(barre.x + barre.width <= liste.x + liste.width + 1 && barre.x > liste.x + liste.width - 20);
    // Elle se tire à la souris
    await p.mouse.move(barre.x + 6, barre.y + 20);
    await p.mouse.down();
    await p.mouse.move(barre.x + 6, barre.y + 60, { steps: 4 });
    await p.mouse.up();
    assert.ok(await p.locator('.liste-rouleau').evaluate((e) => e.scrollTop) > 20);
  } finally {
    await vrai.close();
    serveur.fermer();
  }
});
