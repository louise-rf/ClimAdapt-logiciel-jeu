# Suivi automatique des sessions dans Google Sheets

Le tableau est deja renseigne dans `Code.gs` :
https://docs.google.com/spreadsheets/d/1_Pimgt6AG8a042dUVTxcAikgURMiXxgFg8IZcF6JDdc/edit

Une ligne par partie classique est creee apres le lancement de la manche 1, generalement sous une a deux minutes. La meme ligne est mise a jour pendant les manches 1 et 2, ainsi que pendant l'interlude de reflexion (mode interne 4), pour ajouter les joueurs arrives entre-temps. Elle est figee quand la vraie manche 3 (amelioration, mode interne 3) commence. Les sessions d'entrainement ne sont jamais envoyees dans Google Sheets. Le traitement tourne chez Google : ton ordinateur peut etre eteint et tous les codes maitres fonctionnent.

Les colonnes existantes sont reconnues : **Date**, **ID maitre du jeu** (le code saisi), **Numero room**, **Nombre de joueurs**, puis **Joueur 1** a **Joueur 22**. Chaque joueur occupe une colonne avec son prenom et son nom. Les maitres ne sont pas comptes comme joueurs. Au-dela de 22 joueurs, des colonnes supplementaires sont ajoutees. Une colonne technique masquee `_Session ClimAdapt` evite les doublons ; ne pas la supprimer. Les autres titres et donnees existants sont conserves.

## Configuration a faire une seule fois dans Google

Utilise le compte **louise.ruffin@akteo.fr**, qui doit pouvoir modifier le tableau et administrer le projet Firebase `climadapt-akteo-multi`.

1. Ouvre ton Google Sheet. En haut, clique sur **Extensions**, puis **Apps Script**.
2. Dans l'editeur, ouvre **Code.gs**, efface le petit exemple `myFunction`, puis copie-colle **tout le contenu du fichier local [Code.gs](Code.gs)**. Enregistre. Le lien de ton tableau est deja configure. Si le tableau a plusieurs onglets, indique le nom du bon onglet dans `sheetName`, en haut du fichier ; sinon laisse les guillemets vides.
3. A gauche, ouvre **Parametres du projet** (roue dentee). Coche **Afficher le fichier manifeste appsscript.json dans l'editeur**.
4. Reviens dans **Editeur**, ouvre **appsscript.json**, puis remplace son contenu par celui du fichier local [appsscript.json](appsscript.json). Enregistre. Ce fichier declare les autorisations necessaires.
5. En haut, dans la liste des fonctions a cote du bouton **Executer**, choisis **installerSuivi**. Clique sur **Executer**.
6. Si Google le demande, clique sur **Examiner les autorisations**, selectionne ton compte et accepte les acces au tableau, a Firebase et au declencheur. Google peut signaler que ton propre script n'est pas valide ; verifie que c'est bien le script ClimAdapt que tu viens de creer. Si les regles de ton organisation le bloquent, l'administrateur Google Workspace devra autoriser le script.

Le journal doit afficher **Suivi installe. Google verifiera les nouvelles sessions chaque minute.** Tu peux ensuite fermer Apps Script et le tableau. Aucun deploiement en application Web ni acces public au tableau n'est necessaire. Les autres maitres n'ont aucune autorisation Google a donner.

Il faut egalement publier la version du jeu et ses regles Firebase ci-dessous pour que les nouvelles sessions soient enregistrees.

## Publication du jeu

Depuis le terminal du projet :

```powershell
npm.cmd test --prefix functions
firebase.cmd deploy --only database,hosting --project climadapt-akteo-multi
```

Cette commande publie le site et les regles de la base, sans Cloud Functions. Le forfait Firebase Spark suffit dans ses limites gratuites. L'ancienne fonction d'e-mail et son mot de passe local ont ete supprimes. Aucun mot de passe Gmail ne doit etre copie dans le tableau ou Apps Script.

