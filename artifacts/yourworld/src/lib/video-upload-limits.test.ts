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

test("Moment and chat video inputs use their separate size limits", () => {
  assert.equal(MAX_MOMENT_VIDEO_INPUT_BYTES, 200_000_000);
  assert.equal(MAX_CHAT_VIDEO_INPUT_BYTES, 100_000_000);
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
    /^Chat video must be 100 MB or smaller\.$/,
  );
});

test("Reel size limit is checked before a transfer begins", () => {
  assert.equal(getReelVideoSizeError(MAX_REEL_VIDEO_BYTES), null);
  assert.equal(
    getReelVideoSizeError(MAX_REEL_VIDEO_BYTES + 1),
    "Reel video must be under 250 MB",
  );
});

test("Reel output target scales smaller sources and caps large sources at 12 MB", () => {
  assert.equal(getReelOutputTargetBytes(10_000_000), 5_000_000);
  assert.equal(getReelOutputTargetBytes(250 * 1024 * 1024), 12_000_000);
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
