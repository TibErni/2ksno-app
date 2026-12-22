// Dates, montants et textes affichés. Fonctions pures.
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MOIS_COURTS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

const utc = (d) => { const [a, m, j] = d.slice(0, 10).split('-').map(Number); return Date.UTC(a, m - 1, j); };
export const ajouterJours = (d, n) => new Date(utc(d) + n * 86400000).toISOString().slice(0, 10);
export const ecartJours = (a, b) => Math.round((utc(b) - utc(a)) / 86400000);

/** Heure de l'ordinateur, `YYYY-MM-DD`. Remplacée par la date du service dès qu'on la connaît. */
export function dateLocale(d = new Date()) {
  const deux = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
}

/** `21/12`, ou `21/12/25` si l'année n'est pas celle de la référence. */
export function dateCourte(t, reference) {
  if (!t) return '';
  const [a, m, j] = t.slice(0, 10).split('-');
  return reference && a !== reference.slice(0, 4) ? `${j}/${m}/${a.slice(2)}` : `${j}/${m}`;
}
export const heure = (t) => (t?.length > 10 ? t.slice(11, 16) : '');

export function dateLongue(t, reference) {
  const d = new Date(utc(t));
  const annee = reference && t.slice(0, 4) === reference.slice(0, 4) ? '' : ` ${d.getUTCFullYear()}`;
  return `${JOURS[d.getUTCDay()]} ${d.getUTCDate() === 1 ? '1er' : d.getUTCDate()} ${MOIS[d.getUTCMonth()]}${annee}`;
}

/** Heure de l'ordinateur, `YYYY-MM-DD HH:MM`. */
export const maintenantLocal = (d = new Date()) => `${dateLocale(d)} ${[d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':')}`;

const minutes = (t) => utc(t) / 60000 + (heure(t) ? Number(t.slice(11, 13)) * 60 + Number(t.slice(14, 16)) : 0);
/** Une durée courte, comme dans une messagerie : « maintenant », « 5 min », « 2 h », « 3 j », « 2 sem », « 1 an ». */
export function ilYA(t, maintenant) {
  if (!t) return '';
  const jours = ecartJours(t, maintenant);
  if (!heure(t) && jours < 1) return 'aujourd’hui';
  const n = Math.floor(minutes(maintenant) - minutes(t));
  if (n < 1 && jours < 1) return 'maintenant';
  if (n < 60 && jours <= 1) return `${n}\u00a0min`;
  if (n < 1440) return `${Math.floor(n / 60)}\u00a0h`;
  const j = Math.floor(n / 1440);
  if (j < 7) return `${j}\u00a0j`;
  if (j < 364) return `${Math.floor(j / 7)}\u00a0sem`;
  const a = Math.floor(j / 364);
  return `${a}\u00a0an${a > 1 ? 's' : ''}`;
}

/** Le moment écrit au milieu d'une discussion : « 14:05 », « Hier 17:12 », « Lun. 17:12 », « 8 déc. 2025 14:10 ». */
export function momentDuFil(t, aujourdhui) {
  const n = ecartJours(t, aujourdhui);
  const d = new Date(utc(t));
  const jour = n <= 0 ? '' : n === 1 ? 'Hier' : n < 7 ? `${majuscule(JOURS[d.getUTCDay()].slice(0, 3))}.` : `${d.getUTCDate()} ${MOIS_COURTS[d.getUTCMonth()]}${t.slice(0, 4) === aujourdhui.slice(0, 4) ? '' : ` ${t.slice(0, 4)}`}`;
  return [jour, heure(t)].filter(Boolean).join(' ') || 'Aujourd’hui';
}

export function relatif(t, aujourdhui) {
  if (!t) return '';
  const n = ecartJours(aujourdhui, t);
  if (n === 0) return 'aujourd’hui';
  if (n === -1) return 'hier';
  if (n === 1) return 'demain';
  if (n < 0) return n > -14 ? `il y a ${-n} jours` : `le ${dateCourte(t, aujourdhui)}`;
  return n < 14 ? `dans ${n} jours` : `le ${dateCourte(t, aujourdhui)}`;
}

/** « aujourd’hui à 14:05 », « hier à 9:30 », « le 12/11 à 10:00 ». */
export const quandPrecis = (t, aujourdhui) => (t ? `${relatif(t, aujourdhui)}${heure(t) ? ` à ${heure(t)}` : ''}` : '');

const NOMBRE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
export const nombre = (n) => NOMBRE.format(n);
export const euros = (n) => `${NOMBRE.format(n)}\u00a0€`;
export const pluriel = (n, mot, mots = `${mot}s`) => `${nombre(n)}\u00a0${n > 1 ? mots : mot}`;

/** Découpe un texte en morceaux `{texte}` ou `{url}`. Seuls les liens https comptent. */
export function morceaux(texte) {
  const r = [];
  let fin = 0;
  for (const m of texte.matchAll(/https:\/\/[^\s<>"'«»]+/gi)) {
    const url = m[0].replace(/[).,;:!?…\]]+$/, '');
    try { new URL(url); } catch { continue; }
    if (m.index > fin) r.push({ texte: texte.slice(fin, m.index) });
    r.push({ url });
    fin = m.index + url.length;
  }
  if (fin < texte.length) r.push({ texte: texte.slice(fin) });
  return r;
}

/** Les mots qui changent selon l'artiste : « il » ou « elle ». */
export const accord = (femme) => (femme
  ? { il: 'elle', Il: 'Elle', sil: 'si elle', e: 'e', actif: 'active' }
  : { il: 'il', Il: 'Il', sil: 's’il', e: '', actif: 'actif' });
/** Une teinte stable par pseudo (0 à 345) : le même artiste a toujours le même rond. */
export const teinte = (p) => ([...String(p ?? '')].reduce((n, c) => Math.imul(n ^ c.codePointAt(0), 16777619) >>> 0, 2166136261) % 24) * 15;
/** La lettre du rond : la première du pseudo, ou son premier chiffre. */
export const initiale = (p) => (/[a-z0-9]/i.exec(p ?? '')?.[0] ?? '?').toUpperCase();
/** Une deuxième lettre pour ceux qui partagent leur initiale : le deuxième mot d'abord, sinon la première lettre qui les distingue. */
export function deuxiemes(pseudos) {
  const r = new Map();
  for (const memes of Map.groupBy([...pseudos].sort(), initiale).values()) {
    if (memes.length < 2) continue;
    const prises = new Set();
    for (const p of memes) {
      const lettres = p.match(/[a-z0-9]/gi) ?? [];
      const essais = [...p.split(/[^a-z0-9]+/i).filter(Boolean).slice(1).map((x) => x[0]), ...lettres.slice(1)].map((x) => x.toUpperCase());
      const x = essais.find((e) => !prises.has(e)) ?? essais[0];
      if (x) { prises.add(x); r.set(p, x); }
    }
  }
  return r;
}

export const aDesCrochets = (t) => /[[\]]/.test(t ?? '');
export const majuscule = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);

export function taille(octets) {
  if (!Number.isFinite(octets)) return '';
  if (octets < 1024 * 1024) return `${nombre(Math.max(1, Math.round(octets / 1024)))}\u00a0Ko`;
  return `${nombre(Math.round(octets / 104857.6) / 10)}\u00a0Mo`;
}
