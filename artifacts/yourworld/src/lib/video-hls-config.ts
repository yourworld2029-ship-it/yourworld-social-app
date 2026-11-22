import Hls from "hls.js";
import {
  getAdaptivePerformanceSnapshot,
  reportAdaptiveMediaBandwidth,
  resetAdaptiveMediaBandwidth,
} from "@/lib/adaptive-performance";
import { HlsPrefetchCacheLoader } from "@/lib/hls-prefetch-cache";
import {
  getActiveDataSaverPreference,
  USER_PREFERENCES_CHANGE_EVENT,
} from "@/lib/user-preferences";

type NetworkConnection = EventTarget & {
  downlink?: number;
  effectiveType?: string;
  saveData?: boolean;
};

export type HlsQualityLevel = {
  width?: number | null;
  height?: number | null;
  bitrate?: number | null;
};

export type HlsVariant = { url: string; height: number; bandwidth: number };

export const HLS_REQUEST_TIMEOUT_MS = 8_000;
export const HLS_LOW_BANDWIDTH_REQUEST_TIMEOUT_MS = 12_000;
export const HLS_STALL_RECOVERY_MS = 8_000;
export const HLS_FATAL_NETWORK_RETRY_DELAYS_MS = [750, 1_500, 3_000, 6_000] as const;
export const HLS_UNVERIFIED_HEIGHT_CAP = 240;
export const HLS_MOBILE_HEIGHT_CAP = 720;
export const HLS_CONSTRAINED_DEVICE_HEIGHT_CAP = 480;
export const HLS_DATA_SAVER_HEIGHT_CAP = 480;

function isMobilePlaybackDevice() {
  if (typeof navigator === "undefined") return false;
  const connection = getNetworkConnection();
  if (connection && "type" in connection) {
    const type = String((connection as NetworkConnection & { type?: string }).type).toLowerCase();
    if (type === "cellular") return true;
    if (type === "wifi" || type === "ethernet") return false;
  }
  return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || "");
}

export function getHlsFatalNetworkRetryDelayMs(retriesUsed: number) {
  if (!Number.isInteger(retriesUsed) || retriesUsed < 0) return null;
  return HLS_FATAL_NETWORK_RETRY_DELAYS_MS[retriesUsed] ?? null;
}

export function isHlsRequestTimeout(details: string) {
  return (
    details === "manifestLoadTimeOut" ||
    details === "levelLoadTimeOut" ||
    details === "fragLoadTimeOut"
  );
}

export function hlsLevelResolution(level: HlsQualityLevel) {
  const width = Number(level.width);
  const height = Number(level.height);
  const validWidth = Number.isFinite(width) && width > 0;
  const validHeight = Number.isFinite(height) && height > 0;
  if (validWidth && validHeight) return Math.min(width, height);
  if (validHeight) return height;
  if (validWidth) return width;
  return 0;
}

export function selectHlsLevelAtOrBelow(
  levels: readonly HlsQualityLevel[],
  resolutionCap: number,
) {
  return levels
    .map((level, index) => ({
      index,
      resolution: hlsLevelResolution(level),
      bitrate: Number(level.bitrate) || 0,
    }))
    .filter(
      (level) =>
        Number.isFinite(level.resolution) &&
        level.resolution > 0 &&
        level.resolution <= resolutionCap,
    )
    .sort(
      (a, b) =>
        b.resolution - a.resolution ||
        b.bitrate - a.bitrate,
    )[0]?.index ?? -1;
}

export function selectHlsVariantAtOrBelow(
  variants: readonly HlsVariant[],
  resolutionCap: number,
) {
  const valid = variants.filter(
    (variant) =>
      Number.isFinite(variant.height) &&
      variant.height > 0 &&
      Number.isFinite(variant.bandwidth) &&
      variant.bandwidth >= 0,
  );
  const withinCap = valid.filter((variant) => variant.height <= resolutionCap);
  if (!withinCap.length) return null;
  return [...withinCap].sort(
    (left, right) => right.height - left.height || right.bandwidth - left.bandwidth,
  )[0] ?? null;
}

function getNetworkConnection() {
  if (typeof navigator === "undefined") return null;
  return (navigator as Navigator & { connection?: NetworkConnection }).connection ?? null;
}

