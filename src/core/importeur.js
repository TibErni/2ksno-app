'use strict';
/*
 * Lecture de l'ancien dossier 2KSNO. LECTURE SEULE : chaque fichier est lu en mémoire, rien n'est écrit ni verrouillé.
 *
 *   await analyser(dossier, { maintenant?, regles?, comptesInterdits? })   // regles : celles du service, pour reconnaître sa routine et ses textes
 *   → { artistes, messages, prods, taches, corrections, textes, derniere_connexion, avertissements, resume }
 *
 * Le résultat se donne tel quel à service.importerDonnees(). `resume` est une phrase.
 * Principe : deviner le moins possible, et dire tout ce qui n'a pas été compris (fichier, ligne, contenu).
 */
const fs = require('node:fs');
const path = require('node:path');
const ExcelJS = require('exceljs');
const D = require('./dates');
const C = require('./calculs');
const { ErreurMetier } = require('./base');
const { TEXTES } = require('./defauts');
const R = require('./regles');

/** Écrit dans etat.json par l'exporteur : on sait alors que les 4 fichiers de regles/ viennent de l'application. */
const FORMAT_APPLICATION = '2ksno-app';

// ---------- Petits outils de texte ----------

/** Sans accents, sans casse, sans ponctuation : pour comparer des en-têtes et des mots. */
const simple = (t) => C.sansAccents(t).replace(/[^a-z0-9]+/g, ' ').trim();
const court = (t, n = 60) => { const s = String(t).replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const pluriel = (n, mot, mots = `${mot}s`) => `${n} ${n > 1 ? mots : mot}`;
const arobases = (pseudos) => [...pseudos].map((p) => `@${p}`).join(', ');
/** Une case « vide » écrite avec un signe. */
const estTiret = (t) => /^(?:[-–—/?.]+|n\/?a)$/i.test(t);

// ---------- Dates ----------

const MOIS = ['janv', 'fevr', 'mars', 'avr', 'mai', 'juin', 'juil', 'aout', 'sept', 'oct', 'nov', 'dec'];
const JOUR_SEMAINE = '(?:(?:lun|mar|mer|jeu|ven|sam|dim)[a-z]*\\.?,?\\s+)?';
const HEURE = '(?:(?:\\s*[t,·-]\\s*|\\s+(?:a\\s+)?)(\\d{1,2})\\s*[:h]\\s*(\\d{2})?(?::\\d{2}(?:\\.\\d+)?)?)?';
const FORMES_DATE = [
  { re: `(\\d{4})[-/.](\\d{1,2})[-/.](\\d{1,2})${HEURE}`, lire: (m) => [m[1], m[2], m[3], m[4], m[5]] },
  { re: `${JOUR_SEMAINE}(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{4}|\\d{2})${HEURE}`, lire: (m) => [m[3].length === 2 ? `20${m[3]}` : m[3], m[2], m[1], m[4], m[5]] },
  { re: `${JOUR_SEMAINE}(\\d{1,2})/(\\d{1,2})${HEURE}`, lire: (m) => [null, m[2], m[1], m[3], m[4]] },
  {
    re: `${JOUR_SEMAINE}(\\d{1,2})(?:er)?\\s+(janv|fevr?|mars|avr|mai|juin|juil|aout|sept?|oct|nov|dec)[a-z]*\\.?(?:\\s+(\\d{4}))?${HEURE}`,
    lire: (m) => [m[3] ?? null, MOIS.findIndex((x) => x.startsWith(m[2]) || m[2].startsWith(x)) + 1, m[1], m[4], m[5]],
  },
].map((f) => ({ ...f, entiere: new RegExp(`^${f.re}$`), dedans: new RegExp(`(?<![\\d/.-])${f.re}(?![\\d/])`) }));

const deux = (n) => String(n).padStart(2, '0');

/** Assemble et vérifie. Sans année : la plus proche d'aujourd'hui, ou la dernière déjà passée si `passe`. */
function assembler([a, m, j, h, mn], maintenant, passe) {
  const suite = h === undefined ? '' : ` ${deux(h)}:${mn ?? '00'}`;
  const bonne = (an) => {
    const t = `${an}-${deux(m)}-${deux(j)}${suite}`;
    return (suite ? D.estDateHeure(t) : D.estDate(t)) ? t : null;
  };
  if (a) return bonne(a);
  const an = Number(maintenant.slice(0, 4));
  const possibles = [an - 1, an, an + 1].map(bonne).filter(Boolean)
    .filter((t) => !passe || D.jourDe(t) <= D.ajouterJours(maintenant, 1));
  const ecart = (t) => Math.abs(D.ecartJours(t, maintenant));
  return possibles.sort((x, y) => ecart(x) - ecart(y))[0] ?? null;
}

const depuisMs = (ms) => {
  if (!Number.isFinite(ms) || Math.abs(ms) > 8e15) return null;
  // Excel garde l'heure en fraction de jour : 10:14 peut revenir en 10:13:59,999.
  const t = new Date(ms + 1000).toISOString().slice(0, 16).replace('T', ' ');
  return t.endsWith(' 00:00') ? t.slice(0, 10) : t;
};
const JOUR_MS = 86400000;
/** Numéro de jour d'Excel (25569 = 01/01/1970). Hors de 1982-2064, ce n'est pas une date. */
const depuisSerie = (n, date1904) => {
  const serie = n + (date1904 ? 1462 : 0);
  return serie > 30000 && serie < 60000 ? depuisMs((serie - 25569) * JOUR_MS) : null;
};

/**
 * Lit une date sous toutes ses formes → 'AAAA-MM-JJ' ou 'AAAA-MM-JJ HH:MM', sinon null.
 * exceljs rend les dates d'Excel en UTC alors qu'Excel n'a pas de fuseau : on relit donc les chiffres UTC.
 */
function lireDateLibre(v, { maintenant = D.maintenant(), passe = false, date1904 = false } = {}) {
  if (v instanceof Date) return depuisMs(v.getTime());
  if (typeof v === 'number') return depuisSerie(v, date1904);
  if (typeof v !== 'string') return null;
  const brut = v.trim();
  // Un vrai instant avec fuseau (« …Z », « +01:00 ») se ramène à l'heure de l'ordinateur.
  if (/^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:?\d\d)$/i.test(brut)) {
    const d = new Date(brut);
    return Number.isNaN(d.getTime()) ? null : D.maintenant(d);
  }
  const t = C.sansAccents(brut);
  for (const f of FORMES_DATE) {
    const m = f.entiere.exec(t);
    if (m) return assembler(f.lire(m), maintenant, passe);
  }
  return /^\d{5}(?:\.\d+)?$/.test(t) ? depuisSerie(Number(t), date1904) : null;
}

/** Cherche une date dans une phrase. */
function dateDans(texte, options) {
  const t = C.sansAccents(texte);
  for (const f of FORMES_DATE) {
    const m = f.dedans.exec(t);
    const date = m && assembler(f.lire(m), options.maintenant, options.passe);
    if (date) return date;
  }
  return null;
}

// ---------- Oui / non, nombres, étapes ----------

/** 1, 0, ou null si on ne comprend pas. `oui` : mots qui veulent dire oui pour cette colonne. */
function lireOuiNon(v, oui = null) {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === 1 || v === 0) return v;
  if (v instanceof Date) return null;
  const brut = String(v).trim();
  if (/^[✓✔✅☑🟢👍]/u.test(brut)) return 1;
  if (/^[✗✘❌✖☐☒🔴👎]/u.test(brut)) return 0;
  const t = simple(brut);
  if (/^(?:oui|ouais|o|yes|y|ok|vrai|true|x|1|fait)\b/.test(t)) return 1;
  if (/^(?:n|no|faux|false|0)$|\b(?:non|pas|jamais|refusee?s?|refus|attente|sans|impayee?s?|aucune?)\b|^a /.test(t)) return 0;
  return oui && oui.test(t) ? 1 : null;
}

/** « 4 500 », « 4.500 », « 4,5k », « ~3000 auditeurs/mois » → entier, sinon null. */
function lireAuditeurs(v) {
  if (typeof v === 'number') return v >= 0 ? Math.round(v) : null;
  if (typeof v !== 'string') return null;
  const m = /^(?:~|≈|env(?:iron|\.)?|\+)?\s*(\d[\d\s.,]*?)\s*(k|m|mille)?\s*\+?\s*(?:auditeurs?|listeners?|spotify|mensuels?|par mois|\/\s*mois|\s)*$/.exec(C.sansAccents(v));
  if (!m) return null;
  const n = m[1].trim();
  if (m[2]) return /^\d+(?:[.,]\d+)?$/.test(n) ? Math.round(Number(n.replace(',', '.')) * (m[2] === 'm' ? 1e6 : 1e3)) : null;
  if (/^\d+$/.test(n)) return Number(n);
  return /^\d{1,3}(?:[\s.,]\d{3})+$/.test(n) ? Number(n.replace(/\D/g, '')) : null;
}

