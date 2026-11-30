import assert from "node:assert/strict";
import test from "node:test";
import {
  clearInstantFeedSnapshot,
  INSTANT_FEED_CACHE_TTL_MS,
  readInstantFeedSnapshot,
  writeInstantFeedSnapshot,
} from "./instant-feed-cache";

function makeStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    values,
  };
}

test("instant feed snapshots are scoped by owner and feed", () => {
  const storage = makeStorage();
  assert.equal(writeInstantFeedSnapshot("user-1", "reels", { ids: ["a"] }, 100, storage), true);
  assert.deepEqual(
    readInstantFeedSnapshot<{ ids: string[] }>("user-1", "reels", 101, storage),
    { savedAt: 100, value: { ids: ["a"] } },
  );
  assert.equal(readInstantFeedSnapshot("user-2", "reels", 101, storage), null);
  assert.equal(readInstantFeedSnapshot("user-1", "videos", 101, storage), null);
});

test("expired or malformed snapshots are discarded", () => {
  const storage = makeStorage();
  writeInstantFeedSnapshot("user-1", "home", { ids: ["a"] }, 100, storage);
  assert.equal(
    readInstantFeedSnapshot("user-1", "home", 100 + INSTANT_FEED_CACHE_TTL_MS + 1, storage),
    null,
  );
  storage.setItem("yw:instant-public-feed:v1:user-1:broken", "{");
  assert.equal(readInstantFeedSnapshot("user-1", "broken", 200, storage), null);
});

test("cache invalidation removes only the scoped feed snapshot", () => {
  const storage = makeStorage();
  writeInstantFeedSnapshot("user-1", "home", { ids: ["a"] }, 100, storage);
  writeInstantFeedSnapshot("user-1", "reels", { ids: ["b"] }, 100, storage);
  clearInstantFeedSnapshot("user-1", "home", storage);
  assert.equal(readInstantFeedSnapshot("user-1", "home", 101, storage), null);
  assert.deepEqual(readInstantFeedSnapshot("user-1", "reels", 101, storage)?.value, { ids: ["b"] });
});
