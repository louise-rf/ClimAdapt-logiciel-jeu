// A copier dans Extensions > Apps Script du Google Sheet (voir README.md).
// Aucun mot de passe de messagerie ni cle de compte de service n'est necessaire.
const CLIMADAPT = {
  spreadsheetId: "1_Pimgt6AG8a042dUVTxcAikgURMiXxgFg8IZcF6JDdc",
  sheetName: "", // Vide : premier onglet. Sinon, saisir ici son nom exact.
  databaseUrl: "https://climadapt-akteo-multi-default-rtdb.europe-west1.firebasedatabase.app",
  sessionColumn: "_Session ClimAdapt",
  finalMode: 3, // Le mode interne 3 est la vraie manche 3. Le brainstorming est le mode 4.
};

// Les colonnes peuvent etre dans n'importe quel ordre. Ajouter au besoin un titre
// exact a sa liste. Les accents, espaces et majuscules sont ignores.
const COLONNES = {
  date: ["Date", "Date et heure", "Date de la session", "Horodatage", "Début manche 2"],
  room: ["Numéro room", "Room", "Numéro de room", "Salle", "Numéro de salle", "Session", "Numéro de session"],
  masterCode: ["ID maître du jeu", "Code maître", "Code maître du jeu", "Code du maître du jeu", "Code MJ", "Code maître du jeu entré", "Code maître utilisé"],
  masterName: ["Maître du jeu", "Nom du maître du jeu", "Nom du maître", "Nom MJ"],
  playerCount: ["Nombre de joueurs", "Nombre de joueurs connectés", "Nombre joueurs", "Nb joueurs", "Nombre de participants"],
  declaredPlayerCount: ["Nombre déclaré", "Nombre declare", "Nombre de participants déclaré", "Nombre de participants declare"],
  players: ["Joueurs", "Noms des joueurs", "Nom des joueurs", "Joueurs connectés", "Liste des joueurs", "Participants", "Noms et prénoms des joueurs", "Nom et prénom des joueurs"],
  firstNames: ["Prénoms", "Prénoms des joueurs"],
  lastNames: ["Noms", "Noms de famille", "Noms de famille des joueurs"],
};

function installerSuivi() {
  // Verifier les autorisations et les colonnes avant de creer le declencheur.
  firebaseRequest_("sessionSheetQueue", "get", undefined, { orderBy: "exported", equalTo: false, limitToFirst: 1 });
  const sheet = getSheet_();
  getColumns_(sheet);
  const triggers = ScriptApp.getProjectTriggers()
    .filter((trigger) => trigger.getHandlerFunction() === "synchroniserSessions");
  if (!triggers.length) ScriptApp.newTrigger("synchroniserSessions").timeBased().everyMinutes(1).create();
  triggers.slice(1).forEach((trigger) => ScriptApp.deleteTrigger(trigger));
  console.log("Suivi installe. Google verifiera les nouvelles sessions chaque minute.");
}

function arreterSuivi() {
  ScriptApp.getProjectTriggers()
    .filter((trigger) => trigger.getHandlerFunction() === "synchroniserSessions")
    .forEach((trigger) => ScriptApp.deleteTrigger(trigger));
}

