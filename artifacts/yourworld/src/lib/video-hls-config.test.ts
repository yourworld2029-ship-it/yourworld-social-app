import assert from "node:assert/strict";
import test from "node:test";
import {
  createVideoHlsConfig,
  getHlsNetworkHeightCap,
  HLS_LOW_BANDWIDTH_REQUEST_TIMEOUT_MS,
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

test("HLS retries transient slow-network requests with a bounded timeout", () => {
  const config = createVideoHlsConfig();
  assert.equal(HLS_REQUEST_TIMEOUT_MS, 8_000);
  assert.equal(HLS_LOW_BANDWIDTH_REQUEST_TIMEOUT_MS, 12_000);
  assert.equal(config.manifestLoadingTimeOut, HLS_REQUEST_TIMEOUT_MS);
  assert.equal(config.levelLoadingTimeOut, HLS_REQUEST_TIMEOUT_MS);
  assert.equal(config.fragLoadingTimeOut, HLS_REQUEST_TIMEOUT_MS);
  assert.equal(config.manifestLoadingMaxRetry, 1);
  assert.equal(config.levelLoadingMaxRetry, 1);
  assert.equal(config.fragLoadingMaxRetry, 1);
  assert.equal(config.fragLoadingRetryDelay, 750);
  assert.equal(config.maxBufferLength, 6);
  assert.equal(config.maxMaxBufferLength, 12);
});

test("HLS starts conservatively and gives weak links longer retry windows", () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      connection: {
        effectiveType: "2g",
        downlink: 0.35,
        saveData: false,
      },
    },
  });

  try {
    const config = createVideoHlsConfig();
    assert.equal(config.abrEwmaDefaultEstimate, 350_000);
    assert.equal(config.manifestLoadingTimeOut, HLS_LOW_BANDWIDTH_REQUEST_TIMEOUT_MS);
    assert.equal(config.levelLoadingMaxRetry, 2);
    assert.equal(config.fragLoadingMaxRetry, 2);
    assert.equal(config.maxBufferLength, 4);
    assert.equal(config.maxMaxBufferLength, 8);
  } finally {
    if (originalNavigator) {
      Object.defineProperty(globalThis, "navigator", originalNavigator);
    } else {
      delete (globalThis as { navigator?: Navigator }).navigator;
    }
  }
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
