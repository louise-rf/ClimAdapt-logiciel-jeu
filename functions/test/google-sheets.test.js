const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../../google-sheets/Code.gs"), "utf8");
const headers = ["Date", "ID maître du jeu", "Numéro room", "Nombre de joueurs",
  ...Array.from({ length: 22 }, (_, index) => `Joueur ${index + 1}`)];
const event = { roomNumber: "7", sessionId: "session-1", masterUid: "master", masterConnectionId: "c1", sessionStartedAt: 1000, exported: false };
const presence = {
  master: { c1: { role: "master", firstName: "Test", lastName: "Animation", accessCode: "0172", connectedAt: 100, disconnectedAt: 1100 } },
  player: {
    old: { role: "player", firstName: "Alice", lastName: "Martin", connectedAt: 100, disconnectedAt: 1100 },
    tab: { role: "player", firstName: "Alice", lastName: "Martin", connectedAt: 200, disconnectedAt: 1100 },
  },
  early: { c1: { role: "player", firstName: "Parti", connectedAt: 100, disconnectedAt: 900 } },
  late: { c1: { role: "player", firstName: "Tardif", connectedAt: 1001 } },
  otherMaster: { c1: { role: "master", firstName: "Autre", connectedAt: 100 } },
};

function harness({ queue = {}, room = { sessionId: "session-1", mode: 3, finalStartedAt: 2000 }, failAck = false, failWrite = false } = {}) {
  const rows = [headers.slice()];
  const formats = [];
  const hidden = [];
  const errors = [];
  let openedSheets = 0;
  let maxColumns = 26;
  let maxRows = 1000;
  let locked = false;
  const sheet = {
    getLastRow: () => rows.length, getLastColumn: () => Math.max(...rows.map((row) => row.length)),
    getMaxColumns: () => maxColumns, getMaxRows: () => maxRows,
    insertColumnsAfter: (_, count) => { maxColumns += count; },
    insertRowsAfter: (_, count) => { maxRows += count; },
    hideColumns: (column) => hidden.push(column),
    getRange: (row, column, height = 1, width = 1) => ({
      getDisplayValues: () => Array.from({ length: height }, (_, r) =>
        Array.from({ length: width }, (_, c) => String(rows[row - 1 + r]?.[column - 1 + c] ?? "").replace(/^'/, ""))),
      setNumberFormat: (format) => formats.push([row, column, format]),
      setValue: (value) => sheet.getRange(row, column).setValues([[value]]),
      setValues: (values) => {
        if (failWrite && row > 1) { failWrite = false; throw new Error("Sheets temporarily unavailable"); }
        values.forEach((valuesRow, r) => valuesRow.forEach((value, c) => {
          rows[row - 1 + r] ||= [];
          rows[row - 1 + r][column - 1 + c] = value;
        }));
      },
    }),
  };
  const context = vm.createContext({
    console: { log: () => {}, error: (message) => errors.push(message) },
    Utilities: { formatDate: (_, zone, format) => { assert.equal(zone, "Europe/Paris"); assert.equal(format, "dd/MM/yyyy HH:mm:ss"); return "DATE"; } },
    ScriptApp: { getOAuthToken: () => "fake-test-token" },
    LockService: { getScriptLock: () => ({
      tryLock: () => { if (locked) return false; locked = true; return true; },
      releaseLock: () => { locked = false; },
    }) },
    SpreadsheetApp: { openById: (id) => {
      assert.equal(id, "1_Pimgt6AG8a042dUVTxcAikgURMiXxgFg8IZcF6JDdc");
      openedSheets += 1;
      return { getSheets: () => [sheet] };
    }, flush: () => {} },
    UrlFetchApp: { fetch: (url, options) => {
      const request = new URL(url);
      assert.equal(request.origin, "https://climadapt-akteo-multi-default-rtdb.europe-west1.firebasedatabase.app");
      assert.equal(options.headers.Authorization, "Bearer fake-test-token");
      assert.equal(request.searchParams.has("access_token"), false);
      let result;
      if (request.pathname === "/sessionSheetQueue.json") {
        assert.equal(request.searchParams.get("orderBy"), '"exported"');
        assert.equal(request.searchParams.get("equalTo"), "false");
        result = Object.fromEntries(Object.entries(queue).filter(([, value]) => value.exported === false));
      } else if (request.pathname === "/rooms/7.json") result = room;
      else if (request.pathname === "/sessionPresence/7.json") result = presence;
      else if (request.pathname.startsWith("/sessionSheetQueue/") && options.method === "patch") {
        if (failAck) { failAck = false; return { getResponseCode: () => 503 }; }
        const id = request.pathname.split("/").pop().replace(/\.json$/, "");
        Object.assign(queue[id], JSON.parse(options.payload));
        result = null;
      } else throw new Error("Unexpected request: " + url);
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(result) };
    } },
  });
  vm.runInContext(source, context);
  return { context, rows, queue, room, formats, hidden, errors, sheet, openedSheets: () => openedSheets };
}

test("Google Sheets ecrit la ligne finale et les joueurs presents avant la manche 3", () => {
  const h = harness({ queue: { "session-1": structuredClone(event) } });
  h.context.synchroniserSessions();
  assert.equal(h.rows.length, 2);
  assert.deepEqual(h.rows[1].slice(0, 7), ["DATE", "0172", "7", 2, "Tardif", "Alice Martin", ""]);
  assert.equal(h.rows[1][26], "session-1");
  assert.equal(h.queue["session-1"].exported, true);
  assert.deepEqual(h.hidden, [27]);
  assert.ok(h.formats.some(([row, column, format]) => row === 2 && column === 2 && format === "@"));
  h.context.synchroniserSessions();
  assert.equal(h.rows.length, 2);
  assert.equal(h.openedSheets(), 1);
});

test("la meme ligne est mise a jour pendant les modes 1, 2 et l'interlude", () => {
  const h = harness({
    queue: { "session-1": structuredClone(event) },
    room: { sessionId: "session-1", mode: 2, finalStartedAt: 0 },
  });
  h.context.synchroniserSessions();
  assert.equal(h.rows.length, 2);
  assert.equal(h.queue["session-1"].exported, false);
  h.room.finalStartedAt = 2000;
  h.room.mode = 3;
  h.context.synchroniserSessions();
  assert.equal(h.rows.length, 2);
  assert.equal(h.queue["session-1"].exported, true);
});

test("une interruption apres ecriture puis un nouvel essai ne creent pas de doublon", () => {
  const h = harness({ queue: { "session-1": structuredClone(event) }, failAck: true });
  assert.throws(() => h.context.synchroniserSessions(), /non exportee/);
  assert.equal(h.rows.length, 2);
  assert.equal(h.queue["session-1"].exported, false);
  h.context.synchroniserSessions();
  assert.equal(h.rows.length, 2);
  assert.equal(h.queue["session-1"].exported, true);
  assert.ok(h.errors.every((message) => !/Alice|0172|fake-test-token/.test(message)));
});

test("une panne Sheets laisse la session en attente et permet la reprise", () => {
  const h = harness({ queue: { "session-1": structuredClone(event) }, failWrite: true });
  assert.throws(() => h.context.synchroniserSessions(), /non exportee/);
  assert.equal(h.rows.length, 1);
  assert.equal(h.queue["session-1"].exported, false);
  h.context.synchroniserSessions();
  assert.equal(h.rows.length, 2);
});

test("les colonnes peuvent etre deplacees et des joueurs supplementaires ne sont pas perdus", () => {
  const h = harness();
  const fields = h.context.identifyColumns_(["Joueur 2", "ID MAITRE DU JEU", "Joueur 1", "Nombre de joueurs"]);
  const report = h.context.buildSessionReport_(event, presence, 1000);
  report.players.push({ firstName: "=IMPORTXML(1)", lastName: "Test" });
  const row = h.context.buildRow_(report, fields, event.sessionId);
  assert.deepEqual(Array.from(row), ["'=IMPORTXML(1) Test", "0172", "Alice Martin", 2]);
  assert.throws(() => h.context.identifyColumns_(["Erreur"]), /Colonnes non reconnues/);
  assert.throws(() => h.context.identifyColumns_(["ID maître du jeu", "Nombre de joueurs", "Joueur 1", "Joueur 3"]), /doivent se suivre/);
  const columns = h.context.getColumns_(h.sheet);
  h.context.ensurePlayerColumns_(h.sheet, columns, 24);
  assert.equal(h.rows[0][27], "Joueur 23");
  assert.equal(h.rows[0][28], "Joueur 24");
  assert.equal(columns.sessionIndex, 26);
});

test("le nombre déclaré vient de la configuration de la room", () => {
  const h = harness();
  const fields = h.context.identifyColumns_(["ID maître du jeu", "Nombre de joueurs", "Nombre déclaré", "Joueur 1"]);
  const report = h.context.buildSessionReport_(event, presence, 1000, { expectedPlayerCount: 12 });
  const row = h.context.buildRow_(report, fields, event.sessionId);
  assert.deepEqual(Array.from(row), ["0172", 1, 12, "Alice Martin"]);
});

test("zero joueur est accepte, tous les codes maitres valides sont exportes et un maitre absent est refuse", () => {
  const h = harness();
  const masterOnly = { master: structuredClone(presence.master) };
  for (const code of ["1702", "1389", "5084", "7642", "0172"]) {
    masterOnly.master.c1.accessCode = code;
    const report = h.context.buildSessionReport_(event, masterOnly, 1000);
    assert.equal(report.masterAccessCode, code);
    assert.equal(report.players.length, 0);
  }
  assert.throws(() => h.context.buildSessionReport_(event, {}, 1000), /Presence du maitre indisponible/);
  assert.equal(h.context.safeCell_("+Commande"), "'+Commande");
});
