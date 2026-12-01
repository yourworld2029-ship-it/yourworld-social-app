import assert from "node:assert/strict";
import test from "node:test";
import { getRequiredVideoViewSeconds } from "./video-view-threshold";

test("Reels count after 3 seconds, or one full clip when shorter", () => {
  assert.equal(getRequiredVideoViewSeconds("reel", 8), 3);
  assert.equal(getRequiredVideoViewSeconds("reel", 3), 3);
  assert.equal(getRequiredVideoViewSeconds("reel", 2.4), 3);
  assert.equal(getRequiredVideoViewSeconds("reel", 2), 2);
  assert.equal(getRequiredVideoViewSeconds("reel", 0.4), 1);
  assert.equal(getRequiredVideoViewSeconds("reel", Number.NaN), 3);
});

test("long videos use 12 seconds through 30 minutes and 30 seconds above", () => {
  assert.equal(getRequiredVideoViewSeconds("video", 20), 12);
  assert.equal(getRequiredVideoViewSeconds("video", 30 * 60), 12);
  assert.equal(getRequiredVideoViewSeconds("video", 30 * 60 + 1), 30);
  assert.equal(getRequiredVideoViewSeconds("video", 0), 30);
  assert.equal(getRequiredVideoViewSeconds("video", Number.NaN), 30);
});
