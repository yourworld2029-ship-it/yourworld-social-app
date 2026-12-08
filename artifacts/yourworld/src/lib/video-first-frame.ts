import Hls from "hls.js";
import { auxiliaryVideoSlot } from "./auxiliary-video";
import { releaseListVideo } from "./media-release";
import { cacheVideoPoster, getVideoPoster } from "./video-prefetch";
import { resolveLongVideoUrl } from "./video-data";
import { isHlsMediaUrl, supportsNativeHls } from "./video-playback-engine";
import { hasBlackVideoPoster } from "./video-poster-blank";

type Job = {
  url: string;
  cacheKey: string;
  signal: AbortSignal;
  done: (frame: string | null, durationSeconds?: number | null) => void;
  timeSeconds: number;
  avoidBlackFrames: boolean;
  resolveUrl: (source: string) => Promise<string>;
};
const jobs: Job[] = [];
let running = false;
const videoDurations = new Map<string, number>();

function normalizedMediaKey(url: string) {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url.split("#", 1)[0] ?? url;
  }
}

export function getVideoDurationSeconds(url: string) {
  return videoDurations.get(normalizedMediaKey(url)) ?? null;
}

/** Paused metadata/seeks to requested poster frames, serialized across visible cards. */
export function requestVideoFirstFrame(
  url: string,
  signal: AbortSignal,
  done: Job["done"],
  timeSeconds = 0.1,
  cacheKey = url,
  avoidBlackFrames = false,
  resolveUrl: (source: string) => Promise<string> = resolveLongVideoUrl,
) {
  const cached = getVideoPoster(cacheKey);
  if (cached) {
    done(cached, getVideoDurationSeconds(cacheKey));
    return;
  }
  jobs.push({ url, cacheKey, signal, done, timeSeconds, avoidBlackFrames, resolveUrl });
  pump();
}

auxiliaryVideoSlot.subscribe(() => pump());

function pump() {
  if (running || typeof document === "undefined") return;
  while (jobs[0]?.signal.aborted) jobs.shift();
  const job = jobs[0];
  if (!job) return;
  const existing = getVideoPoster(job.cacheKey);
  if (existing) {
    jobs.shift();
    job.done(existing, getVideoDurationSeconds(job.cacheKey));
    queueMicrotask(pump);
    return;
  }
  const owner = {};
  let cancel = () => {};
  const release = auxiliaryVideoSlot.acquire(owner, 1, () => cancel());
  if (!release) return;
  jobs.shift();
  running = true;
  const video = document.createElement("video");
  let hls: Hls | null = null;
  let finished = false;
  const requestedTime = Number.isFinite(job.timeSeconds) ? Math.max(0, job.timeSeconds) : 0.1;
  let targetTime = requestedTime;
  const laterFrames = [3, 10, 30];
  let seekingLaterFrame = false;
  const finish = (frame: string | null) => {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    job.signal.removeEventListener("abort", abort);
    hls?.destroy();
    const durationSeconds = Number.isFinite(video.duration) && video.duration > 0
      ? video.duration
      : null;
    releaseListVideo(video);
    release();
    running = false;
    if (durationSeconds) {
      const key = normalizedMediaKey(job.cacheKey);
      videoDurations.set(key, durationSeconds);
      while (videoDurations.size > 32) {
        const oldest = videoDurations.keys().next().value;
        if (!oldest) break;
        videoDurations.delete(oldest);
      }
    }
    if (!job.signal.aborted) job.done(frame, durationSeconds);
    queueMicrotask(pump);
  };
  cancel = () => finish(null);
  const abort = () => finish(null);
  const timeout = setTimeout(() => finish(null), 15_000);
  job.signal.addEventListener("abort", abort, { once: true });
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.crossOrigin = "anonymous";
  video.preload = "metadata";
  const capture = () => {
    if (finished || video.readyState < 2 || !video.videoWidth ||
        (seekingLaterFrame && video.seeking)) return;
    if (job.avoidBlackFrames && hasBlackVideoPoster(video)) {
      const next = laterFrames.find((time) => time > targetTime + 0.1 &&
        (!Number.isFinite(video.duration) || time < video.duration - 0.1));
      if (next === undefined) { finish(null); return; }
      targetTime = next;
      seekingLaterFrame = true;
      try { video.currentTime = next; } catch { finish(null); }
      return;
    }
    finish(cacheVideoPoster(video, job.cacheKey));
  };
  video.addEventListener("loadedmetadata", () => {
    if (finished) return;
    targetTime = Math.min(
      requestedTime,
      Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.1) : requestedTime,
    );
    if (targetTime <= 0.05) {
      capture();
      return;
    }
    try {
      video.currentTime = targetTime;
    } catch {
      finish(null);
    }
  });
  video.addEventListener("seeked", capture);
  video.addEventListener("loadeddata", () => {
    if (targetTime <= 0.05 || video.currentTime >= targetTime - 0.05) capture();
  });
  video.addEventListener("error", () => finish(null), { once: true });
  void job.resolveUrl(job.url).then((url) => {
    if (finished || job.signal.aborted) return;
    if (!url) { finish(null); return; }
    if (isHlsMediaUrl(url) && !supportsNativeHls(video)) {
      if (!Hls.isSupported()) { finish(null); return; }
      hls = new Hls({ startPosition: requestedTime, maxBufferLength: 1, maxMaxBufferLength: 1, maxBufferSize: 2 * 1024 * 1024 });
      hls.on(Hls.Events.ERROR, (_event, data) => { if (data.fatal) finish(null); });
      hls.loadSource(url);
      hls.attachMedia(video);
    } else {
      const source = new URL(url, window.location.href);
      source.hash = `t=${requestedTime}`;
      video.src = source.toString();
      video.load();
    }
  }).catch(() => finish(null));
}