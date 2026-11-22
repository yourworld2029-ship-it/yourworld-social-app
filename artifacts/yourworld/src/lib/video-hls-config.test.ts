import assert from "node:assert/strict";
import test from "node:test";
import Hls from "hls.js";
import {
  bindHlsNetworkAwareLevelCap,
  createVideoHlsConfig,
  getHlsFatalNetworkRetryDelayMs,
  getHlsNetworkHeightCap,
  HLS_FATAL_NETWORK_RETRY_DELAYS_MS,
  HLS_CONSTRAINED_DEVICE_HEIGHT_CAP,
  HLS_LOW_BANDWIDTH_REQUEST_TIMEOUT_MS,
  HLS_REQUEST_TIMEOUT_MS,
  isHlsRequestTimeout,
  lowerHlsToLowestAvailableLevel,
  selectHlsLevelIndex,
  selectHlsVariantAtOrBelow,
} from "./video-hls-config";
import {
  playerQualityRendition,
  playerQualityShortSide,
  VIDEO_PLAYER_QUALITY_OPTIONS,
} from "./video-player-quality";

test("player quality menu exposes the requested labels and maps them to available renditions", () => {
  assert.deepEqual(
    VIDEO_PLAYER_QUALITY_OPTIONS.map((option) => option.label),
    ["Auto", "4K", "2K", "1080p", "720p", "480p", "360p", "240p"],
  );
  assert.equal(playerQualityRendition("1080p"), "720p");
  assert.equal(playerQualityRendition("2k"), "1080p");
  assert.equal(playerQualityRendition("4k"), "1080p");
  assert.equal(playerQualityRendition("720p"), "720p");
  assert.equal(playerQualityRendition("480p"), "480p");
  assert.equal(playerQualityRendition("360p"), "360p");
  assert.equal(playerQualityRendition("240p"), null);
  assert.equal(playerQualityShortSide("1080p"), 720);
  assert.equal(playerQualityShortSide("2k"), 1080);
  assert.equal(playerQualityShortSide("4k"), 1080);
  assert.equal(playerQualityShortSide("240p"), 240);
});

test("HLS quality caps fall to 240p below 650 kbps and 360p below 1 Mbps", () => {
  assert.equal(getHlsNetworkHeightCap(999_999), 360);
  assert.equal(getHlsNetworkHeightCap(650_000), 360);
  assert.equal(getHlsNetworkHeightCap(500_000), 240);
  assert.equal(getHlsNetworkHeightCap(450_000), 240);
});

test("measured fragment speed overrides optimistic 4G estimates for rendition caps", () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      connection: {
        effectiveType: "4g",
        downlink: 20,
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    },
  });

  try {
    assert.equal(getHlsNetworkHeightCap(1_200_000), 480);
    assert.equal(getHlsNetworkHeightCap(2_000_000), 720);
    assert.equal(getHlsNetworkHeightCap(4_000_000), 1080);
  } finally {
    if (originalNavigator) {
      Object.defineProperty(globalThis, "navigator", originalNavigator);
    } else {
      delete (globalThis as { navigator?: Navigator }).navigator;
    }
  }
});

test("mobile playback is capped at 720p and Data Saver at 480p", () => {
  assert.equal(
    getHlsNetworkHeightCap(8_000_000, { mobilePlayback: true, dataSaverEnabled: false }),
    720,
  );
  assert.equal(
    getHlsNetworkHeightCap(8_000_000, { mobilePlayback: true, dataSaverEnabled: true }),
    480,
  );
  assert.equal(
    getHlsNetworkHeightCap(500_000, { mobilePlayback: true, dataSaverEnabled: false }),
    240,
  );
  assert.equal(
    getHlsNetworkHeightCap(8_000_000, {
      mobilePlayback: true,
      dataSaverEnabled: false,
      constrainedDevice: true,
    }),
    HLS_CONSTRAINED_DEVICE_HEIGHT_CAP,
  );
});

test("next-video HLS prefetch never selects above its cap", () => {
  const variants = [
    { url: "240.m3u8", height: 240, bandwidth: 300_000 },
    { url: "480.m3u8", height: 480, bandwidth: 700_000 },
    { url: "1080.m3u8", height: 1080, bandwidth: 2_500_000 },
  ];
  assert.equal(selectHlsVariantAtOrBelow(variants, 480)?.url, "480.m3u8");
  assert.equal(selectHlsVariantAtOrBelow([variants[2]!], 480), null);
});

test("a stalled automatic player can request the lowest published rendition", () => {
  const hls = {
    levels: [
      { height: 1080 },
      { height: 720 },
      { height: 480 },
      { height: 360 },
    ],
    autoLevelEnabled: true,
    autoLevelCapping: -1,
    currentLevel: 0,
    nextAutoLevel: -1,
  } as unknown as Hls;

  assert.equal(lowerHlsToLowestAvailableLevel(hls), true);
  assert.equal(hls.autoLevelCapping, 3);
  assert.equal(hls.nextAutoLevel, 3);
});

