// La to-do, comme une liste de rappels : on coche le rond, on touche la ligne pour la modifier.
import { h, accorder, garderFocus } from '../dom.js';
import { icone } from '../icones.js';
import { appel, defaire, lire } from '../api.js';
import { agir, boutonIcone, formulaire, groupe, ligne as ligneMenu, toast } from '../ui.js';
import { ajouterJours, dateCourte, dateLongue, majuscule } from '../format.js';
import { boiteRoutine } from '../routine-commun.js';

// Avant 5 h, la journée en cours est encore celle d'hier.
const FIN_DE_NUIT = 5;
const nuit = () => new Date().getHours() < FIN_DE_NUIT;
const replies = new Set(['avenir']); // gardé d'une visite à l'autre

export function monter(racine, { aller }) {
  const sous = h('p', { class: 'page-sous' });
  const veille = h('div');
  const groupes = h('div');
  const ajouter = boutonIcone('plus', 'Ajouter une tâche', () => boiteTache(), { cle: 'ajouter-tache' });
  racine.append(h('div', { class: 'page' }, h('header', { class: 'page-tete' }, h('h1', {}, 'To-do'), ajouter), sous, veille, groupes));
  let d = null;
  let hier = false; // la liste montrée est celle de la veille

  const cocher = (t) => agir(() => appel('cocher', { type: t.type, id: t.id, fait: !t.fait, ...(hier ? { date: d.veille.date } : {}) }));

  /** Nouvelle tâche, ou modification. */
  async function boiteTache(t = {}) {
    const { date: auj } = await lire('todo');
    const demain = ajouterJours(auj, 1);
    const quand = !t.id ? 'auj' : !t.date ? 'sans' : t.date === auj ? 'auj' : t.date === demain ? 'demain' : 'date';
    return formulaire(t.id ? 'Tâche' : 'Nouvelle tâche', [
      { nom: 'titre', libelle: 'Titre', valeur: t.titre, exemple: 'À faire', premier: !t.id },
      { nom: 'quand', libelle: 'Pour quand', type: 'choix', valeur: quand, options: [['auj', 'Aujourd’hui'], ['demain', 'Demain'], ['date', 'Date'], ['sans', 'Sans date']] },
      { nom: 'date', libelle: 'Le', type: 'date', valeur: t.date ?? ajouterJours(auj, 2), cache: quand !== 'date' },
      { nom: 'detail', libelle: 'Détail', valeur: t.detail },
      { nom: 'pseudo', libelle: 'Artiste', valeur: t.pseudo, exemple: '@pseudo' },
    ], t.id ? 'OK' : 'Ajouter', async ({ quand: q, ...v }) => {
      const champs = { ...v, date: { auj, demain, date: v.date, sans: null }[q] };
      if (t.id) return appel('modifierTache', { id: t.id, ...champs });
      const r = await appel('ajouterTache', champs);
      if (!r.ajoute) toast(champs.detail && r.detail && r.detail !== champs.detail ? `Cette tâche est déjà notée, avec ce détail : ${r.detail}` : 'Cette tâche est déjà notée.');
      return r;
    }, {
      garde: t.id ? null : 'nouvelle-tache',
      surChange: (nom, { quand: q, date }) => { if (nom === 'quand') date.closest('.champ').hidden = q.value !== 'date'; },
      lignes: (fermer) => t.pseudo && groupe(null, ligneMenu('Voir la conversation', () => { fermer(); aller('messages', { pseudo: t.pseudo }); }, { valeur: t.pseudo })),
      ...(t.id ? { supprimer: { libelle: 'Supprimer la tâche', action: (fermer) => { fermer(); agir(() => appel('supprimerTache', { id: t.id }), { ok: 'Tâche supprimée.', annuler: defaire }); } } } : {}),
    });
  }
  const ouvrir = async (t) => (t.type === 'tache' ? boiteTache(t) : boiteRoutine((await lire('routines')).find((r) => r.id === t.id)));

  function ligne(t) {
    const quand = t.type === 'routine' ? null : t.en_retard ? `En retard, ${dateCourte(t.date, d.todo.date)}` : t.futur ? majuscule(dateLongue(t.date, d.todo.date)) : null;
    const detail = [t.type === 'routine' && t.quand, t.detail, t.pseudo && `@${t.pseudo}`].filter(Boolean).join(' · ');
    return h('li', { class: `tache${t.fait ? ' faite' : t.en_retard ? ' tache-retard' : ''}` },
      h('button', { type: 'button', role: 'checkbox', class: 'case', 'aria-checked': String(t.fait), 'aria-label': t.titre, data: { cle: `case-${t.type}-${t.id}` }, onclick: () => cocher(t) }, h('span', {}, icone('fait', 14))),
      h('button', { type: 'button', class: 'tache-corps', title: detail || null, data: { cle: `ouvrir-${t.type}-${t.id}` }, onclick: () => ouvrir(t) },
        h('span', { class: 'tache-titre' }, t.titre), detail && h('span', { class: 'ligne-detail' }, detail), quand && h('span', { class: `tache-quand${t.en_retard ? ' en-retard' : ''}` }, quand)));
  }

  const dessiner = () => garderFocus(() => {
    if (!d) return;
    const todo = hier ? d.veille : d.todo;
    ajouter.hidden = hier;
    sous.textContent = `${hier ? 'Hier, ' : ''}${dateLongue(todo.date, d.todo.date)}`;
    accorder(veille, d.veille ? [[hier, d.veille.date, d.veille.faites, d.veille.total]] : [], { cle: () => 'v', creer: () => h('div', { class: 'veille groupe-corps' },
      ligneMenu(hier ? 'Revenir à aujourd’hui' : 'Finir de cocher hier', () => { hier = !hier; dessiner(); }, { valeur: hier ? null : `${d.veille.faites} sur ${d.veille.total}`, chevron: true, cle: 'veille' })) });
    const parGroupe = [
      ['a-faire', 'À faire', todo.taches.filter((t) => t.type === 'tache')], ['routine', 'Routine', todo.taches.filter((t) => t.type === 'routine')],
      ['avenir', 'À venir', hier ? [] : d.avenir.map((t) => ({ ...t, futur: true }))],
    ].filter(([, , liste]) => liste.length);
    accorder(groupes, parGroupe.length ? parGroupe : [['rien']], { cle: ([id]) => id, signature: ([id]) => id, creer: ([id, nom]) => {
      if (id === 'rien') return h('p', { class: 'rien' }, 'Rien à faire.');
      const liste = h('ul', { class: 'taches', id: `taches-${id}` });
      const tete = h('button', { type: 'button', class: 'taches-tete', 'aria-controls': `taches-${id}`, data: { cle: `groupe-${id}` }, onclick: () => { if (!replies.delete(id)) replies.add(id); dessiner(); } }, h('span', {}, nom), h('span', { class: 'second' }), icone('bas', 16));
      return Object.assign(h('section', {}, h('h2', {}, tete), liste), { liste, tete });
    } });
    for (const [id, , liste] of parGroupe) {
      const { liste: ul, tete } = groupes.blocs.get(id).n;
      tete.setAttribute('aria-expanded', String(!replies.has(id)));
      tete.children[1].textContent = id === 'avenir' ? liste.length : `${liste.filter((t) => t.fait).length} sur ${liste.length}`;
      ul.hidden = replies.has(id);
      accorder(ul, liste, { cle: (t) => t.type + t.id, signature: (t) => JSON.stringify([t, hier]), creer: ligne });
    }
  });

  return {
    async rafraichir() {
      const [todo, avenir] = await Promise.all([lire('todo'), lire('avenir')]);
      const deNuit = nuit() ? await lire('todo', { date: ajouterJours(todo.date, -1) }) : null;
      if (!deNuit) hier = false;
      d = { todo, avenir, veille: deNuit };
      dessiner();
    },
    titre: () => 'To-do',
  };
}
