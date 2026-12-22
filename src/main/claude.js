'use strict';
/*
 * Les réponses de Claude dans l'application : la clé, les appels, le prix. Le texte de la demande est dans core/redaction.js.
 *
 *   const claude = creerClaude({ service, chemins, coffre, surEtat, surErreur })
 *   await claude.ouvrir()                       // relit la clé et les réglages ; avant, rien ne part
 *   etat(), poserCle({cle}), retirerCle(), regler({modele, auto, plafond}), proposer({pseudo, consigne}), proposerTout(), annuler({pseudo})
 *   surDonnees() après chaque changement de la base ; passer() après un import : ce qui vient d'arriver n'est pas « nouveau »
 *   redige() : l'application peut-elle rédiger seule ? ; resume() : pour la console, sans rien de privé ; fermer()
 *
 * coffre = { disponible(), chiffrer(texte) → Buffer, dechiffrer(Buffer) → texte } (voir coffre.js), tous asynchrones.
 * La clé vit seulement ici et, chiffrée, dans cle-claude.json : ni base, ni sauvegarde, ni export, ni journal, ni interface.
 * Une réponse n'est enregistrée qu'entière, vérifiée, et si rien n'a bougé dans la conversation pendant ce temps.
 */
const fs = require('node:fs');
const D = require('../core/dates');
const C = require('../core/calculs');
const { ErreurMetier } = require('../core/base');
const R = require('../core/redaction');
const { ecrireFichier, lireJson } = require('./chemins');

const { ErreurClaude, MODELES } = R;
const EN_PARALLELE = 3;
const DEPART = { modele: 'opus', auto: true, plafond: 20 };
const PLAFOND_MAX = 1000;
const REPONDRE = new Set(['repondre', 'promesse', 'action', 'relance', 'contact']);
const POUR_TOUS = new Set(['cle', 'credit', 'plafond', 'reseau']); // inutile d'essayer les suivants
const COUPEES = new Set(['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT']); // la connexion a cassé après l'envoi
const PASSAGERES = new Set(['reseau', 'limite', 'serveur', 'delai']); // à refaire plus tard, tout seul
const DELAIS = { total: 120000, silence: 45000, calme: 3000, cache: 270000, signal: 100, reprises: [60000, 300000, 900000] };

