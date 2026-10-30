import assert from "node:assert/strict";
import test from "node:test";
import {
  markNotificationStateSeen,
  notificationIsRead,
  readNotificationState,
  syncNotificationReadState,
  writeNotificationState,
} from "./notification-read-state";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

test("opening clears existing unread events, including events fetched after opening", () => {
  const state = markNotificationStateSeen(readNotificationState("creator"), 2000);
  assert.equal(notificationIsRead({ id: "likes-1", at: 1999 }, state), true);
  assert.equal(notificationIsRead({ id: "late-fetch", at: 2000 }, state), true);
  assert.equal(notificationIsRead({ id: "genuinely-new", at: 2001 }, state), false);
  assert.equal(notificationIsRead({ id: "server-read", at: 3000, serverRead: true }, state), true);
});

test("read cutoff survives restart and remains scoped to its account", () => {
  const storage = memoryStorage();
  writeNotificationState(markNotificationStateSeen(readNotificationState("a", 0, storage), 2000), storage);
  const restored = readNotificationState("a", 0, storage);
  assert.equal(restored.seenAt, 2000);
  assert.equal(restored.pending, true);
  assert.equal(readNotificationState("b", 0, storage).seenAt, 0);
  assert.equal(readNotificationState("a", new Date(4000).toISOString(), storage).seenAt, 4000);
});

test("server-read rows and individual read IDs remain read independently of the cutoff", () => {
  const state = { ...readNotificationState("a"), readIds: ["comment-1"] };
  assert.equal(notificationIsRead({ id: "comment-1", at: 5000 }, state), true);
  assert.equal(notificationIsRead({ id: "notification-2", at: 5000, serverRead: true }, state), true);
  assert.equal(notificationIsRead({ id: "comment-new", at: 5001 }, state), false);
});

test("Supabase sync marks only the current account through the opening cutoff", async () => {
  const calls: unknown[] = [];
  const state = markNotificationStateSeen(readNotificationState("a"), 2000);
  const cutoff = await syncNotificationReadState(state, {
    getIdentity: async () => ({ id: "a", seenAt: 0 }),
    markRowsRead: async (id, at) => { calls.push(["rows", id, at]); },
    saveSeenAt: async (id, at) => { calls.push(["watermark", id, at]); },
  });
  assert.equal(cutoff, 2000);
  assert.deepEqual(calls, [["rows", "a", 2000], ["watermark", "a", 2000]]);
});

test("sync preserves a newer server cutoff instead of regressing it", async () => {
  const state = markNotificationStateSeen(readNotificationState("a"), 2000);
  const cutoff = await syncNotificationReadState(state, {
    getIdentity: async () => ({ id: "a", seenAt: new Date(4000).toISOString() }),
    markRowsRead: async (_id, at) => { assert.equal(at, 4000); },
    saveSeenAt: async () => { assert.fail("Must not overwrite a newer server cutoff."); },
  });
  assert.equal(cutoff, 4000);
});

test("failed sync retains pending state for retry; account switches cannot write", async () => {
  const state = markNotificationStateSeen(readNotificationState("a"), 2000);
  await assert.rejects(syncNotificationReadState(state, {
    getIdentity: async () => ({ id: "a", seenAt: 0 }),
    markRowsRead: async () => { throw new Error("offline"); },
    saveSeenAt: async () => { assert.fail("Do not clear pending before row sync succeeds."); },
  }), /offline/);
  assert.equal(state.pending, true);
  await assert.rejects(syncNotificationReadState(state, {
    getIdentity: async () => ({ id: "b", seenAt: 0 }),
    markRowsRead: async () => { assert.fail("Wrong account"); },
    saveSeenAt: async () => { assert.fail("Wrong account"); },
  }), /account changed/);
});