/** « 60 € », « 1 250,50 », « 60 euros wav », « offert » → nombre, sinon null. */
function lireMontant(v) {
  if (typeof v === 'number') return v >= 0 ? v : null;
  if (typeof v !== 'string') return null;
  const t = C.sansAccents(v);
  if (/^(?:offerte?|gratuite?)$/.test(t)) return 0;
  const nombre = '(\\d{1,3}(?: \\d{3})+|\\d+)(?:[.,](\\d{1,2}))?';
  const m = new RegExp(`^${nombre}\\s*(?:€|euros?|eur)?$`).exec(t);
  const trouves = m ? [m] : [...t.matchAll(new RegExp(`(?<![\\d.,])${nombre}\\s*(?:€|euros?\\b|eur\\b)`, 'g'))];
  return trouves.length === 1 ? Number(`${trouves[0][1].replace(/ /g, '')}.${trouves[0][2] ?? 0}`) : null;
}

const ETAPES_EXACTES = {
  'a contacter': 'À contacter', 'pack envoye': 'Pack envoyé', 'ecoute ok': 'Écoute OK',
  'maquette recue': 'Maquette reçue', 'paye livre': 'Payé / livré', pause: 'Pause', abandonne: 'Abandonné',
};
const ETAPES_APPROCHEES = [
  ['Pause', /^(?:en |mis en )?pause\b/],
  ['Abandonné', /\babandon|^(?:mort|inactif|perdu|lache|stop)$/],
  ['Payé / livré', /\b(?:payee?|livree?|vendue?|vente faite)\b/],
  ['Maquette reçue', /\bmaquette\b/],
  ['Écoute OK', /\b(?:ecoute|ecoutee?|aime|valide)\b/],
  ['Pack envoyé', /\b(?:pack|envoyee?|envoyes|contactee?|dm envoye|en attente|invitation)\b/],
  ['À contacter', /\b(?:a contacter|a demarcher|nouveau|nouvelle|prospect)\b/],
];
/** → { etape, sure } ou null. `sure` : même nom, aux accents et à la ponctuation près. */
function lireEtape(v) {
  const t = simple(v).replace(/^\d+ /, '').replace(/^etape (?:\d+ )?/, '');
  if (ETAPES_EXACTES[t]) return { etape: ETAPES_EXACTES[t], sure: true };
  if (/^(?:en )?pause (?:jusqu|jusque|reprise|le \d|\d)/.test(t)) return { etape: 'Pause', sure: true };
  if (/\b(?:pas|non|jamais|sans|ni)\b/.test(t)) return null; // « pas livré » : on ne devine pas
  const trouvees = ETAPES_APPROCHEES.filter(([, re]) => re.test(t));
  return trouvees.length === 1 ? { etape: trouvees[0][0], sure: false } : null;
}

// ---------- Fichiers texte ----------

/** UTF-8 (avec ou sans BOM), UTF-16, ou Windows-1252. Décidé ligne par ligne si le fichier est mélangé. */
function decoder(octets) {
  if (octets[0] === 0xff && octets[1] === 0xfe) return new TextDecoder('utf-16le').decode(octets);
  if (octets[0] === 0xfe && octets[1] === 0xff) return new TextDecoder('utf-16be').decode(octets);
  const utf8 = (b) => new TextDecoder('utf-8', { fatal: true }).decode(b);
  try { return utf8(octets); } catch { /* pas de l'UTF-8 pur */ }
  const lignes = [];
  for (let debut = 0; debut <= octets.length;) {
    let fin = octets.indexOf(10, debut);
    if (fin < 0) fin = octets.length;
    const ligne = octets.subarray(debut, fin);
    try { lignes.push(utf8(ligne)); } catch { lignes.push(new TextDecoder('windows-1252').decode(ligne)); }
    debut = fin + 1;
  }
  return lignes.join('\n');
}
const enLignes = (texte) => texte.split(/\r\n|\r|\n/);

// ---------- discussion.md ----------

const MEDIA = /^(?:vocal|audio|image|photo|video|reel|reels|post|story|gif|sticker|lien|fichier|appel|reaction|son|like|message)\b/;
const AUTEUR = '@?([^:*\\[\\]\\n]{1,40}?)';
const COLLE = '\\s*(\\(coll[ée]e?\\))?';
// Drapeau s : un DM peut contenir U+2028, que le point refuse sinon.
const FORMES_AUTEUR = [
  new RegExp(`^(\\*\\*|__)\\s*${AUTEUR}\\s*${COLLE}\\s*[:：]\\s*\\1\\s*(.*)$`, 'is'), // **lui :** texte
  new RegExp(`^(\\*\\*|__|)\\s*${AUTEUR}\\s*\\1${COLLE}\\s*[:：]\\s*(.*)$`, 'is'), // **lui** : texte, ou lui : texte
  new RegExp(`^(\\*\\*)\\s*${AUTEUR}\\s*\\*\\*${COLLE}\\s*(?:[-–—]\\s*|\\s)(.*)$`, 'is'), // **lui** texte
];

/**
 * Découpe une ligne « - [date] **auteur** : texte » → { date, auteur, colle, texte, crochets } sans rien vérifier.
 * Null si la ligne n'a pas la forme d'un message. L'exporteur s'en sert aussi, pour protéger les textes piégés.
 */
function decouperMessage(ligne) {
  const crochets = /^\s*([-*•–—+]\s*)?\[([^\]]{1,40})\]\s*[-–—:]?\s*(.*)$/s.exec(ligne);
  const nu = crochets ? null
    : /^\s*(?:[-*•–—+]\s*)?((?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)(?:[ T,à]+\d{1,2}[:h]\d{0,2}(?::\d{2})?)?)\s*[-–—:|]?\s+(.*)$/s.exec(ligne);
  if (!crochets && !nu) return null;
  const date = crochets ? crochets[2] : nu[1];
  if (crochets && (!/\d/.test(date) || MEDIA.test(C.sansAccents(date)))) return null; // [vocal 0:12], [lien]
  const reste = crochets ? crochets[3] : nu[2];
  for (const forme of FORMES_AUTEUR) {
    const m = forme.exec(reste);
    if (m) return { date, auteur: m[2], colle: Boolean(m[3]), texte: m[4], crochets: Boolean(crochets) };
  }
  return crochets?.[1] ? { date, auteur: null, colle: false, texte: reste, crochets: true } : null;
}
/** Une suite de message qui ressemble à un message est précédée de « \ » à l'export. */
const aProteger = (ligne) => decouperMessage(ligne.replace(/^\s*\\+/, '')) !== null;

const NOMS_SNO = ['2ksno', 'sno', '2k', 'moi', 'toi', 'vous', 'je'];
const NOMS_LUI = ['lui', 'elle', 'artiste', 'l artiste', 'lead', 'le lead', 'client'];

/** Lit une discussion. `noms` : autres noms de l'artiste. Rend les messages et ce qui n'a pas été compris. */
function lireDiscussion(texte, { ou, noms = [], maintenant, avertir }) {
  const lui = new Set([...NOMS_LUI, ...noms.filter(Boolean).map(simple)].filter(Boolean));
  const lignes = enLignes(texte);
  const auteurDe = (nom) => (NOMS_SNO.includes(simple(nom)) ? '2ksno' : lui.has(simple(nom)) ? 'lui' : null);

  // Un seul autre nom dans tout le fichier, et jamais « lui » : c'est l'artiste.
  const vus = lignes.map(decouperMessage).filter((d) => d?.auteur && d.crochets).map((d) => d.auteur);
  const autres = new Map(vus.filter((n) => !auteurDe(n)).map((n) => [simple(n), n]));
  if (autres.size === 1 && !vus.some((n) => auteurDe(n) === 'lui')) {
    const [[cle, nom]] = autres;
    lui.add(cle);
    avertir(`${ou} : « ${nom} » pris pour l'artiste.`);
  }

  const messages = [];
  const rattachees = [];
  const sansHeure = [];
  let courant = null; // message en cours, ou { ignore: true } après une ligne écartée
  let vides = [];
  const fermer = () => {
    if (courant?.ignore) avertir(`${ou}, ligne ${courant.numero} : ${courant.raison}, laissée de côté${courant.suite ? ` avec ${pluriel(courant.suite, 'ligne qui suit', 'lignes qui suivent')}` : ''} « ${court(courant.ligne)} ».`);
    else if (courant) {
      const t = courant.lignes.join('\n').trim();
      if (t) messages.push({ auteur: courant.auteur, texte: t, date: courant.date, ...(courant.colle && { colle: true }) });
      else avertir(`${ou}, ligne ${courant.numero} : message vide, laissé de côté.`);
    }
    courant = null;
    vides = [];
  };
  const refuser = (n, raison, ligne) => { fermer(); courant = { ignore: true, numero: n, raison, ligne, suite: 0 }; };

  lignes.forEach((ligne, i) => {
    const n = i + 1;
    if (!ligne.trim()) { vides.push(ligne.slice(2)); return; }
    let d = decouperMessage(ligne);
    if (d && !d.crochets && !auteurDe(d.auteur)) d = null; // « 22/12 rdv : ok » est du texte
    if (d) {
      const date = lireDateLibre(d.date, { maintenant, passe: true });
      const auteur = d.auteur && auteurDe(d.auteur);
      if (!date) return refuser(n, 'date illisible', ligne);
      if (!auteur) return refuser(n, d.auteur ? `auteur inconnu « ${d.auteur} »` : 'auteur introuvable', ligne);
      if (date > D.ajouterMinutes(maintenant, 75)) return refuser(n, `date dans le futur (${date})`, ligne);
      fermer();
      let complete = date;
      if (date.length === 10) {
        // Heure inconnue : juste après le message d'avant s'il est du même jour, pour garder l'ordre.
        const avant = messages.at(-1)?.date;
        complete = avant && D.jourDe(avant) === date ? avant : `${date} 00:00`;
        sansHeure.push(n);
      }
      courant = { numero: n, auteur, date: complete, colle: d.colle, lignes: [d.texte] };
      return undefined;
    }
    if (/^#{1,6}\s/.test(ligne)) { // le titre du fichier, ou un intertitre
      const entete = !messages.length && !courant;
      fermer();
      if (!entete) avertir(`${ou}, ligne ${n} : titre non repris « ${court(ligne)} ».`);
      return undefined;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})\s*$/.test(ligne)) return undefined; // trait de séparation
    if (!courant) { avertir(`${ou}, ligne ${n} : non comprise, laissée de côté « ${court(ligne)} ».`); return undefined; }
    if (courant.ignore) { courant.suite++; return undefined; }
    courant.lignes.push(...vides);
    vides = [];
    const decalee = /^(?: {2}|\t)/.exec(ligne);
    const suite = decalee ? ligne.slice(decalee[0].length) : ligne;
    courant.lignes.push(/^\s*\\/.test(suite) && aProteger(suite) ? suite.replace('\\', '') : suite);
    if (!decalee) rattachees.push(n);
    return undefined;
  });
  fermer();
  if (rattachees.length) avertir(`${ou}, ${rattachees.length > 1 ? 'lignes' : 'ligne'} ${rattachees.join(', ')} : sans date, rattachée${rattachees.length > 1 ? 's' : ''} au message d'avant.`);
  if (sansHeure.length) avertir(`${ou}, ${sansHeure.length > 1 ? 'lignes' : 'ligne'} ${sansHeure.join(', ')} : pas d'heure, le jour seul est gardé.`);
  return messages;
}

