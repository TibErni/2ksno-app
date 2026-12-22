// La feuille d'une prod, pour l'écran Prods et la fiche d'un artiste.
import { h } from './dom.js';
import { appel, lire } from './api.js';
import { agir, formulaire, groupe, ligne, ouvrirLien, toast } from './ui.js';

const cleNom = (p) => `${String(p.pseudo ?? '').replace(/^@/, '')} ${p.nom ?? ''}`.trim().toLowerCase();

export const etatProd = (p) => h('span', { class: p.payee ? 'prod-payee' : p.validee ? 'prod-attendue' : '' }, p.payee ? 'Payée' : p.validee ? 'À encaisser' : 'Pas encore prise');

/** Ajouter ou modifier. `prod` vide = nouvelle. `voirArtiste` : fonction facultative, ouvre sa conversation. */
export async function boiteProd(prod = {}, { pseudoFixe, voirArtiste } = {}) {
  const [liste, r, { lignes }, { date: jour }] = await Promise.all([pseudoFixe ? [] : lire('artistes', { filtre: 'tous' }), lire('reglages'), lire('prods'), lire('todo')]);
  const prix = [...r.prix_autorises].sort((a, b) => a - b);
  let prevenu = false; // le prix manquant n'est demandé qu'une fois
  return formulaire(prod.id ? 'Prod' : 'Nouvelle prod', [
    { nom: 'nom', libelle: 'Nom', valeur: prod.nom, premier: !prod.id && Boolean(pseudoFixe) },
    !pseudoFixe && { nom: 'pseudo', libelle: 'Artiste', valeur: prod.pseudo ?? '', liste: liste.map((a) => a.pseudo), exemple: '@pseudo' },
    { nom: 'prix', libelle: 'Prix en €', valeur: prod.prix, liste: prix.map(String), chiffres: true },
    { nom: 'validee', libelle: 'Prise par l’artiste', type: 'coche', valeur: prod.validee },
    { nom: 'payee', libelle: 'Payée', type: 'coche', valeur: prod.payee },
    { nom: 'payee_le', libelle: 'Payée le', type: 'date', valeur: prod.payee_le, cache: !prod.payee },
    { nom: 'type', libelle: 'Type', valeur: prod.type, liste: ['Non exclusive', 'Exclusive', 'Prod + mix', 'Mix seul'] },
    { nom: 'date', libelle: 'Date', type: 'date', valeur: prod.date },
    { nom: 'lien', libelle: 'Lien ou fichier', valeur: prod.lien },
  ], prod.id ? 'OK' : 'Ajouter', (v, avertir) => {
    if (!v.nom) return avertir('Quel est le nom de la prod ?', 'nom');
    if (!pseudoFixe && !v.pseudo) return avertir('Pour quel artiste ?', 'pseudo');
    if (v.payee && !v.prix && !prevenu) { prevenu = true; return avertir('Elle a été payée combien ? Sans prix, elle ne compte pas dans le mois.', 'prix'); }
    const { date, ...reste } = v;
    // Date de paiement effacée puis Entrée : la même que celle que la case aurait reprise.
    const payee_le = v.payee ? v.payee_le ?? (prod.payee_le ? jour : null) : null;
    delete reste.payee_le;
    const envoi = { ...(prod.id ? { id: prod.id } : {}), pseudo: pseudoFixe, ...reste, ...(date || prod.id ? { date } : {}) };
    // Une date de paiement suffit à dire qu'elle est payée. Sans date, le service met celle du jour.
    if (payee_le) Object.assign(envoi, { payee: true, validee: true, payee_le });
    return appel('enregistrerProd', envoi).then((x) => {
      if (!prod.id && lignes.some((p) => cleNom(p) === cleNom(envoi))) toast(`Une autre « ${envoi.nom} » était déjà notée : celle-ci est ajoutée en plus.`);
      return x;
    });
  }, {
    // Ce qui se voit est ce qui sera enregistré : la date et la case vont ensemble.
    surChange: (nom, { payee, payee_le, validee }, sortie) => {
      if (sortie) { // payée, donc avec une date ; celle qui manquait déjà reste vide
        if (nom === 'payee_le' && payee.checked && (prod.payee_le || !prod.payee)) payee_le.value ||= jour;
        return;
      }
      if (nom === 'payee') { payee_le.value = payee.checked ? payee_le.value || jour : ''; payee_le.closest('.champ').hidden = !payee.checked; }
      if (payee.checked && nom === 'payee') validee.checked = true;
    },
    lignes: (fermer) => groupe(null,
      /^https:\/\//.test(prod.lien ?? '') && ligne('Ouvrir le lien', () => ouvrirLien(prod.lien)),
      prod.id && voirArtiste && ligne('Voir la conversation', () => { fermer(); voirArtiste(prod.pseudo); })),
    ...(prod.id ? { supprimer: { libelle: 'Supprimer la prod', action: async (fermer) => { fermer(); await supprimer(prod, pseudoFixe); } } } : {}),
  });
}

const supprimer = ({ id, ...p }, pseudo) => agir(() => appel('supprimerProd', { id }), {
  ok: `« ${p.nom} » est supprimée.`,
  annuler: () => appel('enregistrerProd', { pseudo: p.pseudo ?? pseudo, nom: p.nom, date: p.date, type: p.type, validee: p.validee, prix: p.prix, payee: p.payee, payee_le: p.payee_le, lien: p.lien }),
});
