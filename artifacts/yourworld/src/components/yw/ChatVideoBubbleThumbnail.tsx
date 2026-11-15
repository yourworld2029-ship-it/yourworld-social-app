import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";

function formatVideoDuration(value: number) {
  if (!Number.isFinite(value) || value < 0) return "0:00";
  const seconds = Math.floor(value);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function waitForVideoEvent(
  video: HTMLVideoElement,
  eventName: "loadedmetadata" | "loadeddata" | "seeked",
  timeoutMs: number,
) {
  if (
    (eventName === "loadedmetadata" && video.readyState >= HTMLMediaElement.HAVE_METADATA) ||
    (eventName === "loadeddata" && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)
  ) {
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      video.removeEventListener(eventName, onEvent);
      video.removeEventListener("error", onError);
      resolve(ok);
    };
    const onEvent = () => finish(true);
    const onError = () => finish(false);
    const timeout = window.setTimeout(() => finish(false), timeoutMs);
    video.addEventListener(eventName, onEvent, { once: true });
    video.addEventListener("error", onError, { once: true });
  });
}

async function captureBrightPoster(
  video: HTMLVideoElement,
  isActive: () => boolean = () => true,
) {
  if (!(await waitForVideoEvent(video, "loadedmetadata", 5_000)) || !isActive()) return null;
  if (!Number.isFinite(video.duration) || video.duration <= 0) return null;
  await waitForVideoEvent(video, "loadeddata", 3_000);
  if (!isActive()) return null;

  const duration = video.duration;
  const candidates = [0.5, 1, 1.5, 2.5, 4].map((time) =>
    Math.min(time, Math.max(0.05, duration - 0.05)),
  );
  const uniqueCandidates = [...new Set(candidates)].filter((time) => time > 0);
  let best: { brightness: number; poster: string } | null = null;

  for (const target of uniqueCandidates) {
    if (!isActive()) return null;
    if (Math.abs(video.currentTime - target) > 0.025) {
      const seekReady = waitForVideoEvent(video, "seeked", 2_000);
      try {
        video.currentTime = target;
      } catch {
        continue;
      }
      if (!(await seekReady) || !isActive()) continue;
    } else if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      if (!(await waitForVideoEvent(video, "loadeddata", 2_000))) continue;
    }

    const width = video.videoWidth;
    const height = video.videoHeight;
    if (width <= 0 || height <= 0) continue;
    const scale = Math.min(1, 960 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(2, Math.round(width * scale));
    canvas.height = Math.max(2, Math.round(height * scale));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) continue;

    try {
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let luminanceTotal = 0;
      let sampleCount = 0;
      const stepX = Math.max(1, Math.floor(canvas.width / 12));
      const stepY = Math.max(1, Math.floor(canvas.height / 12));
      for (let y = 0; y < canvas.height; y += stepY) {
        for (let x = 0; x < canvas.width; x += stepX) {
          const offset = (y * canvas.width + x) * 4;
          luminanceTotal +=
            pixels[offset] * 0.2126 +
            pixels[offset + 1] * 0.7152 +
            pixels[offset + 2] * 0.0722;
          sampleCount += 1;
        }
      }
      const brightness = sampleCount ? luminanceTotal / sampleCount : 0;
      const poster = canvas.toDataURL("image/jpeg", 0.86);
      if (brightness > (best?.brightness ?? 0)) best = { brightness, poster };
      // Skip fade-in/black frames, but keep the brightest useful frame as a
      // fallback for genuinely dark footage.
      if (brightness >= 14) return poster;
    } catch {
      // Some private storage sources disallow canvas export; retain the clean
      // dark placeholder instead of exposing a browser-native play glyph.
      return null;
    }
  }

  return best && best.brightness >= 5 ? best.poster : null;
}

export async function generateChatVideoPoster(file: Blob): Promise<string | null> {
  if (typeof document === "undefined" || !file.size) return null;
  const video = document.createElement("video");
  const objectUrl = URL.createObjectURL(file);
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  video.src = objectUrl;
  video.load();
  try {
    return await captureBrightPoster(video);
  } catch {
    return null;
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

export function ChatVideoBubbleThumbnail({
  src,
  mimeType,
  posterUrl,
  uploadProgress,
}: {
  src: string;
  mimeType?: string;
  posterUrl?: string | null;
  uploadProgress?: number;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [poster, setPoster] = useState<string | null>(posterUrl ?? null);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    let alive = true;
    setPoster(null);
    setDuration(0);
    const video = videoRef.current;
    if (!video) return;
    video.load();
    void captureBrightPoster(video, () => alive).then((captured) => {
      if (alive && captured) setPoster(captured);
      if (alive && Number.isFinite(video.duration)) setDuration(video.duration);
    });
    return () => {
      alive = false;
      video.pause();
    };
  }, [mimeType, src]);

  useEffect(() => {
    const video = videoRef.current;
    return () => {
      video?.pause();
      video?.removeAttribute("src");
      video?.querySelectorAll("source").forEach((source) => source.removeAttribute("src"));
      video?.load();
    };
  }, []);

  useEffect(() => {
    setPoster(posterUrl ?? null);
  }, [posterUrl]);

  const progress =
    typeof uploadProgress === "number"
      ? Math.max(0, Math.min(100, Math.round(uploadProgress)))
      : null;
  const circumference = 2 * Math.PI * 15;

  return (
    <span className="relative block aspect-video w-full overflow-hidden bg-black">
      <video
        ref={videoRef}
        muted
        playsInline
        preload="metadata"
        controls={false}
        aria-hidden="true"
        poster={poster ?? undefined}
        onLoadedMetadata={(event) => {
          const video = event.currentTarget;
          const nextDuration = video.duration;
          if (Number.isFinite(nextDuration)) setDuration(nextDuration);
        }}
        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-0"
      >
        <source src={src} type={mimeType || "video/mp4"} />
      </video>
      {poster ? (
        <img
          src={poster}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : null}
      {progress !== null ? (
        <span
          role="status"
          aria-label={`Uploading video ${progress}%`}
          className="pointer-events-none absolute inset-0 grid place-items-center bg-black/40"
        >
          <span className="relative grid h-12 w-12 place-items-center rounded-full bg-black/65 text-[10px] font-semibold text-white shadow-lg">
            <svg
              viewBox="0 0 36 36"
              className="absolute inset-0 h-full w-full -rotate-90"
              aria-hidden="true"
            >
              <circle
                cx="18"
                cy="18"
                r="15"
                fill="none"
                stroke="rgba(255,255,255,.28)"
                strokeWidth="2.5"
              />
              <circle
                cx="18"
                cy="18"
                r="15"
                fill="none"
                stroke="white"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={circumference * (1 - progress / 100)}
                className="transition-[stroke-dashoffset] duration-200 ease-out"
              />
            </svg>
            <span>{progress}%</span>
          </span>
        </span>
      ) : (
        <span className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className="grid h-11 w-11 place-items-center rounded-full border border-white/35 bg-black/60 text-white shadow-xl backdrop-blur-sm">
            <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
          </span>
        </span>
      )}
      {duration > 0 ? (
        <span className="pointer-events-none absolute bottom-1.5 right-1.5 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] leading-4 text-white shadow">
          {formatVideoDuration(duration)}
        </span>
      ) : null}
    </span>
  );
}
