import { useEffect, useRef, useSyncExternalStore } from "react";

export type NetworkQuality = "fast" | "normal" | "weak" | "offline";
export type DeviceCapability = "capable" | "constrained";

type NetworkInformationLike = {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
};

export type AdaptivePerformanceSnapshot = {
  networkQuality: NetworkQuality;
  deviceCapability: DeviceCapability;
  effectiveType: string | null;
  downlinkMbps: number | null;
  rttMs: number | null;
  saveData: boolean;
  recommendedVideoTier: "480p" | "720p" | "1080p" | "2160p";
  videoBitrate: number;
  videoFrameRate: number;
  videoScaleResolutionDownBy: number;
};

const MEDIA_BANDWIDTH_SAMPLE_TTL_MS = 60_000;
const MEDIA_STALL_PENALTY_MS = 15_000;
const WEAK_MEDIA_BANDWIDTH_BPS = 1_500_000;
const FAST_MEDIA_BANDWIDTH_BPS = 8_000_000;

const SERVER_SNAPSHOT: AdaptivePerformanceSnapshot = {
  networkQuality: "normal",
  deviceCapability: "capable",
  effectiveType: null,
  downlinkMbps: null,
  rttMs: null,
  saveData: false,
  recommendedVideoTier: "720p",
  videoBitrate: 1_000_000,
  videoFrameRate: 24,
  videoScaleResolutionDownBy: 1,
};

let snapshot = SERVER_SNAPSHOT;
let started = false;
let mediaPenaltyUntil = 0;
let mediaPenaltyTimer: ReturnType<typeof setTimeout> | null = null;
let mediaBandwidthBps: number | null = null;
let mediaBandwidthSampleAt = 0;
let healthyMediaSamples = 0;
let mediaBandwidthTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function unrefTimer(timer: ReturnType<typeof setTimeout>) {
  (timer as unknown as { unref?: () => void }).unref?.();
}

function connectionInfo(): NetworkInformationLike | null {
  if (typeof navigator === "undefined") return null;
  return (navigator as Navigator & { connection?: NetworkInformationLike }).connection ?? null;
}

export function classifyDeviceCapability(memory: number, cores: number): DeviceCapability {
  // deviceMemory is rounded (a 3 GB phone may report 4 GB).
  const knownMemory = Number.isFinite(memory) && memory > 0;
  if ((knownMemory && memory <= 4) ||
      (!knownMemory && Number.isFinite(cores) && cores > 0 && cores <= 4)) return "constrained";
  return "capable";
}

function deviceCapability(): DeviceCapability {
  if (typeof navigator === "undefined") return "capable";
  const memory = Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory);
  const cores = Number(navigator.hardwareConcurrency);
  return classifyDeviceCapability(memory, cores);
}

export function classifyNetworkQuality(input: {
  online?: boolean;
  effectiveType?: string | null;
  downlink?: number | null;
  rtt?: number | null;
  saveData?: boolean;
}): NetworkQuality {
  if (input.online === false) return "offline";
  if (input.saveData || input.effectiveType === "slow-2g" || input.effectiveType === "2g") return "weak";
  const downlink = Number(input.downlink);
  const rtt = Number(input.rtt);
  if ((Number.isFinite(downlink) && downlink > 0 && downlink < 1.5) ||
      (Number.isFinite(rtt) && rtt >= 450)) {
    return "weak";
  }
  if (
    Number.isFinite(downlink) &&
    downlink >= 8 &&
    (!Number.isFinite(rtt) || rtt < 180)
  ) {
    return "fast";
  }
  return "normal";
}

export function applyObservedMediaNetworkQuality(
  baseQuality: NetworkQuality,
  observation: {
    bandwidthBps?: number | null;
    sampleAgeMs?: number;
    healthySamples?: number;
    stalled?: boolean;
    saveData?: boolean;
  },
): NetworkQuality {
  if (baseQuality === "offline") return "offline";
  if (observation.stalled) return "weak";
  if (observation.saveData) return "weak";
  const bandwidth = Number(observation.bandwidthBps);
  const sampleAge = Number(observation.sampleAgeMs);
  if (
    !Number.isFinite(bandwidth) ||
    bandwidth <= 0 ||
    !Number.isFinite(sampleAge) ||
    sampleAge < 0 ||
    sampleAge > MEDIA_BANDWIDTH_SAMPLE_TTL_MS
  ) {
    return baseQuality;
  }
  if (bandwidth < WEAK_MEDIA_BANDWIDTH_BPS) return "weak";
  if (baseQuality === "weak") {
    return Number(observation.healthySamples) >= 3 ? "normal" : "weak";
  }
  if (
    bandwidth >= FAST_MEDIA_BANDWIDTH_BPS &&
    Number(observation.healthySamples) >= 3
  ) {
    return "fast";
  }
  if (baseQuality === "fast") return "normal";
  return baseQuality;
}