// ---------- regles/dm.md ----------

const ETIQUETTE_AVANT = /^\s*(?:(?:[-*•]|\d+[.)])\s*)?(?:\*\*)?(?:avant|claude(?: avait (?:écrit|ecrit|mis))?|il avait (?:écrit|ecrit)|version de claude|propos(?:é|e|ition))(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*)$/is;
const ETIQUETTE_APRES = /^\s*(?:(?:[-*•]|\d+[.)])\s*)?(?:\*\*)?(?:apr(?:è|e)s|sno(?: a mis)?|corrig(?:é|e)|remplac(?:é|e) par|valid(?:é|e))(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*)$/is;
const etiquette = (l) => ETIQUETTE_AVANT.test(l) || ETIQUETTE_APRES.test(l);

/** Enlève le gras ou le barré, puis une paire de guillemets, qui entourent un texte. */
function deshabiller(t) {
  let s = t.trim();
  const entoure = (a, b) => s.length > a.length + b.length && s.startsWith(a) && s.endsWith(b);
  for (const m of ['~~', '**', '`']) if (entoure(m, m) && !s.slice(m.length, -m.length).includes(m)) s = s.slice(m.length, -m.length).trim();
  if (/^« [\s\S]* »$/.test(s) && s.length > 4) return s.slice(2, -2).trim();
  for (const [a, b] of [['«', '»'], ['"', '"'], ['“', '”']]) if (entoure(a, b) && !s.slice(1, -1).includes(b)) return s.slice(1, -1).trim();
  return s;
}

