import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compressLongVideoByTier,
  compressVideoBlobToBudget,
  getLongVideoCompressionPlan,
  getChatVideoMaxBitrate,
  CHAT_VIDEO_AUDIO_BITRATE,
  getVideoSizeRetryBitrate,
  getVideoUploadBudgetBitrate,
  hasFastStartMp4Layout,
  LONG_VIDEO_AUDIO_BITRATE,
  LONG_VIDEO_MAX_OUTPUT_BITRATE,
  LONG_VIDEO_QUALITY_TARGET_BITRATE,
  LONG_VIDEO_LOW_RES_METADATA_RESERVE_BYTES,
  LONG_VIDEO_720P_TARGET_BITRATE,
  LONG_VIDEO_480P_TARGET_BITRATE,
  LONG_VIDEO_360P_TARGET_BITRATE,
  LONG_VIDEO_240P_TARGET_BITRATE,
  MAX_LONG_VIDEO_COMPRESSION_TARGET_BYTES,
  markVideoBlobAsUploadReady,
  markLongVideoStorageFallback,
  isLongVideoStorageFallback,
  isVideoBlobUploadReady,
  MAX_LONG_VIDEO_INPUT_BYTES,
  MAX_LONG_VIDEO_REQUIRED_COMPRESSION_BYTES,
  MAX_LONG_VIDEO_STORAGE_BYTES,
  LONG_VIDEO_MIN_DURATION_MESSAGE,
  optimizeVideoBlob,
  outputSizeForQuality,
  qualityTierForOutput,
  selectSupportedFastStartMp4MimeType,
  selectSupportedRecorderMimeType,
  shouldAttemptLongVideoLocalCompression,
  VIDEO_UPLOAD_BITRATE,
  SMALL_VIDEO_SOURCE_FALLBACK_BYTES,
  canUseSmallNativeReelFallback,
} from "./video-compression";
import { LONG_VIDEO_SIZE_LIMIT_MESSAGE } from "./video-upload-limits";

test("Chat video bitrate targets preserve detail by source resolution", () => {
  assert.equal(getChatVideoMaxBitrate(480), 900_000);
  assert.equal(getChatVideoMaxBitrate(720), 1_600_000);
  assert.equal(getChatVideoMaxBitrate(1_080), 2_500_000);
  assert.equal(CHAT_VIDEO_AUDIO_BITRATE, 96_000);
});

test("prefers compatible MP4 recording and falls back to AV1 or WebM", () => {
  assert.equal(
    selectSupportedRecorderMimeType((mimeType) => mimeType.includes("avc1.4D401F")),
    'video/mp4;codecs="avc1.4D401F"',
  );
  assert.equal(
    selectSupportedRecorderMimeType((mimeType) => mimeType.includes("av01")),
    'video/mp4;codecs="av01.0.08M.08"',
  );
  assert.equal(
    selectSupportedRecorderMimeType((mimeType) => mimeType.includes("vp9")),
    'video/webm;codecs="vp9,opus"',
  );
  assert.equal(selectSupportedRecorderMimeType(() => false), null);
});

test("allows only bounded native Reel fallbacks after compression fails", () => {
  assert.equal(canUseSmallNativeReelFallback(28_993_815), true);
  assert.equal(canUseSmallNativeReelFallback(SMALL_VIDEO_SOURCE_FALLBACK_BYTES), true);
  assert.equal(canUseSmallNativeReelFallback(SMALL_VIDEO_SOURCE_FALLBACK_BYTES + 1), false);
  assert.equal(canUseSmallNativeReelFallback(0), false);
});

test("quality conversion downsizes without upscaling the source", () => {
  assert.deepEqual(
    outputSizeForQuality({ width: 1920, height: 1080, duration: 60 }, "720p"),
    { width: 1280, height: 720 },
  );
  assert.deepEqual(
    outputSizeForQuality({ width: 640, height: 360, duration: 60 }, "1080p"),
    { width: 640, height: 360 },
  );
  assert.equal(qualityTierForOutput(640, 360, "1080p"), "360p");
  assert.equal(qualityTierForOutput(3840, 2160, "1080p"), "1080p");
});

