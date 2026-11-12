import assert from "node:assert/strict";
import test from "node:test";
import {
  getAutoPlayNextDefault,
  getLongVideoEndAction,
} from "./long-video-end-behavior";

test("Loop video takes priority over auto-play next", () => {
  assert.equal(
    getLongVideoEndAction({
      loopVideo: true,
      autoPlayNext: true,
      hasRecommendedVideo: true,
    }),
    "loop",
  );
});

test("auto-play next starts a countdown only when a recommendation exists", () => {
  assert.equal(
    getLongVideoEndAction({
      loopVideo: false,
      autoPlayNext: true,
      hasRecommendedVideo: true,
    }),
    "countdown",
  );
  assert.equal(
    getLongVideoEndAction({
      loopVideo: false,
      autoPlayNext: true,
      hasRecommendedVideo: false,
    }),
    "replay",
  );
});

test("Replay is shown when auto-play next is disabled", () => {
  assert.equal(
    getLongVideoEndAction({
      loopVideo: false,
      autoPlayNext: false,
      hasRecommendedVideo: true,
    }),
    "replay",
  );
});

test("Data Saver determines the initial auto-play next setting", () => {
  assert.equal(getAutoPlayNextDefault(false), true);
  assert.equal(getAutoPlayNextDefault(true), false);
});