function creerClaude({ service, chemins, coffre, surEtat = () => {}, surErreur = () => {}, maintenant = () => D.maintenant(),
  adresse = 'https://api.anthropic.com', essais = 2, delais = {} }) {
  const T = { ...DELAIS, ...delais };
  const garde = lireGarde();
  const taches = new Map(); // pseudo → la demande, dans l'ordre d'arrivée
  const aRefaire = new Map(); // pseudo → nombre d'essais automatiques ratés
  let cle = null;
  let client = null;
  let erreur = null;
  let vu = { max: 0, signature: null }; // le dernier message reçu déjà connu
  let chaud = { prefixe: null, fin: 0 }; // les règles que l'API a encore en cache
  let ferme = false;

  // ---------- Ce qui est gardé (jamais la clé) ----------

  function lireGarde() {
    const lu = lireJson(chemins.claude) ?? {};
    const depenses = Object.entries(lu.depenses ?? {}).filter(([m, n]) => /^\d{4}-\d\d$/.test(m) && Number.isFinite(n) && n >= 0);
    return {
      modele: Object.hasOwn(MODELES, lu.modele ?? '') ? lu.modele : DEPART.modele,
      auto: typeof lu.auto === 'boolean' ? lu.auto : DEPART.auto,
      plafond: Number.isFinite(lu.plafond) && lu.plafond >= 0 ? lu.plafond : DEPART.plafond,
      depenses: Object.fromEntries(depenses),
    };
  }
  function garder() {
    try { ecrireFichier(chemins.claude, JSON.stringify(garde)); } catch (e) { surErreur(e); }
  }

  // ---------- Prévenir l'interface ----------

  let signal = null;
  let dernierSignal = 0;
  function change() {
    if (ferme || signal) return;
    signal = setTimeout(() => { signal = null; dernierSignal = Date.now(); if (!ferme) surEtat(etat()); }, Math.max(0, dernierSignal + T.signal - Date.now()));
  }

  const mois = () => maintenant().slice(0, 7);
  const depense = () => garde.depenses[mois()] ?? 0;
  function etat() {
    return {
      cle: cle && `…${cle.slice(-4)}`, modele: garde.modele, auto: garde.auto, plafond: garde.plafond,
      depense: Math.round(depense() * 1e4) / 1e4, mois: mois(),
      en_cours: [...taches.values()].map((t) => {
        const partiel = R.lirePartiel(t.recu);
        return { pseudo: t.pseudo, depuis: t.depuis, ...(Object.keys(partiel).length && { partiel }) };
      }),
      erreur: erreur && { ...erreur },
    };
  }

  // ---------- La clé ----------

  /** Les options sont toutes données : rien n'est pris dans l'environnement (autre clé, autre adresse, journal bavard). */
  function brancher(x) {
    const { Anthropic } = require('@anthropic-ai/sdk'); // chargé à la première clé : sans clé, il ne sert à rien
    return new Anthropic({ apiKey: x, authToken: null, webhookKey: null, baseURL: adresse, maxRetries: essais, timeout: T.silence, streamIdleTimeout: T.silence, logLevel: 'off' });
  }

  async function ouvrir() {
    const lu = lireJson(chemins.cleClaude);
    if (lu) {
      try {
        const claire = await coffre.dechiffrer(Buffer.from(lu.chiffre, 'base64'));
        if (!FORME.test(claire)) throw new Error('forme');
        cle = claire;
        client = brancher(cle);
      } catch {
        noterErreur(new ErreurClaude('cle', "Ta clé Claude n'est plus lisible sur cet ordinateur. Remets-la dans Paramètres > Claude."));
      }
    }
    passer();
    change();
  }

  const FORME = /^sk-ant-[\w-]{16,400}$/;
  async function poserCle({ cle: recue } = {}) {
    const x = String(recue ?? '').trim();
    if (!FORME.test(x)) throw new ErreurClaude('cle', "Ce n'est pas une clé Claude. Elle commence par « sk-ant- » : copie-la en entier.");
    if (!await coffre.disponible()) throw new ErreurClaude('cle', "Cet ordinateur ne peut pas garder la clé à l'abri. Elle n'a pas été enregistrée.");
    const essaye = brancher(x);
    try {
      await essaye.models.retrieve(MODELES[garde.modele]); // gratuit
    } catch (e) {
      const t = traduire(e);
      throw t.type === 'cle' && e.status === 401 ? new ErreurClaude('cle', "Cette clé est refusée. Vérifie que tu l'as copiée en entier et qu'elle est encore active.")
        : PASSAGERES.has(t.type) ? new ErreurClaude(t.type, `La clé n'a pas pu être vérifiée, donc elle n'est pas enregistrée. ${t.message}`) : t;
    }
    try {
      ecrireFichier(chemins.cleClaude, JSON.stringify({ chiffre: (await coffre.chiffrer(x)).toString('base64') }));
    } catch (e) { // disque plein, antivirus… : l'ancienne clé, s'il y en a une, sert toujours
      surErreur(e);
      throw new ErreurClaude('cle', "La clé n'a pas pu être enregistrée sur cet ordinateur. Réessaie.");
    }
    annuler();
    cle = x;
    client = essaye;
    erreur = null;
    passer(); // seulement ce qui arrivera maintenant se prépare tout seul
    change();
    return etat();
  }

  function retirerCle() {
    annuler();
    fs.rmSync(chemins.cleClaude, { force: true });
    fs.rmSync(`${chemins.cleClaude}.partiel`, { force: true });
    cle = null;
    client = null;
    erreur = null;
    aRefaire.clear();
    change();
    return etat();
  }

  function regler({ modele, auto, plafond } = {}) {
    const neuf = {};
    if (modele !== undefined) neuf.modele = Object.hasOwn(MODELES, String(modele)) ? modele : refuser('Choix possible : opus ou sonnet.');
    if (auto !== undefined) neuf.auto = typeof auto === 'boolean' ? auto : refuser('Allumé ou éteint ?');
    if (plafond !== undefined) {
      const n = typeof plafond === 'string' && plafond.trim() ? Number(plafond.trim().replace(',', '.')) : plafond;
      neuf.plafond = typeof n === 'number' && n >= 0 && n <= PLAFOND_MAX ? n : refuser(`Plafond du mois : un nombre de dollars entre 0 et ${PLAFOND_MAX}.`);
    }
    Object.assign(garde, neuf);
    if (neuf.auto) passer();
    if (neuf.auto === false) aRefaire.clear();
    if (['plafond', 'demande'].includes(erreur?.type) || (neuf.modele && erreur?.type === 'cle')) erreur = null;
    garder();
    avancer();
    change();
    return etat();
  }
  const refuser = (texte) => { throw new ErreurMetier(texte); };

  // ---------- À qui répondre ----------

  /** Pourquoi on ne prépare rien pour cet artiste, ou null. */
  function empechement(a) {
    const regles = service.etatRegles();
    if (regles.etat === 'manquantes') return new ErreurClaude('regles', regles.message);
    const non = (texte) => new ErreurClaude('inutile', texte);
    if (service.reglages().comptes_interdits.includes(a.pseudo)) return non(`@${a.pseudo} est un compte interdit : on n'y touche pas.`);
    if (a.etape === 'Abandonné') return non(`@${a.pseudo} est dans « Abandonné » : réactive d'abord sa fiche.`);
    if (a.etape === 'Pause') return non(`@${a.pseudo} est en pause : change d'abord son étape.`);
    if (a.proposition?.statut === 'validee') return non(`Un message validé attend déjà d'être envoyé à @${a.pseudo}.`);
    if (!a.messages.length && a.action === C.A_LIRE) return non(`Le message de @${a.pseudo} n'est pas encore rangé. Colle-le d'abord.`);
    if (!a.raisons.some((r) => REPONDRE.has(r.type))) return non(`Rien à répondre à @${a.pseudo} pour l'instant.`);
    return null;
  }
  const prete = (a) => a.proposition?.statut === 'proposee';
  const lire = (pseudo) => service.artiste({ pseudo });
  /** Si ceci change pendant l'appel, la réponse ne vaut plus : l'artiste a réécrit, ou Sno a fait autre chose. */
  const empreinte = (a) => JSON.stringify([a.etape, a.messages.length, a.messages.at(-1)?.id, a.messages.at(-1)?.texte, a.proposition?.id, a.proposition?.statut]);

  function exigerCle() {
    if (!client) throw new ErreurClaude('cle', erreur?.type === 'cle' ? erreur.texte : 'Ajoute d\'abord ta clé dans Paramètres > Claude.');
  }

  function proposer({ pseudo, consigne } = {}) {
    exigerCle();
    const a = lire(pseudo);
    const non = empechement(a);
    if (non) throw non;
    const dite = consigne === undefined || consigne === null ? null : String(consigne).trim().slice(0, R.CONSIGNE_MAX) || null;
    const deja = taches.get(a.pseudo);
    if (deja && dite && deja.consigne !== dite) throw new ErreurClaude('inutile', `Claude écrit déjà pour @${a.pseudo}. Attends sa réponse, ou arrête-le.`);
    return lancer(a.pseudo, { consigne: dite });
  }

  async function proposerTout() {
    exigerCle();
    const regles = service.etatRegles();
    if (regles.etat === 'manquantes') throw new ErreurClaude('regles', regles.message);
    const choisis = service.jour().lignes.filter((l) => l.a_trier).map((l) => lire(l.pseudo)).filter((a) => !prete(a) && !empechement(a));
    const finies = await Promise.allSettled(choisis.map((a) => lancer(a.pseudo)));
    const faites = finies.filter((x) => x.value?.ok).length;
    const ratees = finies.filter((x) => x.status === 'rejected');
    if (!faites && ratees.length) throw ratees[0].reason;
    return { ok: true, faites, ratees: ratees.length };
  }

  /** Arrête une demande, ou toutes. Rien n'est enregistré. */
  function annuler({ pseudo } = {}) {
    const p = pseudo === undefined ? null : C.normaliserPseudo(pseudo);
    const visees = [...taches.values()].filter((t) => pseudo === undefined || t.pseudo === p);
    for (const t of visees) arreter(t, 'annule');
    aRefaire.delete(p);
    if (pseudo === undefined) aRefaire.clear();
    return { ok: true, arretees: visees.length };
  }

  // ---------- La file ----------

  /** Une seule demande par artiste : la redemander rend la même. */
  function lancer(pseudo, { consigne = null, auto = false } = {}) {
    const deja = taches.get(pseudo);
    if (deja) return deja.promesse;
    const t = { pseudo, consigne, auto, depuis: Date.now(), recu: '', reserve: 0, enCours: false, commence: false, motif: null, controle: new AbortController() };
    t.promesse = new Promise((resoudre, rejeter) => { Object.assign(t, { resoudre, rejeter }); });
    t.promesse.catch(() => {}); // une demande automatique n'est attendue par personne
    taches.set(pseudo, t);
    if (erreur?.pseudo === pseudo) erreur = null;
    avancer();
    change();
    return t.promesse;
  }

  function arreter(t, motif) {
    t.motif ??= motif;
    if (t.enCours) t.controle.abort();
    else finir(t, () => { throw interruption(t); });
  }
  const interruption = (t) => ({
    annule: new ErreurClaude('annule', 'Arrêté.'),
    change: new ErreurClaude('change', `La conversation avec @${t.pseudo} a changé pendant que Claude écrivait. Rien n'a été remplacé.`),
    delai: new ErreurClaude('delai', 'Claude met trop de temps à répondre. Réessaie.'),
  }[t.motif]);

  const enRoute = () => [...taches.values()].filter((t) => t.enCours);
  /** Reste-t-il de quoi payer cette demande au pire, en comptant celles qui tournent déjà ? */
  const tient = (prix, sauf = null) => depense() + enRoute().reduce((n, t) => n + (t === sauf ? 0 : t.reserve), 0) + prix <= garde.plafond;
  const dollars = (n) => `${Number.isInteger(n) ? n : n.toFixed(2).replace('.', ',')} $`;
  const auPlafond = (prix) => new ErreurClaude('plafond', prix > garde.plafond
    ? `Ton plafond du mois (${dollars(garde.plafond)}) est trop bas pour une réponse. Augmente-le dans Paramètres > Claude.`
    : `Le plafond du mois (${dollars(garde.plafond)}) est presque atteint. Tu peux l'augmenter dans Paramètres > Claude.`);

  let avance = false;
  function avancer() {
    if (avance) return; // finir() rappelle avancer() : un seul tour à la fois
    avance = true;
    try {
      for (const t of [...taches.values()]) {
        if (t.enCours || !taches.has(t.pseudo)) continue;
        const actives = enRoute();
        if (actives.length >= EN_PARALLELE) break;
        try {
          exigerCle();
          const a = lire(t.pseudo); // la file a pu durer : on repart de ce qui est vrai maintenant
          const non = empechement(a);
          if (non) throw non;
          const corps = fabriquer(a, t);
          const prefixe = JSON.stringify([corps.model, corps.system]);
          // Les règles ne sont pas encore en cache : la première demande les y met, les autres en profitent.
          if (!enCache(prefixe) && actives.some((x) => x.prefixe === prefixe && !x.commence)) break;
          const prix = R.pire(corps, garde.modele);
          if (!tient(prix)) {
            if (actives.length) break; // on attend de savoir ce qu'elles coûtent vraiment
            throw auPlafond(prix);
          }
          Object.assign(t, { enCours: true, reserve: prix, prefixe, avant: empreinte(a) });
          executer(t, a, corps).then((r) => finir(t, () => r), (e) => finir(t, () => { throw e; }));
        } catch (e) {
          finir(t, () => { throw e; });
        }
      }
    } finally { avance = false; }
  }

  function finir(t, issue) {
    if (taches.get(t.pseudo) !== t) return;
    taches.delete(t.pseudo);
    Object.assign(t, { enCours: false, reserve: 0 });
    try {
      t.resoudre(issue());
      aRefaire.delete(t.pseudo);
      erreur = null;
    } catch (brute) {
      const e = t.motif ? interruption(t) : traduire(brute);
      if (e.type === 'annule') t.resoudre({ ok: false, annule: true });
      else t.rejeter(e);
      if (!['annule', 'change', 'inutile'].includes(e.type)) noterErreur(e, POUR_TOUS.has(e.type) ? null : t.pseudo);
      if (POUR_TOUS.has(e.type)) {
        for (const x of [...taches.values()].filter((y) => !y.enCours)) { taches.delete(x.pseudo); x.rejeter(e); if (x.auto) reprendrePlusTard(x, e); }
      }
      if (t.auto) reprendrePlusTard(t, e);
      if (e.type === 'change' && garde.auto && client && !ferme) try { preparerSeul(t.pseudo); } catch (x) { surErreur(x); }
    }
    if (ferme) return;
    if (!avance) avancer();
    change();
  }

  function noterErreur(e, pseudo = null) {
    erreur = { texte: e.message, type: e.type, ...(pseudo && { pseudo }) };
  }

  // ---------- Un artiste ----------

  const fabriquer = (a, t, refus = null) => R.fabriquer({
    modele: garde.modele, textes: service.textes(), corrections: service.corrections(), preferences: service.preferences(),
    artiste: a, maintenant: maintenant(), consigne: t.consigne, refus,
  });

  async function executer(t, a, corps) {
    const minuteur = setTimeout(() => arreter(t, 'delai'), T.total);
    try {
      const premiere = R.lireReponse(await appeler(t, corps));
      const enregistrer = (reponse, options) => {
        if (t.motif) throw interruption(t);
        const la = lire(t.pseudo);
        if (empreinte(la) !== t.avant) { t.motif = 'change'; throw interruption(t); }
        const non = empechement(la);
        if (non) throw non;
        service.enregistrer({ propositions: [{ pseudo: t.pseudo, ...reponse }] }, options);
        return { ok: true };
      };
      try {
        return enregistrer(premiere);
      } catch (e) {
        if (!e.fautes) throw e;
        // Un défaut (prix hors grille, deux questions…) : une seule nouvelle demande, qui le nomme.
        let seconde = null;
        const reprise = fabriquer(a, t, { versions: premiere.versions, fautes: e.fautes });
        const prix = R.pire(reprise, garde.modele);
        if (tient(prix, t)) {
          Object.assign(t, { reserve: prix, recu: '' });
          try { seconde = R.lireReponse(await appeler(t, reprise)); } catch (x) { if (t.motif) throw x; }
        }
        // Encore un défaut, ou pas de seconde réponse : on montre, avec l'avertissement. Sno décide.
        try {
          return enregistrer(seconde ?? premiere, { tolerer: true });
        } catch (x) {
          throw x.fautes ? new ErreurClaude('illisible', "Claude n'a pas rendu 3 réponses utilisables. Rien n'est enregistré : réessaie.") : x;
        }
      }
    } finally { clearTimeout(minuteur); }
  }

  const enCache = (prefixe) => chaud.prefixe === prefixe && Date.now() < chaud.fin;

  /** Un appel. Rend le message entier ; ce qu'il a coûté est noté dans tous les cas, même coupé ou arrêté. */
  async function appeler(t, corps) {
    const { modele } = garde;
    let debut = null; // ce que l'API a déjà dit du message
    let parties = 0; // les demandes envoyées qui ont pu être lues, donc payées : le SDK renvoie tout seul après un silence
    const envoyer = async (...x) => {
      parties++;
      try {
        const r = await fetch(...x);
        if (r.status >= 400) parties--; // refusée : pas facturée
        return r;
      } catch (e) {
        if (e.name !== 'AbortError' && !COUPEES.has(e.cause?.code)) parties--; // hors ligne : jamais partie
        throw e;
      }
    };
    t.compter = (entier) => {
      t.compter = null;
      const reponse = entier ? R.cout(entier, modele) : R.coutInterrompu({ corps, message: debut, recu: t.recu }, modele);
      const prix = reponse + Math.max(0, parties - (debut ? 1 : 0)) * R.coutEntree(corps, modele);
      if (!prix) return;
      // Un nouveau mois repart de zéro ; les deux d'avant restent, au cas où l'horloge de l'ordinateur recule.
      garde.depenses = Object.fromEntries(Object.entries({ ...garde.depenses, [mois()]: depense() + prix }).sort().slice(-3));
      garder();
    };
    let message = null;
    try {
      const flux = client.withOptions({ fetch: envoyer }).beta.messages.stream(corps, { signal: t.controle.signal });
      flux.on('streamEvent', (evenement, vue) => {
        debut = vue;
        if (evenement.type !== 'message_start') return;
        t.commence = true;
        chaud = { prefixe: JSON.stringify([corps.model, corps.system]), fin: Date.now() + T.cache };
        avancer();
      });
      flux.on('text', (_ajout, texte) => { t.recu = texte; change(); });
      message = await flux.finalMessage();
      return message;
    } finally {
      t.reserve = 0;
      t.compter?.(message);
    }
  }

  // ---------- Les erreurs, en français ----------

  /** Toute erreur devient une phrase claire. Ce que l'API a dit exactement n'est jamais repris : ça peut citer la demande. */
  function traduire(e) {
    if (e instanceof ErreurMetier) return e.type ? e : new ErreurClaude('inutile', e.message);
    const Sdk = require('@anthropic-ai/sdk');
    if (e instanceof Sdk.APIUserAbortError) return new ErreurClaude('annule', 'Arrêté.');
    if (e instanceof Sdk.APIConnectionTimeoutError) return new ErreurClaude('delai', 'Claude met trop de temps à répondre. Réessaie.');
    if (e instanceof Sdk.APIConnectionError) return new ErreurClaude('reseau', 'Pas de connexion à Claude. Vérifie Internet, puis réessaie.');
    if (e instanceof Sdk.APIError) {
      // Au milieu d'une réponse, l'erreur n'a pas de code HTTP : son type suffit.
      // Plus de crédit : l'API le dit parfois avec le type d'une demande mal faite. Seule sa phrase le montre.
      const [type, texte] = (/credit balance/i.test(e.message) ? SELON.billing_error : null) ?? SELON[e.errorCode] ?? SELON[e.type] ?? SELON[e.status] ?? (e.status >= 400 && e.status < 500 ? SELON.invalid_request_error : SELON.api_error);
      if (type === 'demande') surErreur(new Error(`Demande refusée par l'API : ${Number(e.status) || '?'} ${/^[a-z_]{1,40}$/.test(e.type ?? '') ? e.type : ''}`));
      return new ErreurClaude(type, texte);
    }
    if (e instanceof Sdk.AnthropicError) return new ErreurClaude('coupee', "La réponse de Claude s'est arrêtée en route. Rien n'est enregistré : réessaie.");
    surErreur(e);
    return new ErreurClaude('demande', "La réponse n'a pas pu être préparée. Rien n'est enregistré.");
  }

  // ---------- Dès qu'un artiste écrit ----------

  /** Les derniers messages reçus des artistes à qui répondre : [{ pseudo, id, signature }]. */
  const recus = () => service.jour().lignes.filter((l) => l.raisons.some((r) => r.type === 'repondre') && l.messages.length)
    .map((l) => ({ pseudo: l.pseudo, id: l.messages.at(-1).id, signature: `${l.pseudo}|${l.messages.at(-1).texte}` }));

  /** Tout ce qui est là est connu : rien ne se prépare pour ça. */
  function passer() {
    try {
      const max = service.artistes().reduce((n, x) => Math.max(n, ...lire(x.pseudo).messages.map((m) => m.id)), 0);
      vu = { max, signature: recus().find((r) => r.id === max)?.signature ?? null };
    } catch (e) { surErreur(e); }
  }

  let calme = null;
  /** La base a changé. On attend un peu : plusieurs messages arrivent souvent d'affilée. */
  function surDonnees() {
    if (ferme || !client) return;
    clearTimeout(calme);
    calme = setTimeout(regarder, T.calme);
  }

  function regarder() {
    if (ferme || !client) return;
    try {
      // La conversation a bougé : inutile de payer la fin d'une réponse qu'on ne gardera pas.
      for (const t of enRoute()) if (empreinte(lire(t.pseudo)) !== t.avant) arreter(t, 'change');
      const nouveaux = recus().filter((r) => r.id > vu.max || (r.id === vu.max && r.signature !== vu.signature));
      for (const r of nouveaux) if (r.id >= vu.max) vu = { max: r.id, signature: r.signature };
      if (garde.auto) for (const { pseudo } of nouveaux) preparerSeul(pseudo);
    } catch (e) { surErreur(e); }
  }

  /** Sans Sno devant l'écran : seulement s'il attend une réponse et que rien n'est déjà prêt. */
  function preparerSeul(pseudo) {
    const a = lire(pseudo);
    if (!a.raisons.some((r) => r.type === 'repondre') || prete(a) || empechement(a)) { aRefaire.delete(pseudo); return; }
    lancer(pseudo, { auto: true });
  }

  let reprise = null;
  function reprendrePlusTard(t, e) {
    const rates = aRefaire.get(t.pseudo) ?? 0;
    if (ferme || !PASSAGERES.has(e.type) || rates >= T.reprises.length) { aRefaire.delete(t.pseudo); return; }
    aRefaire.set(t.pseudo, rates + 1);
    reprise ??= setTimeout(() => {
      reprise = null;
      if (ferme || !client || !garde.auto) return;
      try { for (const pseudo of [...aRefaire.keys()]) preparerSeul(pseudo); } catch (x) { surErreur(x); }
    }, T.reprises[rates]).unref();
  }

  // ---------- Pour le reste de l'application ----------

  /** Claude (dans le chat) peut-il se contenter de ranger ? Oui si l'application a de quoi rédiger. */
  const redige = () => Boolean(client) && garde.auto && !['cle', 'credit', 'plafond'].includes(erreur?.type) && service.etatRegles().etat !== 'manquantes';

  const resume = () => ({ cle: Boolean(cle), modele: garde.modele, auto: garde.auto, plafond: garde.plafond, depense: Math.round(depense() * 100) / 100, erreur: erreur?.type ?? null });

  /** Tout s'arrête tout de suite. Ce que les réponses en route ont déjà coûté est noté. */
  function fermer() {
    if (ferme) return;
    ferme = true;
    for (const x of [signal, calme, reprise]) clearTimeout(x);
    for (const t of taches.values()) {
      if (t.enCours) t.compter?.(null);
      arreter(t, 'annule');
    }
    cle = null;
    client = null;
  }

  return { ouvrir, etat, poserCle, retirerCle, regler, proposer, proposerTout, annuler, surDonnees, passer, redige, resume, fermer };
}

