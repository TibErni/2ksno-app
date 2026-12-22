'use strict';
// Ce que l'interface a le droit de demander. Chaque action correspond à une fonction de window.api.
const fs = require('node:fs');
const path = require('node:path');
const { app, clipboard, dialog, shell } = require('electron');
const D = require('../core/dates');
const { ErreurMetier } = require('../core/base');
const { normaliserPseudo } = require('../core/calculs');
const { lireLien, commandeClaudeCode } = require('./liens');
const { preparerRemise } = require('./sauvegardes');
const { reprendreFichier } = require('./regles');

// Les méthodes du service ouvertes à l'interface. enregistrer, sauvegarder, importerDonnees et fermer n'y sont pas.
const METHODES = new Set([
  'jour', 'todo', 'avenir', 'cocher', 'ajouterTache', 'modifierTache', 'supprimerTache',
  'artistes', 'artiste', 'creerArtiste', 'modifierArtiste', 'trier', 'detrier', 'accepter', 'abandonner', 'reactiver', 'mettreEnPause',
  'ajouterMessage', 'supprimerMessage', 'valider', 'annulerValidation', 'refuser', 'aEnvoyer', 'envoye',
  'annulerAction', 'verifierTexte',
  'prods', 'enregistrerProd', 'supprimerProd', 'deciderInconnu', 'voir', 'estVide',
  'reglages', 'changerReglages', 'textes', 'changerTexte', 'corrections', 'supprimerCorrection', 'epinglerCorrection', 'preferences',
  'routines', 'modifierRoutine', 'etatRegles',
]);

/**
 * ctx = { service, chemins, sauvegardes, claude (claude.js), fenetre(), pont(), dernierAppel(), livres:{ mcp, mcpb }, surReglages(reglages),
 *         arreter() (ferme le pont, la base et la console), relancer(), surErreur(e), surveillance (console.js), maj (maj.js) }
 */
