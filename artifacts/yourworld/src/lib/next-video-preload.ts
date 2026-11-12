import Hls from "hls.js";
import {
  bindHlsNetworkAwareLevelCap,
  createVideoHlsConfig,
  HLS_REQUEST_TIMEOUT_MS,
} from "./video-hls-config";
import { getAdaptivePerformanceSnapshot } from "./adaptive-performance";
import { auxiliaryVideoSlot } from "./auxiliary-video";
import { releaseListVideo } from "./media-release";
import { cacheVideoPoster, getVideoPoster } from "./video-prefetch";
import { isHlsMediaUrl, supportsNativeHls } from "./video-playback-engine";
import {
  hasActiveVideoHeadstart,
  hasNextVideoPrebuffer,
  NEXT_VIDEO_PRELOAD_SECONDS,
} from "./next-video-preload-utils";

/** One auxiliary decoder preloads at most 3s after the active video has headroom. */
export function preloadNextVideo(
  url: string,
  posterKey = url,
  activeVideo?: HTMLVideoElement,
) {
  const owner = {};
  let disposed = false;
  let failed = false;
  let prebufferReady = false;
  let activeBuffering = Boolean(activeVideo);
  let video: HTMLVideoElement | null = null;
  let hls: Hls | null = null;
  let release: (() => void) | null = null;
  let prefetchTimeout: number | null = null;
  const clear = () => {
    if (prefetchTimeout !== null) {
      window.clearTimeout(prefetchTimeout);
      prefetchTimeout = null;
    }
    hls?.destroy(); hls = null;
    releaseListVideo(video); video = null;
    const previous = release; release = null; previous?.();
  };
  const hasActiveHeadroom = () =>
    !activeVideo ||
    (!activeBuffering &&
      hasActiveVideoHeadstart(
        activeVideo.buffered,
        activeVideo.currentTime,
        activeVideo.paused,
        activeVideo.readyState,
      ));
  const onActiveVideoReady = () => {
    if (!activeVideo) return;
    activeBuffering = !hasActiveVideoHeadstart(
      activeVideo.buffered,
      activeVideo.currentTime,
      activeVideo.paused,
      activeVideo.readyState,
    );
    if (!activeBuffering) start();
  };
  const onActiveVideoBuffering = () => {
    if (!activeVideo || activeVideo.ended) return;
    activeBuffering = true;
    if (video || hls || release) clear();
  };
  const start = () => {
    const networkQuality = getAdaptivePerformanceSnapshot().networkQuality;
    if (
      disposed ||
      failed ||
      video ||
      !hasActiveHeadroom() ||
      networkQuality === "weak" ||
      networkQuality === "offline" ||
      typeof document === "undefined" ||
      document.visibilityState === "hidden"
    ) return;
    release = auxiliaryVideoSlot.acquire(owner, 0, clear);
    if (!release) return;
    video = document.createElement("video");
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.crossOrigin = "anonymous";
    video.preload = "auto";
    const stopAfterOpeningBuffer = () => {
      if (!video || prebufferReady) return;
      const playedOpening = video.currentTime >= NEXT_VIDEO_PRELOAD_SECONDS;
      if (!playedOpening && !hasNextVideoPrebuffer(video.buffered, video.duration)) return;
      prebufferReady = true;
      if (prefetchTimeout !== null) {
        window.clearTimeout(prefetchTimeout);
        prefetchTimeout = null;
      }
      video.pause();
      video.preload = "metadata";
      if (video.currentTime > 0) {
        try {
          video.currentTime = 0;
        } catch {
          // Keep the buffered media if this browser cannot seek yet.
        }
      }
      hls?.stopLoad();
    };
    video.addEventListener("progress", stopAfterOpeningBuffer);
    video.addEventListener("canplay", stopAfterOpeningBuffer);
    video.addEventListener("timeupdate", stopAfterOpeningBuffer);
    video.addEventListener("loadedmetadata", () => {
      if (!video) return;
      video.currentTime = Math.min(
        0.1,
        Number.isFinite(video.duration) ? video.duration / 2 : 0.1,
      );
      void video.play().catch(() => undefined);
    });
    video.addEventListener("loadeddata", () => {
      if (video && !getVideoPoster(posterKey)) cacheVideoPoster(video, posterKey);
    });
    video.addEventListener("error", () => { failed = true; clear(); }, { once: true });
    if (isHlsMediaUrl(url) && !supportsNativeHls(video)) {
      if (!Hls.isSupported()) { clear(); return; }
      hls = new Hls({
        ...createVideoHlsConfig(),
        maxBufferLength: NEXT_VIDEO_PRELOAD_SECONDS,
        maxMaxBufferLength: NEXT_VIDEO_PRELOAD_SECONDS,
        maxBufferSize: 2 * 1024 * 1024,
        manifestLoadingTimeOut: HLS_REQUEST_TIMEOUT_MS,
        manifestLoadingMaxRetry: 0,
        levelLoadingTimeOut: HLS_REQUEST_TIMEOUT_MS,
        levelLoadingMaxRetry: 0,
        fragLoadingTimeOut: HLS_REQUEST_TIMEOUT_MS,
        fragLoadingMaxRetry: 0,
      });
      bindHlsNetworkAwareLevelCap(hls);
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          failed = true;
          clear();
        }
      });
      hls.loadSource(url);
      hls.attachMedia(video);
    } else {
      video.src = url;
      video.load();
    }
    prefetchTimeout = window.setTimeout(() => {
      if (!prebufferReady) {
        failed = true;
        clear();
      }
    }, HLS_REQUEST_TIMEOUT_MS);
  };
  const unsubscribe = auxiliaryVideoSlot.subscribe(start);
  if (activeVideo) {
    activeVideo.addEventListener("playing", onActiveVideoReady);
    activeVideo.addEventListener("progress", onActiveVideoReady);
    activeVideo.addEventListener("timeupdate", onActiveVideoReady);
    activeVideo.addEventListener("canplay", onActiveVideoReady);
    activeVideo.addEventListener("waiting", onActiveVideoBuffering);
    activeVideo.addEventListener("stalled", onActiveVideoBuffering);
    activeVideo.addEventListener("pause", onActiveVideoBuffering);
    onActiveVideoReady();
  } else {
    start();
  }
  return () => {
    disposed = true;
    unsubscribe();
    activeVideo?.removeEventListener("playing", onActiveVideoReady);
    activeVideo?.removeEventListener("progress", onActiveVideoReady);
    activeVideo?.removeEventListener("timeupdate", onActiveVideoReady);
    activeVideo?.removeEventListener("canplay", onActiveVideoReady);
    activeVideo?.removeEventListener("waiting", onActiveVideoBuffering);
    activeVideo?.removeEventListener("stalled", onActiveVideoBuffering);
    activeVideo?.removeEventListener("pause", onActiveVideoBuffering);
    clear();
  };
}