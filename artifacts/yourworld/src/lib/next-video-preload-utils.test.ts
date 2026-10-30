import assert from "node:assert/strict";
import test from "node:test";
import {
  ACTIVE_VIDEO_HEADSTART_SECONDS,
  hasActiveVideoHeadstart,
  hasNextVideoPrebuffer,
  NEXT_VIDEO_PRELOAD_SECONDS,
  type BufferedRanges,
} from "./next-video-preload-utils";

function ranges(values: Array<[number, number]>): BufferedRanges {
  return {
    length: values.length,
    start: (index) => values[index]?.[0] ?? 0,
    end: (index) => values[index]?.[1] ?? 0,
  };
}

test("next-video prebuffer targets only the first 1.5 seconds", () => {
  assert.equal(NEXT_VIDEO_PRELOAD_SECONDS, 1.5);
  assert.equal(hasNextVideoPrebuffer(ranges([[0, 1.49]]), 30), false);
  assert.equal(hasNextVideoPrebuffer(ranges([[0, 1.5]]), 30), true);
  assert.equal(hasNextVideoPrebuffer(ranges([[0.5, 3]]), 30), false);
});

test("next-video prefetch waits for a playing active video with 1.5s buffered", () => {
  assert.equal(ACTIVE_VIDEO_HEADSTART_SECONDS, 1.5);
  assert.equal(hasActiveVideoHeadstart(ranges([[0, 1.49]]), 0, false, 4), false);
  assert.equal(hasActiveVideoHeadstart(ranges([[0, 1.5]]), 0, false, 4), true);
  assert.equal(hasActiveVideoHeadstart(ranges([[0, 3]]), 0, true, 4), false);
  assert.equal(hasActiveVideoHeadstart(ranges([[0, 3]]), 0, false, 1), false);
  assert.equal(hasActiveVideoHeadstart(ranges([[1.5, 3]]), 1, false, 4), false);
});

test("short next videos are ready when their full duration is buffered", () => {
  assert.equal(hasNextVideoPrebuffer(ranges([[0, 1.25]]), 1.25), true);
  assert.equal(hasNextVideoPrebuffer(ranges([[0, 1.1]]), 1.25), false);
});
