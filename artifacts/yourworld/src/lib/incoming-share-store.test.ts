import assert from "node:assert/strict";
import test from "node:test";
import {
  cancelIncomingShare,
  completeIncomingShareForThread,
  getIncomingShareForThread,
  setIncomingSharedContent,
  setIncomingShareSelection,
  startIncomingShareSend,
} from "@/lib/incoming-share-store";
import type { IncomingSharedContent } from "@/lib/android-share-intent";

const share: IncomingSharedContent = {
  id: "share-1",
  text: "https://example.com/watch",
  media: [],
};

test("incoming shared links can be selected and sent to several recent chats", () => {
  cancelIncomingShare();
  assert.equal(setIncomingSharedContent(share), true);
  setIncomingShareSelection(["thread-a", "thread-b", "thread-a"]);

  assert.equal(startIncomingShareSend([]), null);
  assert.equal(startIncomingShareSend(["thread-a", "thread-b", "thread-a"]), "thread-a");
  assert.equal(getIncomingShareForThread("thread-a")?.share.id, share.id);
  assert.equal(getIncomingShareForThread("thread-b"), null);

  const first = completeIncomingShareForThread("thread-a", true);
  assert.equal(first.nextThreadId, "thread-b");
  assert.equal(first.done, false);
  assert.equal(getIncomingShareForThread("thread-b")?.share.id, share.id);

  const finished = completeIncomingShareForThread("thread-b", true);
  assert.equal(finished.done, true);
  assert.equal(finished.sentCount, 2);
  assert.equal(finished.failedCount, 0);
  assert.equal(finished.share?.id, share.id);
  assert.equal(getIncomingShareForThread("thread-b"), null);
});

test("a stale or repeated chat completion cannot advance the share queue", () => {
  cancelIncomingShare();
  setIncomingSharedContent(share);
  assert.equal(startIncomingShareSend(["thread-a", "thread-b"]), "thread-a");

  const stale = completeIncomingShareForThread("thread-b", true);
  assert.equal(stale.done, false);
  assert.equal(stale.nextThreadId, null);
  assert.equal(getIncomingShareForThread("thread-a")?.share.id, share.id);

  cancelIncomingShare();
});