const SELON = {
  authentication_error: ['cle', 'Ta clé Claude est refusée. Remets-la dans Paramètres > Claude.'],
  permission_error: ['cle', "Ta clé n'a pas accès à ce modèle. Choisis l'autre, ou crée une nouvelle clé."],
  not_found_error: ['cle', "Ta clé n'a pas accès à ce modèle. Choisis l'autre, ou crée une nouvelle clé."],
  billing_error: ['credit', "Il n'y a plus de crédit sur ton compte Claude. Recharge-le, puis réessaie."],
  enforced_spend_limit_reached: ['credit', "La limite de dépenses de ton compte Claude est atteinte. Augmente-la sur ton compte, ou attends le mois prochain."],
  rate_limit_error: ['limite', 'Claude reçoit trop de demandes. Réessaie dans une minute.'],
  overloaded_error: ['serveur', 'Claude est débordé en ce moment. Réessaie dans quelques minutes.'],
  timeout_error: ['delai', 'Claude met trop de temps à répondre. Réessaie.'],
  api_error: ['serveur', 'Claude a un problème en ce moment. Réessaie dans quelques minutes.'],
  request_too_large: ['demande', 'La conversation est trop longue pour Claude.'],
  invalid_request_error: ['demande', "Claude n'a pas accepté la demande. Rien n'est enregistré."],
};
for (const [code, type] of [[401, 'authentication_error'], [402, 'billing_error'], [403, 'permission_error'], [404, 'not_found_error'], [413, 'request_too_large'], [429, 'rate_limit_error'], [504, 'timeout_error'], [529, 'overloaded_error']]) SELON[code] = SELON[type];

module.exports = { creerClaude };
