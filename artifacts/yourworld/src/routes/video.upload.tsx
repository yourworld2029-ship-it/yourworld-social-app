import React, { useCallback, useEffect, useRef, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  Camera,
  ChevronDown,
  Clock,
  Image as ImageIcon,
  Loader2,
  Pause,
  Play,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { computeVideoPurchaseSplit, inr, inrWhole } from "@/lib/payout-math";
import {
  VIDEO_CATEGORIES,
  formatDuration,
  publishLongVideo,
} from "@/lib/video-data";
import { useUploadActions } from "@/lib/upload-progress";
import { useAuth } from "@/lib/auth-store";
import { trackEvent } from "@/lib/analytics";
import { historyBackOr } from "@/lib/navigation";
import { cacheVideoPoster } from "@/lib/video-prefetch";
import { generateVideoThumbnail } from "@/lib/video-frames";
import {
  compressLongVideoByTier,
  LONG_VIDEO_MIN_DURATION_MESSAGE,
  MAX_LONG_VIDEO_INPUT_BYTES,
  isVideoBlobUploadReady,
  isNativeOptimizedVideo,
  markVideoBlobAsUploadReady,
  type LongVideoCompressionResult,
} from "@/lib/video-compression";
import type { ProgressFn } from "@/lib/storage-upload";
import { LONG_VIDEO_SIZE_LIMIT_MESSAGE } from "@/lib/video-upload-limits";
import {
  pickAndOptimizeNativeVideo,
  supportsNativeVideoOptimization,
} from "@/lib/native-video-optimization";

type AccessOption = "public" | "vip" | "paid";
const MIN_PAID_VIDEO_PRICE = 10;
const MAX_PAID_VIDEO_PRICE = 9999;
const MIN_FREE_STORAGE_BYTES = 400_000_000;
const LOW_STORAGE_MESSAGE = "Please free up device storage and try again.";

export const Route = createFileRoute("/video/upload")({
  head: () => ({
    meta: [
      { title: "Upload a Long Video — YourWorld" },
      {
        name: "description",
        content:
          "Upload long-form horizontal or vertical videos to YourWorld with a title, description, custom thumbnail, categories and scheduled release.",
      },
      { property: "og:title", content: "Upload a Long Video — YourWorld" },
      {
        property: "og:description",
        content: "Publish or schedule long-form videos with thumbnails and categories.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: VideoUploadPage,
});
const MIN_DURATION = 90;
const UPLOAD_VIDEO_CATEGORIES = [...VIDEO_CATEGORIES, "Sports", "Entertainment"] as const;

async function getEstimatedBrowserFreeStorageBytes() {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) return null;
  try {
    const { quota, usage } = await navigator.storage.estimate();
    if (typeof quota !== "number" || typeof usage !== "number") return null;
    return Math.max(0, quota - usage);
  } catch {
    return null;
  }
}

function VideoUploadPage() {

  const navigate = useNavigate();
  const { startUpload, updatePreviewThumbnail } = useUploadActions();
  const { user } = useAuth();
  const pageRef = useRef<HTMLElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const selectedFileRef = useRef<File | null>(null);
  const thumbnailFileRef = useRef<File | null>(null);
  const videoInput = useRef<HTMLInputElement | null>(null);
  const thumbInput = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const uploadSubmittedRef = useRef(false);
  const compressionAbortRef = useRef<AbortController | null>(null);
  const compressionResultRef = useRef<LongVideoCompressionResult | null>(null);
  const compressionPromiseRef = useRef<Promise<LongVideoCompressionResult> | null>(null);
  const compressionTaskProgressRef = useRef<ProgressFn | null>(null);

  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [previewFrame, setPreviewFrame] = useState<string | null>(null);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [orientation, setOrientation] = useState<"landscape" | "portrait">("landscape");
  const [duration, setDuration] = useState<number | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [thumb, setThumb] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [seriesEnabled, setSeriesEnabled] = useState(false);
  const [seriesTitle, setSeriesTitle] = useState("");
  const [episodeNumber, setEpisodeNumber] = useState("");

  const [paidPromotion, setPaidPromotion] = useState(false);
  const [scheduled, setScheduled] = useState(false);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");

  const [busy, setBusy] = useState(false);
  const [compressionPending, setCompressionPending] = useState(false);
  const [nativeOptimizationProgress, setNativeOptimizationProgress] = useState(0);

  const [access, setAccess] = useState<AccessOption>("public");
  const [price, setPrice] = useState("");
  const [accessOpen, setAccessOpen] = useState(false);

  const accessOptions: { value: AccessOption; label: string; hint: string }[] = [
    { value: "public", label: "Public (Free)", hint: "Anyone can watch for free" },
    { value: "paid", label: "Paid (Pay-per-view)", hint: "Charge a one-time fee" },
    { value: "vip", label: "Subscribers Only", hint: "Only subscribers can watch" },
  ];

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (!uploadSubmittedRef.current) compressionAbortRef.current?.abort();
    };
  }, []);

  const pickVideo = (file: File | undefined, nativePrepared = false) => {
    if (!file) return;
    if (!file.type.startsWith("video/")) {
      toast.error("Please choose a video file");
      return;
    }
    if (file.size > MAX_LONG_VIDEO_INPUT_BYTES) {
      toast.error(LONG_VIDEO_SIZE_LIMIT_MESSAGE);
      return;
    }
    compressionAbortRef.current?.abort();
    compressionResultRef.current = null;
    compressionPromiseRef.current = null;
    // Keep the selected file as a Blob URL so the media element can seek and
    // buffer it locally without copying an entire long video into memory.
    const url = URL.createObjectURL(file);
    if (fileUrl) URL.revokeObjectURL(fileUrl);
    if (thumb?.startsWith("blob:")) URL.revokeObjectURL(thumb);
    selectedFileRef.current = file;
    thumbnailFileRef.current = null;
    setFileUrl(url);
    setPreviewFrame(null);
    setIsPreviewPlaying(false);
    setThumb(null);
    setDuration(null);
    setCurrentTime(0);
    setDimensions(null);
    if (
      isNativeOptimizedVideo(file) ||
      (nativePrepared && isVideoBlobUploadReady(file))
    ) {
      const original: LongVideoCompressionResult = {
        blob: file,
        width: null,
        height: null,
        tier: null,
        compressed: isNativeOptimizedVideo(file),
      };
      compressionResultRef.current = original;
      compressionPromiseRef.current = Promise.resolve(original);
      markVideoBlobAsUploadReady(file);
      setCompressionPending(false);
      if (videoInput.current) videoInput.current.value = "";
      return;
    }
    const controller = new AbortController();
    compressionAbortRef.current = controller;
    setCompressionPending(true);
    const compressionPromise = (async () => {
      const availableStorage = await getEstimatedBrowserFreeStorageBytes();
      if (availableStorage !== null && availableStorage < MIN_FREE_STORAGE_BYTES) {
        throw new Error(LOW_STORAGE_MESSAGE);
      }
      const optimized = await compressLongVideoByTier(file, {
        force: true,
        signal: controller.signal,
        onProgress: (percent) => {
          compressionTaskProgressRef.current?.(
            Math.min(9, Math.round(percent * 0.09)),
            `Optimizing large video · ${percent}%`,
            null,
          );
        },
      });
      if (controller.signal.aborted) {
        throw new DOMException("Video compression was cancelled.", "AbortError");
      }
      return optimized;
    })();
    compressionPromiseRef.current = compressionPromise;
    void compressionPromise.then((result) => {
      if (mountedRef.current && selectedFileRef.current === file) {
        compressionResultRef.current = result;
        setCompressionPending(false);
      }
    }).catch((error: unknown) => {
      if (controller.signal.aborted || selectedFileRef.current !== file) return;
      const message = error instanceof Error ? error.message : "";
      if (message === LONG_VIDEO_MIN_DURATION_MESSAGE) {
        toast.error(LONG_VIDEO_MIN_DURATION_MESSAGE);
      } else if (message === LONG_VIDEO_SIZE_LIMIT_MESSAGE) {
        toast.error(LONG_VIDEO_SIZE_LIMIT_MESSAGE);
      } else if (message === LOW_STORAGE_MESSAGE) {
        toast.error(LOW_STORAGE_MESSAGE);
      } else {
        console.warn("Long-video compression failed; the original will not be uploaded.", error);
        if (!uploadSubmittedRef.current) {
          toast.error(message || "Could not prepare this video. Please try again.");
        }
      }
      compressionResultRef.current = null;
      compressionPromiseRef.current = null;
      setCompressionPending(false);
    });
    if (videoInput.current) videoInput.current.value = "";
  };

  const chooseVideo = async () => {
    if (!supportsNativeVideoOptimization()) {
      videoInput.current?.click();
      return;
    }
    setCompressionPending(true);
    setNativeOptimizationProgress(0);
    try {
      const nativeFile = await pickAndOptimizeNativeVideo(
        setNativeOptimizationProgress,
        { longVideo: true },
      );
      if (nativeFile && mountedRef.current) pickVideo(nativeFile, true);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const messageToShow =
        message === LONG_VIDEO_MIN_DURATION_MESSAGE
          ? LONG_VIDEO_MIN_DURATION_MESSAGE
          : message === LONG_VIDEO_SIZE_LIMIT_MESSAGE
            ? LONG_VIDEO_SIZE_LIMIT_MESSAGE
            : message === LOW_STORAGE_MESSAGE
              ? LOW_STORAGE_MESSAGE
              : message || "Could not prepare this video. Please try again.";
      toast.error(messageToShow);
    } finally {
      if (mountedRef.current) {
        setCompressionPending(false);
        setNativeOptimizationProgress(0);
      }
    }
  };

  useEffect(() => {
    if (!fileUrl?.startsWith("blob:")) return;
    return () => URL.revokeObjectURL(fileUrl);
  }, [fileUrl]);

  useEffect(() => {
    if (!thumb?.startsWith("blob:")) return;
    return () => URL.revokeObjectURL(thumb);
  }, [thumb]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const focusedElement = document.activeElement;
      if (
        focusedElement instanceof HTMLElement &&
        pageRef.current?.contains(focusedElement) &&
        (focusedElement instanceof HTMLInputElement ||
          focusedElement instanceof HTMLTextAreaElement ||
          focusedElement.isContentEditable)
      ) {
        focusedElement.blur();
      }

      window.scrollTo({ top: 0, behavior: "instant" });
      document
        .querySelector<HTMLElement>(".yw-app-scroll-container")
        ?.scrollTo({ top: 0, behavior: "instant" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const onMeta = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    setOrientation(v.videoHeight > v.videoWidth ? "portrait" : "landscape");
    setDuration(Number.isFinite(v.duration) ? v.duration : null);
    setCurrentTime(Number.isFinite(v.currentTime) ? v.currentTime : 0);
    setDimensions(
      v.videoWidth > 0 && v.videoHeight > 0
        ? { width: v.videoWidth, height: v.videoHeight }
        : null,
    );
  }, []);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => setIsPreviewPlaying(false));
    } else {
      video.pause();
    }
  };

  const seekPreview = (time: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
    const nextTime = Math.max(0, Math.min(time, video.duration));
    video.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !fileUrl) return;

    let active = true;
    const handleMetadata = () => {
      if (active) onMeta();
    };
    const handleLoadedData = () => {
      if (!active) return;
      const poster = cacheVideoPoster(video, fileUrl);
      if (poster) setPreviewFrame(poster);
    };
    const handleTimeUpdate = () => {
      if (active && Number.isFinite(video.currentTime)) {
        setCurrentTime(video.currentTime);
      }
    };

    // Attach listeners before assigning the Blob URL. Fast local files can
    // dispatch loadedmetadata before declarative React handlers are ready.
    video.addEventListener("loadedmetadata", handleMetadata);
    video.addEventListener("loadeddata", handleLoadedData);
    video.addEventListener("timeupdate", handleTimeUpdate);
    video.muted = false;
    video.volume = 1.0;
    video.src = fileUrl;
    video.load();

    return () => {
      active = false;
      video.removeEventListener("loadedmetadata", handleMetadata);
      video.removeEventListener("loadeddata", handleLoadedData);
      video.removeEventListener("timeupdate", handleTimeUpdate);
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [fileUrl, onMeta]);

  /** Grabs the current preview frame as a custom thumbnail. */
  const grabFrame = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
    canvas.width = Math.round(v.videoWidth * scale);
    canvas.height = Math.round(v.videoHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    thumbnailFileRef.current = null;
    setThumb(canvas.toDataURL("image/jpeg", 0.85));
    toast.success("Thumbnail captured from this frame");
  };

  const toggleTag = (t: string) =>
    setTags((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));

  const scheduledAt = scheduled && date && time ? new Date(`${date}T${time}`) : null;
  const tooShort = duration !== null && duration < MIN_DURATION;
  const canPublish =
    !!fileUrl &&
    !tooShort &&
    title.trim().length >= 2 &&
    (!seriesEnabled || (seriesTitle.trim().length >= 2 && episodeNumber.trim().length > 0)) &&
    (!scheduled || !!scheduledAt) &&
    !busy;

  const submit = () => {
    if (!fileUrl) return;
    const selectedFile = selectedFileRef.current;
    if (!selectedFile) {
      toast.error("Choose a video file before publishing this video.");
      return;
    }
    if (selectedFile.size > MAX_LONG_VIDEO_INPUT_BYTES) {
      toast.error(LONG_VIDEO_SIZE_LIMIT_MESSAGE);
      return;
    }
    if (duration === null || duration < MIN_DURATION) {
      toast.error("Long videos must be at least 90 seconds.");
      return;
    }
    if (scheduled && scheduledAt && scheduledAt.getTime() <= Date.now()) {
      toast.error("Pick a future date and time to schedule");
      return;
    }
    if (seriesEnabled && (!seriesTitle.trim() || !episodeNumber.trim())) {
      toast.error("Add the series title and episode or part number.");
      return;
    }
    const parsedInputPrice = price.trim() ? Number(price) : 0;
    if (
      access === "paid" &&
      (!Number.isFinite(parsedInputPrice) ||
        parsedInputPrice < MIN_PAID_VIDEO_PRICE ||
        parsedInputPrice > MAX_PAID_VIDEO_PRICE)
    ) {
      toast.error(`Enter a price between ₹${MIN_PAID_VIDEO_PRICE} and ₹${MAX_PAID_VIDEO_PRICE}.`);
      return;
    }
    const parsedPrice = access === "paid" ? parsedInputPrice : 0;

    const readyVideo = compressionResultRef.current;
    const pendingCompression = compressionPromiseRef.current;
    const needsCompression = !readyVideo;
    if (needsCompression && !pendingCompression) {
      toast.error("Could not prepare this video. Please choose it again and try.");
      return;
    }

    setBusy(true);
    const uploadFile = readyVideo?.blob ?? selectedFile;
    const thumbnailFile = thumbnailFileRef.current;
    const fileUrlSnapshot = fileUrl;
    if (!fileUrlSnapshot) {
      toast.error("Choose a video file before uploading.");
      setBusy(false);
      return;
    }
    const titleSnapshot = title.trim() || "Long video";
    const descriptionSnapshot = description.trim();
    // `previewFrame` is only the upload preview and may capture a black
    // opening frame. Persist an explicit user thumbnail when provided;
    // otherwise let publishLongVideo generate a thumbnail from the source.
    const thumbnailUrlSnapshot = thumb;
    const localPreviewUrl = selectedFile
      ? URL.createObjectURL(selectedFile)
      : undefined;
    const orientationSnapshot = orientation;
    const scheduleSnapshot = scheduledAt;
    const paidPromotionSnapshot = paidPromotion;
    const generatedThumbnailPromise =
      !thumbnailUrlSnapshot && selectedFile
        ? generateVideoThumbnail(selectedFile, 1).catch(() => null)
        : undefined;
    const publishingOptions = {
      fileUrl: fileUrlSnapshot,
      file: uploadFile,
      thumbnailUrl: thumbnailUrlSnapshot,
      thumbnailFile,
      title: titleSnapshot,
      description: descriptionSnapshot,
      tags: [...tags],
      orientation: orientationSnapshot,
      seriesTitle: seriesEnabled ? seriesTitle.trim() : null,
      episodeNumber: seriesEnabled ? episodeNumber.trim() : null,
      durationSeconds: duration,
      originalWidth: readyVideo?.width ?? dimensions?.width ?? null,
      originalHeight: readyVideo?.height ?? dimensions?.height ?? null,
      scheduledAt: scheduleSnapshot ? scheduleSnapshot.toISOString() : null,
      access,
      price: parsedPrice,
      isPaid: access === "paid",
      paidPromotion: paidPromotionSnapshot,
      generatedThumbnailPromise,
    };

    // Upload keeps running in the background while the user browses the app.
    uploadSubmittedRef.current = true;
    let uploadStarted = false;
    const uploadPromise = startUpload(
      {
        kind: "video",
        label: titleSnapshot,
        caption: descriptionSnapshot,
        isVideo: true,
        thumbnail: previewFrame,
        previewUrl: localPreviewUrl,
        ownerId: user?.id ?? null,
        viewTo: "/",
        notifyOnSuccess: !scheduleSnapshot,
      },
      async (onProgress, signal) => {
        if (signal.aborted) return { error: "Upload cancelled" };
        let finalVideo = readyVideo;
        if (needsCompression && !finalVideo) {
          const compressionTaskProgress = onProgress;
          compressionTaskProgressRef.current = compressionTaskProgress;
          onProgress(0, "Optimizing long video before upload", null);
          try {
            finalVideo = await pendingCompression!;
          } finally {
            if (compressionTaskProgressRef.current === compressionTaskProgress) {
              compressionTaskProgressRef.current = null;
            }
          }
          if (signal.aborted) return { error: "Upload cancelled" };
        }

        const reportUploadProgress: ProgressFn = (percent, detail, byteProgress) =>
          onProgress(
            needsCompression
              ? 10 + Math.round(Math.max(0, Math.min(percent, 100)) * 0.9)
              : percent,
            detail,
            byteProgress,
          );
        return publishLongVideo({
          ...publishingOptions,
          file: finalVideo?.blob ?? uploadFile,
          sourceSizeBytes: selectedFile.size,
          originalWidth: finalVideo?.width ?? dimensions?.width ?? null,
          originalHeight: finalVideo?.height ?? dimensions?.height ?? null,
          onProgress: reportUploadProgress,
          signal,
        });
      },
      (taskId) => {
        uploadStarted = true;
        if (!generatedThumbnailPromise) return;
        void generatedThumbnailPromise.then((thumbnail) => {
          if (thumbnail) {
            updatePreviewThumbnail(taskId, URL.createObjectURL(thumbnail));
          }
        });
      },
    );
    if (!uploadStarted) {
      uploadSubmittedRef.current = false;
      return;
    }
    void uploadPromise.then(({ error, cancelled }) => {
      if (cancelled) return;
      if (error) {
        toast.error(error);
        return;
      }
      trackEvent("video_published", {
        surface: "long_video_upload",
        orientation: orientationSnapshot,
        scheduled: Boolean(scheduleSnapshot),
        has_thumbnail: Boolean(thumbnailUrlSnapshot),
        paid_promotion: paidPromotionSnapshot,
      });
      toast.success(
        scheduleSnapshot
          ? `Scheduled for ${scheduleSnapshot.toLocaleString()}`
          : "Published — it's live on your feed",
      );
    });

    navigate({ to: "/" });
  };

  return (
    <main ref={pageRef} className="min-h-screen bg-[#0d0d0f] pb-32 text-white">
      <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-zinc-900 bg-[#0d0d0f]/90 px-4 py-3 backdrop-blur-md">
        <button
          onClick={() => historyBackOr(() => void navigate({ to: "/" }))}
          aria-label="Back"
          className="grid h-9 w-9 place-items-center rounded-full bg-zinc-900 active:scale-90"
        >
          <ArrowLeft size={18} />
        </button>
        <h1 className="text-lg font-bold">Upload Video</h1>
      </header>

      <div className="mx-auto max-w-xl space-y-5 px-4 pt-5">
        {/* PLAYER / PICKER */}
        {!fileUrl ? (
          <div className="space-y-3">
            <div>
              <p className="text-sm font-semibold">Choose a long-video format</p>
              <p className="mt-1 text-xs text-zinc-400">
                Both formats support videos from 90 seconds to several hours.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {([
                {
                  value: "landscape" as const,
                  label: "Horizontal",
                  ratio: "16:9",
                  description: "Wide-screen video",
                },
                {
                  value: "portrait" as const,
                  label: "Vertical",
                  ratio: "9:16",
                  description: "Tall-screen video",
                },
              ]).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  disabled={compressionPending}
                  aria-pressed={orientation === option.value}
                  onClick={() => {
                    setOrientation(option.value);
                    void chooseVideo();
                  }}
                  className={`flex min-h-36 flex-col items-center justify-center gap-2 rounded-2xl border bg-zinc-900/50 px-3 py-4 text-center transition-colors active:scale-[0.98] ${
                    orientation === option.value
                      ? "border-pink-500/80 bg-pink-500/10"
                      : "border-zinc-800 hover:border-zinc-600"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`grid place-items-center rounded-lg border border-pink-400/60 bg-zinc-950 text-pink-300 ${
                      option.value === "portrait" ? "h-12 w-7" : "h-7 w-12"
                    }`}
                  >
                    <Upload size={14} />
                  </span>
                  <span className="text-sm font-semibold">{option.label}</span>
                  <span className="text-xs text-pink-300">{option.ratio}</span>
                  <span className="text-[11px] text-zinc-400">{option.description}</span>
                </button>
              ))}
            </div>
            {compressionPending && (
              <div
                className="rounded-2xl border border-pink-500/20 bg-pink-500/[0.06] px-4 py-3"
                role="status"
                aria-live="polite"
              >
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="font-medium text-white">Preparing video preview</span>
                  <span className="tabular-nums text-pink-300">
                    {nativeOptimizationProgress}%
                  </span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-pink-400 transition-[width]"
                    style={{ width: `${nativeOptimizationProgress}%` }}
                  />
                </div>
                <p className="mt-2 text-[11px] text-zinc-400">
                  The preview appears as soon as video preparation finishes.
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <div
              className={`relative mx-auto w-full overflow-hidden rounded-2xl bg-black ${
                orientation === "portrait" ? "max-w-[280px] aspect-[9/16]" : "aspect-video"
              }`}
              onContextMenu={(event) => event.preventDefault()}
            >
              <video
                key={fileUrl}
                ref={videoRef}
                poster={thumb ?? previewFrame ?? undefined}
                autoPlay
                muted={false}
                loop
                playsInline
                preload="metadata"
                disablePictureInPicture
                disableRemotePlayback
                onClick={togglePlay}
                onPlay={() => setIsPreviewPlaying(true)}
                onPause={() => setIsPreviewPlaying(false)}
                onEnded={() => setIsPreviewPlaying(false)}
                className="video-upload-preview h-full w-full object-contain"
              />
              <button
                type="button"
                onClick={togglePlay}
                className="absolute left-1/2 top-1/2 z-10 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/40 text-white shadow-xl backdrop-blur-md transition-all duration-300 hover:scale-105 hover:bg-black/55 active:scale-95"
                aria-label={isPreviewPlaying ? "Pause preview" : "Play preview"}
                aria-pressed={isPreviewPlaying}
              >
                {isPreviewPlaying ? (
                  <Pause className="h-5 w-5 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-5 w-5 fill-current" />
                )}
              </button>
            </div>
            <div className="flex min-h-11 items-center gap-3">
              <span
                className="w-10 shrink-0 text-right text-[11px] tabular-nums text-zinc-400"
                data-testid="text-video-preview-current-time"
              >
                {formatDuration(currentTime)}
              </span>
              <input
                type="range"
                aria-label="Seek video preview"
                aria-valuetext={`${formatDuration(currentTime)} of ${formatDuration(duration)}`}
                data-testid="slider-video-preview-seek"
                min={0}
                max={duration ?? 0}
                step={0.1}
                value={Math.min(currentTime, duration ?? 0)}
                onChange={(event) => seekPreview(Number(event.currentTarget.value))}
                disabled={duration === null || duration <= 0}
                className="h-11 min-w-0 flex-1 cursor-pointer accent-pink-500 disabled:cursor-not-allowed disabled:opacity-50"
              />
              <span
                className="w-10 shrink-0 text-[11px] tabular-nums text-zinc-400"
                data-testid="text-video-preview-duration"
              >
                {formatDuration(duration)}
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>
                {orientation === "portrait" ? "Vertical 9:16" : "Horizontal 16:9"} ·{" "}
                {formatDuration(duration)}
              </span>
              <button
                onClick={() => void chooseVideo()}
                className="font-semibold text-pink-400"
              >
                Change video
              </button>
            </div>
            {tooShort && (
              <p className="text-[11px] font-semibold text-red-400">
                This video is {formatDuration(duration)} — long videos must be at least 90 seconds.
              </p>
            )}

          </div>
        )}
        {fileUrl && compressionPending && (
          <p
            className="text-center text-xs text-zinc-400"
            role="status"
            aria-live="polite"
          >
            Optimizing this video before upload. Keep filling in the details; upload will start when it is ready.
          </p>
        )}
        <input
          ref={videoInput}
          type="file"
          accept="video/*"
          hidden
          onChange={(e) => {
            const selectedFile = e.target.files?.[0];
            pickVideo(selectedFile);
            e.currentTarget.value = "";
          }}
        />

        {/* TITLE */}
        <Field label="Video Title">
          <Input
            value={title}
            maxLength={120}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Give your video a title"
            className="h-11 rounded-xl border-zinc-800 bg-zinc-900/60"
          />
        </Field>

        {/* DESCRIPTION */}
        <Field label="Description / Captions">
          <Textarea
            value={description}
            maxLength={2000}
            rows={5}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Tell viewers about this video…"
            className="min-h-28 rounded-xl border-zinc-800 bg-zinc-900/60 leading-relaxed text-white caret-white selection:bg-fuchsia-500/40 selection:text-white"
            style={{ WebkitTextFillColor: "#fff" }}
          />
          <p className="pt-1 text-right text-[11px] text-zinc-500">{description.length}/2000</p>
        </Field>

        {/* THUMBNAIL */}
        <div style={{ marginTop: "0.75rem" }}>
          <Field label="Custom Thumbnail">
            <div className="flex items-center gap-3">
              <div
                className={`overflow-hidden rounded-xl bg-zinc-900 ${
                  orientation === "portrait" ? "h-28 w-16" : "h-20 w-36"
                }`}
              >
                {thumb ? (
                  <img src={thumb} alt="Custom video thumbnail" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                ) : (
                  <div className="grid h-full w-full place-items-center text-zinc-600">
                    <ImageIcon size={20} />
                  </div>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <Button
                  variant="secondary"
                  className="h-9 rounded-full text-xs"
                  onClick={() => thumbInput.current?.click()}
                >
                  <ImageIcon size={14} className="mr-1.5" /> Upload image
                </Button>
                <Button
                  variant="secondary"
                  className="h-9 rounded-full text-xs"
                  disabled={!fileUrl}
                  onClick={grabFrame}
                >
                  <Camera size={14} className="mr-1.5" /> Use current frame
                </Button>
              </div>
            </div>
            <input
              ref={thumbInput}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  if (thumb?.startsWith("blob:")) URL.revokeObjectURL(thumb);
                  thumbnailFileRef.current = f;
                  setThumb(URL.createObjectURL(f));
                }
              }}
            />
          </Field>
        </div>

        {/* CATEGORIES */}
        <Field label="Category / Tags">
          <div className="flex flex-wrap gap-2">
            {UPLOAD_VIDEO_CATEGORIES.map((c) => {
              const active = tags.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleTag(c)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-all active:scale-95 ${
                    active ? "bg-white text-black" : "bg-zinc-900 text-zinc-400"
                  }`}
                >
                  {c}
                </button>
              );
            })}
          </div>
        </Field>

        {/* SERIES METADATA */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">Part of a series?</p>
              <p className="text-[11px] text-zinc-400">
                Group related long videos and show the next parts in the player.
              </p>
            </div>
            <Switch checked={seriesEnabled} onCheckedChange={setSeriesEnabled} />
          </div>
          {seriesEnabled && (
            <div className="mt-4 grid gap-3">
              <Field label="Series title">
                <Input
                  value={seriesTitle}
                  maxLength={120}
                  onChange={(event) => setSeriesTitle(event.target.value)}
                  placeholder="e.g. The Mountain Journal"
                  className="h-11 rounded-xl border-zinc-800 bg-zinc-900/60"
                />
              </Field>
              <Field label="Episode or part number">
                <Input
                  value={episodeNumber}
                  maxLength={40}
                  onChange={(event) => setEpisodeNumber(event.target.value)}
                  placeholder="e.g. Episode 1 or Part 2"
                  className="h-11 rounded-xl border-zinc-800 bg-zinc-900/60"
                />
              </Field>
            </div>
          )}
        </div>

        {/* ACCESS CONTROL & PRICING */}
        <Field label="Access Control & Pricing">
          <div className="relative">
            <button
              type="button"
              onClick={() => setAccessOpen((o) => !o)}
              className="flex h-11 w-full items-center justify-between rounded-xl border border-zinc-800 bg-zinc-900/60 px-3.5 text-sm text-white active:scale-[0.99]"
            >
              <span className="font-medium">
                {accessOptions.find((o) => o.value === access)?.label}
              </span>
              <ChevronDown
                size={16}
                className={`text-zinc-400 transition-transform ${accessOpen ? "rotate-180" : ""}`}
              />
            </button>
            {accessOpen && (
              <div className="absolute z-30 mt-1 w-full overflow-hidden rounded-xl border border-zinc-800 bg-[#1a1a1d] shadow-xl">
                {accessOptions.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => {
                      setAccess(o.value);
                      if (o.value === "public") {
                        setPrice("0");
                      } else if (o.value === "paid" && price === "0") {
                        setPrice("");
                      }
                      setAccessOpen(false);
                    }}
                    className={`flex w-full flex-col items-start gap-0.5 px-3.5 py-2.5 text-left transition-colors ${
                      access === o.value ? "bg-zinc-800/70" : "hover:bg-zinc-800/40"
                    }`}
                  >
                    <span className="text-sm font-semibold text-white">{o.label}</span>
                    <span className="text-[11px] text-zinc-400">{o.hint}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {access === "paid" && (
            <div className="mt-3">
              <label className="pb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                Enter Price (₹)
              </label>
              <Input
                type="number"
                inputMode="numeric"
                min={MIN_PAID_VIDEO_PRICE}
                max={MAX_PAID_VIDEO_PRICE}
                step={1}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="e.g. 49, 99, 199"
                className="h-11 rounded-xl border-zinc-800 bg-zinc-900/60 placeholder:text-zinc-500"
              />
              <p className="mt-2 text-[11px] leading-relaxed text-zinc-400">
                Viewers must pay this amount via UPI to unlock and watch your video.
              </p>
              {Number(price) > 0 && Number.isFinite(Number(price)) ? (
                <div className="mt-3 text-[11px] leading-relaxed text-zinc-300">
                  {(() => {
                    const split = computeVideoPurchaseSplit(Number(price));
                    return (
                      <p>
                        Total Price:{" "}
                        <span className="font-semibold text-zinc-200">{inr(split.totalAmount)}</span>{" "}
                        | Platform Fee:{" "}
                        <span className="font-semibold text-zinc-200">
                          {inr(split.platformFee)}
                        </span>{" "}
                        (15%) | Estimated Creator Net:{" "}
                        <span className="font-semibold text-emerald-300">
                          {inrWhole(split.estimatedCreatorNet)}
                        </span>{" "}
                        (after standard gateway &amp; tax processing)
                      </p>
                    );
                  })()}
                </div>
              ) : null}
            </div>
          )}
        </Field>

        {/* PAID PROMOTION DISCLOSURE */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">Includes Paid Promotion</p>
              <p className="text-[11px] text-zinc-400">Required for IT &amp; Brand Disclosure Compliance</p>
            </div>
            <Switch checked={paidPromotion} onCheckedChange={setPaidPromotion} />
          </div>
        </div>

        {/* SCHEDULE */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Clock size={16} className="text-pink-400" />
              <div>
                <p className="text-sm font-semibold">Schedule Post</p>
                <p className="text-[11px] text-zinc-400">Release this video at a future time</p>
              </div>
            </div>
            <Switch checked={scheduled} onCheckedChange={setScheduled} />
          </div>
          {scheduled && (
            <div className="mt-3 grid grid-cols-2 gap-3">
              <Input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="h-11 rounded-xl border-zinc-800 bg-zinc-900/60"
              />
              <Input
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="h-11 rounded-xl border-zinc-800 bg-zinc-900/60"
              />
            </div>
          )}
        </div>

        <Button
          className="h-12 w-full rounded-full bg-gradient-to-r from-pink-500 to-purple-600 text-base font-bold"
          disabled={!canPublish}
          onClick={submit}
        >
          {busy && <Loader2 size={18} className="mr-2 animate-spin" />}
          {scheduled ? "Schedule" : "Publish"}
        </Button>
      </div>
    </main>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="pb-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-400">{label}</p>
      {children}
    </div>
  );
}
