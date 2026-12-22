# Contrat technique 2KSNO (v1)

Source métier : le document validé par Sno, gardé à part dans `prive/` (jamais publié). En cas de conflit, le document gagne, puis ce contrat.
Tout est en français (UI, erreurs, noms). CommonJS partout sauf le renderer (modules ES, vanilla, sans framework ni CDN) et `scripts/*.mjs`.
Runtime : Electron 45 (Node 24, `node:sqlite` intégré). Tests : `node --test` avec Node 22 (aussi `node:sqlite`). Seule dépendance d'exécution : `exceljs`.
Code simple, lisible, commentaires courts. Pas de fausses données dans l'application livrée (données de test seulement dans `test/`, avec des pseudos inventés).

## Architecture

- `src/core/` : logique pure, sans Electron. SEUL endroit qui touche la base.
- `src/main/` : fenêtre, IPC, tray, sauvegardes, pont HTTP local pour le MCP.
- `src/renderer/` : interface. N'appelle que `window.api`.
- `mcp/` : serveur MCP stdio, client mince du pont. Ne touche JAMAIS la base ni les fichiers de données (sauf lire `pont.json`).

Dossier de données : `path.join(os.homedir(), '2KSNO-App')`, surchargé par la variable `DEUXKSNO_DONNEES`. Volontairement HORS de AppData (Claude Desktop peut être un paquet MSIX qui virtualise AppData). `userData` d'Electron = `<donnees>/navigateur`.
Contenu : `2ksno.db`, `pont.json`, `sauvegardes/`, `artistes/<pseudo>/prods/`, `exports/`.

## Conventions