function synchroniserSessions() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    // Une seule lecture legere lorsqu'aucune session n'attend son export.
    const queue = firebaseRequest_("sessionSheetQueue", "get", undefined, {
      orderBy: "exported", equalTo: false, limitToFirst: 50,
    }) || {};
    const sessionIds = Object.keys(queue);
    if (!sessionIds.length) {
      console.log("Connexion Firebase OK : aucune session en attente.");
      return;
    }
    console.log(sessionIds.length + " session(s) Firebase en attente.");
    const sheet = getSheet_();
    const columns = getColumns_(sheet);
    const knownSessions = new Map();
    if (sheet.getLastRow() > 1) {
      sheet.getRange(2, columns.sessionIndex + 1, sheet.getLastRow() - 1, 1)
        .getDisplayValues().flat().forEach((sessionId, index) => {
          if (sessionId) knownSessions.set(sessionId, index + 2);
        });
    }
    const presenceByRoom = {};
    const roomByNumber = {};
    const deadline = Date.now() + 240000;
    let failures = 0;
    let exportedCount = 0;
    for (const [sessionId, event] of Object.entries(queue)) {
      if (Date.now() > deadline) break;
      try {
        if (!/^[A-Za-z0-9_-]{1,80}$/.test(sessionId) || event.sessionId !== sessionId ||
            !/^[1-9][0-9]?$/.test(event.roomNumber)) throw new Error("Session invalide.");
        if (!roomByNumber[event.roomNumber]) {
          roomByNumber[event.roomNumber] = firebaseRequest_("rooms/" + event.roomNumber) || {};
        }
        const room = roomByNumber[event.roomNumber];
        if (room.sessionId !== sessionId) throw new Error("Session terminee ou remplacee.");
        const finalStartedAt = Number(room.finalStartedAt) || 0;
        const snapshotAt = finalStartedAt || Date.now();
        if (!presenceByRoom[event.roomNumber]) {
          presenceByRoom[event.roomNumber] = firebaseRequest_("sessionPresence/" + event.roomNumber) || {};
        }
        const report = buildSessionReport_(event, presenceByRoom[event.roomNumber], snapshotAt, room);
        ensurePlayerColumns_(sheet, columns, report.players.length);
        const row = buildRow_(report, columns.fields, sessionId);
        const rowNumber = knownSessions.get(sessionId) || sheet.getLastRow() + 1;
        ensureSize_(sheet, rowNumber, row.length);
        // Le texte est protege contre les formules et les codes gardent leurs zeros.
        for (const [index, field] of columns.fields.entries()) {
          if (field === "masterCode" || field === "sessionId") sheet.getRange(rowNumber, index + 1).setNumberFormat("@");
        }
        sheet.getRange(rowNumber, 1, 1, row.length).setValues([row]);
        SpreadsheetApp.flush();
        knownSessions.set(sessionId, rowNumber);
        if (finalStartedAt || Number(room.mode) === CLIMADAPT.finalMode) {
          firebaseRequest_("sessionSheetQueue/" + sessionId, "patch", {
            exported: true, exportedAt: { ".sv": "timestamp" },
          });
          exportedCount += 1;
        }
      } catch (error) {
        // Ne pas inscrire les noms, les codes ou les jetons dans les journaux.
        failures += 1;
        console.error("Export en attente pour une session Firebase. Il sera retente. " +
          String(error && error.message || "Erreur inconnue"));
      }
    }
    console.log(exportedCount + " session(s) finalisee(s) ; " +
      (sessionIds.length - failures - exportedCount) + " session(s) encore suivie(s).");
    if (failures) throw new Error(failures + " session(s) non exportee(s). Verifier les droits Google et les presences Firebase.");
  } finally {
    lock.releaseLock();
  }
}

function testerConnexionFirebase() {
  const queue = firebaseRequest_("sessionSheetQueue", "get", undefined, {
    orderBy: "exported", equalTo: false, limitToFirst: 1,
  }) || {};
  console.log("Connexion Firebase OK. " + Object.keys(queue).length +
    " session(s) en attente au moment du test.");
}

function firebaseRequest_(path, method, value, query) {
  const suffix = Object.entries(query || {}).map(([key, entry]) =>
    encodeURIComponent(key) + "=" + encodeURIComponent(JSON.stringify(entry))).join("&");
  const options = {
    method: method || "get",
    headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true,
  };
  if (value !== undefined) {
    options.contentType = "application/json";
    options.payload = JSON.stringify(value);
  }
  const response = UrlFetchApp.fetch(CLIMADAPT.databaseUrl + "/" + path + ".json" + (suffix ? "?" + suffix : ""), options);
  if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) {
    throw new Error("Acces Firebase refuse ou indisponible (HTTP " + response.getResponseCode() +
      "). Utiliser le compte administrateur du projet et autoriser les acces du manifeste.");
  }
  return JSON.parse(response.getContentText() || "null");
}

function getSheet_() {
  const spreadsheet = SpreadsheetApp.openById(CLIMADAPT.spreadsheetId);
  const sheet = CLIMADAPT.sheetName ? spreadsheet.getSheetByName(CLIMADAPT.sheetName) : spreadsheet.getSheets()[0];
  if (!sheet) throw new Error("Onglet introuvable : verifier sheetName.");
  return sheet;
}

function normalizeHeader_(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]/g, "");
}

function identifyColumns_(headers) {
  const fields = headers.map((header) => {
    const title = normalizeHeader_(header);
    if (title === normalizeHeader_(CLIMADAPT.sessionColumn)) return "sessionId";
    const playerColumn = title.match(/^joueur([1-9][0-9]*)$/);
    if (playerColumn) return "player:" + Number(playerColumn[1]);
    return Object.keys(COLONNES).find((key) => COLONNES[key].some((alias) => normalizeHeader_(alias) === title)) || "";
  });
  if (!fields.includes("masterCode") || !fields.includes("playerCount") ||
      !(fields.includes("player:1") || fields.includes("players") || (fields.includes("firstNames") && fields.includes("lastNames")))) {
    throw new Error("Colonnes non reconnues. Ajouter les titres de ton tableau dans COLONNES : code maitre, nombre de joueurs, noms des joueurs.");
  }
  if (fields.filter((field) => field === "sessionId").length > 1) throw new Error("Une seule colonne _Session ClimAdapt est autorisee.");
  const playerNumbers = fields.filter((field) => field.startsWith("player:")).map((field) => Number(field.slice(7))).sort((a, b) => a - b);
  if (playerNumbers.some((number, index) => number !== index + 1)) {
    throw new Error("Les colonnes Joueur doivent se suivre : Joueur 1, Joueur 2, etc., sans doublon.");
  }
  return fields;
}