test("upload optimization targets 2500 kbps video before audio overhead", () => {
  assert.equal(VIDEO_UPLOAD_BITRATE, 2_500_000);
});

test("compression size retries lower bitrate but never cross the quality floor", () => {
  assert.equal(
    getVideoSizeRetryBitrate(2_600_000, 20_000_000, 30_000_000, 2_200_000),
    2_200_000,
  );
  assert.equal(
    getVideoSizeRetryBitrate(2_600_000, 24_000_000, 30_000_000, 1_800_000),
    1_872_000,
  );
  assert.equal(
    getVideoSizeRetryBitrate(1_100_000, 10_000_000, 30_000_000, 1_100_000),
    1_100_000,
  );
});

test("Reel, Moment, and chat budgets keep their profile-specific bitrates under output caps", () => {
  assert.equal(
    getVideoUploadBudgetBitrate(90, {
      targetTier: "720p",
      maxBytes: 12_000_000,
      maxVideoBitrate: 1_500_000,
      audioBitrate: 96_000,
    }),
    970_666,
  );
  assert.equal(
    getVideoUploadBudgetBitrate(30, {
      targetTier: "720p",
      maxBytes: 4_500_000,
      maxVideoBitrate: 1_500_000,
      audioBitrate: 96_000,
    }),
    1_104_000,
  );
  assert.equal(
    getVideoUploadBudgetBitrate(60, {
      targetTier: "1080p",
      maxBytes: 20_000_000,
      maxVideoBitrate: 4_000_000,
    }),
    2_538_666,
  );
  assert.equal(
    getVideoUploadBudgetBitrate(30, {
      targetTier: "1080p",
      maxBytes: 20_000_000,
      maxVideoBitrate: 4_000_000,
    }),
    4_000_000,
  );
  assert.throws(
    () =>
      getVideoUploadBudgetBitrate(600, {
        targetTier: "1080p",
        maxBytes: 20_000_000,
        maxVideoBitrate: 4_000_000,
      }),
    /too long to fit/,
  );
});

test("required compact-video budget never falls back to an oversized source", async () => {
  const source = new Blob([new Uint8Array(20_000_001)], { type: "video/mp4" });
  await assert.rejects(
    compressVideoBlobToBudget(source, {
      targetTier: "1080p",
      maxBytes: 20_000_000,
      maxVideoBitrate: 4_000_000,
      requireMaxBytes: true,
      ensureFastStart: true,
    }),
    /size target/,
  );
});

test("forced Reel optimization never falls back to the unoptimized source", async () => {
  const source = new Blob([new Uint8Array(10_000_000)], { type: "video/mp4" });
  await assert.rejects(
    compressVideoBlobToBudget(source, {
      targetTier: "720p",
      maxBytes: 5_000_000,
      maxVideoBitrate: 1_500_000,
      audioBitrate: 96_000,
      force: true,
      mustReencode: true,
      requireMaxBytes: true,
    }),
    /Compression could not meet the selected video size target/,
  );
});

test("a small Reel can retain its source if browser encoding is unavailable", async () => {
  const source = new Blob([new Uint8Array(28_993_815)], { type: "video/mp4" });
  const result = await compressVideoBlobToBudget(source, {
    targetTier: "1080p",
    maxBytes: 20_000_000,
    maxVideoBitrate: 2_600_000,
    audioBitrate: 96_000,
    force: true,
    mustReencode: true,
    requireMaxBytes: true,
    smallSourceFallbackMaxBytes: SMALL_VIDEO_SOURCE_FALLBACK_BYTES,
  });
  assert.equal(result, source);
});

test("direct-upload fallback bypasses browser-side video re-encoding", async () => {
  const original = new Blob(["large source placeholder"], { type: "video/mp4" });
  markVideoBlobAsUploadReady(original);

  assert.equal(await optimizeVideoBlob(original), original);
});

