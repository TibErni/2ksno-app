'use strict';
/*
 * Ouvre la base, et demande à Sno quoi faire si elle ne s'ouvre pas. Sans Electron, donc testable.
 *   demander({ message, detail, choix:[…] }) → le choix fait (texte)
 * Rend le service, ou null si Sno préfère quitter. Rien n'est jamais écrasé sans qu'il le demande.
 */
const fs = require('node:fs');
const { ouvrir } = require('../core/service');
const D = require('../core/dates');
const { derniereBonne, lister, mettreDeCote, restaurer } = require('./sauvegardes');

const RESTAURER = 'Remettre la dernière sauvegarde';
const REESSAYER = 'Réessayer';
const ZERO = 'Repartir de zéro';
const QUITTER = 'Quitter';

/** SQLite ouvre un fichier vide ou absent comme une base neuve : à ne pas confondre avec des données perdues. */
const disparue = (base) => !fs.existsSync(base) || fs.statSync(base).size === 0;

function essayer(base) {
  const service = ouvrir({ fichier: base });
  try {
    service.jour(); // une base abîmée peut s'ouvrir et casser à la première lecture
    service.artistes();
    return service;
  } catch (e) {
    service.fermer();
    throw e;
  }
}

function expliquer(e) {
  if (/locked|busy/i.test(e.message)) return 'Le fichier de données est utilisé par un autre programme. Ferme-le, puis réessaie.';
  if (/malformed|not a database|abîmé|disk image/i.test(e.message)) return 'Le fichier de données est abîmé.';
  return `Le fichier de données ne s'ouvre pas : ${e.message}`;
}

async function ouvrirAvecSecours({ chemins, demander, surErreur = console.error }) {
  let neuf = false;
  for (;;) {
    const derniere = lister(chemins.sauvegardes)[0];
    const quand = derniere && D.courtHeure(derniere.date);
    let question;
    if (!neuf && derniere && disparue(chemins.base)) {
      question = {
        message: 'Le fichier de données a disparu.',
        detail: `La dernière sauvegarde date du ${quand}.`,
        choix: [RESTAURER, ZERO, QUITTER],
      };
    } else {
      try {
        const service = essayer(chemins.base);
        // Base vide mais sauvegardes là (nouvel ordinateur, copie remise à la main) : ne pas laisser Sno devant un écran vide.
        let bonne = null;
        try {
          bonne = !neuf && service.estVide() ? derniereBonne(chemins) : null;
        } catch (e) { surErreur(e); }
        if (!bonne) return service;
        bonne.jeter();
        service.fermer();
        question = {
          message: '2KSNO est vide, mais il y a une sauvegarde.',
          detail: `Elle date du ${D.courtHeure(bonne.date)} (artistes : ${bonne.artistes}). Tu peux la remettre.`,
          choix: [RESTAURER, ZERO, QUITTER],
        };
      } catch (e) {
        surErreur(e);
        const tropRecent = /plus récente/.test(e.message);
        const proposer = derniere && !tropRecent;
        question = {
          message: tropRecent ? e.message : expliquer(e),
          detail: proposer
            ? `Tu peux remettre la dernière sauvegarde (${quand}). Le fichier actuel sera mis de côté, pas effacé.`
            : tropRecent ? '' : 'Il n\'y a pas encore de sauvegarde. Rien n\'a été modifié.',
          choix: [REESSAYER, ...(proposer ? [RESTAURER] : []), QUITTER],
        };
      }
    }
    const reponse = await demander(question);
    if (reponse === RESTAURER) {
      try {
        const r = restaurer(chemins);
        await demander({ message: `Sauvegarde du ${D.courtHeure(r.date)} remise.`, detail: r.misDeCote ? `L'ancien fichier est gardé ici : ${r.misDeCote}` : '', choix: ['OK'] });
      } catch (e) {
        surErreur(e);
        await demander({ message: 'La sauvegarde n\'a pas pu être remise.', detail: e.message, choix: ['OK'] });
      }
    } else if (reponse === ZERO) {
      neuf = true;
      // Sinon les sauvegardes de la nouvelle base effaceraient les anciennes au bout de 14 jours.
      try { mettreDeCote(chemins.sauvegardes); } catch (e) { surErreur(e); }
    } else if (reponse !== REESSAYER) return null;
  }
}

module.exports = { ouvrirAvecSecours, RESTAURER, REESSAYER, ZERO, QUITTER };
