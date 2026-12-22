// Les mises à jour à distance : une ligne en bas du rail quand elle est prête, et la page À propos.
import { majApi } from './api.js';
import { confirmer, rater, toast } from './ui.js';
import { signaler } from './surveillance.js';
import { saisiesGardees } from './reponse.js';

let etat = null; // null : cette version ne sait pas se mettre à jour
let vue = null;
export const majEtat = () => etat;

/** `cb()` à chaque changement. */
export async function brancherMaj(cb) {
  if (!window.api.maj) return;
  const recevoir = (e) => {
    if (!e?.phase) return;
    etat = e;
    const s = JSON.stringify(e);
    if (s !== vue) { vue = s; cb(); }
  };
  window.api.maj.surEtat((e) => (e?.phase ? recevoir(e) : majApi('etat').then(recevoir, signaler)));
  try { recevoir(await majApi('etat')); } catch (e) { signaler(e); }
}

/** Seulement sur un clic, et jamais en perdant un texte sans le dire. */
export async function redemarrer() {
  const ou = saisiesGardees();
  const accord = ou.length
    ? await confirmer('Tu as un texte pas fini', `Dans ${ou.join(', ')}. Il sera perdu si tu redémarres maintenant.`, 'Redémarrer quand même', { non: 'Plus tard', danger: true })
    : await confirmer('Mettre à jour maintenant ?', '2KSNO se ferme, s’installe et se rouvre tout seul. Tes données sont sauvegardées avant.', 'Redémarrer', { non: 'Plus tard' });
  if (!accord) return;
  toast('Mise à jour en cours. 2KSNO va se rouvrir.');
  try { await majApi('installer', { saisie: false }); } catch (e) { rater(e); }
}
export async function chercherMaj() {
  try { await majApi('chercher'); } catch (e) { rater(e); }
}
export const motMaj = (e) => ({
  debranchee: 'Pas encore branchées', a_jour: 'À jour', recherche: 'Recherche…', prete: `La ${e?.nouvelle ?? 'nouvelle version'} est prête`, erreur: 'Pas réussi',
  telechargement: `La ${e?.nouvelle ?? 'nouvelle version'} se télécharge${Number.isFinite(e?.avancement) ? ` · ${Math.round(e.avancement * 100)} %` : ''}`,
}[e?.phase] ?? null);