test("Long Video targets quality-first 1080p compression without a fixed output size", () => {
  const plan = getLongVideoCompressionPlan(2_000_000_000, 180);
  assert.equal(plan.tier, "balanced");
  assert.equal(plan.qualityTier, "1080p");
  assert.equal(plan.videoBitrate, LONG_VIDEO_QUALITY_TARGET_BITRATE);
  assert.ok(plan.targetOutputBytes >= 70_000_000);
  assert.ok(plan.targetOutputBytes <= 80_000_000);
  assert.equal(plan.reuseSource, false);

  const longerPlan = getLongVideoCompressionPlan(500_000_000, 600);
  assert.equal(longerPlan.videoBitrate, LONG_VIDEO_QUALITY_TARGET_BITRATE);
  assert.ok(longerPlan.targetOutputBytes > 200_000_000);
  assert.ok(longerPlan.targetOutputBytes < 250_000_000);
  assert.equal(longerPlan.reuseSource, false);

  const alreadyCompact = getLongVideoCompressionPlan(100_000_000, 300);
  assert.equal(alreadyCompact.reuseSource, false);
  assert.ok(alreadyCompact.targetOutputBytes <= 100_000_000);

  assert.equal(MAX_LONG_VIDEO_COMPRESSION_TARGET_BYTES, 2_000_000_000);
  assert.equal(LONG_VIDEO_MAX_OUTPUT_BITRATE, LONG_VIDEO_QUALITY_TARGET_BITRATE);
  assert.equal(LONG_VIDEO_AUDIO_BITRATE, 96_000);
  assert.equal(getLongVideoCompressionPlan(100_000_000, 300).tier, "light");
  assert.equal(getLongVideoCompressionPlan(99_999_999, 300).tier, "light");
  assert.equal(MAX_LONG_VIDEO_INPUT_BYTES, 2_000_000_000);
  assert.equal(MAX_LONG_VIDEO_STORAGE_BYTES, 2_000_000_000);
  assert.equal(MAX_LONG_VIDEO_REQUIRED_COMPRESSION_BYTES, 250_000_000);
});