function getColumns_(sheet) {
  if (!sheet.getLastColumn()) throw new Error("Ajouter les titres des colonnes sur la premiere ligne du tableau.");
  const fields = identifyColumns_(sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0]);
  let sessionIndex = fields.indexOf("sessionId");
  if (sessionIndex < 0) {
    sessionIndex = fields.length;
    ensureSize_(sheet, 1, sessionIndex + 1);
    sheet.getRange(1, sessionIndex + 1).setValue(CLIMADAPT.sessionColumn);
    sheet.hideColumns(sessionIndex + 1);
    fields.push("sessionId");
  }
  return { fields, sessionIndex };
}

function ensurePlayerColumns_(sheet, columns, playerCount) {
  const existingCount = columns.fields.filter((field) => field.startsWith("player:")).length;
  if (!existingCount || playerCount <= existingCount) return;
  const headers = [];
  for (let number = existingCount + 1; number <= playerCount; number += 1) headers.push("Joueur " + number);
  ensureSize_(sheet, 1, columns.fields.length + headers.length);
  sheet.getRange(1, columns.fields.length + 1, 1, headers.length).setValues([headers]);
  for (let number = existingCount + 1; number <= playerCount; number += 1) columns.fields.push("player:" + number);
}

function ensureSize_(sheet, rows, columns) {
  if (rows > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), rows - sheet.getMaxRows());
  if (columns > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), columns - sheet.getMaxColumns());
}

function cleanName_(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 120);
}

function wasConnected_(connection, timestamp) {
  return Number(connection?.connectedAt) > 0 && Number(connection.connectedAt) <= timestamp &&
    (!connection.disconnectedAt || Number(connection.disconnectedAt) > timestamp);
}

function wasPresentDuringSession_(connection, sessionStartedAt, snapshotAt) {
  const connectedAt = Number(connection?.connectedAt);
  const disconnectedAt = Number(connection?.disconnectedAt) || 0;
  return connectedAt > 0 && connectedAt <= snapshotAt &&
    (!disconnectedAt || disconnectedAt >= sessionStartedAt);
}

function buildSessionReport_(event, presence, snapshotAt, room = {}) {
  const sessionStartedAt = Number(event.sessionStartedAt);
  const timestamp = Number(snapshotAt);
  const master = presence?.[event.masterUid]?.[event.masterConnectionId];
  if (!event.sessionId || !Number.isFinite(sessionStartedAt) || sessionStartedAt <= 0 ||
      !Number.isFinite(timestamp) || timestamp < sessionStartedAt || master?.role !== "master" ||
      !/^\d{4}$/.test(master.accessCode || "") ||
      !wasPresentDuringSession_(master, sessionStartedAt, timestamp)) {
    throw new Error("Presence du maitre indisponible pendant la session.");
  }
  const players = [];
  for (const [uid, connections] of Object.entries(presence || {})) {
    if (uid === event.masterUid) continue;
    const connection = Object.values(connections || {})
      .filter((entry) => entry?.role === "player" &&
        wasPresentDuringSession_(entry, sessionStartedAt, timestamp))
      .sort((a, b) => Number(b.connectedAt) - Number(a.connectedAt))[0];
    if (connection) players.push({ firstName: cleanName_(connection.firstName), lastName: cleanName_(connection.lastName) });
  }
  players.sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, "fr"));
  const declaredPlayerCount = Number(room.expectedPlayerCount);
  return {
    startedAt: sessionStartedAt, roomNumber: String(event.roomNumber), masterAccessCode: String(master.accessCode),
    masterName: cleanName_(`${master.firstName || ""} ${master.lastName || ""}`),
    declaredPlayerCount: Number.isInteger(declaredPlayerCount) && declaredPlayerCount >= 1 && declaredPlayerCount <= 999
      ? declaredPlayerCount
      : "",
    players,
  };
}

function safeCell_(value) {
  // Sheets interprete normalement = comme une formule. L'apostrophe force le texte.
  return typeof value === "string" && /^[=+\-@]/.test(value) ? "'" + value : value;
}

function buildRow_(report, fields, sessionId) {
  const values = {
    date: Utilities.formatDate(new Date(report.startedAt), "Europe/Paris", "dd/MM/yyyy HH:mm:ss"),
    room: report.roomNumber, masterCode: report.masterAccessCode, masterName: report.masterName,
    playerCount: report.players.length,
    declaredPlayerCount: report.declaredPlayerCount,
    players: report.players.map((player) => cleanName_(`${player.firstName} ${player.lastName}`)).join("\n"),
    firstNames: report.players.map((player) => player.firstName).join("\n"),
    lastNames: report.players.map((player) => player.lastName).join("\n"),
    sessionId,
  };
  return fields.map((field) => {
    if (field.startsWith("player:")) {
      const player = report.players[Number(field.slice(7)) - 1];
      return player ? safeCell_(cleanName_(`${player.firstName} ${player.lastName}`)) : "";
    }
    return safeCell_(values[field] ?? "");
  });
}
