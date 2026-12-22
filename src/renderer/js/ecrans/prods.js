// Les prods : un chiffre, une liste.
import { h, accorder, garderFocus } from '../dom.js';
import { lire } from '../api.js';
import { boutonIcone, boutonMenu } from '../ui.js';
import { dateCourte, euros, teinte } from '../format.js';
import { icone } from '../icones.js';
import { boiteProd, etatProd } from '../prods-commun.js';

const FILTRES = [['toutes', 'Toutes', () => true], ['encaisser', 'À encaisser', (p) => p.validee && !p.payee], ['payees', 'Payées', (p) => p.payee], ['attente', 'Pas encore prises', (p) => !p.validee && !p.payee]];
let filtre = 'toutes'; // gardé d'une visite à l'autre

export function monter(racine, { aller }) {
  const mois = h('div');
  const sousTitre = h('div');
  const liste = h('ul', { class: 'liste-simple' });
  racine.append(h('div', { class: 'page' },
    h('header', { class: 'page-tete' }, h('h1', {}, 'Prods'),
      boutonMenu('Montrer', () => FILTRES.map(([id, nom]) => ({ texte: nom, coche: id === filtre, action: () => { filtre = id; dessiner(); } })), { cle: 'menu-prods' }),
      boutonIcone('plus', 'Ajouter une prod', () => boiteProd(), { cle: 'ajouter-prod' })),
    mois, sousTitre, liste));
  let d = null;
  const voirArtiste = (pseudo) => aller('messages', { pseudo });

  const dessiner = () => garderFocus(() => {
    if (!d) return;
    const [, nom, garde] = FILTRES.find(([id]) => id === filtre);
    accorder(mois, [[d.mois, d.total_annee, d.a_encaisser]], { cle: () => 'm', creer: () => chiffre(d) });
    accorder(sousTitre, filtre === 'toutes' ? [] : [nom], { cle: (x) => x, creer: () => h('p', { class: 'filtre-actif' }, nom, boutonIcone('fermer', 'Tout montrer', () => { filtre = 'toutes'; dessiner(); }, { taille: 16 })) });
    const lignes = d.lignes.filter(garde);
    accorder(liste, lignes.length ? lignes : [{ id: 'rien' }], { cle: (p) => p.id, creer: (p) => (p.id === 'rien' ? h('li', { class: 'rien' }, d.lignes.length ? 'Rien ici.' : 'Aucune prod notée.') : h('li', {}, h('button', { type: 'button', class: 'prod', data: { cle: `prod-${p.id}` }, onclick: () => boiteProd(p, { voirArtiste }) }, h('span', { class: 'vignette', 'aria-hidden': 'true', vars: { '--teinte': teinte(p.nom) } }, icone('prods')),
      h('span', { class: 'ligne-texte' }, h('span', { class: 'ligne-nom' }, p.nom), h('span', { class: 'ligne-detail' }, [p.pseudo, dateCourte(p.date, d.jour)].filter(Boolean).join(' · '))),
      h('span', { class: 'prod-droite' }, h('b', {}, p.prix === null ? '' : euros(p.prix)), etatProd(p))))) });
  });

  return { async rafraichir() { const [p, j] = await Promise.all([lire('prods'), lire('todo')]); d = { ...p, jour: j.date }; dessiner(); }, titre: () => 'Prods' };
}

function chiffre({ mois, total_annee: annee, a_encaisser: attendu }) {
  const part = mois.objectif ? Math.min(100, (mois.encaisse / mois.objectif) * 100) : 0;
  return h('div', { class: 'mois' },
    h('p', { class: 'mois-chiffre' }, euros(mois.encaisse), h('span', {}, mois.objectif ? ` sur ${euros(mois.objectif)} ce mois-ci` : ' ce mois-ci')),
    h('div', { class: 'mois-barre', role: 'img', 'aria-label': `${Math.round(part)} % de l’objectif`, vars: { '--part': `${part}%` } }),
    h('p', { class: 'second' }, [attendu > 0 && `${euros(attendu)} à encaisser`, `${euros(annee)} cette année`].filter(Boolean).join(' · ')));
}