test("long-video planning rejects files over the strict 2 GB input limit", () => {
  assert.throws(
    () => getLongVideoCompressionPlan(MAX_LONG_VIDEO_INPUT_BYTES + 1, 300),
    new RegExp(LONG_VIDEO_SIZE_LIMIT_MESSAGE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
});

test("Long Video rejects clips shorter than 90 seconds before compression", () => {
  assert.throws(
    () => getLongVideoCompressionPlan(28_993_815, 68.429),
    new RegExp(LONG_VIDEO_MIN_DURATION_MESSAGE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
});

test("Long Video never upscales, drops to 720p after 25 minutes, and has no 500 MB cap", () => {
  const plan = getLongVideoCompressionPlan(500_000_000, 600, 1920, 1080);
  assert.equal(plan.qualityTier, "1080p");
  assert.equal(plan.videoBitrate, LONG_VIDEO_QUALITY_TARGET_BITRATE);
  assert.ok(plan.videoBitrate <= LONG_VIDEO_MAX_OUTPUT_BITRATE);
  assert.ok(plan.targetOutputBytes <= MAX_LONG_VIDEO_COMPRESSION_TARGET_BYTES);
  const plan720p = getLongVideoCompressionPlan(1_000_000_000, 600, 1280, 720);
  assert.equal(plan720p.qualityTier, "720p");
  const extendedPlan = getLongVideoCompressionPlan(1_000_000_000, 1_501, 1920, 1080);
  assert.equal(extendedPlan.qualityTier, "720p");
  assert.equal(extendedPlan.videoBitrate, LONG_VIDEO_720P_TARGET_BITRATE);
});

test("Long Video recompresses 720p through 240p inputs while preserving their resolution", () => {
  const lowResolutionPlans = [
    { shortSide: 720, width: 1280, height: 720, bitrate: LONG_VIDEO_720P_TARGET_BITRATE },
    { shortSide: 480, width: 854, height: 480, bitrate: LONG_VIDEO_480P_TARGET_BITRATE },
    { shortSide: 360, width: 640, height: 360, bitrate: LONG_VIDEO_360P_TARGET_BITRATE },
    { shortSide: 240, width: 426, height: 240, bitrate: LONG_VIDEO_240P_TARGET_BITRATE },
  ];

  for (const source of lowResolutionPlans) {
    const plan = getLongVideoCompressionPlan(
      50_000_000,
      90,
      source.width,
      source.height,
    );
    assert.equal(plan.reuseSource, false, `${source.shortSide}p should be re-encoded`);
    assert.equal(plan.videoBitrate, source.bitrate);
    assert.equal(
      Math.min(
        outputSizeForQuality(
          { width: source.width, height: source.height, duration: 90 },
          plan.qualityTier,
        ).width,
        outputSizeForQuality(
          { width: source.width, height: source.height, duration: 90 },
          plan.qualityTier,
        ).height,
      ),
      source.shortSide,
      `${source.shortSide}p must not be upscaled`,
    );
  }

  const compact480p = getLongVideoCompressionPlan(50_000_000, 90, 854, 480);
  assert.ok(compact480p.targetOutputBytes >= 8_000_000);
  assert.ok(compact480p.targetOutputBytes <= 12_000_000);
  assert.equal(LONG_VIDEO_LOW_RES_METADATA_RESERVE_BYTES, 1_000_000);
});

test("every valid Long Video is sent through compression regardless of source size", () => {
  assert.equal(shouldAttemptLongVideoLocalCompression(100_000_000, 180), true);
  assert.equal(shouldAttemptLongVideoLocalCompression(560_000_000, 900), true);
  assert.equal(shouldAttemptLongVideoLocalCompression(100_000_000, 301), true);
  assert.equal(shouldAttemptLongVideoLocalCompression(100_000_000, 301, true), true);
  assert.equal(shouldAttemptLongVideoLocalCompression(250_000_001, 900), true);
  assert.equal(shouldAttemptLongVideoLocalCompression(0, 120), false);
});

test("Long Video compression never uploads raw files when browser encoding is unavailable", async () => {
  const original = { size: 560_000_000, type: "video/mp4" } as Blob;
  await assert.rejects(
    compressLongVideoByTier(original),
    /cannot optimize the selected long video/,
  );
});

test("native encoder fallback marks only the raw Long Video for direct Storage upload", () => {
  const rawLongVideo = new Blob(["source"], { type: "video/mp4" });
  const regularVideo = new Blob(["other"], { type: "video/mp4" });

  markLongVideoStorageFallback(rawLongVideo);

  assert.equal(isLongVideoStorageFallback(rawLongVideo), true);
  assert.equal(isLongVideoStorageFallback(regularVideo), false);
  assert.equal(isVideoBlobUploadReady(rawLongVideo), true);
});

test("long-video recorder selection accepts MP4 only", () => {
  assert.equal(
    selectSupportedFastStartMp4MimeType((mimeType) => mimeType === "video/mp4"),
    "video/mp4",
  );
  assert.equal(
    selectSupportedFastStartMp4MimeType((mimeType) => mimeType.startsWith("video/webm")),
    null,
  );
});

function mp4Box(type: string, payload: Uint8Array = new Uint8Array()) {
  const result = new Uint8Array(8 + payload.length);
  new DataView(result.buffer).setUint32(0, result.length);
  for (let index = 0; index < 4; index += 1) {
    result[index + 4] = type.charCodeAt(index);
  }
  result.set(payload, 8);
  return result;
}

test("fast-start MP4 validation requires moov before mdat", async () => {
  const fastStart = new Blob(
    [mp4Box("ftyp"), mp4Box("moov"), mp4Box("mdat", new Uint8Array(16))],
    { type: "video/mp4" },
  );
  const lateMoov = new Blob(
    [mp4Box("ftyp"), mp4Box("mdat", new Uint8Array(16)), mp4Box("moov")],
    { type: "video/mp4" },
  );

  assert.equal(await hasFastStartMp4Layout(fastStart), true);
  assert.equal(await hasFastStartMp4Layout(lateMoov), false);
});

test("long-video compression does not silently keep the original when MP4 encoding is unavailable", async () => {
  const original = new Blob(["original"], { type: "video/mp4" });
  await assert.rejects(
    compressLongVideoByTier(original),
    /cannot optimize the selected long video/,
  );
});