test("HLS retries transient slow-network requests with a bounded timeout", () => {
  const config = createVideoHlsConfig();
  assert.equal(HLS_REQUEST_TIMEOUT_MS, 8_000);
  assert.equal(HLS_LOW_BANDWIDTH_REQUEST_TIMEOUT_MS, 12_000);
  assert.equal(config.manifestLoadingTimeOut, HLS_LOW_BANDWIDTH_REQUEST_TIMEOUT_MS);
  assert.equal(config.levelLoadingTimeOut, HLS_LOW_BANDWIDTH_REQUEST_TIMEOUT_MS);
  assert.equal(config.fragLoadingTimeOut, HLS_LOW_BANDWIDTH_REQUEST_TIMEOUT_MS);
  assert.equal(config.manifestLoadingMaxRetry, 2);
  assert.equal(config.levelLoadingMaxRetry, 2);
  assert.equal(config.fragLoadingMaxRetry, 2);
  assert.equal(config.fragLoadingRetryDelay, 750);
  assert.equal(config.maxBufferLength, 8);
  assert.equal(config.maxMaxBufferLength, 16);
});

test("Long Video playback uses a smaller forward buffer without changing shared players", () => {
  const longVideoConfig = createVideoHlsConfig(-1, { longVideo: true });
  const sharedVideoConfig = createVideoHlsConfig();
  assert.equal(longVideoConfig.maxBufferLength, 6);
  assert.equal(longVideoConfig.maxMaxBufferLength, 8);
  assert.equal(longVideoConfig.maxBufferSize, 4 * 1024 * 1024);
  assert.equal(sharedVideoConfig.maxBufferLength, 8);
  assert.equal(sharedVideoConfig.maxMaxBufferLength, 16);
  assert.equal(sharedVideoConfig.maxBufferSize, 6 * 1024 * 1024);
});

test("HLS starts conservatively on 4G until fragment bandwidth is verified", () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      connection: {
        effectiveType: "4g",
        downlink: 5,
        saveData: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    },
  });

  try {
    const config = createVideoHlsConfig();
    assert.equal(config.abrEwmaDefaultEstimate, 600_000);
    assert.equal(config.manifestLoadingTimeOut, HLS_LOW_BANDWIDTH_REQUEST_TIMEOUT_MS);
    assert.equal(config.levelLoadingMaxRetry, 2);
    assert.equal(config.fragLoadingMaxRetry, 2);
    assert.equal(config.maxBufferLength, 8);
    assert.equal(config.maxMaxBufferLength, 16);

    const handlers = new Map<string, (...args: unknown[]) => void>();
    const levels = [
      { height: 1080 },
      { height: 720 },
      { height: 480 },
      { height: 360 },
      { height: 240 },
    ];
    const fakeHls = {
      levels,
      config: {},
      autoLevelEnabled: true,
      currentLevel: 0,
      autoLevelCapping: -1,
      bandwidthEstimate: 1_500_000,
      on: (event: string, handler: (...args: unknown[]) => void) => {
        handlers.set(event, handler);
      },
      off: (event: string) => handlers.delete(event),
    } as unknown as Hls;
    bindHlsNetworkAwareLevelCap(fakeHls);
    assert.equal(fakeHls.autoLevelCapping, 4, "unverified 4G starts at the 240p rung");

    handlers.get(Hls.Events.FRAG_LOADED)?.();
    assert.equal(fakeHls.autoLevelCapping, 4, "one fast fragment is not enough to upscale");
    handlers.get(Hls.Events.FRAG_LOADED)?.();
    assert.equal(
      fakeHls.autoLevelCapping,
      selectHlsLevelIndex(levels, getHlsNetworkHeightCap(fakeHls.bandwidthEstimate)),
      "two fast fragments allow automatic quality selection",
    );
    assert.equal(fakeHls.autoLevelCapping, 2, "measured 1.5 Mbps stays capped at 480p");
  } finally {
    if (originalNavigator) {
      Object.defineProperty(globalThis, "navigator", originalNavigator);
    } else {
      delete (globalThis as { navigator?: Navigator }).navigator;
    }
  }
});

test("fatal HLS network retries use bounded increasing backoff", () => {
  assert.deepEqual(HLS_FATAL_NETWORK_RETRY_DELAYS_MS, [750, 1_500, 3_000, 6_000]);
  assert.equal(getHlsFatalNetworkRetryDelayMs(0), 750);
  assert.equal(getHlsFatalNetworkRetryDelayMs(1), 1_500);
  assert.equal(getHlsFatalNetworkRetryDelayMs(2), 3_000);
  assert.equal(getHlsFatalNetworkRetryDelayMs(3), 6_000);
  assert.equal(getHlsFatalNetworkRetryDelayMs(4), null);
  assert.equal(getHlsFatalNetworkRetryDelayMs(-1), null);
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