/** Sépare le style des DM et la partie « Corrections de Sno ». */
function lireRegles(texte, { ou, maintenant, avertir }) {
  const lignes = enLignes(texte);
  // La dernière partie de ce nom : le document la met en bas.
  const debut = lignes.findLastIndex((l) => /^ {0,3}\S/.test(l) && /^(?:#+|\*\*)?\s*corrections? de sno\b/.test(C.sansAccents(l)));
  if (debut < 0) return { dm: texte.trim(), corrections: [] };
  const niveau = /^#+/.exec(lignes[debut].trim())?.[0].length ?? 6;
  let fin = lignes.findIndex((l, i) => i > debut && (/^#+(?=\s)/.exec(l)?.[0].length ?? 99) <= niveau);
  if (fin < 0) fin = lignes.length;

  const corrections = [];
  const perdues = []; // gardées dans le texte des règles, pour ne rien perdre
  let c = null;
  let date;
  const fermer = () => {
    if (!c) return;
    const avant = deshabiller(c.avant.join('\n'));
    const apres = c.apres && deshabiller(c.apres.join('\n'));
    if (avant && apres) corrections.push({ avant, apres, ...(c.date && { date: c.date }) });
    else { perdues.push(...c.lignes); avertir(`${ou}, ligne ${c.numero} : correction incomplète « ${court(c.lignes.join(' '))} », gardée dans le texte des règles.`); }
    c = null;
  };
  for (let i = debut + 1; i < fin; i++) {
    const l = lignes[i];
    const avant = ETIQUETTE_AVANT.exec(l);
    const apres = ETIQUETTE_APRES.exec(l);
    if (avant) {
      fermer();
      c = { avant: [avant[1]], apres: null, lignes: [l], numero: i + 1, date };
    } else if (apres && c && !c.apres) {
      c.apres = [apres[1]];
      c.lignes.push(l);
    } else if (c && (/^ {4}/.test(l) || (!l.trim() && c.apres && /^ {4}/.test(lignes[i + 1] ?? '')))) { // suite sur plusieurs lignes
      const suite = l.slice(4);
      (c.apres ?? c.avant).push(/^\s*\\/.test(suite) && etiquette(suite.replace(/^\s*\\+/, '')) ? suite.replace('\\', '') : suite);
      c.lignes.push(l);
    } else {
      fermer();
      if (!l.trim() || /^\|?[\s|:-]+\|?$/.test(l)) continue;
      const nu = l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '');
      const seule = lireDateLibre(nu.replace(/[[\]:]/g, ' ').replace(/^\s*le\s/, '').trim(), { maintenant, passe: true });
      if (seule) { date = D.jourDe(seule); continue; }
      const enTete = /^\[?(\d[\d/.-]{4,})\]?\s*[:–—-]?\s+(?=\S)/.exec(nu);
      const jour = enTete && lireDateLibre(enTete[1], { maintenant, passe: true });
      const corps = jour ? nu.slice(enTete[0].length) : nu;
      const cases = /^\|.*\|\s*$/.test(corps) ? corps.trim().slice(1, -1).split('|').map((x) => x.trim()) : null;
      const deuxParties = cases ? cases.slice(-2) : corps.split(/\s*(?:→|=>|->|⇒)\s*/);
      if (cases && /^avant$|^claude|avait ecrit/.test(simple(deuxParties[0]))) continue; // en-tête du tableau
      const [a, b] = deuxParties.map(deshabiller);
      if (deuxParties.length === 2 && a && b) corrections.push({ avant: a, apres: b, ...((jour || date) && { date: D.jourDe(jour || date) }) });
      else { perdues.push(l); avertir(`${ou}, ligne ${i + 1} : correction non comprise « ${court(l)} », gardée dans le texte des règles.`); }
    }
  }
  fermer();
  const dm = [...lignes.slice(0, debut), ...(perdues.length ? ['## Autres notes de correction', '', ...perdues, ''] : []), ...lignes.slice(fin)].join('\n').trim();
  return { dm, corrections };
}

// ---------- Tableaux Excel ----------

const ILLISIBLE = Symbol('illisible');

/** Le contenu simple d'une case : texte, nombre, Date, booléen, null ou ILLISIBLE. */
function contenu(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v.replace(/[\u200b\u2060\ufeff]/g, '').trim() || null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? ILLISIBLE : v;
  if (typeof v !== 'object') return v;
  if (v.richText) return contenu(v.richText.map((r) => r.text ?? '').join(''));
  if ('formula' in v || 'sharedFormula' in v) return v.result === undefined || v.result === null ? ILLISIBLE : contenu(v.result);
  if ('hyperlink' in v || 'text' in v) return contenu(v.text) ?? contenu(v.hyperlink);
  return ILLISIBLE; // #REF!, #N/A…
}

function lireCase(cellule) {
  const maitre = cellule.isMerged ? cellule.master : cellule;
  // Fusion en largeur : la valeur appartient à la première case. Fusion en hauteur : elle vaut pour chaque ligne.
  if (maitre !== cellule && maitre.col !== cellule.col) return null;
  return contenu(maitre.value);
}

/** Texte d'une case, quel que soit son type. */
const enTexte = (v) => {
  if (v instanceof Date) { const d = depuisMs(v.getTime()); return d.replace(/^(\d+)-(\d+)-(\d+)/, '$3/$2/$1'); }
  if (typeof v === 'boolean') return v ? 'oui' : 'non';
  return String(v).trim();
};

// Pour chaque champ, des formes d'en-tête de la plus sûre à la plus vague. Les noms en _ ne servent qu'aux contrôles.
const COLONNES_ARTISTES = {
  pseudo: [/^(?:pseudo|handle|compte|insta|instagram|nom d utilisateur|arobase)(?: insta| instagram)?$/, /^(?:artiste|lead|client|rappeur)s?$/, /\bpseudo\b/],
  nom: [/^(?:nom|prenom|blaze|nom d artiste|nom de scene|nom complet)$/, /^(?:nom|artiste)\b/],
  style: [/^(?:style|genre)s?\b/],
  auditeurs: [/auditeur|listener/, /spotify/],
  etape: [/^etape\b/, /^(?:statut|stade|phase|avancement)\b/],
  invitation: [/invit/, /\baccepte/],
  _dernier_auteur: [/^dernier a (?:parler|ecrire)|^qui a (?:parle|ecrit)|a parle en dernier|^dernier auteur/],
  _dernier_date: [/^(?:date|heure|jour) (?:du |de )?dernier|^dernier (?:message|contact|echange|dm)/],
  _calcul: [/prochaine relance|relance (?:le|prevue)|date.*relance|^abandon/],
  demande: [/demande|^ce qu il (?:veut|cherche)/],
  du_date: [/(?:date|echeance|pour le|quand).*(?:promesse|\bdoit\b|\bdu\b)|^(?:du|promis|dues?) (?:le|pour)/],
  du: [/\bdoi[st]\b|^dus?$|promesse|promis/],
  action_date: [/^(?:date|quand|echeance|jour)\b.*action|^action (?:le|date|prevue le)$/],
  action: [/^(?:prochaine )?action\b/, /action|^a faire|prochaine etape/],
  date_annoncee: [/date (?:donnee|annoncee|promise)|annoncee?/],
  reprise_le: [/reprise|fin de (?:la )?pause|pause jusqu/],
  relances: [/^(?:nb |nbre |nombre )?(?:de )?relances?\b/],
  prix_donne: [/prix|tarif/],
  lien_pack: [/lien|untitled|\bpack\b/],
  dossier: [/^dossier/],
  femme: [/femme|sexe/],
  trie_le: [/^trie le|^date.*\btri/],
  trie: [/\btriee?\b|a trier|^tri$/],
  particularites: [/particular/, /^(?:note|remarque|info|commentaire|detail)s?\b/],
};
const COLONNES_PRODS = {
  pseudo: [/^(?:artiste|pseudo|client|lead|compte|pour)$/, /^(?:artiste|pseudo)\b/],
  nom: [/^(?:prod|beat|instru|titre|nom|morceau)s?$/, /^(?:nom|titre)\b/, /^prod\b/],
  payee_le: [/^(?:date|jour|quand).*(?:paye|paiement)|^payee? (?:le|date)$/],
  date: [/^date$/, /^date\b|^(?:jour|le|quand)$/],
  type: [/^(?:type|licence|formule|offre)\b/],
  validee: [/valide|accepte|^ok\b/],
  prix: [/prix|montant|tarif/],
  payee: [/payee?|paiement|regle|encaisse/],
  lien: [/lien|fichier|url|untitled/],
};
const COLONNES_TODO = {
  quand: [/^(?:quand|date|moment|echeance)\b/],
  titre: [/^(?:a faire|quoi|tache|titre|to do|todo)\b/],
  detail: [/^(?:detail|note|precision)s?\b/],
  fait: [/^(?:fait|faite|ok|coche|statut)\b/],
};

/** Range les en-têtes d'une ligne : { champ: colonne }. Le meilleur nom gagne, chaque colonne sert une fois. */
function reconnaitre(entetes, definition) {
  const colonnes = {};
  const prises = new Set();
  const max = Math.max(...Object.values(definition).map((r) => r.length));
  for (let rang = 0; rang < max; rang++) {
    for (const [champ, formes] of Object.entries(definition)) {
      if (colonnes[champ] || !formes[rang]) continue;
      const trouvee = entetes.find((e) => !prises.has(e.col) && formes[rang].test(e.nom));
      if (trouvee) { colonnes[champ] = trouvee.col; prises.add(trouvee.col); }
    }
  }
  // « Date » toute seule : elle parle de la colonne juste à sa gauche.
  if (definition === COLONNES_ARTISTES) {
    for (const e of entetes.filter((x) => /^(?:date|le|quand)$/.test(x.nom) && !prises.has(x.col))) {
      const suite = { action: 'action_date', du: 'du_date', _dernier_auteur: '_dernier_date', _dernier_date: '_dernier_date' };
      const cible = suite[Object.keys(colonnes).find((c) => colonnes[c] === e.col - 1)];
      if (cible && !colonnes[cible]) { colonnes[cible] = e.col; prises.add(e.col); }
    }
  }
  return colonnes;
}

/** Trouve la ligne d'en-tête (10 premières lignes) et rend les lignes utiles. Null si pas de tableau reconnu. */
function lireTableau(feuille, definition, obligatoires, { ou, avertir }) {
  let tete = null;
  for (let r = 1; r <= Math.min(10, feuille.rowCount); r++) {
    const entetes = [];
    feuille.getRow(r).eachCell((cellule, col) => {
      const v = lireCase(cellule);
      if (v === null || v === ILLISIBLE) return;
      const texte = enTexte(v);
      if (texte.length <= 60) entetes.push({ col, texte, nom: texte === '@' ? 'pseudo' : simple(texte) });
    });
    const colonnes = reconnaitre(entetes, definition);
    const score = Object.keys(colonnes).length;
    if (score >= 2 && obligatoires.every((c) => colonnes[c]) && score > (tete?.score ?? 0)) tete = { r, colonnes, score, entetes };
  }
  if (!tete) return null;

  const connues = new Set(Object.values(tete.colonnes));
  const enTrop = new Map(tete.entetes.filter((e) => !connues.has(e.col)).map((e) => [e.col, { ...e, n: 0 }]));
  const sansTitre = new Map();
  const lignes = [];
  feuille.eachRow((rangee, numero) => {
    if (numero <= tete.r) return;
    const valeurs = {};
    let rempli = false;
    for (const [champ, col] of Object.entries(tete.colonnes)) {
      const v = lireCase(rangee.getCell(col));
      if (v === null || (typeof v === 'string' && estTiret(v))) continue;
      rempli = true;
      if (v === ILLISIBLE) {
        avertir(`${ou}, ligne ${numero} : case « ${tete.entetes.find((e) => e.col === col).texte} » illisible (erreur ou formule sans résultat).`);
        continue;
      }
      // Pour un lien, l'adresse compte plus que le texte affiché.
      const adresse = /^lien/.test(champ) && rangee.getCell(col).hyperlink;
      valeurs[champ] = adresse || v;
    }
    if (rempli) lignes.push({ numero, valeurs, rangee });
    rangee.eachCell((cellule, col) => {
      if (connues.has(col) || lireCase(cellule) === null) return;
      if (enTrop.has(col)) enTrop.get(col).n++;
      else sansTitre.set(col, (sansTitre.get(col) ?? 0) + 1);
    });
  });
  for (const e of enTrop.values()) if (e.n) avertir(`${ou} : colonne « ${e.texte} » non reprise (${pluriel(e.n, 'case remplie', 'cases remplies')}).`);
  if (sansTitre.size) avertir(`${ou} : ${pluriel([...sansTitre.values()].reduce((a, b) => a + b), 'case', 'cases')} hors des colonnes titrées, non reprises.`);
  return { lignes, colonnes: tete.colonnes, entetes: tete.entetes };
}

// ====================================================================

/**
 * Ouvre un classeur en ne lisant que les cases. exceljs plante sur les tableaux et les commentaires écrits par
 * openpyxl (Python), qui ne nous servent pas : on ne lui laisse pas les voir.
 */
async function ouvrirClasseur(octets) {
  const classeur = new ExcelJS.Workbook();
  const lecteur = classeur.xlsx;
  for (const partie of ['Table', 'Comment', 'Drawing', 'DrawingRels', 'VmlDrawing', 'Media']) lecteur[`_process${partie}Entry`] = async () => {};
  const lireLiens = lecteur._processWorksheetRelsEntry;
  lecteur._processWorksheetRelsEntry = async function (flux, modele, n) {
    await lireLiens.call(this, flux, modele, n);
    modele.worksheetRels[n] = modele.worksheetRels[n].filter((r) => r.Type.endsWith('/hyperlink'));
  };
  await lecteur.load(octets, { ignoreNodes: ['tableParts', 'drawing', 'legacyDrawing', 'picture', 'dataValidations', 'conditionalFormatting', 'extLst'] });
  if (!classeur.worksheets.length) throw new Error('aucun onglet');
  return classeur;
}

async function analyser(dossier, { maintenant = D.maintenant(), regles = R.NEUTRES, comptesInterdits = R.reglagesDeDepart(regles).comptes_interdits } = {}) {
  const { routines } = regles;
  const estTexteDeDepart = (cle, t) => R.estTexteDeDepart(cle, t, regles);
  const avertissements = [];
  const avertir = (t) => { if (!avertissements.includes(t)) avertissements.push(t); };
  /** Regroupe un même constat sur plusieurs artistes en une seule ligne, écrite à la fin. */
  const groupes = new Map();
  const grouper = (phrase, element) => groupes.set(phrase, (groupes.get(phrase) ?? new Set()).add(element));

  // ---------- Accès aux fichiers, en lecture seule ----------

  const lister = (rep) => { try { return fs.readdirSync(rep, { withFileTypes: true }); } catch { return []; } };
  const memeNom = (a, b) => C.sansAccents(a) === C.sansAccents(b);
  /** Retrouve un fichier ou dossier sans tenir compte de la casse ni des accents. */
  const trouver = (rep, ...noms) => noms.reduce((r, nom) => {
    const e = r && lister(r).find((x) => memeNom(x.name, nom));
    return e ? path.join(r, e.name) : null;
  }, rep);

  let racine = String(dossier ?? '').trim();
  let infos = null;
  try { infos = racine && fs.statSync(racine); } catch { /* signalé juste après */ }
  if (!infos) throw new ErreurMetier(`Ce dossier est introuvable : ${racine || 'aucun choisi'}. Choisis le dossier 2KSNO.`);
  if (!infos.isDirectory()) racine = path.dirname(racine); // il a pointé un fichier du dossier
  const MARQUES = ['MEMOIRE.xlsx', 'AUJOURDHUI.xlsx', 'clients'];
  if (!MARQUES.some((n) => trouver(racine, n))) {
    const dedans = trouver(racine, '2KSNO');
    if (dedans && MARQUES.some((n) => trouver(dedans, n))) racine = dedans;
    else avertir('Ce dossier ne ressemble pas au dossier 2KSNO : ni MEMOIRE.xlsx, ni AUJOURDHUI.xlsx, ni « clients ».');
  }
  const nomRelatif = (f) => path.relative(racine, f).split(path.sep).join('/');

  function lireOctets(fichier) {
    try {
      return fs.readFileSync(fichier);
    } catch (e) {
      const cause = ['EBUSY', 'EPERM', 'EACCES'].includes(e.code)
        ? "ouvert dans un autre programme ou protégé. Ferme-le, puis relance l'import" : `illisible (${e.code ?? e.message})`;
      avertir(`${nomRelatif(fichier)} : ${cause}.`);
      return null;
    }
  }

  async function lireClasseur(nom) {
    const fichier = trouver(racine, nom);
    if (!fichier) { avertir(`${nom} est absent du dossier.`); return null; }
    if (lister(racine).some((e) => memeNom(e.name, `~$${path.basename(fichier)}`))) {
      avertir(`${nom} est ouvert dans Excel : j'ai lu la dernière version enregistrée. Enregistre et ferme-le, puis relance si tu viens de le modifier.`);
    }
    const octets = lireOctets(fichier);
    if (!octets) return null;
    try {
      return await ouvrirClasseur(octets);
    } catch {
      avertir(`${nom} est abîmé ou n'est pas un vrai fichier Excel : rien n'en est repris.`);
      return null;
    }
  }

  // ---------- Pseudos ----------

  const interdits = new Set(comptesInterdits);
  /** Pseudo utilisable, ou null (signalé). */
  function lirePseudo(brut, ou) {
    const t = typeof brut === 'string' || typeof brut === 'number' ? String(brut).trim() : '';
    const p = C.normaliserPseudo(t) ?? C.normaliserPseudo(/@([a-z0-9._]+)/i.exec(t)?.[1]);
    if (!p) avertir(`${ou} : pseudo illisible « ${court(t || enTexte(brut ?? ''))} », laissé de côté.`);
    else if (interdits.has(p)) avertir(`@${p} est un compte interdit, laissé de côté.`);
    else return p;
    return null;
  }

  // ---------- Champs d'un artiste (tableau et fiche) ----------

  const RIEN = /^(?:rien|aucune?|neant|non|pas encore)$/;
  const lireTexte = (v) => { const t = enTexte(v); return estTiret(t) ? undefined : t; };
  const lireTexteOuRien = (v) => { const t = lireTexte(v); return t && RIEN.test(simple(t)) ? undefined : t; };
  const lireJour = (options) => (v) => {
    const d = lireDateLibre(v, { maintenant, ...options }) ?? (typeof v === 'string' ? dateDans(v, { maintenant }) : null);
    return d ? D.jourDe(d) : null;
  };
  const lireBool = (mots) => (v) => { const b = lireOuiNon(v, mots); return b === null ? null : Boolean(b); };
  // Chaque lecteur rend la valeur, null si illisible (signalé), undefined si la case veut dire « rien ».
  const lecteursArtiste = (options) => ({
    nom: lireTexte, style: lireTexte, demande: lireTexteOuRien, du: lireTexteOuRien, action: lireTexteOuRien,
    particularites: lireTexte, lien_pack: lireTexte, dossier: lireTexte,
    auditeurs: lireAuditeurs,
    invitation: lireBool(/accept/),
    femme: (v) => (/^(?:f|femme|elle|fille|meuf)$/.test(simple(v)) ? true : /^(?:h|m|homme|lui|mec)$/.test(simple(v)) ? false : lireBool()(v)),
    relances: (v) => {
      if (typeof v === 'number') return Number.isInteger(v) && v >= 0 ? v : null;
      const n = /^(\d{1,2})(?!\d)/.exec(simple(v));
      return n ? Number(n[1]) : lireOuiNon(v, /^relancee?$/);
    },
    prix_donne: (v) => (typeof v === 'number' ? v : lireTexteOuRien(v)),
    trie: lireBool(/trie/),
    trie_le: (v) => lireDateLibre(v, { maintenant, passe: true, ...options }),
    du_date: lireJour(options), action_date: lireJour(options), date_annoncee: lireJour(options), reprise_le: lireJour(options),
  });

  /** Traduit des cases brutes en champs d'artiste. */
  function lireFiche(valeurs, pseudo, ou, options = {}) {
    const lecteurs = lecteursArtiste(options);
    const a = {};
    for (const [champ, v] of Object.entries(valeurs)) {
      if (champ === 'etape') {
        const lue = lireEtape(enTexte(v));
        if (lue) a.etape = lue.etape;
        else a._etape_inconnue = enTexte(v);
        if (lue && !lue.sure) grouper(`étape « ${enTexte(v)} » comprise comme « ${lue.etape} »`, pseudo);
        if (lue?.etape === 'Pause' && !valeurs.reprise_le) {
          const reprise = dateDans(enTexte(v), { maintenant });
          if (reprise) a.reprise_le = D.jourDe(reprise);
        }
      } else if (lecteurs[champ]) {
        const lu = lecteurs[champ](v);
        if (lu === null) avertir(`${ou}, @${pseudo} : « ${NOMS_CHAMPS[champ] ?? champ} » non compris « ${court(enTexte(v))} », laissé de côté.`);
        else if (lu !== undefined) a[champ] = lu;
      }
    }
    // « relancer le 24/12 » dans une seule colonne. S'il y a une colonne de date et qu'elle est vide, c'est voulu.
    if (a.action && !valeurs.action_date && !options.colonneDate) {
      const d = dateDans(a.action, { maintenant });
      if (d) { a.action_date = D.jourDe(d); grouper("date de la prochaine action lue dans le texte de l'action", pseudo); }
    }
    return a;
  }

  // ---------- outils/etat.json : lu d'abord, il dit si le dossier vient de l'application ----------

  let etat = null;
  const fichierEtat = trouver(racine, 'outils', 'etat.json');
  if (!fichierEtat) avertir('outils/etat.json est absent : tâches et dernière connexion cherchées dans AUJOURDHUI.xlsx.');
  const octetsEtat = fichierEtat && lireOctets(fichierEtat);
  if (octetsEtat) {
    try { etat = JSON.parse(decoder(octetsEtat)); } catch { /* signalé juste après */ }
    if (!etat || typeof etat !== 'object') { etat = null; avertir('outils/etat.json est abîmé : rien n\'en est repris.'); }
  }
  const depuisApplication = etat?.format === FORMAT_APPLICATION;

  // ---------- MEMOIRE.xlsx ----------

  const artistes = new Map();
  const prods = [];
  const connexions = []; // [{date, ou}]

  const choisirFeuille = (classeur, nom, definition, obligatoires, autres = []) => {
    const lire = (f) => lireTableau(f, definition, obligatoires, { ou: `${classeur.fichier}, onglet « ${f.name} »`, avertir });
    const nommees = classeur.worksheets.filter((f) => nom.test(simple(f.name)));
    for (const f of nommees) { const t = lire(f); if (t) return { feuille: f, ...t }; }
    for (const f of nommees) avertir(`${classeur.fichier}, onglet « ${f.name} » : ligne d'en-tête introuvable dans les 10 premières lignes, onglet non repris.`);
    if (nommees.length) return null;
    const reste = classeur.worksheets.filter((f) => !autres.some((x) => x.test(simple(f.name))));
    for (const f of reste) {
      const t = lire(f);
      if (t) { avertir(`${classeur.fichier} : onglet « ${f.name} » pris à cause de ses colonnes.`); return { feuille: f, ...t }; }
    }
    return null;
  };
  const NOM_ARTISTES = /artiste|lead|contact|client/;
  const NOM_PRODS = /prod|vente|beat/;

  const memoire = await lireClasseur('MEMOIRE.xlsx');
  if (memoire) {
    memoire.fichier = 'MEMOIRE.xlsx';
    const options = { date1904: Boolean(memoire.properties?.date1904) };
    const tableau = choisirFeuille(memoire, NOM_ARTISTES, COLONNES_ARTISTES, ['pseudo'], [NOM_PRODS]);
    if (!tableau) avertir('MEMOIRE.xlsx : onglet « Artistes » introuvable.');
    const inverse = tableau && /^a trier|^pas trie/.test(simple(tableau.entetes.find((e) => e.col === tableau.colonnes.trie)?.texte ?? ''));
    for (const { numero, valeurs } of tableau?.lignes ?? []) {
      const ou = `MEMOIRE.xlsx, Artistes, ligne ${numero}`;
      const remplies = Object.keys(valeurs);
      if (!('pseudo' in valeurs)) { avertir(`${ou} : pas de pseudo, ligne laissée de côté « ${court(remplies.map((c) => enTexte(valeurs[c])).join(' | '))} ».`); continue; }
      // Une ligne qui n'a qu'un texte sans @ est un intertitre.
      if (remplies.length === 1 && typeof valeurs.pseudo === 'string' && !C.normaliserPseudo(valeurs.pseudo)) { avertir(`${ou} : intertitre « ${court(valeurs.pseudo)} » non repris.`); continue; }
      const pseudo = lirePseudo(valeurs.pseudo, ou);
      if (!pseudo) continue;
      const a = lireFiche(valeurs, pseudo, 'MEMOIRE.xlsx', { ...options, colonneDate: Boolean(tableau.colonnes.action_date) });
      // Avec une colonne « Trié le », « Trié » n'est qu'un calcul du jour de l'export.
      if (tableau.colonnes.trie_le) delete a.trie;
      else if (inverse && 'trie' in a) a.trie = !a.trie;
      if (valeurs._dernier_auteur) a._dernier_auteur = enTexte(valeurs._dernier_auteur);
      if (valeurs._dernier_date) a._dernier_date = lireDateLibre(valeurs._dernier_date, { maintenant, passe: true, ...options });
      if (artistes.has(pseudo)) avertir(`${ou} : @${pseudo} apparaît deux fois, la première ligne est gardée et complétée.`);
      artistes.set(pseudo, { ...a, ...artistes.get(pseudo) });
    }

    const ventes = choisirFeuille(memoire, NOM_PRODS, COLONNES_PRODS, ['pseudo', 'nom'], [NOM_ARTISTES]);
    if (!ventes) avertir('MEMOIRE.xlsx : onglet « Prods » introuvable.');
    for (const { numero, valeurs } of ventes?.lignes ?? []) {
      const ou = `MEMOIRE.xlsx, Prods, ligne ${numero}`;
      if (!valeurs.pseudo || !valeurs.nom) { avertir(`${ou} : il manque ${valeurs.pseudo ? 'le nom de la prod' : "l'artiste"}, ligne laissée de côté « ${court(Object.values(valeurs).map(enTexte).join(' | '))} ».`); continue; }
      const pseudo = lirePseudo(valeurs.pseudo, ou);
      if (!pseudo) continue;
      const p = { pseudo, nom: enTexte(valeurs.nom) };
      const lire = (champ, fn) => {
        if (!(champ in valeurs)) return;
        const lu = fn(valeurs[champ]);
        if (lu === null) avertir(`${ou}, « ${p.nom} » : ${NOMS_CHAMPS[champ] ?? champ} non compris « ${court(enTexte(valeurs[champ]))} », laissé de côté.`);
        else if (lu !== undefined) p[champ] = lu;
      };
      lire('date', lireJour(options));
      lire('type', lireTexte);
      lire('validee', lireBool(/valid|accept/));
      lire('prix', lireMontant);
      lire('payee', (v) => {
        const quand = lireJour(options)(v); // « payée le 12/12 », ou juste une date
        const oui = quand && (v instanceof Date || typeof v === 'number') ? 1 : lireOuiNon(v, /paye|regle|encaisse/) ?? (quand ? 1 : null);
        if (oui && quand) p.payee_le = quand;
        return oui === null ? null : Boolean(oui);
      });
      lire('payee_le', lireJour(options));
      lire('lien', lireTexte);
      prods.push(p);
    }
  }

  // ---------- clients/<pseudo>/ ----------

  const messages = [];
  const dossierClients = trouver(racine, 'clients');
  if (!dossierClients) avertir('Le dossier « clients » est absent : aucune discussion reprise.');
  let discussions = 0;
  for (const e of dossierClients ? lister(dossierClients) : []) {
    if (!e.isDirectory()) { if (!/^(?:\.|desktop\.ini|thumbs\.db)/i.test(e.name)) avertir(`clients/${e.name} : fichier hors d'un dossier d'artiste, non repris.`); continue; }
    if (/^_mod[eè]le?$/i.test(e.name.normalize('NFC'))) continue;
    const rep = path.join(dossierClients, e.name);
    const pseudo = lirePseudo(e.name.replace(/^~|~$/g, ''), `clients/${e.name}`);
    if (!pseudo) continue;
    const contenus = lister(rep);
    if (!artistes.has(pseudo)) {
      artistes.set(pseudo, {});
      if (memoire) grouper("a un dossier mais n'est pas dans MEMOIRE.xlsx : étape à vérifier", pseudo);
    }
    const a = artistes.get(pseudo);

    const fiche = trouver(rep, 'fiche.md');
    // Dans un export de l'application, la fiche ne fait que répéter le tableau.
    const octetsFiche = fiche && !(depuisApplication && memoire) && lireOctets(fiche);
    if (octetsFiche) lireFicheMd(decoder(octetsFiche), pseudo, a, nomRelatif(fiche));

    const discussion = trouver(rep, 'discussion.md');
    const octets = discussion && lireOctets(discussion);
    if (octets) {
      discussions++;
      for (const m of lireDiscussion(decoder(octets), { ou: nomRelatif(discussion), noms: [pseudo, a.nom, C.pseudoCourt(pseudo)], maintenant, avertir })) messages.push({ pseudo, ...m });
    } else if (!discussion) grouper('a un dossier sans discussion.md', pseudo);

    // On garde le chemin seulement s'il y a autre chose à y retrouver (des prods, par exemple).
    const reste = contenus.filter((x) => ![discussion, fiche].includes(path.join(rep, x.name)) && !(x.isDirectory() && !lister(path.join(rep, x.name)).length));
    if (reste.length) a.dossier ??= rep;
  }

  /** fiche.md : complète le tableau, ne le remplace jamais. */
  function lireFicheMd(texte, pseudo, a, ou) {
    const valeurs = {};
    let dansProds = false;
    let titre = null;
    const lignesProds = [];
    enLignes(texte).forEach((brute, i) => {
      if (!brute.trim() || /^\|?[\s|:-]+\|?$/.test(brute)) return;
      const estTitre = /^#+\s/.test(brute);
      const ligne = brute.replace(/^\s*(?:#+|[-*•]|\|)\s+/, '').replace(/\*\*/g, '').replace(/\|\s*$/, '').trim();
      const m = /^([^:|]{2,50}?)\s*[:|]\s*(.*)$/.exec(ligne);
      const champDe = (nom) => Object.keys(reconnaitre([{ col: 1, nom: simple(nom) }], COLONNES_ARTISTES))[0];
      const estProds = (nom) => /^prods?\b/.test(simple(nom));
      if (estTitre) {
        dansProds = estProds(ligne);
        titre = m ? null : champDe(ligne);
        if (!m || i === 0) return;
      }
      if (m && estProds(m[1])) { dansProds = true; if (m[2] && !estTiret(m[2])) lignesProds.push(...m[2].split(/\s*[;]\s*/)); return; }
      const champ = m && champDe(m[1]);
      if (champ && !(dansProds && /^\s+[-*•]/.test(brute))) {
        dansProds = false;
        if (m[2] && !estTiret(m[2])) valeurs[champ] ??= m[2];
      } else if (dansProds && /^\s*(?:[-*•|]|\d+[.)])/.test(brute)) lignesProds.push(ligne);
      else if (titre && !valeurs[titre]) valeurs[titre] = ligne;
      else if (!/^(?:refaite?|mise? a jour|genere|fiche)\b/.test(simple(ligne)) && C.normaliserPseudo(ligne) !== pseudo) avertir(`${ou}, ligne ${i + 1} : non comprise « ${court(ligne)} ».`);
    });
    delete valeurs.pseudo;
    const f = lireFiche(valeurs, pseudo, ou);
    if (!a.etape) a._etape_inconnue ??= f._etape_inconnue;
    for (const [champ, v] of Object.entries(f)) {
      if (champ.startsWith('_') || champ === 'trie') continue;
      if (a[champ] === undefined) {
        // `du` et `demande` vides dans le tableau : la fiche est peut-être en retard. On complète, en le disant.
        a[champ] = v;
        if (memoire && artistes.has(pseudo) && Object.keys(a).length > 1) grouper(`« ${NOMS_CHAMPS[champ] ?? champ} » pris dans fiche.md, vide dans le tableau`, pseudo);
      } else if (C.normaliser(a[champ]) !== C.normaliser(v)) {
        avertir(`${ou} : « ${NOMS_CHAMPS[champ] ?? champ} » est « ${court(v)} », le tableau dit « ${court(a[champ])} ». Le tableau est gardé.`);
      }
    }
    for (const l of lignesProds.filter((x) => x && !RIEN.test(simple(x)))) {
      const nom = l.split(/\s+[·|–—-]\s+|\s*,\s+|\s*\(/)[0].trim();
      const connue = prods.some((p) => p.pseudo === pseudo && (C.normaliser(p.nom) === C.normaliser(nom) || (simple(p.nom) && simple(l).startsWith(simple(p.nom)))));
      if (connue || !nom) continue;
      const suite = l.slice(nom.length);
      const p = { pseudo, nom };
      const date = dateDans(suite, { maintenant, passe: true });
      const prix = /\d\s*(?:€|euro|eur\b)/i.test(suite) ? lireMontant(suite) : null;
      if (date) p.date = D.jourDe(date);
      if (prix !== null) p.prix = prix;
      if (/\bvalidee?\b/.test(simple(suite)) && !/\b(?:pas|non) validee?\b/.test(simple(suite))) p.validee = true;
      if (/\bpayee?\b/.test(simple(suite)) && !/\b(?:pas|non) payee?\b/.test(simple(suite))) p.payee = true;
      prods.push(p);
      avertir(`${ou} : prod « ${nom} » absente de l'onglet Prods, reprise depuis la fiche. À vérifier.`);
    }
  }

  // ---------- regles/ ----------

  let corrections = [];
  const textes = {};
  const lireRegle = (nom) => { const f = trouver(racine, 'regles', nom); const o = f && lireOctets(f); return o ? decoder(o) : null; };
  const dm = lireRegle('dm.md');
  if (dm === null) avertir('regles/dm.md est absent : les règles du document sont gardées.');
  else {
    const lu = lireRegles(dm, { ou: 'regles/dm.md', maintenant, avertir });
    corrections = lu.corrections;
    if (lu.dm && !estTexteDeDepart('dm', lu.dm)) textes.dm = lu.dm;
  }

  // ---------- Contenu d'etat.json : tâches, coches, connexion ----------

  const taches = [];
  const coches = []; // [{nom, date|null}]
  const colles = [];
  if (etat) explorerEtat(etat, '');

  function genre(cle) {
    const c = simple(String(cle).replace(/([a-z])([A-Z])/g, '$1 $2'));
    if (/^(?:format|version|genere|genere le)$/.test(c)) return 'ignore';
    if (c === 'messages colles') return 'colles';
    if (/connexion|\breleves?\b|dernier (?:passage|scan)/.test(c)) return 'connexion';
    if (/\bcoche|\bfait|\bdone\b|\btermine/.test(c)) return 'coches';
    if (/\btaches?\b|to ?do|rappel|a faire|agenda/.test(c)) return 'taches';
    if (/propos/.test(c)) return 'propositions';
    return null;
  }

  function explorerEtat(objet, chemin) {
    for (const [cle, v] of Object.entries(objet)) {
      if (v === null || v === '' || (typeof v === 'object' && !Object.keys(v).length)) continue;
      const ici = chemin ? `${chemin}.${cle}` : cle;
      const type = genre(cle);
      const nonCompris = () => avertir(`outils/etat.json : « ${ici} » non compris, non repris « ${court(JSON.stringify(v))} ».`);
      if (type === 'ignore') continue;
      if (type === 'connexion') {
        const feuilles = (x) => (x && typeof x === 'object' ? Object.values(x).flatMap(feuilles) : [x]);
        const dates = feuilles(v).map((x) => {
          if (typeof x === 'number' && x > 1e9) return D.maintenant(new Date(x > 1e11 ? x : x * 1000)); // secondes ou millisecondes
          return typeof x === 'string' ? lireDateLibre(x, { maintenant, passe: true }) : null;
        }).filter(Boolean);
        if (dates.length) connexions.push(...dates.map((date) => ({ date, ou: 'outils/etat.json' })));
        else nonCompris();
      } else if (type === 'propositions') {
        avertir(`outils/etat.json : ${pluriel(Object.keys(v).length, 'proposition en cours non reprise', 'propositions en cours non reprises')}. À redemander à Claude après l'import.`);
      } else if (type === 'colles' && Array.isArray(v)) colles.push(...v);
      else if (type === 'coches') lireCoches(v, null, nonCompris);
      else if (type === 'taches') lireTaches(v, ici, nonCompris);
      else if (typeof v === 'object' && !Array.isArray(v)) explorerEtat(v, ici);
      else nonCompris();
    }
  }

  function lireCoches(v, date, nonCompris) {
    if (Array.isArray(v)) {
      for (const x of v) {
        if (typeof x === 'string' || typeof x === 'number') coches.push({ nom: String(x), date });
        else if (x && typeof x === 'object') {
          const nom = x.titre ?? x.tache ?? x.id ?? x.cle ?? x.nom;
          if (nom === undefined) nonCompris();
          else coches.push({ nom: String(nom), date: lireDateLibre(x.date ?? x.le ?? x.fait_le, { maintenant, passe: true }) ?? date });
        }
      }
    } else if (v && typeof v === 'object') {
      for (const [cle, x] of Object.entries(v)) {
        const jour = lireDateLibre(cle, { maintenant, passe: true });
        if (jour) lireCoches(x, D.jourDe(jour), nonCompris);
        else if (x === true || x === 1) coches.push({ nom: cle, date });
        else if (typeof x === 'string' && lireDateLibre(x, { maintenant, passe: true })) coches.push({ nom: cle, date: lireDateLibre(x, { maintenant, passe: true }) });
        else if (x && typeof x === 'object') lireCoches(x, date, nonCompris);
        else if (x !== false && x !== 0 && x !== null) nonCompris();
      }
    } else nonCompris();
  }

  function lireTaches(v, chemin, nonCompris) {
    if (Array.isArray(v)) { v.forEach((x) => lireTache(x, {}, chemin)); return; }
    if (typeof v !== 'object') { nonCompris(); return; }
    if (Object.keys(v).some((k) => genre(k))) { explorerEtat(v, chemin); return; }
    for (const [cle, x] of Object.entries(v)) {
      const date = lireDateLibre(cle, { maintenant });
      if (date) {
        const jour = D.jourDe(date);
        const elements = Array.isArray(x) ? x : [x];
        if (elements.every((y) => y && typeof y === 'object' && !Object.values(y).every((z) => typeof z === 'boolean'))) elements.forEach((y) => lireTache(y, { date: jour }, chemin));
        else if (jour < D.jourDe(maintenant) || !elements.every((y) => typeof y === 'string')) lireCoches(x, jour, nonCompris); // jour passé : ce qui a été coché
        else elements.forEach((y) => lireTache(y, { date: jour }, chemin));
      } else if (typeof x === 'boolean') lireTache({ titre: cle, fait: x }, {}, chemin);
      else if (typeof x === 'string' && lireDateLibre(x, { maintenant })) lireTache({ titre: cle, date: x }, {}, chemin);
      else lireTache(x, { id: cle }, chemin);
    }
  }

  function lireTache(x, base, chemin) {
    const CLES = {
      titre: /^(?:titre|quoi|tache|texte|nom|label|title|a faire|action|libelle|rappel|text)$/, date: /^(?:date|quand|pour|pour le|le|echeance|jour|due)$/,
      detail: /^(?:details?|notes?|description|infos?)$/, pseudo: /^(?:pseudo|artiste|compte|qui)$/, id: /^(?:id|cle|key|uid)$/,
      fait: /^(?:faite?|coche|cochee|done|terminee?|statut|etat)$/, fait_le: /^(?:faite? le|cochee? le)$/, ignore: /^(?:creee?(?: le)?|ajoutee?(?: le)?|type|source|ordre)$/,
    };
    const t = { ...base };
    if (typeof x === 'string') t.titre = x;
    else if (x && typeof x === 'object' && !Array.isArray(x)) {
      for (const [cle, v] of Object.entries(x)) {
        const champ = Object.keys(CLES).find((c) => CLES[c].test(simple(cle)));
        if (!champ) { if (v !== null && v !== '') avertir(`outils/etat.json : « ${chemin} », champ « ${cle} » non repris.`); } else if (t[champ] === undefined) t[champ] = v;
      }
    }
    if (typeof t.titre !== 'string' || !t.titre.trim()) { avertir(`outils/etat.json : tâche sans titre dans « ${chemin} » « ${court(JSON.stringify(x))} ».`); return; }
    const tache = { id: t.id, titre: t.titre.trim(), date: null };
    if (t.date === undefined && typeof x === 'string') {
      const d = dateDans(tache.titre, { maintenant });
      if (d) tache.date = D.jourDe(d);
      tache.titre = tache.titre.replace(/^\s*(?:le\s+)?\d{1,4}[/-]\d{1,2}(?:[/-]\d{1,4})?\s*[:·–—-]?\s*/, '') || tache.titre;
    } else if (t.date !== undefined && t.date !== null && t.date !== '') {
      const d = lireDateLibre(t.date, { maintenant });
      if (d) tache.date = D.jourDe(d);
      else if (estRoutine(tache.titre, t.date)) return;
      else avertir(`outils/etat.json : date non comprise « ${court(t.date)} » pour la tâche « ${court(tache.titre)} », mise sans date.`);
    }
    if (t.detail) tache.detail = String(t.detail);
    if ('pseudo' in t) tache.pseudo = t.pseudo ? C.normaliserPseudo(t.pseudo) : null;
    else tache.pseudo = pseudoCite(tache.titre);
    const quand = [t.fait_le, t.fait].map((v) => (typeof v === 'string' || typeof v === 'number') && lireDateLibre(v, { maintenant, passe: true })).find(Boolean);
    if (quand || t.fait_le || (t.fait !== undefined && t.fait !== null && t.fait !== '' && lireOuiNon(t.fait, /fait|termine|coche/))) tache.fait_le = quand || jourFait(tache);
    taches.push(tache);
  }

  /** Le seul artiste cité dans un titre, s'il n'y en a qu'un. */
  function pseudoCite(titre) {
    const cites = new Set([...titre.toLowerCase().matchAll(/@([a-z0-9._]*[a-z0-9_])/g)].map((m) => m[1]));
    return cites.size === 1 ? [...cites][0] : null;
  }
  /** Faite, sans qu'on sache quand : au plus tard aujourd'hui. */
  function jourFait(t) { return [t.date ?? D.jourDe(maintenant), D.jourDe(maintenant)].sort()[0]; }
  function estRoutine(titre, quand = '') {
    const t = simple(titre);
    return routines.some((r) => r.cle === titre || simple(r.cle) === t || simple(r.titre) === t || (quand && simple(r.moment ?? '') === simple(quand)))
      || /^(?:prods?|point|packs?|contenu|bilan|artistes|messages|premiers messages|matin|midi|soir|apres midi|journee|lundi|\d{1,2} ?h)$/.test(t);
  }

  for (const { nom, date } of coches) {
    const t = taches.find((x) => String(x.id) === nom || C.normaliser(x.titre) === C.normaliser(nom));
    if (t) t.fait_le ??= date ?? jourFait(t);
    else if (!estRoutine(nom)) avertir(`outils/etat.json : « ${court(nom)} » est coché mais ne correspond à aucune tâche connue, non repris.`);
  }

  // ---------- AUJOURDHUI.xlsx : en complément ----------

  const petit = await lireClasseur('AUJOURDHUI.xlsx');
  if (petit) {
    petit.fichier = 'AUJOURDHUI.xlsx';
    let jourFeuille = null;
    for (const f of petit.worksheets) {
      for (let r = 1; r <= Math.min(3, f.rowCount); r++) {
        f.getRow(r).eachCell((cellule) => {
          const v = lireCase(cellule);
          if (typeof v !== 'string' || v.length > 100) return;
          const d = dateDans(v, { maintenant, passe: true });
          if (!d) return;
          if (/relev|connexion/.test(simple(v))) { if (!connexions.length) connexions.push({ date: d, ou: 'AUJOURDHUI.xlsx' }); } else if (r <= 2) jourFeuille ??= D.jourDe(d);
        });
      }
    }
    const todo = choisirFeuille(petit, /to ?do|taches?|a faire/, COLONNES_TODO, ['titre', 'quand'], [/aujourd/]);
    if (!todo) avertir('AUJOURDHUI.xlsx : onglet « To-do » introuvable.');
    for (const { numero, valeurs, rangee } of todo?.lignes ?? []) {
      const ou = `AUJOURDHUI.xlsx, To-do, ligne ${numero}`;
      if (!valeurs.titre) { avertir(`${ou} : pas de titre, laissée de côté.`); continue; }
      const titre = enTexte(valeurs.titre);
      const q = valeurs.quand === undefined ? '' : enTexte(valeurs.quand);
      const s = simple(q);
      const t = { titre, date: null, pseudo: pseudoCite(titre) };
      if (valeurs.detail !== undefined) t.detail = enTexte(valeurs.detail);
      const fait = estVert(rangee.getCell(1)) || (valeurs.fait !== undefined && lireOuiNon(valeurs.fait, /fait/));

      const connue = taches.find((x) => C.normaliser(x.titre) === C.normaliser(titre));
      if (connue) { if (fait) connue.fait_le ??= jourFeuille ?? jourFait(connue); continue; }
      const date = lireJour()(valeurs.quand ?? '');
      if (date) t.date = date;
      else if (/^aujourd/.test(s)) {
        t.date = jourFeuille;
        if (!jourFeuille) avertir(`${ou} : « Aujourd'hui », mais la date du tableau est introuvable. « ${court(titre)} » mise sans date.`);
      } else if (s === 'demain' && jourFeuille) t.date = D.ajouterJours(jourFeuille, 1);
      else if (routines.some((r) => simple(r.moment ?? '') === s) || /^(?:matin|midi|apres midi|soir|lundi|(?:dans la )?journee|\d{1,2} ?h(?:\d\d)?)$/.test(s)) {
        // La routine de l'application prend le relais. On signale seulement ce qui n'y est pas.
        const mots = (x) => new Set(simple(x).split(' ').filter((m) => m.length > 3));
        const commun = [...mots(`${titre} ${valeurs.detail ?? ''}`)].some((m) => routines.some((r) => mots(`${r.titre} ${r.detail ?? ''}`).has(m)));
        if (!commun && !estRoutine(titre)) avertir(`${ou} : routine « ${court(titre)} » inconnue de l'application, non reprise.`);
        continue;
      } else if (s && !/^sans date/.test(s)) avertir(`${ou} : « ${q} » sans date précise, « ${court(titre)} » mise sans date.`);
      else if (!s) avertir(`${ou} : pas de date, « ${court(titre)} » mise sans date.`);
      if (fait) t.fait_le = jourFeuille ?? jourFait(t);
      taches.push(t);
    }
  }

  // ---------- Règles venant de l'application ----------

  for (const cle of Object.keys(TEXTES).filter((c) => c !== 'dm')) {
    const t = lireRegle(`${cle}.md`);
    if (t === null || estTexteDeDepart(cle, t)) continue;
    if (depuisApplication) textes[cle] = t.trim();
    else grouper("non repris : ces règles parlent de l'ancien outil, l'application a déjà celles du document", `regles/${cle}.md`);
  }

  // ---------- Assemblage et contrôles ----------

  const parArtiste = Map.groupBy(messages, (m) => m.pseudo);
  for (const c of colles) {
    const m = (parArtiste.get(c?.pseudo) ?? []).find((x) => x.auteur === c.auteur && x.date === c.date && !x.colle);
    if (m) m.colle = true;
  }

  const listeArtistes = [...artistes].map(([pseudo, a]) => {
    const { _etape_inconnue: inconnue, _dernier_auteur: auteur, _dernier_date: date, ...champs } = a;
    const siens = parArtiste.get(pseudo) ?? [];
    if (!champs.etape) {
      champs.etape = siens.length ? 'Pack envoyé' : 'À contacter';
      if (inconnue) grouper(`étape « ${inconnue} » inconnue, mise à « ${champs.etape} » : à corriger dans l'application`, pseudo);
      else grouper(`sans étape connue, ${siens.length ? 'mis à « Pack envoyé »' : 'mis à « À contacter »'}`, pseudo);
    }
    if (champs.etape === 'Pause' && !champs.reprise_le) grouper('en pause sans date de reprise : il ne remontera pas tout seul', pseudo);
    // Le tableau connaît un message que la discussion n'a pas.
    const dernier = siens.reduce((d, m) => (!d || m.date >= d.date ? m : d), null);
    if (date && (!dernier || D.jourDe(date) > D.jourDe(dernier.date))) {
      avertir(`@${pseudo} : le tableau parle d'un message du ${D.court(date, maintenant)}${auteur ? ` (${court(auteur, 20)})` : ''}, ${dernier ? 'absent de sa discussion' : 'mais il n\'a pas de discussion'}.`);
    } else if (!siens.length && !['À contacter', 'Abandonné', 'Pause'].includes(champs.etape)) grouper('suivi mais aucun message retrouvé', pseudo);
    return { pseudo, ...champs };
  });

  let derniere = null;
  for (const { date, ou } of connexions) {
    const complete = date.length === 10 ? `${date} 00:00` : date;
    if (complete > D.ajouterMinutes(maintenant, 75)) avertir(`${ou} : dernière connexion dans le futur (${complete}), laissée de côté.`);
    else if (!derniere || complete > derniere) derniere = complete;
  }
  if (!derniere) avertir('Date de la dernière connexion Instagram introuvable.');

  for (const t of taches) if (interdits.has(t.pseudo)) t.pseudo = null;
  for (const [phrase, elements] of groupes) {
    const l = [...elements];
    avertir(l[0].includes('/') ? `${l.join(', ')} ${phrase}.` : `${arobases(l)} : ${phrase}.`);
  }

  const n = (l, mot, mots) => pluriel(l.length ?? l, mot, mots);
  const connus = listeArtistes;
  return {
    artistes: connus,
    messages,
    prods,
    taches: taches.map(({ id, ...t }) => t),
    corrections,
    textes,
    derniere_connexion: derniere,
    avertissements,
    resume: connus.length + messages.length + prods.length + taches.length + corrections.length === 0
      ? 'Rien à reprendre dans ce dossier.'
      : `${n(connus, 'artiste')}, ${n(messages, 'message')} dans ${n(discussions, 'discussion')}, ${n(prods, 'prod')}, ${n(taches, 'tâche')}, ${n(corrections, 'correction')}`
        + `${avertissements.length ? `. ${n(avertissements, 'point à vérifier', 'points à vérifier')}` : ''}.`,
  };
}

const NOMS_CHAMPS = {
  etape: 'étape', invitation: 'invitation acceptée', du: 'ce que Sno lui doit', du_date: 'date de la promesse', action: 'prochaine action',
  action_date: "date de l'action", date_annoncee: 'date donnée', reprise_le: 'reprise', prix_donne: 'prix donné', particularites: 'particularités',
  lien_pack: 'lien du pack', trie: 'trié', trie_le: 'trié le', payee: 'payée', payee_le: 'date de paiement', validee: 'validée',
};

/** La barre verte d'une ligne (« fait »). Une couleur de thème ne se lit pas : on dit non. */
function estVert(cellule) {
  const argb = cellule.fill?.type === 'pattern' && cellule.fill.pattern === 'solid' ? cellule.fill.fgColor?.argb : null;
  const m = /^(?:[0-9a-f]{2})?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(argb ?? '');
  if (!m) return false;
  const [r, v, b] = m.slice(1).map((x) => parseInt(x, 16));
  return v > r + 20 && v > b + 20;
}

module.exports = {
  analyser, FORMAT_APPLICATION, aProteger, etiquette,
  // pour les tests
  lireDateLibre, dateDans, lireOuiNon, lireAuditeurs, lireMontant, lireEtape, lireDiscussion, lireRegles, decoder,
};
