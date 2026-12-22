# 2KSNO

Une application Windows pour suivre des artistes : leurs messages, ce qu'il faut leur répondre, la liste du jour et les prods vendues, au même endroit.

- Tout reste sur l'ordinateur, dans le dossier `2KSNO-App` de ton compte. Pas de compte à créer, pas de statistiques.
- L'application n'envoie jamais de message : elle prépare, tu valides, tu envoies.
- Claude peut ranger les messages et proposer des réponses, soit depuis l'application Claude (extension livrée), soit avec ta propre clé. Sans Claude, tout le reste marche.

## Installer

1. Télécharge `2KSNO-Installation.exe` dans la [dernière version](../../releases/latest).
2. Ouvre-le. Windows peut afficher « Windows a protégé votre ordinateur », car le programme n'est pas signé : « Informations complémentaires », puis « Exécuter quand même ».

Il faut Windows 10 ou 11, en 64 bits. Pas besoin d'être administrateur.

## Mettre à jour

L'application regarde si une version plus récente est publiée ici, la télécharge et la vérifie. Elle s'installe seulement quand tu cliques sur « Redémarrer ». Une sauvegarde est faite avant, et tes données restent.

Pour retirer 2KSNO : Paramètres de Windows > Applications. Tes données ne sont pas effacées.

## Pour les développeurs

```
npm ci
npm run mcp          # l'extension pour Claude
npm start            # l'application
npm test             # sous Linux : xvfb-run -a npm test
npm run windows      # dist/2KSNO-Installation.exe et dist/version.json (il faut NSIS 3)
```

Publier une version :

1. Une seule fois, pour un autre dépôt que celui-ci : changer `depot` dans `package.json`, sous `maj`.
2. Changer `version` dans `package.json` (`npm version --no-git-tag-version 1.2.1`) et écrire ce qui change dans `docs/nouveautes.json`.
3. Pousser l'étiquette `v1.2.1`. GitHub teste, fabrique, essaie l'installateur sur un vrai Windows, puis publie. Si une étape échoue, rien n'est publié.

Le code est neutre : prix, textes et listes propres à une personne sont dans un fichier de règles à part, jamais publié (Paramètres > Mes règles). `scripts/verifier-public.mjs` le vérifie.
