'use strict';
// Dates en texte : `YYYY-MM-DD` et `YYYY-MM-DD HH:MM`, heure locale.
// Les calculs se font sur le calendrier (via UTC), donc sans piège au changement d'heure.

const deux = (n) => String(n).padStart(2, '0');

/** L'heure de l'ordinateur, ou celle du Date donné. */
function maintenant(d = new Date()) {
  return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())} ${deux(d.getHours())}:${deux(d.getMinutes())}`;
}

const versUTC = (t) => {
  const [a, m, j, h = 0, mn = 0] = t.split(/[- :]/).map(Number);
  return Date.UTC(a, m - 1, j, h, mn);
};
const depuisUTC = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');

function estDate(t) {
  return typeof t === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t)
    && !Number.isNaN(versUTC(t)) && depuisUTC(versUTC(t)).slice(0, 10) === t;
}

function estDateHeure(t) {
  return typeof t === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(t) && depuisUTC(versUTC(t)) === t;
}

/** Une année à 5 chiffres ou de 1026 est une faute de frappe : elle fausserait tous les calculs. */
const anneeBonne = (t) => t >= '2000' && t < '2101';

/** Accepte aussi le T et les secondes. Rend null si ce n'est pas une date-heure complète, de 2000 à 2100. */
function lireDateHeure(t) {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(String(t ?? '').trim());
  const r = m && `${m[1]} ${m[2]}`;
  return r && estDateHeure(r) && anneeBonne(r) ? r : null;
}

/** Une date seule ; une date-heure est coupée au jour. Null si illisible. */
function lireDate(t) {
  const s = String(t ?? '').trim();
  if (estDate(s)) return anneeBonne(s) ? s : null;
  const h = lireDateHeure(s);
  return h ? h.slice(0, 10) : null;
}

const jourDe = (t) => (t ? t.slice(0, 10) : null);
const FIN = Date.UTC(9999, 11, 31); // après, l'année a 5 chiffres et les dates ne se comparent plus
const ajouterJours = (date, n) => depuisUTC(Math.min(versUTC(jourDe(date)) + n * 86400000, FIN)).slice(0, 10);
const ajouterMinutes = (dateHeure, n) => depuisUTC(versUTC(dateHeure) + n * 60000);
/** Nombre de jours de a vers b (positif si b est après a). */
const ecartJours = (a, b) => Math.round((versUTC(jourDe(b)) - versUTC(jourDe(a))) / 86400000);
const ecartMinutes = (a, b) => Math.round((versUTC(b) - versUTC(a)) / 60000);
/** 1 = lundi … 7 = dimanche. */
const jourSemaine = (date) => new Date(versUTC(jourDe(date))).getUTCDay() || 7;

/** `21/12`, avec l'année seulement si elle diffère de la référence. */
function court(date, reference) {
  if (!date) return '';
  const [a, m, j] = jourDe(date).split('-');
  return reference && a !== reference.slice(0, 4) ? `${j}/${m}/${a}` : `${j}/${m}`;
}
const courtHeure = (t, reference) => (t ? `${court(t, reference)}${t.length > 10 ? ` ${t.slice(11, 16)}` : ''}` : '');

module.exports = {
  maintenant, estDate, estDateHeure, lireDate, lireDateHeure, jourDe, ajouterJours, ajouterMinutes,
  ecartJours, ecartMinutes, jourSemaine, court, courtHeure,
};