export function getHlsNetworkHeightCap(
  measuredBandwidthBps?: number | null,
  policy?: {
    dataSaverEnabled?: boolean;
    mobilePlayback?: boolean;
    constrainedDevice?: boolean;
  },
) {
  const connection = getNetworkConnection();
  const performance = getAdaptivePerformanceSnapshot();
  const networkQuality = performance.networkQuality;
  const effectiveType = connection?.effectiveType?.toLowerCase();
  const downlink = connection?.downlink;

  if (
    connection?.saveData ||
    (policy?.dataSaverEnabled ?? getActiveDataSaverPreference())
  ) {
    return HLS_DATA_SAVER_HEIGHT_CAP;
  }

  // Once a fragment has transferred, its measured throughput is more useful
  // than the carrier/browser estimate. Signal labels can overstate what a
  // one-bar connection can actually sustain.
  let cap: number;
  if (
    typeof measuredBandwidthBps === "number" &&
    Number.isFinite(measuredBandwidthBps) &&
    measuredBandwidthBps > 0
  ) {
    if (measuredBandwidthBps < 650_000) cap = 240;
    else if (measuredBandwidthBps < 1_000_000) cap = 360;
    else if (measuredBandwidthBps < 1_750_000) cap = 480;
    else if (measuredBandwidthBps < 3_500_000) cap = 720;
    else cap = 1080;
  } else if (
    effectiveType === "slow-2g" ||
    effectiveType === "2g" ||
    (typeof downlink === "number" && downlink > 0 && downlink < 0.65)
  ) {
    cap = 240;
  } else if (
    effectiveType === "3g" ||
    networkQuality === "weak" ||
    networkQuality === "offline" ||
    (typeof downlink === "number" && downlink < 1)
  ) {
    cap = 360;
  } else if (typeof downlink === "number" && downlink < 1.5) {
    cap = 480;
  } else if (
    networkQuality === "normal" ||
    (typeof downlink === "number" && downlink < 3)
  ) {
    cap = 720;
  } else {
    cap = 1080;
  }

  let deviceCap = cap;
  if (policy?.mobilePlayback ?? isMobilePlaybackDevice()) {
    deviceCap = Math.min(deviceCap, HLS_MOBILE_HEIGHT_CAP);
  }
  if (policy?.constrainedDevice ?? performance.deviceCapability === "constrained") {
    deviceCap = Math.min(deviceCap, HLS_CONSTRAINED_DEVICE_HEIGHT_CAP);
  }
  return deviceCap;
}

export function selectHlsLevelIndex(
  levels: readonly HlsQualityLevel[],
  heightCap: number,
) {
  const available = levels
    .map((level, index) => ({
      index,
      resolution: hlsLevelResolution(level),
      bitrate: Number(level.bitrate) || 0,
    }))
    .filter((level) => Number.isFinite(level.resolution) && level.resolution > 0);
  const underCap = available.filter((level) => level.resolution <= heightCap);
  const candidates = underCap.length ? underCap : available;
  if (!candidates.length) return -1;
  return candidates.reduce((best, candidate) => {
    if (underCap.length) {
      if (candidate.resolution !== best.resolution) {
        return candidate.resolution > best.resolution ? candidate : best;
      }
      return candidate.bitrate > best.bitrate ? candidate : best;
    }
    if (candidate.resolution !== best.resolution) {
      return candidate.resolution < best.resolution ? candidate : best;
    }
    return candidate.bitrate < best.bitrate ? candidate : best;
  }).index;
}

export function lowerHlsToLowestAvailableLevel(hls: Hls) {
  const lowestIndex = selectHlsLevelIndex(hls.levels, HLS_UNVERIFIED_HEIGHT_CAP);
  if (lowestIndex < 0) return false;
  hls.autoLevelCapping = lowestIndex;
  const currentResolution = hls.currentLevel < 0
    ? Number.POSITIVE_INFINITY
    : hlsLevelResolution(hls.levels[hls.currentLevel] ?? {});
  const lowestResolution = hlsLevelResolution(hls.levels[lowestIndex] ?? {});
  if (hls.autoLevelEnabled && currentResolution > lowestResolution) {
    hls.nextAutoLevel = lowestIndex;
  }
  return true;
}

function getInitialBandwidthEstimate() {
  const downlink = getNetworkConnection()?.downlink;
  if (typeof downlink === "number" && Number.isFinite(downlink) && downlink > 0) {
    return Math.max(250_000, Math.min(650_000, Math.round(downlink * 1_000_000 * 0.12)));
  }
  // A carrier's 4G label and browser downlink estimate can overstate actual
  // throughput. Start at a low rendition and let completed fragments prove
  // when it is safe to raise quality.
  return 350_000;
}

