// Paramètres > Console : un état, un bouton, et le détail replié.
import { h, accorder, brouillon, garderFocus } from '../dom.js';
import { icone } from '../icones.js';
import { controle, phrase } from '../api.js';
import { agir, bouton, copier, deplie, groupe, rater, repli } from '../ui.js';
import { pluriel, quandPrecis } from '../format.js';

/** { el, maj(etat, jour) } */
export function monterConsole() {
  const haut = h('div');
  const problemes = h('div');
  const reussis = h('div');
  const journal = h('pre', { class: 'journal', tabindex: 0, 'aria-label': 'Journal' });
  const note = h('textarea', { class: 'saisie-libre', rows: 1, placeholder: 'Que s’est-il passé ? (facultatif)', 'aria-label': 'Que s’est-il passé ?', data: { cle: 'console-note' }, spellcheck: 'false', oninput: () => brouillon.noter('console-note', note.value) });
  note.value = brouillon.lire('console-note') ?? '';
  const rapport = () => controle('rapport', note.value.trim() ? { note: note.value.trim() } : {});
  async function lireJournal() {
    try { journal.textContent = (await rapport()).texte; } catch (e) { journal.textContent = phrase(e); }
  }

  const el = h('div', { class: 'console' }, haut,
    h('div', { class: 'console-copier' }, note, bouton('Copier le rapport', async () => {
      try {
        const { texte } = await rapport();
        if (await copier(texte, 'Rapport copié. Colle-le dans Claude.')) { brouillon.oublier('console-note'); note.value = ''; }
      } catch (e) { rater(e); }
    }, { genre: 'plein', cle: 'console-copier' })),
    problemes, reussis, repli('journal', 'Journal', null, [journal,
      h('div', { class: 'boutons' }, bouton('Vider les erreurs', () => agir(() => controle('effacer'), { ok: 'Erreurs vidées.' }), { genre: 'texte' }))], lireJournal));

  /** Un problème : ce qui a raté, puis attendu et obtenu. */
  const probleme = (x) => h('li', { class: 'ligne probleme' }, h('span', { class: 'point-rouge', 'aria-hidden': 'true' }), h('span', { class: 'ligne-texte' }, h('span', { class: 'ligne-nom' }, x.nom), x.detail && h('span', { class: 'ligne-detail' }, x.detail)), h('code', {}, x.code));

  function maj(etat, jour) {
    garderFocus(() => {
      const n = etat.problemes;
      const ko = [
        ...etat.tests.filter((t) => !t.ok).map((t) => ({ code: t.code, nom: `${t.groupe} : ${t.nom}`, detail: [t.attendu !== undefined && `attendu ${t.attendu}, obtenu ${t.obtenu}`, t.ou].filter(Boolean).join(' · ') })),
        ...etat.controles.filter((c) => !c.ok).map((c) => ({ code: c.code, nom: c.nom, detail: c.detail })),
        ...etat.incidents.map((i) => ({ code: i.code, nom: i.message, detail: [i.fois > 1 && `${i.fois} fois`, i.derniere && quandPrecis(i.derniere, jour), i.ou].filter(Boolean).join(' · ') })),
      ];
      const etatMot = etat.en_cours ? 'Tests en cours…' : n ? pluriel(n, 'problème') : !etat.derniere ? 'Pas encore testé' : 'Tout va bien';
      accorder(haut, [[etatMot, etat.reussis, etat.derniere, jour, etat.en_cours]], { cle: () => 'h', creer: () => h('div', { class: `console-etat${n && !etat.en_cours ? ' mauvais' : etat.derniere && !etat.en_cours ? ' bon' : ''}` },
        h('span', { class: 'console-rond', 'aria-hidden': 'true' }, icone(etat.en_cours ? 'routine' : n ? 'alerte' : etat.derniere ? 'fait' : 'console', 30)),
        h('h2', { role: 'status' }, etatMot),
        h('p', { class: 'second' }, etat.derniere ? `${pluriel(etat.reussis, 'test réussi', 'tests réussis')} · ${quandPrecis(etat.derniere, jour)}` : 'Les tests ne touchent jamais à tes données.'),
        bouton(etat.derniere ? 'Relancer les tests' : 'Lancer les tests', () => agir(() => controle('lancer')), { genre: 'texte', cle: 'console-lancer', disabled: etat.en_cours })) });
      accorder(problemes, ko.length ? [ko] : [], { cle: () => 'p', creer: () => groupe('Problèmes', h('ul', {}, ko.map(probleme))) });
      const parGroupe = Map.groupBy(etat.tests.filter((t) => t.ok), (t) => t.groupe);
      const bons = etat.controles.filter((c) => c.ok);
      accorder(reussis, parGroupe.size ? [[[...parGroupe].map(([g, l]) => [g, l.length]), bons.length]] : [], { cle: () => 'r', creer: () => repli('tests', 'Tests réussis', etat.reussis,
        [[...parGroupe].map(([g, liste]) => repli(`g-${g}`, g, liste.length, h('ul', {}, liste.map((t) => h('li', {}, t.nom, ' ', h('code', {}, t.code)))))),
        bons.length > 0 && repli('controles', 'Tes données', bons.length, h('ul', {}, bons.map((c) => h('li', {}, c.nom, ' ', h('code', {}, c.code)))))]) });
    });
    if (deplie('journal') && !journal.textContent) lireJournal();
  }
  return { el, maj };
}
