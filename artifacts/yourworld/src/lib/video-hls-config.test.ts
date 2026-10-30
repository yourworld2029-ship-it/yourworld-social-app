import assert from "node:assert/strict";
import test from "node:test";
import {
  createVideoHlsConfig,
  getHlsNetworkHeightCap,
  HLS_REQUEST_TIMEOUT_MS,
  isHlsRequestTimeout,
  selectHlsLevelIndex,
} from "./video-hls-config";

test("HLS quality caps fall to 240p below 500 kbps and 360p below 1 Mbps", () => {
  assert.equal(getHlsNetworkHeightCap(999_999), 360);
  assert.equal(getHlsNetworkHeightCap(500_000), 360);
  assert.equal(getHlsNetworkHeightCap(499_999), 240);
  assert.equal(getHlsNetworkHeightCap(450_000), 240);
});

test("HLS manifests, levels, and fragments use a bounded four-second timeout", () => {
  const config = createVideoHlsConfig();
  assert.equal(HLS_REQUEST_TIMEOUT_MS, 4_000);
  assert.equal(config.manifestLoadingTimeOut, 4_000);
  assert.equal(config.levelLoadingTimeOut, 4_000);
  assert.equal(config.fragLoadingTimeOut, 4_000);
  assert.equal(config.manifestLoadingMaxRetry, 0);
  assert.equal(config.levelLoadingMaxRetry, 0);
  assert.equal(config.fragLoadingMaxRetry, 0);
});

test("only request-timeout HLS errors use the short fallback path", () => {
  assert.equal(isHlsRequestTimeout("manifestLoadTimeOut"), true);
  assert.equal(isHlsRequestTimeout("levelLoadTimeOut"), true);
  assert.equal(isHlsRequestTimeout("fragLoadTimeOut"), true);
  assert.equal(isHlsRequestTimeout("fragLoadError"), false);
});

test("HLS level cap selects the best available rendition at or below the cap", () => {
  const levels = [
    { height: 1080 },
    { height: 360 },
    { height: 720 },
    { height: 480 },
  ];
  assert.equal(selectHlsLevelIndex(levels, 360), 1);
  assert.equal(selectHlsLevelIndex(levels, 720), 2);
});

test("HLS level cap falls back to the smallest published rendition", () => {
  assert.equal(
    selectHlsLevelIndex([{ height: 1080 }, { height: 720 }], 360),
    1,
  );
  assert.equal(selectHlsLevelIndex([], 360), -1);
});