function classifyNetwork(info: NetworkInformationLike | null): NetworkQuality {
  return classifyNetworkQuality({
    online: typeof navigator === "undefined" ? true : navigator.onLine !== false,
    effectiveType: info?.effectiveType,
    downlink: info?.downlink,
    rtt: info?.rtt,
    saveData: info?.saveData,
  });
}

function buildSnapshot(): AdaptivePerformanceSnapshot {
  const info = connectionInfo();
  const now = Date.now();
  const baseQuality = classifyNetwork(info);
  const hasRecentMediaBandwidth =
    mediaBandwidthBps !== null &&
    now - mediaBandwidthSampleAt <= MEDIA_BANDWIDTH_SAMPLE_TTL_MS;
  const quality = applyObservedMediaNetworkQuality(baseQuality, {
    bandwidthBps: hasRecentMediaBandwidth ? mediaBandwidthBps : null,
    sampleAgeMs: hasRecentMediaBandwidth
      ? now - mediaBandwidthSampleAt
      : Number.POSITIVE_INFINITY,
    healthySamples: healthyMediaSamples,
    stalled: now < mediaPenaltyUntil,
    saveData: info?.saveData === true,
  });
  if (!hasRecentMediaBandwidth && mediaBandwidthBps !== null) {
    mediaBandwidthBps = null;
    healthyMediaSamples = 0;
  }

  const capability = deviceCapability();
  const constrained = capability === "constrained";
  if (quality === "fast") {
    return {
      networkQuality: quality,
      deviceCapability: capability,
      effectiveType: info?.effectiveType ?? null,
      downlinkMbps: Number.isFinite(Number(info?.downlink)) ? Number(info?.downlink) : null,
      rttMs: Number.isFinite(Number(info?.rtt)) ? Number(info?.rtt) : null,
      saveData: info?.saveData === true,
      recommendedVideoTier: constrained ? "1080p" : "2160p",
      videoBitrate: constrained ? 1_500_000 : 2_500_000,
      videoFrameRate: 30,
      videoScaleResolutionDownBy: 1,
    };
  }
  if (quality === "weak" || quality === "offline") {
    return {
      networkQuality: quality,
      deviceCapability: capability,
      effectiveType: info?.effectiveType ?? null,
      downlinkMbps: Number.isFinite(Number(info?.downlink)) ? Number(info?.downlink) : null,
      rttMs: Number.isFinite(Number(info?.rtt)) ? Number(info?.rtt) : null,
      saveData: info?.saveData === true,
      recommendedVideoTier: "480p",
      videoBitrate: 450_000,
      videoFrameRate: 15,
      videoScaleResolutionDownBy: constrained ? 2 : 1.5,
    };
  }
  return {
    networkQuality: quality,
    deviceCapability: capability,
    effectiveType: info?.effectiveType ?? null,
    downlinkMbps: Number.isFinite(Number(info?.downlink)) ? Number(info?.downlink) : null,
    rttMs: Number.isFinite(Number(info?.rtt)) ? Number(info?.rtt) : null,
    saveData: info?.saveData === true,
    recommendedVideoTier: constrained ? "720p" : "1080p",
    videoBitrate: constrained ? 700_000 : 1_000_000,
    videoFrameRate: 24,
    videoScaleResolutionDownBy: constrained ? 1.5 : 1,
  };
}

function refresh() {
  const next = buildSnapshot();
  if (JSON.stringify(next) === JSON.stringify(snapshot)) return;
  snapshot = next;
  listeners.forEach((listener) => listener());
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  const info = connectionInfo();
  const updateForNetworkChange = () => {
    clearMediaBandwidthSample();
    refresh();
  };
  window.addEventListener("online", updateForNetworkChange);
  window.addEventListener("offline", updateForNetworkChange);
  info?.addEventListener?.("change", updateForNetworkChange);
  snapshot = buildSnapshot();
}

function subscribe(listener: () => void) {
  start();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  start();
  return snapshot;
}

export function getAdaptivePerformanceSnapshot() {
  return getSnapshot();
}