export function createVideoHlsConfig(
  startPosition = -1,
  policy: { longVideo?: boolean } = {},
) {
  const longVideo = policy.longVideo === true;
  const constrainedDevice =
    getAdaptivePerformanceSnapshot().deviceCapability === "constrained";
  // Treat 4G and unmeasured Wi-Fi as weak until real fragment throughput proves
  // otherwise. This gives the first manifest/segments enough time to arrive.
  const lowBandwidth =
    getHlsNetworkHeightCap() <= 720 || getInitialBandwidthEstimate() <= 650_000;
  const requestTimeoutMs = lowBandwidth
    ? HLS_LOW_BANDWIDTH_REQUEST_TIMEOUT_MS
    : HLS_REQUEST_TIMEOUT_MS;
  const maxRetries = lowBandwidth ? 2 : 1;
  return {
    loader: HlsPrefetchCacheLoader,
    enableWorker: true,
    lowLatencyMode: true,
    autoStartLoad: true,
    startPosition:
      Number.isFinite(startPosition) && startPosition >= 0
        ? startPosition
        : -1,
    startLevel: -1,
    manifestLoadingTimeOut: requestTimeoutMs,
    manifestLoadingMaxRetry: maxRetries,
    manifestLoadingRetryDelay: 750,
    manifestLoadingMaxRetryTimeout: requestTimeoutMs,
    levelLoadingTimeOut: requestTimeoutMs,
    levelLoadingMaxRetry: maxRetries,
    levelLoadingRetryDelay: 750,
    levelLoadingMaxRetryTimeout: requestTimeoutMs,
    fragLoadingTimeOut: requestTimeoutMs,
    fragLoadingMaxRetry: maxRetries,
    fragLoadingRetryDelay: 750,
    fragLoadingMaxRetryTimeout: requestTimeoutMs,
    maxBufferLength: longVideo || constrainedDevice ? 6 : 8,
    maxMaxBufferLength: longVideo ? 8 : constrainedDevice ? 10 : lowBandwidth ? 16 : 12,
    maxBufferSize: longVideo || constrainedDevice
      ? 4 * 1024 * 1024
      : (lowBandwidth ? 6 : 8) * 1024 * 1024,
    backBufferLength: 0,
    capLevelToPlayerSize: true,
    abrBandWidthFactor: 0.7,
    abrBandWidthUpFactor: 0.5,
    abrEwmaDefaultEstimate: getInitialBandwidthEstimate(),
  };
}

export function bindHlsNetworkAwareLevelCap(
  hls: Hls,
  policy: { longVideo?: boolean } = {},
) {
  const longVideo = policy.longVideo === true;
  const connection = getNetworkConnection();
  let disposed = false;
  let measuredBandwidthBps: number | null = null;
  let healthyFragments = 0;
  let bandwidthVerified = false;
  const update = () => {
    const observedCap = getHlsNetworkHeightCap(measuredBandwidthBps);
    const constrainedDevice =
      getAdaptivePerformanceSnapshot().deviceCapability === "constrained";
    const cap = bandwidthVerified
      ? observedCap
      : Math.min(observedCap, HLS_UNVERIFIED_HEIGHT_CAP);
    const capIndex = selectHlsLevelIndex(hls.levels, cap);
    hls.autoLevelCapping = capIndex;
    hls.config.maxBufferLength = longVideo || constrainedDevice ? 6 : 8;
    hls.config.maxMaxBufferLength = longVideo ? 8 : constrainedDevice ? 10 : cap <= 480 ? 16 : 12;
    hls.config.maxBufferSize = longVideo || constrainedDevice
      ? 4 * 1024 * 1024
      : (cap <= 480 ? 6 : 8) * 1024 * 1024;
    const currentResolution = hls.currentLevel < 0
      ? Number.POSITIVE_INFINITY
      : hlsLevelResolution(hls.levels[hls.currentLevel] ?? {});
    const cappedResolution = capIndex >= 0
      ? hlsLevelResolution(hls.levels[capIndex] ?? {})
      : 0;

    // Set only the next automatic fragment. Existing buffered media and the
    // currentTime remain intact while HLS.js moves down to a smaller rendition.
    if (
      capIndex >= 0 &&
      currentResolution > cappedResolution
    ) {
      if (hls.autoLevelEnabled) hls.nextAutoLevel = capIndex;
      else hls.nextLevel = capIndex;
    }
  };
  const updateFromBandwidthEstimate = () => {
    const estimate = Number(hls.bandwidthEstimate);
    if (!Number.isFinite(estimate) || estimate <= 0) return;
    measuredBandwidthBps = estimate;
    reportAdaptiveMediaBandwidth(estimate);
    if (estimate < 1_000_000) {
      healthyFragments = 0;
      bandwidthVerified = false;
    } else {
      healthyFragments += 1;
      if (healthyFragments >= 2) bandwidthVerified = true;
    }
    update();
  };
  const resetEstimateForNetworkChange = () => {
    measuredBandwidthBps = null;
    healthyFragments = 0;
    bandwidthVerified = false;
    resetAdaptiveMediaBandwidth();
    update();
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    connection?.removeEventListener("change", resetEstimateForNetworkChange);
    if (typeof window !== "undefined") {
      window.removeEventListener(USER_PREFERENCES_CHANGE_EVENT, update);
    }
    hls.off(Hls.Events.FRAG_LOADED, updateFromBandwidthEstimate);
    hls.off(Hls.Events.MANIFEST_PARSED, update);
    hls.off(Hls.Events.LEVELS_UPDATED, update);
    hls.off(Hls.Events.DESTROYING, dispose);
  };

  connection?.addEventListener("change", resetEstimateForNetworkChange);
  if (typeof window !== "undefined") {
    window.addEventListener(USER_PREFERENCES_CHANGE_EVENT, update);
  }
  hls.on(Hls.Events.FRAG_LOADED, updateFromBandwidthEstimate);
  hls.on(Hls.Events.MANIFEST_PARSED, update);
  hls.on(Hls.Events.LEVELS_UPDATED, update);
  hls.on(Hls.Events.DESTROYING, dispose);
  update();
  return Object.assign(dispose, { refresh: update });
}