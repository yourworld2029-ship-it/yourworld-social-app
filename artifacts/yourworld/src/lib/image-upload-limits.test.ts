import assert from "node:assert/strict";
import test from "node:test";
import {
  getPhotoCompressionOptions,
  getPhotoInputSizeError,
  getPhotoOutputDimensions,
  MAX_CHAT_PHOTO_INPUT_BYTES,
  MAX_CHAT_PHOTO_OUTPUT_BYTES,
  MAX_MOMENT_PHOTO_INPUT_BYTES,
  MAX_MOMENT_PHOTO_OUTPUT_BYTES,
} from "@/lib/image-upload-limits";
import {
  preparePhotoBlobForUpload,
  uploadOptimizedPhoto,
} from "@/lib/image-compress";

test("Moment and Chat photos accept exactly 20 MB and reject the next byte", () => {
  assert.equal(
    getPhotoInputSizeError("moment", MAX_MOMENT_PHOTO_INPUT_BYTES),
    null,
  );
  assert.equal(
    getPhotoInputSizeError("moment", MAX_MOMENT_PHOTO_INPUT_BYTES + 1),
    "Moment photos must be 20 MB or smaller.",
  );
  assert.equal(getPhotoInputSizeError("chat", MAX_CHAT_PHOTO_INPUT_BYTES), null);
  assert.equal(
    getPhotoInputSizeError("chat", MAX_CHAT_PHOTO_INPUT_BYTES + 1),
    "Chat photos must be 20 MB or smaller.",
  );
});

test("photo compression budgets cap dimensions and target 600 KB", () => {
  const moment = getPhotoCompressionOptions("moment");
  const chat = getPhotoCompressionOptions("chat");
  assert.equal(moment.maxDim, 1440);
  assert.equal(moment.maxBytes, MAX_MOMENT_PHOTO_OUTPUT_BYTES);
  assert.equal(moment.maxBytes, 600_000);
  assert.equal(chat.maxDim, 1080);
  assert.equal(chat.maxBytes, MAX_CHAT_PHOTO_OUTPUT_BYTES);
  assert.equal(chat.maxBytes, 600_000);
  assert.ok(moment.qualitySteps.includes(moment.quality));
  assert.ok(chat.qualitySteps.includes(chat.quality));
});

test("image resize planning keeps aspect ratio, caps the long edge, and never upscales", () => {
  assert.deepEqual(getPhotoOutputDimensions(4000, 3000, 1440), {
    width: 1440,
    height: 1080,
    resized: true,
  });
  assert.deepEqual(getPhotoOutputDimensions(800, 1200, 1080), {
    width: 720,
    height: 1080,
    resized: true,
  });
  assert.deepEqual(getPhotoOutputDimensions(720, 480, 1080), {
    width: 720,
    height: 480,
    resized: false,
  });
});

test("photo upload optimization blocks oversized files before upload", async () => {
  const oversized = {
    type: "image/jpeg",
    size: MAX_MOMENT_PHOTO_INPUT_BYTES + 1,
  } as Blob;
  let optimized = false;
  let uploaded = false;
  await assert.rejects(
    uploadOptimizedPhoto(
      oversized,
      "moment",
      async () => {
        uploaded = true;
      },
      async () => {
        optimized = true;
        return new Blob();
      },
    ),
    /Moment photos must be 20 MB or smaller/,
  );
  assert.equal(optimized, false);
  assert.equal(uploaded, false);
});

test("Moment upload forwards the optimized blob and the 1440px/600KB budget", async () => {
  const source = new Blob(["raw-photo"], { type: "image/jpeg" });
  const optimized = new Blob(["optimized-photo"], { type: "image/webp" });
  let uploadedBlob: Blob | null = null;
  let configuredMaxDim = 0;
  let configuredMaxBytes = 0;
  const result = await uploadOptimizedPhoto(
    source,
    "moment",
    async (blob) => {
      uploadedBlob = blob;
      return "stored-path";
    },
    async (_blob, options) => {
      configuredMaxDim = options.maxDim;
      configuredMaxBytes = options.maxBytes;
      return optimized;
    },
  );
  assert.equal(result, "stored-path");
  assert.equal(uploadedBlob, optimized);
  assert.equal(configuredMaxDim, 1440);
  assert.equal(configuredMaxBytes, 600_000);
});

test("Chat photo preparation uses the 1080px/600KB budget", async () => {
  const source = new Blob(["raw-photo"], { type: "image/jpeg" });
  let configuredMaxDim = 0;
  let configuredMaxBytes = 0;
  const optimized = await preparePhotoBlobForUpload(
    source,
    "chat",
    async (_blob, options) => {
      configuredMaxDim = options.maxDim;
      configuredMaxBytes = options.maxBytes;
      return new Blob(["optimized-photo"], { type: "image/webp" });
    },
  );
  assert.equal(optimized.type, "image/webp");
  assert.equal(configuredMaxDim, 1080);
  assert.equal(configuredMaxBytes, 600_000);
});
