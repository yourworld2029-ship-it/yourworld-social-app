import assert from "node:assert/strict";
import test from "node:test";
import { createPlaybackQualityCache } from "./playback-quality-cache";

test("repeat and concurrent quality choices share a resolution request", async () => {
  const cache = createPlaybackQualityCache<string>();
  let calls = 0;
  const load = async () => { calls += 1; return "prepared-720p"; };
  assert.deepEqual(await Promise.all([
    cache.get("session", "video:720p", load),
    cache.get("session", "video:720p", load),
  ]), ["prepared-720p", "prepared-720p"]);
  assert.equal(await cache.get("session", "video:720p", load), "prepared-720p");
  assert.equal(calls, 1);
});

test("another session cannot reuse previously authorized playback URLs", async () => {
  const cache = createPlaybackQualityCache<string>();
  await cache.get("first-session", "video:480p", async () => "first-url");
  assert.equal(await cache.get("second-session", "video:480p", async () => "second-url"), "second-url");
});

test("failed or expired resolutions are retried, not cached forever", async () => {
  const cache = createPlaybackQualityCache<string>(0);
  await assert.rejects(cache.get("session", "video:480p", async () => { throw new Error("offline"); }));
  assert.equal(await cache.get("session", "video:480p", async () => "ready"), "ready");
  assert.equal(await cache.get("session", "video:480p", async () => "refreshed"), "refreshed");
});

test("cache evicts old entries instead of growing on every video", async () => {
  const cache = createPlaybackQualityCache<string>(120_000, 1);
  await cache.get("session", "one", async () => "one");
  await cache.get("session", "two", async () => "two");
  assert.equal(await cache.get("session", "one", async () => "one-new"), "one-new");
});