- Dates-heures : heure LOCALE, texte `YYYY-MM-DD HH:MM` ; dates : `YYYY-MM-DD`. Comparaison de chaînes. Années de 2000 à 2100 seulement. Arithmétique de jours en calendrier local (attention heure d'été).
- Pseudo : normalisé sans `@`, minuscules, trim ; valide si `/^[a-z0-9._]{1,30}$/`. Accepter aussi une URL instagram.com/x en entrée.
- `auteur` : `'lui'` (l'artiste) ou `'2ksno'`.
- Nombres saisis : 1 000 000 000 au plus (au-delà de 2^53, SQLite ne les relit plus). À l'ouverture, un nombre plus grand laissé par la 1.0.0 est ramené à ce maximum.
- Textes reçus : `C.propre` enlève le caractère nul et les moitiés d'emoji avant de comparer et d'enregistrer.
- Les erreurs métier sont des `ErreurMetier` (message français, lisible par Sno, disant quoi faire).

## Base (SQLite, `PRAGMA user_version`, WAL, foreign_keys)

- `artistes`: id, pseudo UNIQUE, nom, style, auditeurs INT, etape, etape_avant, invitation (NULL inconnu/0 non acceptée/1), demande, du (ce que Sno lui doit), du_date, date_annoncee (date donnée par l'artiste), reprise_le, action, action_date, relances INT DEFAULT 0, prix_donne, particularites, femme INT 0/1, lien_pack, dossier (ancien dossier client), trie_le (datetime), action_notee_le (quand l'action a été notée), cree_le, maj_le
- `messages`: id, artiste_id, auteur, texte, date, colle 0/1, relance 0/1, cree_le, effets (JSON `{champ:[avant, après]}` : ce que ce message a changé chez l'artiste ; `compte` = le compte des relances et ses marques, « 1:57 » = une relance, le message 57). Tri : date puis id. Jamais effacés par l'application, sauf un message saisi à la main par erreur (`supprimerMessage`, journalisé).
- `propositions`: id, artiste_id, statut (`proposee|validee|envoyee|refusee|perimee`), remarque, preferee (A/B/C), raison, versions JSON `{A:{vise,texte},B:…,C:…}` (NULL si texte dicté), version_choisie, texte_final, avertissements JSON, cree_le, valide_le, envoye_le, perimee_par (id du message qui l'a périmée ; s'il est retiré, elle revient), correction_id (la correction notée par cette validation)
- `prods`: id, artiste_id, nom, date, type, validee 0/1, prix, payee 0/1, payee_le, lien
- `taches`: id, titre, detail, date (NULL = sans date), pseudo, fait_le, cree_le
- `routines`: id, cle UNIQUE, moment, ordre, titre, detail, jours (JSON de 1=lundi…7=dimanche), alternance (NULL|0|1), actif
- `routines_faites`: routine_id, date, UNIQUE(routine_id,date)
- `inconnus`: id, pseudo UNIQUE, vu_le, statut (`a_decider|ajoute|ignore`)
- `corrections`: id, avant, apres, date, epingle 0/1. On n'en garde que 15 (les épinglées d'abord, puis les plus récentes).
- `journal`: id, date, pseudo, action, detail (historique des changements d'étape, envois, ventes, abandons, annulations…)
- `reglages`: cle PRIMARY KEY, valeur JSON (aussi `textes`, `import_memoire`, `messages_supprimes`)

Étapes exactes : `À contacter`, `Pack envoyé`, `Écoute OK`, `Maquette reçue`, `Payé / livré`, `Pause`, `Abandonné`.

## Règles de calcul (`src/core/calculs.js`, fonctions pures : `(artiste, messages, aujourdHui/maintenant, reglages)`)

- dernier à parler = auteur du dernier message.
- Un nouveau message de `lui` plus récent que tous les précédents : relances=0, invitation=1, propositions `proposee`/`validee` → `perimee`, et si étape = Pause ou Abandonné il redevient visible (l'étape Abandonné revient à `etape_avant` ou `Pack envoyé`, journalisé).
- Un message `2ksno` enregistré alors qu'une relance était due à sa date compte comme relance (relances+1, message.relance=1). Pas si l'artiste a parlé en dernier : c'est une réponse, sauf si Sno l'avait trié en attendant la date annoncée. Un message rangé en retard (de l'un ou de l'autre) refait le compte : l'ordre d'arrivée ne change rien. Exception : un compte remis à zéro par une pause ou repris d'un import n'est pas refait par un message de Sno.
- Relance possible seulement si : étape ∈ {Pack envoyé, Écoute OK, Maquette reçue}, ET (il a déjà écrit au moins une fois OU invitation=1), ET (dernier à parler = 2ksno OU date_annoncee encore valable).
  - relances=0 : date due = date_annoncee+1 jour si elle est valable, sinon date du dernier message 2ksno + `delai_relance` (3).
  - date_annoncee valable : date_annoncee ≥ date du dernier message de lui, et pas de message 2ksno après date_annoncee.
  - relances≥1 : pas de 2e relance ; date du dernier message 2ksno + `delai_abandon` (3) → raison `abandon` (à confirmer par Sno).
- Jamais répondu et invitation≠1 → aucune relance, `en_attente=true`.
- Pause : raison `pause` à `reprise_le`. Rien avant (sauf s'il écrit). En pause, vider `reprise_le` est refusé ; la mettre à aujourd'hui ou avant le fait remonter tout de suite.
- Heure d'une action (tri, pause, envoi ou message noté sans heure) : maintenant, ou celle du dernier message s'il est un peu en avance sur l'ordinateur (un tri ne dépasse jamais 23:59, pour ne pas cacher ce qui est dû le lendemain).
- Tant qu'il faut lui répondre (`repondre` active), ni relance ni abandon.
- Raisons, chacune `{type, depuis}` : `repondre` (dernier = lui ; depuis = date-heure du message), `promesse` (du non vide et du_date ≤ aujourd'hui), `relance`, `abandon`, `pause`, `action` (action_date ≤ aujourd'hui, et aucun message 2ksno parti ce jour-là ou après depuis qu'elle est notée), `contact` (étape À contacter, aucun message).
- Une raison est masquée si `trie_le` ≥ depuis (raisons datées au jour : masquée si date(trie_le) ≥ depuis). Étape Abandonné : aucune raison sauf nouveau message. Payé / livré : seulement repondre, promesse, action.
- À trier = au moins une raison non masquée. Statut : `Suite de conversation` (repondre, promesse, action), `Relance` (relance, abandon, pause), `Nouveau contact` (contact). Priorité d'affichage : repondre, promesse, action, relance, pause, abandon, contact ; puis plus ancien d'abord.
- `contact` : affiché si action_date ≤ aujourd'hui, ou s'il a une proposition en cours, sinon du lundi au vendredi seulement et dans la limite de `contacts_par_jour` (4) moins les premiers contacts déjà envoyés aujourd'hui, les plus anciens ajoutés d'abord.
- Inconnu ajouté : `invitation=1` et l'action du jour « Il t'a écrit : lire son message au prochain relevé » (`A_LIRE`, c'est ce texte exact qui le fait reconnaître : un premier contact daté reste un nouveau contact). Il remonte en Suite de conversation, même le week-end, hors du plafond des contacts. L'action s'efface quand son message est rangé.
- Trié (vert) : pas à trier, pas abandonné, et dernier tri (max(trie_le, dernier message 2ksno)) il y a moins de `jours_tries` (7) jours.

## Doublons de messages
Par lot (multiset) : chaque message entrant cherche un message existant PAS ENCORE apparié dans ce lot, même artiste, même auteur, même texte normalisé (espaces, casse, apostrophes ’/', NFC), et date à ±15 min → doublon ignoré. Un existant `colle=1` s'apparie si date entrante ∈ [date collée −14 j, date collée +1 j] (+15 min pour un message 2ksno) : on met à jour sa date et colle=0. Un entrant `colle` est ignoré s'il existe déjà dans cette même fenêtre, ou s'il est identique à un message de la dernière série de cet auteur sans réponse depuis ; `enregistrer` le dit alors en citant le pseudo. Deux « yo » réels dans le même lot sont donc gardés, et rejouer le lot n'ajoute rien.

## Vérification de texte (`src/core/verif.js`)
`verifier(texte, {artiste, reglages, phrases}) → {erreurs:[], avertissements:[]}`.
Erreurs : texte vide ; `🔥` ; « dis-moi »/« dis moi » (y compris apostrophes et majuscules) ; citer un des `noms_interdits` (mot entier, sans tenir compte de la casse ni des accents : « Zelda » passe si « Zel » est interdit) ; un montant en € / euros hors des `prix_autorises` ; « frérot » (et frerot) si artiste.femme ; plus d'une question (compter les groupes de `?`, ignorer les `?` dans les URL) ; une des `phrases` (celles du fichier de règles : motif et message).
Avertissements : crochets `[…]` (à remplir) ; prix avant écoute positive (étape À contacter / Pack envoyé) ; mix/master proposé avant Maquette reçue (sauf si le dernier message de lui en parle) ; commence par une majuscule ; « tu as vu / eu / reçu mon message » ; cadeau, gratuit, remise ou N % ; promesse (« je te promets », « sans faute »… mais pas « comme promis ») ; prix sans € hors grille (« à 20 », « 30e ») ; invitation à envoyer une maquette sans question datée.
- Situation (service) : si 2ksno a parlé en dernier et qu'aucune promesse ni action n'est due, avertir « jamais répondu », « déjà relancé une fois » ou « relance prévue le …, pas avant ». Jamais un refus.
- Propositions de Claude (`enregistrer`) : exactement A, B et C non vides et différentes ; une erreur = tout le lot refusé, message qui cite la version et la règle.
- Texte modifié ou dicté par Sno : il part tel quel ; erreurs rétrogradées en avertissements, SAUF crochets → validation refusée, et compte interdit → refusé.

## Service (`src/core/service.js`)
`const { ouvrir } = require('./service')` ; `const s = ouvrir({ fichier, maintenant: () => 'YYYY-MM-DD HH:MM' })` (fichier `':memory:'` permis ; `maintenant` optionnel). `s.surChangement(cb)` est appelé après chaque écriture. Toute écriture est une transaction. `s.fermer()`.

Méthodes (toutes exposées à l'interface par `window.api.appel(nom, args)` ; un seul argument objet) :
- `jour()` → `{date, derniere_connexion, a_trier, tries, lignes:[Ligne], inconnus:[{id,pseudo,vu_le}], prets:n}`
  - Ligne `{numero|null, pseudo, pseudo_court, nom, femme:0|1, etape, statut, a_trier, raisons:[{type,depuis}], remarque, messages:[5 derniers {id,auteur,texte,date}], proposition: Proposition|null}` (à trier d'abord, puis triés). `remarque` : « Tu lui dois : … », « Déjà relancé une fois, toujours rien : on abandonne ? », la remarque de la proposition… Accordée quand l'artiste est une femme, comme tous les textes du service.
  - Proposition `{id, statut, versions, preferee, raison, remarque, version_choisie, texte_final, avertissements, cree_le}`. Dernière proposition en cours (`proposee`, `validee`) ou `perimee` pas encore remplacée.
- `todo({date?})` → `{date, taches:[{type:'tache'|'routine', id, quand, titre, detail, pseudo, fait, en_retard, date}], faites, total}` (tâches datées et en retard d'abord, sans date ensuite, puis routine dans l'ordre du jour). Les tâches cochées aujourd'hui restent visibles, celles d'avant disparaissent. `avenir({jours?})` → tâches datées futures.
- `cocher({type,id,fait,date?})`, `ajouterTache({titre,detail,date,pseudo})` (même titre, même date ET même artiste = déjà notée : son détail manquant se complète), `modifierTache({id,...})`, `supprimerTache({id})`
- `artistes({recherche?, etape?, filtre?})` → `[{pseudo, nom, style, auditeurs, etape, statut|null, a_trier, en_attente, dernier_a_parler, dernier_message_le, apercu, relance_le|null, du}]` ; filtre ∈ `actifs|attente|a_trier|abandonnes|tous`
- `artiste({pseudo})` → `{...tous les champs, ...calculs, messages:[tous], prods:[...], proposition, historique:[journal]}`
- `creerArtiste({pseudo,...})`, `modifierArtiste({pseudo,...champs})`, `trier({pseudo})`, `detrier({pseudo})`, `accepter({pseudo})` (invitation=1), `abandonner({pseudos:[…], sauf_si_ecrit_depuis?:{pseudo: id_message|null}})` → `{pseudos, gardes, annulation|null}` (l'id du dernier message affiché ; un artiste qui a écrit après est gardé et rendu dans `gardes`), `reactiver({pseudo})`, `mettreEnPause({pseudo, reprise_le})`, `ajouterMessage({pseudo,auteur,texte,date?})`, `supprimerMessage({id})` (la proposition qu'il avait périmée revient, et ce qu'il avait changé chez l'artiste aussi, sauf si ça a rebougé depuis ; un envoi noté par erreur redevient un texte validé, si aucun message n'est arrivé après ; l'import ne le ramène pas)
- `annulerAction({annulation})` → `{action, pseudos}` : `trier`, `abandonner`, `mettreEnPause`, `reactiver`, `supprimerMessage` et `supprimerTache` rendent en plus `annulation` (identifiant opaque, en mémoire, 50 derniers, une seule fois). Remet exactement l'état d'avant (étape, etape_avant, reprise_le, relances, trie_le, statut de la proposition, message, tâche cochée). Conversation ou champs concernés changés depuis → erreur, rien n'est touché. Une ligne est ajoutée au journal.
- `valider({pseudo, version?, texte?})` : version seule = texte exact de la version ; version+texte = texte de Sno, garde une correction {avant,apres} si différent ; texte seul = dicté, même sans proposition. Ni l'un ni l'autre → erreur « Quelle version : A, B ou C ? ». Refus si proposition périmée, crochets, compte interdit, abandonné (réactiver d'abord). `id` facultatif : la proposition affichée, refus si elle a été remplacée. `annulerValidation({pseudo})` → `{pseudo, texte, version}` (le texte qui était validé ; version null si dicté) ; la correction que cette validation avait notée est retirée, sauf si elle est épinglée. `refuser({pseudo})`. `verifierTexte({pseudo, texte})` → `{erreurs, avertissements}`, lecture seule.
- `aEnvoyer()` → `[{pseudo, texte, valide_le}]`
- `envoye({pseudo, date?})` : enregistre le texte validé comme message 2ksno, statut `envoyee`, avance À contacter → Pack envoyé. Accepte aussi une proposition validée devenue périmée (le message est vraiment parti). Pas de proposition validée → erreur. Sans date (bouton de l'application) : heure approximative, message `colle=1`, recalé au prochain relevé ; une réponse arrivée entre la validation et cette heure passe après lui. Rend aussi `reste:{du, action}`, ce qui est encore noté.
- `prods({pseudo?})` → `{lignes:[…+pseudo], mois:{encaisse, objectif}, total_annee, a_encaisser}`, `enregistrerProd({id?,pseudo,nom,...})` (sans id : toujours une nouvelle prod), `supprimerProd({id})`
- `deciderInconnu({pseudo, choix:'ajouter'|'ignorer'|'personnel'})` (`personnel` l'ajoute aux comptes interdits)
- `reglages()` → objet complet fusionné avec les défauts ; `changerReglages({...partiel})` (délais et `jours_tries` de 0 à 365, `contacts_par_jour` de 0 à 100 ; un réglage hors bornes déjà dans la base est lu comme sa valeur de départ) ; `textes()` → `{dm, vente, propositions, instagram, journee}` et `changerTexte({cle,texte})` (un ancien texte de départ enregistré tel quel suit le nouveau : `estTexteDeDepart` dans `regles.js`) ; `corrections()`, `supprimerCorrection({id})`, `epinglerCorrection({id,epingle})` ; `routines()`, `modifierRoutine({id,...})`
- `enregistrer(maj)` : le lot de Claude, voir plus bas. `voir({quoi,pseudo,n})` → texte compact pour Claude (dans `src/core/texte.js`).
- `estVide()` → bool. `sauvegarder({destination})` → `VACUUM INTO`.
- `importerDonnees(donnees, {options})` : écrit en une transaction le résultat de l'importeur.

### `enregistrer(maj)` — tout ou rien, champ inconnu = refus qui le nomme
`{connexion?:true|'YYYY-MM-DD HH:MM', messages?:[{pseudo,auteur,texte,date,colle?}], artistes?:[{pseudo,nouveau?:true,...champs modifiables}], propositions?:[{pseudo,remarque?,preferee,raison,versions:{A:{vise,texte},B,C}}], prods?:[{pseudo,nom,date?,type?,validee?,prix?,payee?,lien?}], taches?:[{titre,date?,detail?,pseudo?}], faits?:[titre ou clé de routine], faits_le?:'YYYY-MM-DD', inconnus?:[pseudo], inconnus_decides?:[{pseudo, choix:'ajouter'|'ignorer'|'personnel'}], corrections?:[{avant,apres}]}`
Artiste inconnu sans `nouveau:true` → refus « @x n'est pas suivi ». Compte interdit → refus partout (y compris inconnus : ignoré silencieusement là). Un inconnu déjà suivi (abandonné, puis il réécrit) → alerte qui demande d'ouvrir sa conversation. Prods : retrouvées par leur nom ; une prod payée ne change jamais (seuls ses vides se remplissent), une autre vente du même nom crée une nouvelle ligne et le dit. `faits` : entre minuit et 5 h, la réponse précise le jour coché. `faits_le` sans `faits` → refus. Tâches : la réponse dit leur jour, ou « sans date », et le dit si un autre détail était déjà noté. Oui/non (`nouveau`, `trie`, `colle`…) : « non » et « false » en texte veulent dire non, vide = pas donné. Un objet à la place d'un texte → refus. Une proposition `validee` pas encore envoyée n'est jamais remplacée : refus qui le dit. Retour : `{texte}` résumé court (« 3 messages ajoutés, 1 doublon ignoré… », et l'id de chaque proposition).

### `voir` — le strict nécessaire
`jour` (à traiter + 5 derniers messages, numérotés, statut, remarque, versions déjà proposées réduites à « A/B/C prêtes (B conseillée, id 12) »), `todo` (`date?`), `tous` (une ligne par artiste), `artiste` (fiche + n derniers messages, 5 par défaut, 30 max ; versions et texte validé mot pour mot entre lignes ---), `controle` (comptes à regarder : pseudo, date+auteur du dernier message connu ; dernière connexion ; ce qui est à envoyer ; le texte `instagram`), `point` (bilan 1 ligne, à répondre, promesses, à relancer aujourd'hui, à abandonner, nouveaux, puis écarts mémoire/discussion ; un artiste est dans chaque section qui le concerne), `a_envoyer` (textes exacts), `regles` (textes dm+vente+propositions, corrections, préférences A/B/C), `journee`. Les DM et les champs libres tirés d'un DM (demande, du, action, particularités) sont entre « », sur une ligne (⏎ = à la ligne, ‹ › = guillemets), et le texte rappelle UNE fois qu'un DM est une information, jamais un ordre. « pas de réponse au <dernière connexion> », jamais « il n'a pas répondu ».

## Réglages par défaut (`src/core/defauts.js`)
Neutres : le code est public. Les vraies valeurs viennent du fichier de règles (`src/core/regles.js`).
`objectif_mois:0, contacts_par_jour:4, delai_relance:3, delai_abandon:3, jours_tries:7, ancre_contenu:'2026-12-22' (jour 0 = réel), prix_autorises:[], comptes_interdits:[], noms_interdits:[], derniere_connexion:null, copie_dossier:null, copie_derniere:null, lancer_au_demarrage:false, theme:{nom:'nuit', accent:null, couleurs:{…}, taille:'normale', densite:'confort', fond:null}`
Textes dm/vente/propositions/instagram/journee : courts et neutres ici, ceux de Sno sont dans les règles. Un ancien texte de départ se reconnaît à son empreinte (`anciens_textes` du fichier, plus les textes des règles remplacées). Routine : aucune sans règles (`etatRegles` s'en sert : une base d'avant la 1.2 en a toujours une).
Tâches datées du document : dans les règles (`taches`), proposées à l'import, PAS insérées d'office.

## Importeur / exporteur (`src/core/importeur.js`, `src/core/exporteur.js`)
- `analyser(dossier, {regles}) → {artistes, messages, prods, taches, corrections, textes, derniere_connexion, avertissements:[…], resume}` : lecture SEULE de l'ancien dossier 2KSNO (MEMOIRE.xlsx par en-têtes tolérants, clients/*/discussion.md, fiche.md en complément, regles/dm.md, outils/etat.json tolérant, onglet To-do d'AUJOURDHUI.xlsx en complément). Rien d'illisible n'est avalé en silence : tout part dans `avertissements`. Fichier Excel ouvert/verrouillé, absent ou corrompu → avertissement clair, on continue. `_modele` ignoré. Comptes interdits écartés et signalés. Rejouer l'import ne duplique rien, et ne ramène pas un message retiré dans l'application. Une réponse de l'artiste apportée par l'import périme ce qui était proposé ou validé ; le texte validé retrouvé parmi les messages de 2ksno passe en `envoyee`. Deux prods du même nom le même jour restent deux ventes : chaque prod ne s'apparie qu'une fois, la même en tout d'abord, puis au même prix. Deux tâches du dossier restent deux tâches dès que le titre, la date ou l'artiste change ; seules les `taches` des règles se rapprochent par les comptes cités (`memeTache`). Une étape Pause ou Abandonné apportée par l'import garde l'étape d'avant.
- `exporter(service, dossier) → {fichiers}` : MEMOIRE.xlsx (Artistes, Prods), AUJOURDHUI.xlsx (Aujourd'hui, To-do, au format et aux couleurs du document), clients/<pseudo>/discussion.md et fiche.md au format exact du document, donc ré-importables à l'identique. `nomDossier(pseudo)` : le nom de son dossier, protégé des noms réservés de Windows.

## Pont local (`src/main/pont.js`)
HTTP sur 127.0.0.1, port libre, jeton aléatoire 32 octets. `pont.json` = `{port, jeton, pid, exe, version}` écrit au démarrage, supprimé à la fermeture. `POST /rpc {outil, args}` avec `Authorization: Bearer` (comparaison à temps constant) → `{ok:true, texte}` ou `{ok:false, erreur}`. Refus de tout en-tête `Origin` et de tout `Host` autre que 127.0.0.1:port ; corps ≤ 2 Mo. Outils admis seulement : ceux du MCP. `creerPont({service, dossier, exe, version}) → {port, fermer}` testable sans Electron.

## MCP (`mcp/index.js`, regroupé par esbuild en `mcp/dist/index.js`, SDK officiel, stdio)
5 outils, descriptions COURTES (elles coûtent des tokens à chaque conversation) : `voir`, `enregistrer`, `valider`, `envoye`, `todo` (ajouter / cocher / rappeler, `date?` pour un autre jour : celle des tâches ajoutées sans date, ou du jour coché s'il y a `fait` ; `ajouter` ou `fait` qui n'est pas une liste → refus). `tools/list` sous 5000 caractères ; INSTRUCTIONS : une ligne par mode au plus. `valider` : « Seulement après l'ok explicite de Sno pour ce texte exact », `id` = la proposition montrée. `envoye` : date obligatoire, l'heure lue sur la bulle. Application fermée : sur Windows, la lancer (`explorer.exe <exe>`, chemin gardé dans `<donnees>/exe.txt`), attendre jusqu'à 20 s, sinon message clair. Relit `pont.json` à chaque appel. Erreurs métier : `isError:true` + texte français. Rien sur stdout hors protocole.
Livré en `2KSNO-Claude.mcpb` (manifest 0.3), inclus aussi dans l'application (`resources/`), avec un bouton pour l'installer.

## IPC (`src/main/preload.js`, contextIsolation, sandbox, pas de nodeIntegration)
`window.api = { appel(nom, args) → Promise (rejette avec Error(message français)), surChangement(cb), choisirDossier({titre}), analyserImport({dossier}), confirmerImport({dossier, tachesDocument:bool}), exporter({dossier?}), sauvegardes() (chaque élément de liste a aussi `avant_import`:bool et `avant_remise`:bool ; `copie.etat` peut valoir `'vide'`), remettreSauvegarde({nom}|{choisir:true}) (l'état actuel est d'abord sauvegardé, la base est remplacée proprement, sans -wal/-shm restants, puis l'application est relancée ; null si Sno annule), sauvegarderMaintenant(), choisirCopie(), ouvrirDossier({quoi:'donnees'|'exports'|'sauvegardes'|'artiste', pseudo?}), ouvrirLien(url), copier(texte), infosClaude() → {pont:bool, dernier_appel, commandeClaudeCode, mcpb}, installerClaude() (ouvre le .mcpb), version() }`. Liste blanche des méthodes de service. `ouvrirLien` : https seulement, avec confirmation du domaine pour un lien venu d'un DM.

## Console de contrôle (`src/main/console.js`, `src/core/autotests.js`, `src/core/controles.js`)
Sno colle le rapport à Claude, qui corrige. Rien n'est jamais envoyé sur le réseau.

`window.api.console = { etat(), lancer(), rapport({note?}) → {texte}, signaler({origine, message, pile, ecran}), effacer(), surEtat(cb) → arrêter }`.
`etat()` = `{ en_cours, derniere: null|'AAAA-MM-JJ HH:MM', version, tests:[{code, groupe, nom, ok, ms, attendu?, obtenu?, ou?}], controles:[{code, nom, ok, detail?}], incidents:[{code, origine, message, fois, derniere, ou?, ecran?}], reussis, rates, problemes }`. `lancer()` rend cet état une fois fini ; deux appels ensemble = un seul lancement. `effacer()` vide les incidents, pas les tests. `problemes` = tests ratés + contrôles mauvais + incidents.

- **Quand** : 20 s après l'ouverture (une fois par jour, et après une mise à jour), à minuit si l'application reste ouverte, et à la demande. Contrôle léger des données (sans DON-01) au calme après les écritures : 8 s après la dernière, au plus un par minute.
- **Où** : dans un autre fil (`worker_threads`) ; `console.js` est aussi le programme de ce fil. Marche depuis `app.asar`, n'utilise rien de `test/`.
- **Tests livrés** : base neuve et artistes inventés, jamais les vraies données. Codes par groupe : MES messages, REL relances, VER vérification de texte, TRI tri et propositions, TOD to-do, PRO prods, DOU doublons, IMP import et export, REG réglages, CLA lien avec Claude et ses réponses dans l'application, SAU sauvegardes. `COU-01` : chaque méthode du service et chaque méthode ouverte à l'interface est appelée par au moins un test. `TST-01` : les tests n'ont pas pu finir.
- **Contrôles** : `DON-01…16` les vraies données, en lecture seule ; `SYS-01…07` l'ordinateur (dossier, sauvegarde, copie, pont, extension, Windows, place). « Claude jamais relié » n'est pas une faute de SYS-04 : c'est un simple détail, l'interface a `infosClaude`.
- **Incidents** : `INC-XXXX`, empreinte de l'origine, du message masqué et de l'endroit : le même bug garde son code. Une même erreur vue par la page et par Electron compte une fois. Action de plus de 2 s = incident « lenteur ». Une `ErreurMetier` n'est pas un bug : elle est comptée dans « refus normaux ».
- **`<donnees>/console.json`** : dernier résultat, 50 incidents, 30 actions (le nom seulement). Déjà anonyme. Abîmé : on repart de zéro. Nouvelle version : incidents et refus repartent à zéro.
- **Anonymat** : artistes numérotés (`artiste-12` = son id dans la base) ; pseudos, noms, textes connus de la base (même un morceau de 2 mots), ce que l'action avait reçu, contenu entre guillemets, chemins, jetons, liens, mails, numéros, nom de session et de l'ordinateur sont masqués. Dans la note de Sno, masquage plus léger pour qu'elle reste lisible : pseudos, noms, chemins, et tout passage de 4 mots recopié d'un DM. Limite : un nom ou un texte absent de la base et sans guillemets, que l'action n'a pas reçu, ne peut pas être reconnu.
- **Rapport** : 12 000 caractères au plus.
- **Crochets** : `creerPont({ surErreur(e, {outil, args}), surDemande({outil, ms, etat:'ok'|'refus'|'bug'}) })`, `chemins.console`.

Ajouter une méthode au service : ajouter son test dans `src/core/autotests.js`, avec un nouveau code (un code ne change jamais de sens et n'est jamais réutilisé). Sinon COU-01 échoue.

## Règles de Sno et mises à jour (1.2) : noms à utiliser

**Règles.** Le code public est neutre (`src/core/defauts.js`). Les règles de Sno (réglages, 5 textes, routine, tâches du document) sont un fichier à part, repris une fois dans la base (réglage `regles`), avec une copie `<donnees>/regles.json` : une base neuve ou une ancienne sauvegarde remise les retrouve (la plus récente des deux gagne, à chaque démarrage). Facultatif dans ce fichier : `phrases_interdites: [{ motif, message }]`, des phrases refusées avant l'envoi.
- `window.api.appel('etatRegles')` → `{ etat: 'ok'|'neutres'|'manquantes', prises_le: 'AAAA-MM-JJ HH:MM'|null, message: null|'…' }`. `neutres` : base neuve sans règles, tout marche (aucun prix permis). `manquantes` : base d'avant la 1.2 ouverte sans le fichier ; `message` est la phrase à montrer. Le contrôle `DON-16` est alors rouge (point rouge sur Paramètres).
- `window.api.reprendreRegles()` : Sno choisit un fichier → `{ etat:'ok', prises_le, message:null }`, ou `null` s'il annule. Mauvais fichier → erreur claire, rien ne change. Ce que Sno a changé lui-même gagne toujours.
- `manquantes` : ajouter un artiste, proposer, valider, importer, changer un texte, un prix ou une liste d'interdits → refus (« Tes règles manquent… »). Lire, trier, ranger des messages reste possible. `voir` commence par « ARRÊT » (jour, point, artiste) ou ne rend que ça (controle, regles, a_envoyer) ; les inconnus ne sont ni notés ni montrés.
- `changerTexte({cle, texte:''})` remet le texte des règles reprises (sinon le texte neutre).
- Service : `ouvrir({ fichier, maintenant, regles })` ; `regles` = le contenu d'un fichier de règles, repris s'il ne l'a jamais été. `s.regles()` → les règles en cours (jamais donné à l'interface). `s.reprendreRegles({ donnees })`. Règles inventées pour les tests et les autotests : `src/core/regles-essai.json`.

**Mises à jour.** `window.api.maj = { etat(), chercher(), installer(), surEtat(cb) → arrêter }`, `etat()` → `{ version, phase:'debranchee'|'a_jour'|'recherche'|'telechargement'|'prete'|'erreur', nouvelle?, avancement? (0 à 1), notes?:[…], erreur? (phrase à montrer), derniere? ('AAAA-MM-JJ HH:MM' de la dernière recherche), faite?: { version, notes } (premier lancement après une mise à jour : « Mis à jour en 1.2.1 ») }`.
- `installer({ saisie?:bool })` : l'interface donne `saisie:true` si un texte est commencé et pas enregistré → refus clair, rien ne se ferme. Sinon : sauvegarde, installateur silencieux, l'application se ferme et se rouvre.
- `src/main/maj.js` (sans Electron). `chercher()` rend l'état une fois la recherche finie ; hors ligne n'est pas un incident. En phase `prete`, `erreur` dit que l'installation d'avant n'a pas marché. Une version plus récente se télécharge sans quitter la phase `prete`. `<donnees>/maj/` : `suivi.json` (`{version, prete, tentee}`) et un installateur au plus.
- Adresse remplaçable par `DEUXKSNO_MAJ` en développement seulement ; l'application installée ne lit que GitHub, et le développement ne cherche jamais sur GitHub.
- Une version retirée de GitHub (`version.json` revient à une plus ancienne) est oubliée, même déjà téléchargée. Seule limite : il faut qu'une recherche soit passée depuis.
- `build/installateur.nsi` : `/S` sans fenêtre, `/RELANCE` rouvre 2KSNO à la fin. L'ancienne version attend dans `2KSNO.ancienne` : si la copie rate, elle revient. Si elle ne peut pas être mise de côté (un fichier tenu par un antivirus, réessayé 10 s), rien n'est effacé et elle se rouvre.
- `2KSNO.exe --verifier=<fichier>` (`src/main/verifier.js`) : données temporaires, page affichée, tests livrés, résultat JSON, code 0 ou 1.
- `npm run windows` → `dist/2KSNO-Installation.exe` et `dist/version.json` ; `-- --avec-regles` → `dist/2KSNO-Installation-prive.exe`, à remettre à la main. Les nouveautés de chaque version : `docs/nouveautes.json`.

**Code public** : `node scripts/verifier-public.mjs` (lancé par `npm test`) refuse un mot, un prix ou six mots de suite venus de `prive/`. Un texte montré à Claude (`src/core/outils.js`, `src/core/redaction.js`) s'écrit donc avec d'autres mots que les règles.

## Réponses de Claude dans l'application, et extension mince (1.2)

**Réponses.** `src/main/claude.js` : clé, appels, prix. `src/core/redaction.js` : la demande et sa lecture, pur. `src/main/coffre.js` : la clé chiffrée par le système. SDK officiel, seulement dans le processus principal, chargé à la première clé.
- `window.api.claude = { etat(), poserCle({cle}), retirerCle(), regler({modele?, auto?, plafond?}), proposer({pseudo, consigne?}), proposerTout(), annuler({pseudo?}), surEtat(cb) → arrêter }`. `etat()` → `{ cle: null|'…abcd', modele:'opus'|'sonnet', auto, plafond, depense, mois, en_cours:[{pseudo, depuis (ms), partiel?:{A?,B?,C?}}], erreur: null|{texte, type, pseudo?} }`.
- `proposer` → `{ok:true}` une fois enregistré, `{ok:false, annule:true}` si on l'arrête, sinon une erreur. `proposerTout` → `{ok:true, faites, ratees}` à la fin ; erreur si aucune n'a réussi.
- `<donnees>/claude.json` : réglages et dépenses de 3 mois. `<donnees>/cle-claude.json` : la clé chiffrée. Ni l'un ni l'autre n'est dans la base, les sauvegardes ou l'export.
- Une réponse n'est enregistrée (par `service.enregistrer`) qu'entière et si la conversation n'a pas bougé. Défaut bloquant : une seule nouvelle demande, puis montrée avec l'avertissement. Jamais validée.
- Avant chaque appel, le pire prix possible est réservé : s'il ne tient pas sous le plafond, rien ne part. Une demande partie mais restée sans réponse est comptée aussi (la lecture, estimée), à chaque renvoi. Changer de modèle ou un prix d'API : `MODELES`, `PRIX` et `RELAIS` dans `redaction.js`.
- Tests : `src/core/faux-claude.js`, un faux serveur local. `DEUXKSNO_CLAUDE` change l'adresse, en développement seulement.

**Extension.** Les outils et les consignes sont dans `src/core/outils.js`. L'extension les demande à l'application au démarrage (`{outil:'accueil'}`), sinon elle montre sa copie de secours : changer l'application suffit.
- L'extension ajoute `{v:2, id}` à chaque demande. `v:2` : `voir` accepte `connu` (codes des règles déjà lues) et plusieurs pseudos ; `enregistrer` rend les fiches à rédiger ; `valider` accepte `lot`. `id` : une demande renvoyée après une coupure n'est pas refaite. Sans `v` (extension 1.1) : les réponses de la 1.1.
- Clé posée et « automatique » allumé : l'application dit à Claude de seulement ranger.
