'use strict';
// Relecture d'un message avant envoi. Les prix et les noms à ne pas citer viennent des réglages.

const LIEN = /(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|fr|net|io|stream|link|app|me|co|gg|be)\/\S*/gi;
// Un « ? » collé à la fin d'un lien reste une question.
const sansLiens = (t) => t.replace(LIEN, (l) => (/\?[?!]*$/.test(l) ? ' ? ' : ' '));
const echapper = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mot = (source) => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`, 'iu');

const NOMBRE = '(?:\\d{1,3}(?:[ .\\u00a0\\u202f]\\d{3})+|\\d+)(?:[.,]\\d{1,2})?';
const DEVISE = '(?:€|(?:euros?|eur|balles)(?![\\p{L}]))';
const MONTANTS = new RegExp(`(?<![\\d.,])${NOMBRE}(?:\\s*(?:/|-|ou)\\s*${NOMBRE})*\\s*${DEVISE}|€\\s*${NOMBRE}`, 'giu');

/** Les prix écrits sans € (« à 20 », « 30e »). Moins sûr : sert seulement à avertir. */
const prixSansSigne = (t) => PRIX_SANS_SIGNE.flatMap((r) => [...sansLiens(t).matchAll(r)].map((m) => Number(m[1])));
const sansAccents = (t) => t.normalize('NFD').replace(/\p{M}/gu, '');

/** Tous les montants en euros du texte, y compris « 60 / 70 / 80 € ». */
function montants(texte) {
  const trouves = [];
  for (const [bloc] of sansLiens(texte).matchAll(MONTANTS)) {
    for (const [n] of bloc.matchAll(new RegExp(NOMBRE, 'g'))) {
      trouves.push(Number(n.replace(/[ .\u00a0\u202f](?=\d{3}(?!\d))/g, '').replace(',', '.')));
    }
  }
  return trouves;
}

const DIS_MOI = mot("dis[\\s'\\-‐‑‒–—]*moi");
const FREROT = mot('fr[eéèê]ro(?:t|ts)?');
const MIX = mot('mix(?:e|er|é|age|es)?|master(?:ing|iser)?');
const VU_MESSAGE = mot("(?:tu as|t'as|as[- ]tu|t'avais|tu a|t'aurais|tu aurais)(?: bien| pas| pu| déjà)* (?:vu|voir|eu|reçu|recu|lu|lire) (?:mon|mes|le|les)(?: petit| dernier)? (?:message|messages|msg|dm)");
const CADEAU = mot("gratuit(?:e|es|s|ement)?|gratos|cadeaux?|offert(?:e|es|s)?|(?:te |t')(?:l'|la |les )?offre|remises?|réductions?|réduc|promo");
// « comme promis » ou « je t'avais promis » parlent d'une promesse déjà faite.
const PROMESSE = mot("promets(?! (?:rien|pas))|promettre|promesse|(?<!comme |avais |ai |avait )promis|garantis|sans faute");
const POURCENT = /(?<![\d.,])(?!100\s*%)\d+(?:[.,]\d+)?\s*%/;
const PRIX_SANS_SIGNE = [
  /(?:fai[st]|fasse|faire|laisse|laisser|passe|passer|vend[s]?|vendre|cède)(?![\p{L}])[^.?!\n]{0,25}(?<![\p{L}])à (\d{2,4})(?![\d.,]*\d|\s*(?:h|min|bpm|%|€|euros?|eur|balles|sons?|prods?)(?![\p{L}]))/giu,
  /(?<![\p{L}\p{N}.,])(\d{2,4})\s?e(?![\p{L}\p{N}])/giu,
];
const DATEE = /quand|quel jour|d'ici|demain|ce soir|semaine|week[ -]?end|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche/i;
const INVITE_MAQUETTE = /(?:envoi|envoy|balanc|partag|fais[- ](?:moi )?(?:tourner|écouter|passer))[^.?!\n]*maquette/iu;
const CROCHETS = /[[\]]/;

/**
 * options.artiste : {femme, etape} ; options.reglages : {prix_autorises, noms_interdits} ;
 * options.dernier_lui : texte du dernier message de l'artiste (pour le mix) ;
 * options.phrases : [{ motif, message }], les phrases à éviter du fichier de règles. Jamais écrites ici : ce code est public.
 */
function verifier(texte, { artiste = {}, reglages, dernier_lui = '', phrases = [] } = {}) {
  const erreurs = [];
  const avertissements = [];
  const t = String(texte ?? '').normalize('NFC').replace(/[’‘ʼ]/g, "'").trim();
  if (!t) return { erreurs: ['le texte est vide'], avertissements };

  if (t.includes('🔥')) erreurs.push('🔥 est interdit : utilise ⌨️');
  if (DIS_MOI.test(t)) erreurs.push('« dis-moi » est interdit : écris « tu me dis »');
  for (const nom of reglages.noms_interdits) {
    if (mot(echapper(sansAccents(nom))).test(sansAccents(t))) erreurs.push(`ne jamais citer ${nom}`);
  }
  const prix = montants(t);
  for (const p of new Set(prix)) {
    if (!reglages.prix_autorises.includes(p)) erreurs.push(`${String(p).replace('.', ',')} € n'est pas dans la grille des prix`);
  }
  if (artiste.femme && FREROT.test(t)) erreurs.push('pas de « frérot » pour elle');
  const questions = (sansLiens(t).match(/\?[\s?!]*/g) ?? []).length;
  if (questions > 1) erreurs.push(`${questions} questions : une seule par message`);
  for (const { motif, message } of phrases) if (new RegExp(motif, 'iu').test(t)) erreurs.push(message);

  if (CROCHETS.test(t)) avertissements.push('des [crochets] restent à remplir');
  const sousEntendus = prixSansSigne(t);
  for (const p of new Set(sousEntendus)) {
    if (!reglages.prix_autorises.includes(p)) avertissements.push(`${p} : si c'est un prix, il n'est pas dans la grille`);
  }
  if (CADEAU.test(t) || POURCENT.test(t)) avertissements.push("cadeau ou remise : c'est Sno qui décide");
  if (PROMESSE.test(t)) avertissements.push('promesse : seulement si elle sera tenue, et à noter dans « Tu lui dois »');
  if ((prix.length || sousEntendus.length) && ['À contacter', 'Pack envoyé'].includes(artiste.etape)) avertissements.push("prix donné avant une écoute positive");
  if (artiste.etape && MIX.test(t) && !['Maquette reçue', 'Payé / livré'].includes(artiste.etape) && !MIX.test(String(dernier_lui))) {
    avertissements.push('mix proposé avant la maquette');
  }
  if (/^\p{Lu}/u.test(t)) avertissements.push('commence par une majuscule');
  if (VU_MESSAGE.test(t)) avertissements.push('« tu as vu mon message » est à éviter');
  if (INVITE_MAQUETTE.test(t) && !(questions && DATEE.test(t))) {
    avertissements.push('invitation à envoyer une maquette sans question datée (par exemple « tu poses quand ? »)');
  }
  return { erreurs, avertissements };
}

module.exports = { verifier, montants, aDesCrochets: (t) => CROCHETS.test(String(t ?? '')) };
