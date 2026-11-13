import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getReelVideoSizeError,
  getReelOutputTargetBytes,
  getCompactVideoInputSizeError,
  getVideoUploadSizeError,
  MAX_CHAT_VIDEO_INPUT_BYTES,
  MAX_LONG_VIDEO_BYTES,
  MAX_MOMENT_VIDEO_INPUT_BYTES,
  MAX_REEL_VIDEO_BYTES,
} from "./video-upload-limits";

test("Moment and chat video inputs stop at 200 MB", () => {
  assert.equal(
    getCompactVideoInputSizeError("moment", MAX_MOMENT_VIDEO_INPUT_BYTES),
    null,
  );
  assert.match(
    getCompactVideoInputSizeError("moment", MAX_MOMENT_VIDEO_INPUT_BYTES + 1) ?? "",
    /Moment videos must be 200 MB or smaller/,
  );
  assert.equal(
    getCompactVideoInputSizeError("chat", MAX_CHAT_VIDEO_INPUT_BYTES),
    null,
  );
  assert.match(
    getCompactVideoInputSizeError("chat", MAX_CHAT_VIDEO_INPUT_BYTES + 1) ?? "",
    /Chat videos must be 200 MB or smaller/,
  );
});

test("Reel input limit is 500 MB and is checked before a transfer begins", () => {
  assert.equal(getReelVideoSizeError(MAX_REEL_VIDEO_BYTES), null);
  assert.equal(
    getReelVideoSizeError(MAX_REEL_VIDEO_BYTES + 1),
    "Reel video must be under 500 MB",
  );
});

test("Reel output target scales smaller sources and caps large sources at 40 MB", () => {
  assert.equal(getReelOutputTargetBytes(10_000_000), 5_000_000);
  assert.equal(getReelOutputTargetBytes(500 * 1024 * 1024), 40_000_000);
  assert.equal(getReelOutputTargetBytes(3_000_000), 3_000_000);
});

test("Long Videos retain their 2 GB limit, independent of the Reel limit", () => {
  assert.equal(
    getVideoUploadSizeError("videos", "video/mp4", MAX_LONG_VIDEO_BYTES),
    null,
  );
  assert.match(
    getVideoUploadSizeError("videos", "video/mp4", MAX_LONG_VIDEO_BYTES + 1) ?? "",
    /^Maximum video upload limit is 2 GB\.$/,
  );
  assert.equal(
    getVideoUploadSizeError("videos", "video/mp4", MAX_REEL_VIDEO_BYTES + 1),
    null,
  );
});

test("video preflight does not affect non-video uploads or other buckets", () => {
  assert.equal(
    getVideoUploadSizeError("reels", "image/jpeg", MAX_REEL_VIDEO_BYTES + 1),
    null,
  );
  assert.equal(
    getVideoUploadSizeError("moments", "video/mp4", MAX_LONG_VIDEO_BYTES + 1),
    null,
  );
});