export function useAdaptivePerformance() {
  return useSyncExternalStore(subscribe, getSnapshot, () => SERVER_SNAPSHOT);
}

export function allowsSpeculativeMediaPrefetch(
  profile: Pick<AdaptivePerformanceSnapshot, "networkQuality" | "saveData">,
) {
  return profile.networkQuality === "fast" && !profile.saveData;
}

export function reportAdaptiveMediaEvent(event: "stalled" | "waiting" | "playing") {
  if (event === "stalled" || event === "waiting") {
    mediaPenaltyUntil = Date.now() + 15_000;
    if (mediaPenaltyTimer) clearTimeout(mediaPenaltyTimer);
    mediaPenaltyTimer = setTimeout(() => {
      mediaPenaltyTimer = null;
      if (Date.now() >= mediaPenaltyUntil) refresh();
    }, MEDIA_STALL_PENALTY_MS);
    unrefTimer(mediaPenaltyTimer);
  } else if (Date.now() >= mediaPenaltyUntil) {
    mediaPenaltyUntil = 0;
  }
  refresh();
}

/** Publishes actual HLS fragment throughput for uploads and other adaptive media. */
export function reportAdaptiveMediaBandwidth(bandwidthBps: number) {
  if (!Number.isFinite(bandwidthBps) || bandwidthBps <= 0) return;
  const now = Date.now();
  if (
    mediaBandwidthBps === null ||
    now - mediaBandwidthSampleAt > MEDIA_BANDWIDTH_SAMPLE_TTL_MS
  ) {
    mediaBandwidthBps = bandwidthBps;
    healthyMediaSamples = 0;
  } else {
    // Drop quality immediately after a slowdown; only let faster samples raise
    // the shared estimate gradually so one fast fragment cannot overreact.
    mediaBandwidthBps = bandwidthBps < mediaBandwidthBps
      ? bandwidthBps
      : mediaBandwidthBps * 0.65 + bandwidthBps * 0.35;
  }
  healthyMediaSamples = bandwidthBps >= WEAK_MEDIA_BANDWIDTH_BPS
    ? Math.min(3, healthyMediaSamples + 1)
    : 0;
  mediaBandwidthSampleAt = now;
  if (mediaBandwidthTimer) clearTimeout(mediaBandwidthTimer);
  mediaBandwidthTimer = setTimeout(() => {
    mediaBandwidthTimer = null;
    if (Date.now() - mediaBandwidthSampleAt >= MEDIA_BANDWIDTH_SAMPLE_TTL_MS) {
      mediaBandwidthBps = null;
      healthyMediaSamples = 0;
      refresh();
    }
  }, MEDIA_BANDWIDTH_SAMPLE_TTL_MS);
  unrefTimer(mediaBandwidthTimer);
  refresh();
}

function clearMediaBandwidthSample() {
  if (mediaBandwidthTimer) clearTimeout(mediaBandwidthTimer);
  mediaBandwidthTimer = null;
  mediaBandwidthBps = null;
  mediaBandwidthSampleAt = 0;
  healthyMediaSamples = 0;
}

/** Drop throughput learned on a previous network before adapting to a new one. */
export function resetAdaptiveMediaBandwidth() {
  clearMediaBandwidthSample();
  refresh();
}

export function waitForNetwork(timeoutMs = 30_000): Promise<boolean> {
  if (getAdaptivePerformanceSnapshot().networkQuality !== "offline") return Promise.resolve(true);
  return new Promise((resolve) => {
    let timer: number | null = null;
    const stop = subscribe(() => {
      if (getAdaptivePerformanceSnapshot().networkQuality === "offline") return;
      if (timer) window.clearTimeout(timer);
      stop();
      resolve(true);
    });
    timer = window.setTimeout(() => {
      stop();
      resolve(getAdaptivePerformanceSnapshot().networkQuality !== "offline");
    }, timeoutMs);
  });
}

export function adaptiveCameraCaptureAttempts(
  facingMode: "user" | "environment",
): MediaStreamConstraints[] {
  const profile = getAdaptivePerformanceSnapshot();
  const dimensions =
    profile.networkQuality === "weak" || profile.networkQuality === "offline"
      ? { width: 640, height: 480, frameRate: 24 }
      : profile.networkQuality === "normal" || profile.deviceCapability === "constrained"
        ? { width: 960, height: 540, frameRate: 30 }
        : { width: 1280, height: 720, frameRate: 30 };
  const audio: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
  return [
    {
      video: {
        facingMode,
        width: { ideal: dimensions.width, max: dimensions.width },
        height: { ideal: dimensions.height, max: dimensions.height },
        frameRate: { ideal: dimensions.frameRate, max: dimensions.frameRate },
      },
      audio,
    },
    { video: { facingMode }, audio },
    { video: { facingMode }, audio: true },
  ];
}

