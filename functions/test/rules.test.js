const { test } = require("node:test");
const assert = require("node:assert/strict");

test("les regles isolent les noms et codes et conservent les droits de jeu", {
  skip: !process.env.FIREBASE_DATABASE_EMULATOR_HOST,
}, async () => {
  assert.equal(process.env.FIREBASE_DATABASE_EMULATOR_HOST, "127.0.0.1:9000");
  const { initializeApp, deleteApp } = require("firebase-admin/app");
  const { getDatabase, ServerValue } = require("firebase-admin/database");
  const options = {
    projectId: "demo-climadapt", databaseURL: "https://demo-climadapt-default-rtdb.firebaseio.com",
  };
  const adminApp = initializeApp(options, "rules-admin");
  const aliceApp = initializeApp({ ...options, databaseAuthVariableOverride: { uid: "alice" } }, "rules-alice");
  const bobApp = initializeApp({ ...options, databaseAuthVariableOverride: { uid: "bob" } }, "rules-bob");
  const admin = getDatabase(adminApp);
  const alice = getDatabase(aliceApp);
  const bob = getDatabase(bobApp);
  try {
    await admin.ref().set(null);
    await alice.ref("rooms/7").set({ mode: 0, resetVersion: 0 });
    await alice.ref("rooms/7/masterUid").set("alice");
    const privatePath = "sessionPresence/7/alice/connection-1";
    await alice.ref(privatePath).onDisconnect().update({ disconnectedAt: ServerValue.TIMESTAMP });
    await alice.ref(privatePath).set({
      firstName: "Louise", lastName: "Ruffin", role: "master", accessCode: "0172", connectedAt: ServerValue.TIMESTAMP,
    });
    assert.equal((await alice.ref(privatePath).get()).val().accessCode, "0172");
    await assert.rejects(bob.ref(privatePath).get());
    await assert.rejects(bob.ref(privatePath).update({ firstName: "Intrus" }));
    await assert.rejects(alice.ref("sessionPresence/7").get());
    assert.equal((await admin.ref(privatePath).get()).val().firstName, "Louise");
    await alice.ref("rooms/7").update({
      mode: 1, resetVersion: 1, sessionId: "session-1",
      sessionStartedAt: ServerValue.TIMESTAMP, masterConnectionId: "connection-1",
    });
    const sessionStartedAt = (await alice.ref("rooms/7/sessionStartedAt").get()).val();
    const event = {
      roomNumber: "7", sessionId: "session-1", masterUid: "alice", masterConnectionId: "connection-1",
      sessionStartedAt, exported: false,
    };
    // Une falsification ou un joueur sont refuses.
    await assert.rejects(alice.ref("sessionSheetQueue/session-1").set({ ...event, sessionId: "autre" }));
    await assert.rejects(bob.ref("sessionSheetQueue/session-1").set(event));
    await alice.ref("sessionSheetQueue/session-1").set(event);
    await assert.rejects(alice.ref("sessionSheetQueue/session-1").set({ ...event, names: "Secret" }));
    await assert.rejects(alice.ref("sessionSheetQueue/session-1").set({ ...event, masterConnectionId: "inconnu" }));
    await alice.ref("rooms/7").update({ mode: 2, resetVersion: 2 });
    await assert.rejects(alice.ref("sessionSheetQueue/session-1").get());
    await assert.rejects(bob.ref("sessionSheetQueue").get());
    await alice.ref("sessionSheetQueue/session-1").set(event);
    await assert.rejects(alice.ref("sessionSheetQueue/session-1/exported").set(true));
    assert.equal((await bob.ref("rooms/7").get()).val().mode, 2);
    await assert.rejects(bob.ref("rooms/7").update({ mode: 3, resetVersion: 3 }));
    await bob.ref("rooms/7/selectedIds").set({ action1: true });
    await alice.ref(privatePath).update({ disconnectedAt: 100 });
    await assert.rejects(alice.ref(privatePath).update({ disconnectedAt: 200 }));
    await alice.ref(privatePath).onDisconnect().cancel();
    await alice.ref("rooms/7").update({ mode: 3, resetVersion: 3, finalStartedAt: ServerValue.TIMESTAMP });
    await alice.ref("sessionSheetQueue/session-1").remove();
    await alice.ref("sessionPresence/7").remove();
    assert.equal((await admin.ref("sessionSheetQueue/session-1").get()).exists(), false);
    assert.equal((await admin.ref("sessionPresence/7").get()).exists(), false);
    await alice.ref("rooms/7").remove();
    assert.equal((await admin.ref("rooms/7").get()).exists(), false);
    const pending = await admin.ref("sessionSheetQueue").orderByChild("exported").equalTo(false).get();
    assert.equal(pending.numChildren(), 0);
  } finally {
    await Promise.all([adminApp, aliceApp, bobApp].map(deleteApp));
  }
});