Apres publication, recharge le jeu sur les navigateurs utilises. Pour verifier une partie classique : rejoins une salle avec un code maitre et un autre navigateur comme joueur, lance la manche 1 et attends une a deux minutes : une ligne doit apparaitre. Fais ensuite rejoindre un autre joueur pendant la manche 2 ou l'interlude ; la meme ligne doit etre completee au passage suivant. Passe enfin a la vraie manche 3 : la ligne est alors figee et un joueur arrivant ensuite n'est pas ajoute. Pour une session d'entrainement, aucune ligne ne doit apparaitre. Recliquer sur une manche ou recharger la page ne cree pas de doublon. La reinitialisation du jeu supprime la presence et la file technique de la room afin que le meme numero puisse etre reutilise.

## Depannage

- **Colonnes non reconnues** : les titres doivent etre sur la premiere ligne. Tu peux ajouter tes nouveaux titres dans `COLONNES`, en haut de `Code.gs`. Les accents et majuscules sont ignores.
- **Acces Firebase refuse (HTTP 401 ou 403)** : verifier le compte utilise, ses droits sur le projet Firebase et le contenu complet du manifeste. Executer a nouveau `installerSuivi` pour renouveler l'autorisation. Aucun mot de passe Gmail ne corrige ce probleme.
- **Onglet introuvable** : renseigner `sheetName` avec le nom exact de l'onglet.
- **Aucune ligne** : verifier que le jeu et les regles ont ete publies, que les pages ont ete rechargees, et qu'une salle est bien passee de 0 a 1. Dans Firebase, `sessionSheetQueue` doit apparaitre a la racine avec `exported: false`. Dans Apps Script, **Declencheurs** doit contenir `synchroniserSessions`. **Executions** affiche les eventuelles erreurs. Lancer `synchroniserSessions` manuellement permet de relancer une session en attente.
- **Diagnostic de connexion** : dans Apps Script, executer `testerConnexionFirebase`. Le journal doit afficher `Connexion Firebase OK`. Executer ensuite `synchroniserSessions` ; il indique maintenant si aucune session n'est en attente ou si une session reste a traiter.
- **Arreter l'automatisation** : executer `arreterSuivi`. Cela conserve le tableau et les sessions en attente. `installerSuivi` permet de reprendre sans multiplier les declencheurs.

## Fonctionnement et confidentialite

Le navigateur enregistre le lancement de la session puis cree ou recree la demande dans `sessionSheetQueue` lorsque la connexion Firebase est disponible. Apps Script relit la room et les presences a chaque passage : tant que `finalStartedAt` n'est pas renseigne, la meme ligne est actualisee ; au debut du mode interne 3, elle est finalisee. Les donnees partagees de la room et la file d'attente contiennent uniquement des identifiants techniques et des horodatages ; les noms et codes sont dans `sessionPresence`, accessible a chaque participant pour sa propre presence seulement et a l'administratrice. La reinitialisation supprime `sessionSheetQueue/<sessionId>` et `sessionPresence/<room>` avant de supprimer la room.

Apps Script utilise l'autorisation Google de sa creatrice pour lire les presences privees et ecrire dans le tableau. Les noms et le code ne sont pas partages avec les autres joueurs par cette fonctionnalite. Le tableau reste accessible aux personnes autorisees dans ses propres parametres de partage : la configuration ne modifie pas ces parametres. Les historiques Firebase sont conserves jusqu'a leur suppression par l'administratrice. Plusieurs onglets avec le meme identifiant Firebase comptent pour un seul joueur ; des navigateurs distincts peuvent compter separement.

Les exports interrompus sont retentes. Le verrou Apps Script et l'identifiant dans la meme ligne que les donnees permettent de reprendre apres une panne sans ajouter une seconde ligne. Ne cree pas une deuxieme copie du script pour le meme tableau. L'automatisation depend des quotas Google et Firebase ; elle n'impose ni Blaze ni abonnement supplementaire, dans leurs limites gratuites.

Tests locaux : `functions/test/google-sheets.test.js` et tests des regles dans l'emulateur. Ils utilisent des donnees fictives et n'ecrivent rien dans le tableau reel. L'autorisation Google et un essai apres activation restent necessaires pour valider le fonctionnement en ligne.

Documentation : [declencheurs Google](https://developers.google.com/apps-script/guides/triggers/installable), [quotas Apps Script](https://developers.google.com/apps-script/guides/services/quotas), [jeton OAuth Apps Script](https://developers.google.com/apps-script/reference/script/script-app#getOAuthToken()), [authentification Firebase](https://firebase.google.com/docs/database/rest/auth).
