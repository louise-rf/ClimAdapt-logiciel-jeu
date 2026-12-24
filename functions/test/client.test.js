const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "../..");
const source = fs.readFileSync(path.join(root, "script.js"), "utf8");

function extract(start, end) { return source.slice(source.indexOf(start), source.indexOf(end)); }

test("les fichiers publics restent identiques aux fichiers racine", () => {
  for (const file of ["script.js", "index.html", "pdf-export-template.js", "style.css"]) {
    assert.ok(fs.readFileSync(path.join(root, file)).equals(fs.readFileSync(path.join(root, "public", file))), file);
  }
  new vm.Script(source);
});

test("tous les codes maitres peuvent ouvrir une room d entrainement", () => {
  const context = vm.createContext({
    ACCESS_CODES: {
      "0000": "player",
      "1702": "master",
      "1358": "master",
      "1321": "master",
      "1398": "master",
      "1342": "master",
      "1365": "master",
      "1376": "master",
      "1402": "master",
    },
    MIN_ROOM_NUMBER: 1,
    MAX_ROOM_NUMBER: 99,
  });
  vm.runInContext(
    extract("function isTrainingRoomCode(", "function getTodayDateString("),
    context
  );

  for (const code of ["1702", "1358", "1321", "1398", "1342", "1365", "1376", "1402"]) {
    const selection = context.parseRoomSelection(code);
    assert.equal(selection.roomNumber, code);
    assert.equal(selection.isTraining, true);
  }
  const normalSelection = context.parseRoomSelection("07");
  assert.equal(normalSelection.roomNumber, "7");
  assert.equal(normalSelection.isTraining, false);
  assert.equal(context.parseRoomSelection("0000"), null);
  assert.equal(context.parseRoomSelection("1703"), null);
});

test("la session est suivie des le mode 1 et se fige a la vraie manche 3", async () => {
  let state = {
    mode: 0, masterUid: "master", resetVersion: 0,
    sessionId: null, sessionStartedAt: 0, finalStartedAt: 0, masterConnectionId: null,
  };
  const queue = {};
  const serverTime = { ".sv": "timestamp" };
  let pushCount = 0;
  const context = vm.createContext({
    roomRef: {
      push: () => ({ key: `session-${++pushCount}` }),
      transaction: async (fn) => {
        const result = fn(structuredClone(state));
        if (result) state = result;
        return { committed: Boolean(result), snapshot: { val: () => structuredClone(state) } };
      },
    },
    selectedRoomNumber: 7,
    firebaseDb: { ref: (path) => ({ set: async (value) => { queue[path] = value; } }) },
    currentUser: { uid: "master" }, isCurrentUserMaster: () => true,
    participantConnectionId: "private-connection", masterAccessCode: "0172",
    modeChangeInFlight: false, updatePermissionUI: () => {}, maybeRender: () => {},
    creditBudgetHalfUnits: 0,
    playerSessionProfile: { firstName: "Louise", lastName: "Ruffin" },
    firebase: { database: { ServerValue: { TIMESTAMP: serverTime } } },
    normalizeRoomState: (value) => ({ ...value }),
    getSelectedActionsFromState: () => [], getSelectionCreditHalfUnits: () => 0,
    sanitizeAchievementProgress: (value) => value || {},
    buildDefaultAchievements: () => ({}), buildDefaultAchievementProgress: () => ({}),
    ensureMasterSessionSheetTracking: async (value) => {
      queue[`sessionSheetQueue/${value.sessionId}`] = {
        roomNumber: "7", sessionId: value.sessionId, masterUid: "master",
        masterConnectionId: value.masterConnectionId,
        sessionStartedAt: value.sessionStartedAt, exported: false,
      };
    },
    enqueueSessionSheetExport: async (value) => {
      queue[`sessionSheetQueue/${value.sessionId}`] = {
        roomNumber: "7", sessionId: value.sessionId, masterUid: "master",
        masterConnectionId: value.masterConnectionId,
        sessionStartedAt: value.sessionStartedAt, exported: false,
      };
    },
    resetOtherCategoryClientState: () => {}, showMessage: () => {}, console,
  });
  vm.runInContext(extract("async function requestModeChange(", "async function requestOtherCategoryTextSave("), context);
  await vm.runInContext("requestModeChange(1)", context);
  assert.equal(state.mode, 1);
  assert.equal(state.sessionId, "session-1");
  assert.deepEqual(state.sessionStartedAt, serverTime);
  assert.equal(state.masterConnectionId, "private-connection");
  const event = queue["sessionSheetQueue/session-1"];
  assert.equal(event.roomNumber, "7");
  assert.equal(event.exported, false);
  assert.equal(event.masterUid, "master");
  assert.deepEqual(Object.keys(event).sort(), ["exported", "masterConnectionId", "masterUid", "roomNumber", "sessionId", "sessionStartedAt"]);

  // La manche 2 reste accessible meme si la presence vient de se reconnecter.
  context.participantConnectionId = null;
  context.roomState = { masterConnectionId: null };
  await vm.runInContext("requestModeChange(2)", context);
  assert.equal(state.mode, 2);
  assert.equal(state.sessionId, "session-1");
  assert.equal(state.masterConnectionId, "private-connection");
  assert.deepEqual(state.roundTwoStartedAt, serverTime);
  assert.equal(state.masterAccessCode, undefined);
  assert.equal(state.masterProfile, undefined);
  assert.equal(state.participants, undefined);
  const version = state.resetVersion;
  await vm.runInContext("requestModeChange(2)", context);
  assert.equal(state.resetVersion, version);
  assert.equal(Object.keys(queue).length, 1);
  await vm.runInContext("requestModeChange(4)", context);
  assert.equal(state.finalStartedAt, null);
  await vm.runInContext("requestModeChange(3)", context);
  assert.deepEqual(state.finalStartedAt, serverTime);
});