function AdaptiveMediaController() {
  const performance = useAdaptivePerformance();
  const performanceRef = useRef(performance);
  performanceRef.current = performance;
  useEffect(() => {
    document.documentElement.dataset.deviceCapability = performance.deviceCapability;
  }, [performance.deviceCapability]);

  useEffect(() => {
    const videos = new Set<HTMLVideoElement>();
    const visible = new WeakMap<HTMLVideoElement, boolean>();
    const handlers = new Map<HTMLVideoElement, {
      play: () => void;
      waiting: () => void;
      playing: () => void;
    }>();
    const io = typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver((entries) => {
          entries.forEach((entry) => {
            const video = entry.target as HTMLVideoElement;
            const isVisible = entry.isIntersecting && entry.intersectionRatio > 0.15;
            visible.set(video, isVisible);
            if (!isVisible && !video.paused && !video.srcObject) video.pause();
             syncVideo(video, performanceRef.current, isVisible);
          });
        }, { threshold: [0, 0.15, 0.5] })
      : null;

    const syncVideo = (video: HTMLVideoElement, current: AdaptivePerformanceSnapshot, isVisible = true) => {
      if (video.srcObject) return;
      video.playsInline = true;
      if (current.networkQuality === "offline" || (!isVisible && video.paused) ||
          (current.networkQuality === "weak" && video.paused)) {
        video.preload = "none";
      } else {
        video.preload = "metadata";
      }
    };
    const observeVideo = (video: HTMLVideoElement) => {
      if (videos.has(video)) {
        syncVideo(video, performanceRef.current, visible.get(video) ?? true);
        return;
      }
      videos.add(video);
      visible.set(video, true);
      const play = () => {
        if (video.srcObject) return;
        videos.forEach((other) => {
          if (other !== video && !other.srcObject && !other.dataset.adaptiveMulti && !other.paused) {
            other.pause();
          }
        });
      };
      const waiting = () => reportAdaptiveMediaEvent("waiting");
      const playing = () => reportAdaptiveMediaEvent("playing");
      handlers.set(video, { play, waiting, playing });
      video.addEventListener("play", play);
      video.addEventListener("waiting", waiting);
      video.addEventListener("stalled", waiting);
      video.addEventListener("playing", playing);
      io?.observe(video);
      syncVideo(video, performanceRef.current);
    };
    const forgetVideo = (video: HTMLVideoElement) => {
      const handler = handlers.get(video);
      if (handler) {
        video.removeEventListener("play", handler.play);
        video.removeEventListener("waiting", handler.waiting);
        video.removeEventListener("stalled", handler.waiting);
        video.removeEventListener("playing", handler.playing);
      }
      io?.unobserve(video);
      handlers.delete(video);
      videos.delete(video);
    };
    const visitVideos = (root: Node, visit: (video: HTMLVideoElement) => void) => {
      if (root instanceof HTMLVideoElement) visit(root);
      if (root instanceof Element || root instanceof DocumentFragment) {
        root.querySelectorAll("video").forEach(visit);
      }
    };

    // Scan the current document once. Later DOM changes are handled by their
    // added/removed subtrees instead of repeatedly querying the whole app tree.
    document.querySelectorAll("video").forEach(observeVideo);
    const mutation = typeof MutationObserver !== "undefined"
      ? new MutationObserver((records) => {
          records.forEach((record) => {
            record.removedNodes.forEach((node) => {
              visitVideos(node, (video) => {
                if (!video.isConnected) forgetVideo(video);
              });
            });
            record.addedNodes.forEach((node) => {
              visitVideos(node, observeVideo);
            });
          });
        })
      : null;
    mutation?.observe(document.body, { childList: true, subtree: true });
    return () => {
      mutation?.disconnect();
      io?.disconnect();
      handlers.forEach((handler, video) => {
        video.removeEventListener("play", handler.play);
        video.removeEventListener("waiting", handler.waiting);
        video.removeEventListener("stalled", handler.waiting);
        video.removeEventListener("playing", handler.playing);
      });
      videos.clear();
    };
  }, []);

  return null;
}

export { AdaptiveMediaController };