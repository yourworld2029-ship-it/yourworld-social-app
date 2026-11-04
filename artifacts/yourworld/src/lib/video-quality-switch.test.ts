import assert from "node:assert/strict";
import test from "node:test";
import { switchPlaybackQuality } from "./video-quality-switch";

function controller(initial: number) {
  const switches: number[] = [];
  let manualLevel = initial;
  return {
    switches,
    get manualLevel() { return manualLevel; },
    get nextLevel() { return manualLevel; },
    set nextLevel(level: number) { switches.push(level); manualLevel = level; },
    set currentLevel(_level: number) {
      throw new Error("Must not flush the currently playing buffer");
    },
  };
}

test("manual quality switches without clearing playing media", () => {
  const hls = controller(-1);
  switchPlaybackQuality(hls, 2);
  assert.deepEqual(hls.switches, [2]);
});

test("quality effect does not repeat a still-pending manual switch", () => {
  const hls = controller(-1);
  switchPlaybackQuality(hls, 2);
  switchPlaybackQuality(hls, 2);
  assert.deepEqual(hls.switches, [2]);
});

test("rapid choices use the latest tier and Auto preserves the playing buffer", () => {
  const hls = controller(-1);
  for (const level of [2, 0, 3, -1, -1]) switchPlaybackQuality(hls, level);
  assert.deepEqual(hls.switches, [2, 0, 3, -1]);
  assert.equal(hls.manualLevel, -1);
});