test("la presence est privee, retiree au depart et reactivee apres reconnexion", async () => {
  let connectedListener;
  const records = [];
  const paths = [];
  const makeRecord = () => {
    const record = { key: `connection-${records.length}`, value: null, disconnect: null };
    record.onDisconnect = () => ({
      update: async (value) => { record.disconnect = value; }, cancel: async () => { record.disconnect = null; },
    });
    record.set = async (value) => { assert.ok(record.disconnect); record.value = value; };
    record.transaction = async (fn) => { const value = fn(record.value); if (value) record.value = value; };
    records.push(record);
    return record;
  };
  const context = vm.createContext({
    stopParticipantPresence: null, participantConnectionId: null,
    roomRef: {}, currentUser: { uid: "user-1" }, selectedRoomNumber: 7,
    sessionRole: "master", masterAccessCode: "0172",
    playerSessionProfile: { firstName: "Louise", lastName: "Ruffin" },
    firebase: { database: { ServerValue: { TIMESTAMP: 100 } } },
    firebaseDb: { ref: (name) => {
      paths.push(name);
      return name === ".info/connected"
        ? { on: (_, handler) => { connectedListener = handler; }, off: () => {} }
        : { push: makeRecord };
    } }, ensureMasterSessionSheetTracking: async () => {}, console, showMessage: () => {},
  });
  vm.runInContext(extract("function trackParticipantPresence()", "function initFirebase()"), context);
  vm.runInContext("trackParticipantPresence()", context);
  await connectedListener({ val: () => true });
  assert.equal(context.participantConnectionId, "connection-0");
  assert.equal(records[0].value.accessCode, "0172");
  assert.deepEqual(paths, [".info/connected", "sessionPresence/7/user-1"]);
  await connectedListener({ val: () => false });
  assert.equal(context.participantConnectionId, null);
  await connectedListener({ val: () => true });
  assert.equal(context.participantConnectionId, "connection-1");
  vm.runInContext("stopParticipantPresence()", context);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(records[1].value.disconnectedAt, 100);
  assert.equal(context.participantConnectionId, null);
});
