// Reprise de l'ancien dossier 2KSNO : choisir, regarder, confirmer. Sert à l'accueil et à Paramètres.
import { h } from './dom.js';
import { phrase, systeme, toutRafraichir } from './api.js';
import { icone } from './icones.js';
import { bouton } from './ui.js';
import { signaler } from './surveillance.js';
import { majuscule, nombre, pluriel, quandPrecis } from './format.js';

const compter = (x) => (Array.isArray(x) ? x.length : Number(x) || 0);

export function importer({ fini, aujourdhui }) {
  const zone = h('div', { class: 'import' });
  const montrer = (...e) => zone.replaceChildren(...e.flat().filter(Boolean));

  function depart(faute) {
    montrer(faute && h('p', { class: 'faute', role: 'alert' }, faute),
      h('p', { class: 'second' }, 'Rien n’est modifié dedans. Ferme d’abord les fichiers Excel.'),
      bouton('Choisir mon dossier', choisir, { genre: 'plein' }));
  }

  async function choisir() {
    let dossier;
    try {
      dossier = await systeme('choisirDossier', { titre: 'Choisis ton dossier 2KSNO' });
      if (!dossier) return;
      montrer(h('p', { class: 'patience', role: 'status' }, 'Je lis le dossier…'));
      apercu(dossier, await systeme('analyserImport', { dossier }));
    } catch (e) { signaler(e); depart(phrase(e)); }
  }

  function apercu(dossier, r) {
    const quoi = [['artiste', compter(r.artistes)], ['message', compter(r.messages)], ['prod', compter(r.prods)], ['tâche', compter(r.taches)], ['correction', compter(r.corrections)]];
    const vide = quoi.every(([, n]) => !n);
    const coche = h('input', { type: 'checkbox', class: 'bascule', role: 'switch' });
    const noms = Array.isArray(r.artistes) ? r.artistes.map((a) => `@${a.pseudo}`) : [];
    montrer(
      h('p', { class: 'chemin' }, dossier),
      vide ? h('p', { class: 'faute' }, 'Je n’ai rien trouvé à reprendre ici. C’est bien le dossier qui contient MEMOIRE.xlsx et clients ?')
        : h('dl', { class: 'groupe-corps' }, quoi.filter(([, n]) => n).map(([mot, n]) => h('div', { class: 'ligne' }, h('dt', { class: 'ligne-texte' }, majuscule(n > 1 ? `${mot}s` : mot)), h('dd', { class: 'ligne-valeur' }, nombre(n))))),
      noms.length > 0 && h('p', { class: 'second import-noms' }, noms.slice(0, 12).join(', '), noms.length > 12 && ` et ${noms.length - 12} autres`),
      r.derniere_connexion && h('p', { class: 'second' }, `Dernier relevé Instagram : ${quandPrecis(r.derniere_connexion, aujourdhui())}`),
      avertissements(r.avertissements),
      !vide && h('div', { class: 'groupe-corps' }, h('label', { class: 'ligne' }, h('span', { class: 'ligne-texte' }, 'Ajouter aussi les tâches datées du document'), coche)),
      h('div', { class: 'boutons' }, !vide && bouton('Tout importer', async () => {
        try {
          const b = await systeme('confirmerImport', { dossier, tachesDocument: coche.checked });
          montrer(h('p', { class: 'reussi' }, h('b', {}, 'C’est importé. '), b.texte), avertissements(b.avertissements));
          fini?.(b);
          toutRafraichir();
        } catch (e) { signaler(e); montrer(h('p', { class: 'faute', role: 'alert' }, phrase(e)), bouton('Recommencer', () => depart())); }
      }, { genre: 'plein' }), bouton('Choisir un autre dossier', choisir, { genre: vide ? 'plein' : 'texte' })));
  }
  depart();
  return zone;
}

function avertissements(liste) {
  if (!liste?.length) return null;
  return h('details', { class: 'repli', open: liste.length <= 4 }, h('summary', {}, `${pluriel(liste.length, 'point')} à vérifier`, icone('bas', 16)), h('ul', {}, liste.map((t) => h('li', {}, t))));
}
