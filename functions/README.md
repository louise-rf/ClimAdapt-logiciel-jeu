# Tests techniques ClimAdapt

Ce dossier ne contient plus de fonction d'envoi d'e-mail. Il sert uniquement aux tests locaux du jeu, des regles Firebase et de l'export Google Sheets.

```powershell
npm.cmd test --prefix functions
```

Les tests complets des regles utilisent l'emulateur Firebase :

```powershell
$env:PATH = 'C:\Program Files\JetBrains\PyCharm 2026.1.2\jbr\bin;' + $env:PATH
firebase.cmd emulators:exec --config firebase.emulators.json --project demo-climadapt --only database "npm.cmd test --prefix functions"
```

La configuration et l'autorisation Google sont expliquees dans [google-sheets/README.md](../google-sheets/README.md).
