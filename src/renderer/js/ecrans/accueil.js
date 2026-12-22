// Premier lancement : reprendre le dossier, relier Claude, c'est prêt. Tout peut être passé.
import { h } from '../dom.js';
import { systeme } from '../api.js';
import { agir, bouton, copierOrdre } from '../ui.js';
import { dateLocale } from '../format.js';
import { importer } from '../import.js';
import { infosClaude } from '../claude.js';

export function monter(racine, { terminer }) {
  let etape = 0;
  let importe = null;
  const zone = h('div', { class: 'accueil' });
  racine.append(zone);
  const aller = (n) => { etape = n; dessiner(); };

  function dessiner() {
    const pas = h('ol', { class: 'accueil-pas', 'aria-label': `Étape ${etape + 1} sur 3` }, [0, 1, 2].map((i) => h('li', { 'aria-current': i === etape ? 'step' : null })));
    let corps;
    if (etape === 0) {
      const passer = bouton('Commencer à zéro', () => aller(1), { genre: 'texte' });
      const suite = bouton('Continuer', () => aller(1), { genre: 'plein' });
      const regles = bouton('J’ai un fichier de règles', async () => {
        const r = await agir(() => systeme('reprendreRegles'), { ok: (x) => (x ? 'Tes règles sont reprises.' : null) });
        if (r?.etat) regles.remove(); // « true » : il a annulé
      }, { genre: 'texte' });
      const bas = h('div', { class: 'boutons' }, importe ? suite : [regles, passer]);
      corps = [h('h1', {}, 'Reprends ton dossier 2KSNO'), h('p', { class: 'second' }, 'Tes artistes, leurs discussions, tes prods et ta to-do.'),
        importe ? h('p', {}, h('b', {}, 'C’est importé. '), importe.texte) : importer({ aujourdhui: dateLocale, fini: (b) => { importe = b; bas.replaceChildren(suite); suite.focus(); } }), bas];
    } else if (etape === 1) {
      const installer = bouton('Installer dans Claude', async () => {
        if (!await agir(() => systeme('installerClaude'), { ok: 'Regarde dans Claude : il te demande de confirmer.' })) return;
        installer.replaceWith(bouton('Continuer', () => aller(2), { genre: 'plein' }));
      }, { genre: 'plein' });
      corps = [h('h1', {}, 'Relie Claude'), h('p', { class: 'second' }, 'Ouvre l’application Claude sur cet ordinateur, puis installe l’extension. Rien ne part sans ton ok.'),
        h('div', { class: 'boutons' }, installer, bouton('Plus tard', () => aller(2), { genre: 'texte' }))];
      infosClaude().then((i) => { if (i.dernier_appel && installer.isConnected) installer.replaceWith(bouton('Déjà relié, continuer', () => aller(2), { genre: 'plein' })); });
    } else {
      corps = [h('h1', {}, 'C’est prêt'), h('p', { class: 'second' }, 'Vers midi, dis « fais le point » à Claude. Pour savoir si quelqu’un a écrit : « quoi de neuf ».'),
        h('div', { class: 'boutons' }, bouton('Ouvrir 2KSNO', terminer, { genre: 'plein' }), bouton('Copier « fais le point »', () => copierOrdre('fais le point'), { genre: 'texte' }))];
    }
    zone.replaceChildren(h('div', { class: 'accueil-corps' }, corps), pas);
    zone.querySelector('.bouton.plein')?.focus({ preventScroll: true });
  }
  dessiner();
  return { async rafraichir() {}, titre: () => 'Bienvenue' };
}