function creerApi(ctx) {
  const { service, chemins, sauvegardes, livres, surveillance, claude, maj } = ctx;

  async function demanderDossier({ titre, depart }) {
    const r = await dialog.showOpenDialog(ctx.fenetre(), {
      title: titre, defaultPath: depart, buttonLabel: 'Choisir ce dossier', properties: ['openDirectory', 'createDirectory'],
    });
    return r.canceled ? null : r.filePaths[0] ?? null;
  }

  async function ouvrirChemin(chemin) {
    const probleme = await shell.openPath(chemin);
    if (probleme) throw new ErreurMetier(`Impossible d'ouvrir ${chemin} : ${probleme}`);
    return { chemin };
  }

  async function demanderSauvegarde() {
    const { copie_dossier: copie } = service.reglages();
    const depart = [copie && path.join(copie, '2KSNO-copie'), chemins.sauvegardes].find((d) => d && fs.existsSync(d));
    const r = await dialog.showOpenDialog(ctx.fenetre(), {
      title: 'Quelle sauvegarde remettre ?', defaultPath: depart, buttonLabel: 'Choisir', properties: ['openFile'], filters: [{ name: 'Sauvegarde 2KSNO', extensions: ['db'] }],
    });
    return r.canceled ? null : r.filePaths[0] ?? null;
  }

  let remiseEnCours = false;
  async function remettre(remise) {
    const vide = service.estVide();
    const { response } = await dialog.showMessageBox(ctx.fenetre(), {
      type: 'warning', title: '2KSNO', message: `Remettre la sauvegarde du ${D.courtHeure(remise.date)} (artistes : ${remise.artistes}) ?`,
      detail: `Tout redevient comme à cette date.${vide ? '' : ' Ce que tu as maintenant est sauvegardé juste avant, donc tu peux revenir en arrière.'}\n2KSNO se ferme et se rouvre tout seul.`,
      buttons: ['Remettre', 'Annuler'], defaultId: 1, cancelId: 1, noLink: true,
    });
    if (response !== 0) { remise.jeter(); return null; }
    let avant = null;
    try {
      if (!vide) avant = sauvegardes.avantRemise();
    } catch (e) {
      remise.jeter();
      throw new ErreurMetier(`L'état actuel n'a pas pu être sauvegardé, donc rien n'a changé : ${e.message}`);
    }
    await ctx.arreter();
    try {
      remise.remplacer({ garder: !avant });
    } catch (e) {
      ctx.surErreur(e);
      await dialog.showMessageBox(ctx.fenetre(), { type: 'error', title: '2KSNO', message: 'La sauvegarde n\'a pas pu être remise.', detail: `${e.message}\n2KSNO va se rouvrir.`, buttons: ['OK'], noLink: true });
      throw e;
    } finally { ctx.relancer(); }
    return { nom: remise.nom, date: remise.date, avant: avant?.nom ?? null };
  }

  const lireDossier = (args) => {
    if (typeof args?.dossier !== 'string' || !args.dossier) throw new ErreurMetier('Choisis d\'abord le dossier.');
    return args.dossier;
  };
  // Chargés à la demande : exceljs est lourd et ne sert presque jamais.
  const analyser = (dossier) => require('../core/importeur').analyser(dossier, { regles: service.regles() });

  return {
    async appel({ nom, args } = {}) {
      if (!METHODES.has(nom)) throw new ErreurMetier(`Action inconnue « ${nom} ».`);
      const r = await service[nom](args ?? {});
      if (nom === 'changerReglages') ctx.surReglages(r);
      return r;
    },

    /** Le dossier choisi, ou null si Sno annule. */
    choisirDossier({ titre } = {}) {
      const ancien = path.join(app.getPath('desktop'), 'CLAUDE', '2KSNO');
      return demanderDossier({ titre: titre ?? 'Choisir un dossier', depart: fs.existsSync(ancien) ? ancien : undefined });
    },

    analyserImport: (args) => analyser(lireDossier(args)),

    /** Relit le dossier et range tout. Une sauvegarde est faite juste avant, s'il y a déjà des données. */
    async confirmerImport(args) {
      const donnees = await analyser(lireDossier(args));
      if (!service.estVide()) sauvegardes.avantImport();
      const r = service.importerDonnees(donnees, { tachesDocument: Boolean(args.tachesDocument) });
      claude.passer(); // d'anciens messages : rien ne se prépare tout seul pour eux
      return { ...r, avertissements: [...(donnees.avertissements ?? []), ...(r.avertissements ?? [])] };
    },

    /** Un nouveau dossier à chaque fois : un ancien export ouvert dans Excel ne gêne pas. */
    async exporter({ dossier } = {}) {
      const cible = path.join(dossier || chemins.exports, `2KSNO ${D.maintenant().replace(':', 'h')}`);
      fs.mkdirSync(cible, { recursive: true });
      const r = await require('../core/exporteur').exporter(service, cible);
      return { ...r, dossier: cible };
    },

    /** Paramètres > Mes règles : Sno choisit le fichier. Null s'il annule. */
    async reprendreRegles() {
      const r = await dialog.showOpenDialog(ctx.fenetre(), {
        title: 'Quel fichier de règles ?', buttonLabel: 'Reprendre', properties: ['openFile'], filters: [{ name: 'Règles 2KSNO', extensions: ['json'] }],
      });
      const fichier = r.canceled ? null : r.filePaths[0];
      return fichier ? reprendreFichier({ service, chemins, fichier }) : null;
    },

    sauvegardes: () => sauvegardes.etat(),
    sauvegarderMaintenant: () => sauvegardes.manuelle(),

    /**
     * Remet une sauvegarde de la liste ({ nom }) ou un fichier choisi par Sno ({ choisir: true }, disque externe compris), puis relance 2KSNO.
     * L'état actuel est sauvegardé juste avant. Null si Sno annule.
     */
    async remettreSauvegarde({ nom, choisir } = {}) {
      if (remiseEnCours) throw new ErreurMetier('Une sauvegarde est déjà en train d\'être remise.');
      remiseEnCours = true;
      try {
        const fichier = choisir ? await demanderSauvegarde() : sauvegardes.trouver(nom);
        return fichier && await remettre(preparerRemise(chemins, fichier));
      } finally { remiseEnCours = false; }
    },

    async choisirCopie() {
      const dossier = await demanderDossier({ titre: 'Où mettre la copie de chaque semaine ? (disque externe)' });
      return dossier ? sauvegardes.choisirCopie(dossier) : sauvegardes.etat();
    },

    ouvrirDossier({ quoi, pseudo } = {}) {
      let dossier = { donnees: chemins.donnees, exports: chemins.exports, sauvegardes: chemins.sauvegardes }[quoi];
      if (quoi === 'artiste') {
        const p = normaliserPseudo(pseudo);
        // « . » et « .. » passent pour des pseudos mais pas pour des dossiers.
        if (!p || /^\.+$/.test(p)) throw new ErreurMetier('Quel artiste ?');
        const { nomDossier } = require('../core/exporteur'); // « aux.beatz » est un nom interdit sous Windows
        dossier = path.join(chemins.artistes, nomDossier(p));
        fs.mkdirSync(path.join(dossier, 'prods'), { recursive: true });
      }
      if (!dossier) throw new ErreurMetier(`Dossier inconnu « ${quoi} ».`);
      fs.mkdirSync(dossier, { recursive: true });
      return ouvrirChemin(dossier);
    },

    /** Rend true si le lien s'est ouvert, false si Sno a dit non. */
    async ouvrirLien(url) {
      const { href, domaine, connu } = lireLien(url);
      if (!connu) {
        const { response } = await dialog.showMessageBox(ctx.fenetre(), {
          type: 'question', title: '2KSNO', message: `Ouvrir ce lien vers ${domaine} ?`, detail: href.length > 300 ? `${href.slice(0, 300)}…` : href,
          buttons: ['Ouvrir', 'Annuler'], defaultId: 1, cancelId: 1, noLink: true,
        });
        if (response !== 0) return false;
      }
      await shell.openExternal(href);
      return true;
    },

    copier(texte) {
      clipboard.writeText(String(texte ?? ''));
      return true;
    },

    infosClaude: () => ({
      pont: Boolean(ctx.pont()),
      dernier_appel: ctx.dernierAppel(),
      commandeClaudeCode: commandeClaudeCode({ exe: process.execPath, script: livres.mcp, donnees: process.env.DEUXKSNO_DONNEES ? chemins.donnees : null }),
      mcpb: fs.existsSync(livres.mcpb) ? livres.mcpb : null,
    }),

    async installerClaude() {
      if (!fs.existsSync(livres.mcpb)) throw new ErreurMetier('Le fichier 2KSNO-Claude.mcpb manque. Réinstalle 2KSNO.');
      if (await shell.openPath(livres.mcpb)) {
        shell.showItemInFolder(livres.mcpb);
        throw new ErreurMetier('Windows ne sait pas ouvrir ce fichier tout seul. Dans l\'application Claude : Réglages, Extensions, puis glisse dedans le fichier 2KSNO-Claude.mcpb (son dossier vient de s\'ouvrir).');
      }
      return { mcpb: livres.mcpb };
    },

    version: () => app.getVersion(),

    // Les réponses de Claude : window.api.claude
    claudeEtat: () => claude.etat(),
    claudePoserCle: (args) => claude.poserCle(args),
    claudeRetirerCle: () => claude.retirerCle(),
    claudeRegler: (args) => claude.regler(args),
    claudeProposer: (args) => claude.proposer(args),
    claudeProposerTout: () => claude.proposerTout(),
    claudeAnnuler: (args) => claude.annuler(args),

    // Les mises à jour à distance : window.api.maj
    majEtat: () => maj.etat(),
    majChercher: () => maj.chercher(),
    majInstaller: (args) => maj.installer(args),

    // La console de contrôle : window.api.console
    consoleEtat: () => surveillance.etat(),
    consoleLancer: () => surveillance.lancer(),
    consoleRapport: (args) => surveillance.rapport(args),
    consoleSignaler: (args) => surveillance.signaler(args),
    consoleEffacer: () => surveillance.effacer(),
  };
}

module.exports = { creerApi, METHODES };
