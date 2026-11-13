import assert from "node:assert/strict";
import test from "node:test";
import { getReelPreviewFile, normalizeReelVideoFile } from "./reel-upload-utils";

test("keeps the original video as the Reel preview while optimization is pending", () => {
  const source = new File(["source"], "source.mp4", { type: "video/mp4" });
  const optimized = new File(["optimized"], "optimized.mp4", { type: "video/mp4" });

  assert.equal(getReelPreviewFile(source, null, false), source);
  assert.equal(getReelPreviewFile(source, optimized, false), source);
  assert.equal(getReelPreviewFile(source, optimized, true), optimized);
});

test("infers supported video MIME types when Android returns a generic file type", () => {
  const mp4 = normalizeReelVideoFile(
    new File(["video"], "selected.mp4", { type: "application/octet-stream" }),
  );
  assert.equal(mp4?.type, "video/mp4");

  const mov = normalizeReelVideoFile(new File(["video"], "selected.mov"));
  assert.equal(mov?.type, "video/quicktime");
});

test("does not treat unrelated generic files as videos", () => {
  assert.equal(
    normalizeReelVideoFile(
      new File(["document"], "notes.pdf", { type: "application/octet-stream" }),
    ),
    null,
  );
});
