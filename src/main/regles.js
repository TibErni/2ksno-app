'use strict';
/*
 * Le fichier des règles de Sno : livré avec l'installateur remis à la main, ou choisi dans Paramètres. Sans Electron, donc testable.
 * Une fois reprises, les règles vivent dans la base. Une copie reste à côté : une base neuve ou une ancienne sauvegarde remise les retrouve.
 */
const fs = require('node:fs');
const { ErreurMetier } = require('../core/base');
const { FORMAT } = require('../core/regles');
const { ecrireFichier, lireJson } = require('./chemins');

const TAILLE_MAX = 1024 * 1024;

function garderCopie(service, chemins) {
  const regles = service.regles();
  if (regles.prises_le) ecrireFichier(chemins.regles, JSON.stringify({ format: FORMAT, version: 1, ...regles }));
}

/** La copie d'à côté est-elle plus récente que la base ? Oui après une ancienne sauvegarde remise, ou avec une base neuve. */
function plusRecente(copie, { prises_le: prises, deja = [] }) {
  if (!copie?.prises_le) return false;
  return !prises || copie.prises_le > prises || (copie.deja ?? []).some((n) => !deja.includes(n));
}

/** Au démarrage. `livrees` : le fichier de l'installateur, ou null. Un fichier abîmé n'empêche jamais d'ouvrir. */
function reprendreAuDemarrage({ service, chemins, livrees = null, surErreur = console.error }) {
  const tenter = (donnees, options) => {
    if (!donnees) return;
    try { service.reprendreRegles({ donnees, ...options }); } catch (e) { surErreur(e); }
  };
  // D'abord les dernières utilisées ici, sinon une ancienne sauvegarde ferait oublier les interdictions ajoutées depuis.
  const copie = lireJson(chemins.regles);
  if (plusRecente(copie, service.regles())) tenter(copie);
  tenter(livrees && lireJson(livrees), { nouvelles: true }); // seulement si elles n'ont jamais été reprises
  try { garderCopie(service, chemins); } catch (e) { surErreur(e); }
  return service.etatRegles();
}

/** Le fichier choisi par Sno. Illisible ou d'un autre genre : une erreur claire, et rien ne change. */
function reprendreFichier({ service, chemins, fichier }) {
  if (fs.statSync(fichier).size > TAILLE_MAX) throw new ErreurMetier("Ce n'est pas un fichier de règles 2KSNO : il est trop gros. Rien n'a changé.");
  const donnees = lireJson(fichier);
  if (!donnees) throw new ErreurMetier("Ce fichier ne se lit pas. Choisis le fichier de règles « regles-sno.json ». Rien n'a changé.");
  const etat = service.reprendreRegles({ donnees });
  garderCopie(service, chemins);
  return etat;
}

module.exports = { reprendreAuDemarrage, reprendreFichier };
