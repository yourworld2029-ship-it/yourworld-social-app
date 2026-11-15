import type { ProgressFn } from "@/lib/storage-upload";
import {
  VIDEO_QUALITY_TIERS,
  qualityTierFromDimensions,
  type VideoQualityTier,
} from "@/lib/video-quality";
import {
  LONG_VIDEO_SIZE_LIMIT_MESSAGE,
  MAX_CHAT_VIDEO_INPUT_BYTES,
} from "@/lib/video-upload-limits";

const OPTIMIZING_LABEL = "Preparing optimized video...";
const UPLOAD_MAX_TIER: VideoQualityTier = "1080p";
const LONG_VIDEO_720P_DURATION_SECONDS = 25 * 60;
export const VIDEO_UPLOAD_BITRATE = 2_500_000;
const uploadReadyVideoBlobs = new WeakSet<Blob>();
const optimizedVideoBlobs = new WeakSet<Blob>();
const longVideoStorageFallbackBlobs = new WeakSet<Blob>();
const LARGE_SOURCE_COMPRESSION_REQUIRED_BYTES = 250 * 1_000_000;

export function markVideoBlobAsUploadReady(blob: Blob) {
  uploadReadyVideoBlobs.add(blob);
}

export function markVideoBlobAsOptimized(blob: Blob) {
  markVideoBlobAsUploadReady(blob);
  optimizedVideoBlobs.add(blob);
}

export function isVideoBlobOptimized(blob: Blob) {
  return optimizedVideoBlobs.has(blob);
}

export function isVideoBlobUploadReady(blob: Blob) {
  return uploadReadyVideoBlobs.has(blob);
}

export const CHAT_VIDEO_AUDIO_BITRATE = 96_000;

export function getChatVideoMaxBitrate(shortSide: number) {
  if (shortSide <= 480) return 900_000;
  if (shortSide <= 720) return 1_600_000;
  return 2_500_000;
}

export async function getChatVideoOptimizationProfile(source: Blob) {
  const fallback = { alreadyOptimized: false, maxVideoBitrate: 2_500_000 };
  if (!source.type.startsWith("video/") || source.size <= 0) return fallback;

  const sourceUrl = URL.createObjectURL(source);
  try {
    const metadata = await readVideoMetadata(sourceUrl);
    if (
      !metadata ||
      !Number.isFinite(metadata.duration) ||
      metadata.duration <= 0 ||
      !Number.isFinite(metadata.width) ||
      !Number.isFinite(metadata.height) ||
      metadata.width <= 0 ||
      metadata.height <= 0
    ) {
      return fallback;
    }

    const shortSide = Math.min(metadata.width, metadata.height);
    const maxVideoBitrate = getChatVideoMaxBitrate(shortSide);
    const targetTier = qualityTierForOutput(
      metadata.width,
      metadata.height,
      "1080p",
    );
    const targetSize = targetTier
      ? outputSizeForQuality(metadata, targetTier)
      : null;
    const dimensionsWithinLimit =
      targetSize !== null &&
      targetSize.width === metadata.width &&
      targetSize.height === metadata.height;
    const averageBitrate = (source.size * 8) / metadata.duration;

    return {
      maxVideoBitrate,
      alreadyOptimized:
        source.size <= MAX_CHAT_VIDEO_INPUT_BYTES &&
        dimensionsWithinLimit &&
        averageBitrate <= maxVideoBitrate + CHAT_VIDEO_AUDIO_BITRATE,
    };
  } catch (error) {
    console.warn("[chat-media] could not inspect video before optimization", error);
    return fallback;
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

export function markLongVideoStorageFallback(blob: Blob) {
  markVideoBlobAsUploadReady(blob);
  longVideoStorageFallbackBlobs.add(blob);
}

export function isLongVideoStorageFallback(blob: Blob) {
  return longVideoStorageFallbackBlobs.has(blob);
}

export function isNativeOptimizedVideo(blob: Blob) {
  return isVideoBlobOptimized(blob);
}

const RECORDER_MIME_CANDIDATES = [
  'video/mp4;codecs="avc1.640028"',
  'video/mp4;codecs="avc1.4D401F"',
  'video/mp4;codecs="avc1.42E01E"',
  "video/mp4",
  'video/mp4;codecs="av01.0.08M.08"',
  'video/webm;codecs="vp9,opus"',
  'video/webm;codecs="vp8,opus"',
  'video/webm;codecs="av01.0.08M.08,opus"',
  "video/webm",
];

export type VideoMetadata = {
  width: number;
  height: number;
  duration: number;
};

export function selectSupportedRecorderMimeType(
  isSupported: (mimeType: string) => boolean,
) {
  return RECORDER_MIME_CANDIDATES.find((mimeType) => isSupported(mimeType)) ?? null;
}

function supportedMimeType(mp4Only = false) {
  if (typeof MediaRecorder === "undefined") return null;
  const candidates = mp4Only
    ? RECORDER_MIME_CANDIDATES.filter((candidate) =>
        candidate.toLowerCase().includes("mp4"),
      )
    : RECORDER_MIME_CANDIDATES;
  return selectSupportedRecorderMimeType((mimeType) =>
    candidates.includes(mimeType) && MediaRecorder.isTypeSupported(mimeType),
  );
}

export function readVideoMetadata(blobUrl: string): Promise<VideoMetadata | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    let timeout: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      cleanup();
      resolve(null);
    }, 15_000);
    const cleanup = () => {
      if (timeout) clearTimeout(timeout);
      timeout = null;
      video.removeAttribute("src");
      try {
        video.load();
      } catch {
        // The element is disposable.
      }
    };
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    video.onloadedmetadata = () => {
      const duration = video.duration;
      if (
        !Number.isFinite(duration) ||
        duration <= 0 ||
        !video.videoWidth ||
        !video.videoHeight
      ) {
        cleanup();
        resolve(null);
        return;
      }
      const metadata = { width: video.videoWidth, height: video.videoHeight, duration };
      cleanup();
      resolve(metadata);
    };
    video.onerror = () => {
      cleanup();
      resolve(null);
    };
    video.src = blobUrl;
  });
}

function even(value: number) {
  return Math.max(2, Math.floor(value / 2) * 2);
}

function outputSize(metadata: VideoMetadata, maxShortSide: number) {
  const scale = Math.min(1, maxShortSide / Math.min(metadata.width, metadata.height));
  return {
    width: even(metadata.width * scale),
    height: even(metadata.height * scale),
  };
}

function tierIndex(tier: VideoQualityTier) {
  return VIDEO_QUALITY_TIERS.findIndex((candidate) => candidate.id === tier);
}

export function qualityTierForOutput(
  width: number,
  height: number,
  target: VideoQualityTier,
) {
  const sourceTier = qualityTierFromDimensions(width, height);
  if (!sourceTier) return null;
  return tierIndex(sourceTier) < tierIndex(target) ? sourceTier : target;
}

export function outputSizeForQuality(
  metadata: VideoMetadata,
  tier: VideoQualityTier,
) {
  const definition = VIDEO_QUALITY_TIERS.find((candidate) => candidate.id === tier);
  if (!definition) throw new Error("Unsupported video quality");
  return outputSize(metadata, definition.shortSide);
}

function targetBitrates(
  tier: VideoQualityTier,
  videoBitrateOverride?: number,
  audioBitrateOverride?: number,
) {
  const videoBitsPerSecond =
    videoBitrateOverride ??
    VIDEO_QUALITY_TIERS.find((candidate) => candidate.id === tier)?.bitrate ??
    5_000_000;
  const audioBitsPerSecond = audioBitrateOverride ?? 128_000;
  return {
    videoBitsPerSecond,
    audioBitsPerSecond,
    totalBitsPerSecond: videoBitsPerSecond + audioBitsPerSecond,
  };
}

function encodeVideo(
  sourceUrl: string,
  metadata: VideoMetadata,
  tier: VideoQualityTier,
  mimeType: string,
  bitrateFactor: number,
  size: { width: number; height: number },
  onProgress?: ProgressFn,
  videoBitrateOverride?: number,
  signal?: AbortSignal,
  audioBitrateOverride?: number,
  highQualityScaling = false,
  variableBitrate = false,
) {
  return new Promise<Blob>((resolve, reject) => {
    const video = document.createElement("video");
    video.src = sourceUrl;
    video.preload = "auto";
    // Keep the source element audible so captureStream exposes the original
    // audio instead of producing a silent optimized file.
    video.muted = false;
    video.defaultMuted = false;
    video.volume = 1;
    video.playsInline = true;
    video.crossOrigin = "anonymous";

    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const canvasContext = canvas.getContext("2d", { alpha: false });
    if (canvasContext && highQualityScaling) {
      canvasContext.imageSmoothingEnabled = true;
      canvasContext.imageSmoothingQuality = "high";
    }
    const captureStream = canvas.captureStream?.(30);
    const sourceStream = (video as HTMLVideoElement & {
      captureStream?: () => MediaStream;
    }).captureStream?.();

    if (!canvasContext || !captureStream) {
      captureStream?.getTracks().forEach((track) => track.stop());
      reject(new Error("This browser cannot optimize videos locally."));
      return;
    }

    // Never publish a locally re-encoded video without its source audio.
    // Some browsers expose captured audio tracks only after playback begins,
    // so the track check and attachment happen immediately before recording.
    if (!sourceStream) {
      captureStream.getTracks().forEach((track) => track.stop());
      video.removeAttribute("src");
      video.load();
      reject(new Error("Audio capture is unavailable during optimization."));
      return;
    }

    const target = targetBitrates(tier, videoBitrateOverride, audioBitrateOverride);
    const audioBitsPerSecond = Math.floor(target.audioBitsPerSecond * bitrateFactor);
    const videoBitsPerSecond = Math.floor(target.videoBitsPerSecond * bitrateFactor);
    let tracks: MediaStreamTrack[] = [];
    let recorder: MediaRecorder | null = null;
    const chunks: Blob[] = [];
    let raf = 0;
    let settled = false;
    let lastProgress = -1;
    let abortHandler: (() => void) | null = null;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      if (abortHandler) signal?.removeEventListener("abort", abortHandler);
      cancelAnimationFrame(raf);
      tracks.forEach((track) => track.stop());
      video.pause();
      video.removeAttribute("src");
      try {
        video.load();
      } catch {
        // The element is disposable.
      }
      if (error) reject(error);
      else resolve(new Blob(chunks, { type: recorder?.mimeType || mimeType }));
    };
    abortHandler = () => {
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // The recorder may already be stopping.
        }
      }
      finish(new Error("Video encoding was cancelled."));
    };
    if (signal?.aborted) {
      abortHandler();
      return;
    }
    signal?.addEventListener("abort", abortHandler, { once: true });
    const draw = () => {
      if (settled) return;
      if (video.readyState >= 2) {
        canvasContext.drawImage(video, 0, 0, size.width, size.height);
        const progress = Math.min(
          99,
          Math.max(0, Math.round((video.currentTime / metadata.duration) * 100)),
        );
        if (progress !== lastProgress) {
          lastProgress = progress;
          onProgress?.(progress);
        }
      }
      raf = requestAnimationFrame(draw);
    };

    video.onerror = () => finish(new Error("Video playback failed during optimization."));

    void video.play()
      .then(() => {
        const sourceAudioTracks = sourceStream.getAudioTracks();
        if (sourceAudioTracks.length === 0) {
          finish(new Error("Audio track could not be preserved during optimization."));
          return;
        }
        // MediaRecorder snapshots the stream tracks at construction time.
        // Attach the source audio before constructing the recorder so the
        // optimized result cannot silently become video-only.
        const output = new MediaStream([
          ...captureStream.getVideoTracks(),
          ...sourceAudioTracks,
        ]);
        tracks = output.getTracks();
        try {
          recorder = new MediaRecorder(output, {
            mimeType,
            videoBitsPerSecond: Math.max(48_000, videoBitsPerSecond),
            audioBitsPerSecond,
          ...(variableBitrate ? { bitrateMode: "variable" } : {}),
        } as MediaRecorderOptions & {
          bitrateMode?: "variable" | "constant";
        });
        } catch {
          finish(new Error("This browser cannot encode an optimized video."));
          return;
        }
        recorder.ondataavailable = (event) => {
          if (event.data.size) chunks.push(event.data);
        };
        recorder.onerror = () => finish(new Error("Video optimization failed."));
        recorder.onstop = () => finish();
        video.onended = () => {
          if (recorder?.state !== "inactive") recorder?.stop();
        };
        recorder.start(1000);
        raf = requestAnimationFrame(draw);
      })
      .catch(() => finish(new Error("Video playback was blocked during optimization.")));
  });
}

/**
 * Best-effort adaptive compression. It only re-encodes a source when its
 * measured bitrate is materially above a resolution-appropriate target.
 * Uploads are capped at 1080p; lower-resolution sources are never upscaled.
 *
 * This is never an upload-size gate. If metadata, codecs, or device resources
 * are unavailable, the original Blob is returned for direct Storage upload.
 */
export async function optimizeVideoBlob(
  source: Blob,
  onProgress?: ProgressFn,
  onOutputDimensions?: (dimensions: { width: number; height: number }) => void,
): Promise<Blob> {
  if (!source.type.startsWith("video/")) return source;
  if (isVideoBlobUploadReady(source)) return source;
  if (source.size <= LARGE_SOURCE_COMPRESSION_REQUIRED_BYTES) return source;
  const requiresCompression = source.size > LARGE_SOURCE_COMPRESSION_REQUIRED_BYTES;
  let metadata: VideoMetadata | null = null;
  let sourceUrl: string | null = null;
  try {
    sourceUrl = URL.createObjectURL(source);
    metadata = await readVideoMetadata(sourceUrl);
  } catch (error) {
    if (requiresCompression) {
      throw new Error("This video is too large to upload without local compression.", {
        cause: error,
      });
    }
    console.warn("Video metadata optimization unavailable; uploading the original source.", error);
    return source;
  } finally {
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  }
  if (!metadata) {
    if (requiresCompression) {
      throw new Error("Video details could not be read, so this large video cannot be compressed.");
    }
    return source;
  }
  onOutputDimensions?.({ width: metadata.width, height: metadata.height });

  const sourceBitsPerSecond = (source.size * 8) / metadata.duration;
  const sourceTier = qualityTierFromDimensions(metadata.width, metadata.height);
  if (!sourceTier) {
    if (requiresCompression) {
      throw new Error("This video cannot be compressed to a supported upload quality.");
    }
    return source;
  }
  const targetTier = qualityTierForOutput(metadata.width, metadata.height, UPLOAD_MAX_TIER);
  if (!targetTier) {
    if (requiresCompression) {
      throw new Error("This video cannot be compressed to a supported upload quality.");
    }
    return source;
  }
  const targetSize = outputSizeForQuality(metadata, targetTier);
  const outputMetadata = { ...metadata, ...targetSize };
  const target = targetBitrates(targetTier, VIDEO_UPLOAD_BITRATE);
  const shouldDownscale = targetSize.width < metadata.width || targetSize.height < metadata.height;
  const shouldCompress =
    shouldDownscale ||
    sourceTier !== targetTier ||
    sourceBitsPerSecond > target.totalBitsPerSecond * 1.15;
  if (!shouldCompress) return source;

  const mimeType = supportedMimeType();
  if (!mimeType) {
    if (requiresCompression) {
      throw new Error("This device cannot compress the selected video.");
    }
    return source;
  }

  const encodeUrl = URL.createObjectURL(source);
  try {
    const optimized = await encodeVideo(
      encodeUrl,
      outputMetadata,
      targetTier,
      mimeType,
      1,
      targetSize,
      (percent) => onProgress?.(percent, `${OPTIMIZING_LABEL} ${percent}%`),
      VIDEO_UPLOAD_BITRATE,
    );
    if (optimized.size >= source.size * 0.9) {
      if (requiresCompression) {
        throw new Error("Video compression did not reduce this file enough to upload safely.");
      }
      return source;
    }
    onOutputDimensions?.(targetSize);
    onProgress?.(100, `${OPTIMIZING_LABEL} 100%`);
    return optimized;
  } catch (error) {
    if (requiresCompression) {
      throw error instanceof Error
        ? error
        : new Error("Video compression failed. The original was not uploaded.");
    }
    console.warn("Adaptive video compression unavailable; uploading the original source.", error);
    return source;
  } finally {
    URL.revokeObjectURL(encodeUrl);
  }
}

export type VideoUploadBudget = {
  targetTier: VideoQualityTier;
  maxBytes: number;
  maxVideoBitrate: number;
  audioBitrate?: number;
  minVideoBitrate?: number;
  force?: boolean;
  mustReencode?: boolean;
  requireMaxBytes?: boolean;
  ensureFastStart?: boolean;
  mp4Only?: boolean;
  variableBitrate?: boolean;
  highQualityScaling?: boolean;
  sizeRetryCount?: number;
  smallSourceFallbackMaxBytes?: number;
};

export const SMALL_VIDEO_SOURCE_FALLBACK_BYTES = 40_000_000;

export function canUseSmallNativeReelFallback(sourceBytes: number) {
  return (
    Number.isFinite(sourceBytes) &&
    sourceBytes > 0 &&
    sourceBytes <= SMALL_VIDEO_SOURCE_FALLBACK_BYTES
  );
}
export const MIN_LONG_VIDEO_DURATION_SECONDS = 90;
export const LONG_VIDEO_MIN_DURATION_MESSAGE =
  "Long videos must be at least 90 seconds.";

export function getVideoUploadBudgetBitrate(
  durationSeconds: number,
  budget: VideoUploadBudget,
) {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new Error("The selected video duration is invalid.");
  }
  if (!Number.isFinite(budget.maxBytes) || budget.maxBytes <= 0) {
    throw new Error("The video upload size target is invalid.");
  }
  const audioBitrate = targetBitrates(
    budget.targetTier,
    undefined,
    budget.audioBitrate,
  ).audioBitsPerSecond;
  const totalBudget = Math.floor((budget.maxBytes * 8) / durationSeconds);
  const minVideoBitrate = budget.minVideoBitrate ?? 300_000;
  const videoBitrate = Math.min(
    budget.maxVideoBitrate,
    totalBudget - audioBitrate,
  );
  if (videoBitrate < minVideoBitrate) {
    throw new Error("This video is too long to fit the selected upload size target.");
  }
  return videoBitrate;
}

export function getVideoSizeRetryBitrate(
  currentVideoBitrate: number,
  targetBytes: number,
  actualBytes: number,
  minimumVideoBitrate: number,
) {
  if (
    !Number.isFinite(currentVideoBitrate) ||
    !Number.isFinite(targetBytes) ||
    !Number.isFinite(actualBytes) ||
    !Number.isFinite(minimumVideoBitrate) ||
    currentVideoBitrate <= 0 ||
    targetBytes <= 0 ||
    actualBytes <= 0 ||
    minimumVideoBitrate <= 0
  ) {
    return currentVideoBitrate;
  }
  const nextVideoBitrate = Math.max(
    minimumVideoBitrate,
    Math.floor(
      currentVideoBitrate * Math.min(0.92, (targetBytes / actualBytes) * 0.9),
    ),
  );
  return nextVideoBitrate < currentVideoBitrate
    ? nextVideoBitrate
    : currentVideoBitrate;
}

/**
 * Re-encodes an attachment to a resolution and byte budget before upload.
 * If a browser cannot preserve the source audio, the original is retained
 * rather than silently sending a video with its audio removed.
 */
export async function compressVideoBlobToBudget(
  source: Blob,
  budget: VideoUploadBudget,
  onProgress?: ProgressFn,
): Promise<Blob> {
  if (!source.type.startsWith("video/") || source.size === 0) {
    throw new Error("The selected file is not a video.");
  }

  let sourceUrl: string | null = null;
  const mayUseSmallSourceFallback =
    budget.smallSourceFallbackMaxBytes !== undefined &&
    source.size <= budget.smallSourceFallbackMaxBytes &&
    (!budget.mp4Only || source.type.toLowerCase().includes("mp4"));
  let bestSmallEncoded: Blob | null = null;
  const sourceNeedsFastStart =
    budget.ensureFastStart && source.type.toLowerCase().includes("mp4");
  let sourceHasFastStart: boolean | null = null;
  try {
    sourceUrl = URL.createObjectURL(source);
    const metadata = await readVideoMetadata(sourceUrl);
    if (!metadata) throw new Error("Video details could not be read for compression.");

    const targetTier = qualityTierForOutput(
      metadata.width,
      metadata.height,
      budget.targetTier,
    );
    if (!targetTier) throw new Error("The video resolution is unsupported.");

    const outputSize = outputSizeForQuality(metadata, targetTier);
    const videoBitrate = getVideoUploadBudgetBitrate(metadata.duration, budget);
    const sourceBitsPerSecond = (source.size * 8) / metadata.duration;
    const target = targetBitrates(targetTier, undefined, budget.audioBitrate);
    const sourceIsMp4 = source.type.toLowerCase().includes("mp4");
    const sourceMeetsBudget =
      source.size <= budget.maxBytes &&
      outputSize.width === metadata.width &&
      outputSize.height === metadata.height &&
      sourceBitsPerSecond <= videoBitrate + target.audioBitsPerSecond &&
      (!budget.mp4Only || sourceIsMp4);
    if (sourceNeedsFastStart) {
      sourceHasFastStart = await hasFastStartMp4Layout(source);
    }
    if (
      sourceMeetsBudget &&
      !budget.force &&
      (!sourceNeedsFastStart || sourceHasFastStart)
    ) {
      return source;
    }

    const mimeType = supportedMimeType(budget.mp4Only);
    if (!mimeType) throw new Error("This device cannot encode the selected video.");
    const sizeRetryCount = Math.max(0, Math.min(2, budget.sizeRetryCount ?? 0));
    const minVideoBitrate = budget.minVideoBitrate ?? 300_000;
    let currentVideoBitrate = videoBitrate;
    let encoded: Blob | null = null;
    for (let attempt = 0; attempt <= sizeRetryCount; attempt += 1) {
      encoded = await encodeVideo(
        sourceUrl,
        metadata,
        targetTier,
        mimeType,
        1,
        outputSize,
        (percent, detail) => onProgress?.(
          Math.round(((attempt + percent / 100) / (sizeRetryCount + 1)) * 100),
          detail,
        ),
        currentVideoBitrate,
        undefined,
        budget.audioBitrate,
        budget.highQualityScaling === true,
        budget.variableBitrate === true,
      );
      const encodedIsMp4 = encoded.type.toLowerCase().includes("mp4");
      const encodedNeedsFastStart = budget.ensureFastStart && encodedIsMp4;
      const encodedHasFastStart =
        !encodedNeedsFastStart || (await hasFastStartMp4Layout(encoded));
      if (
        encoded.size > 0 &&
        encoded.size <= budget.maxBytes &&
        encoded.size < source.size &&
        (!budget.mp4Only || encodedIsMp4) &&
        encodedHasFastStart
      ) {
        onProgress?.(100, "Optimized video ready");
        return encoded;
      }
      if (
        mayUseSmallSourceFallback &&
        encoded.size > 0 &&
        encoded.size < source.size &&
        encoded.size <= budget.smallSourceFallbackMaxBytes! &&
        (!budget.mp4Only || encodedIsMp4) &&
        encodedHasFastStart &&
        (!bestSmallEncoded || encoded.size < bestSmallEncoded.size)
      ) {
        bestSmallEncoded = encoded;
      }

      const missedSizeTarget =
        encoded.size >= budget.maxBytes || encoded.size >= source.size;
      if (
        !missedSizeTarget ||
        attempt >= sizeRetryCount ||
        currentVideoBitrate <= minVideoBitrate
      ) {
        break;
      }
      const nextVideoBitrate = getVideoSizeRetryBitrate(
        currentVideoBitrate,
        budget.maxBytes,
        encoded.size,
        minVideoBitrate,
      );
      if (nextVideoBitrate >= currentVideoBitrate) break;
      currentVideoBitrate = nextVideoBitrate;
    }
    if (bestSmallEncoded) {
      onProgress?.(100, "Optimized video ready");
      return bestSmallEncoded;
    }
    if (budget.mustReencode && !mayUseSmallSourceFallback) {
      throw new Error("Could not produce a smaller optimized Reel video.");
    }
    if (
      source.size <= budget.maxBytes &&
      (!budget.mp4Only || sourceIsMp4) &&
      (!sourceNeedsFastStart || sourceHasFastStart)
    ) {
      return source;
    }
    if (mayUseSmallSourceFallback) {
      onProgress?.(100, "Keeping this small source video");
      return source;
    }
    throw new Error("Compression could not meet the selected video size target.");
  } catch (error) {
    if (bestSmallEncoded) {
      onProgress?.(100, "Optimized video ready");
      return bestSmallEncoded;
    }
    if (mayUseSmallSourceFallback) {
      console.warn("Keeping a small source video after local optimization failed.", error);
      onProgress?.(100, "Keeping this small source video");
      return source;
    }
    if (
      budget.mustReencode ||
      (budget.mp4Only && !source.type.toLowerCase().includes("mp4")) ||
      (budget.requireMaxBytes && source.size > budget.maxBytes)
    ) {
      throw new Error("Compression could not meet the selected video size target.", {
        cause: error,
      });
    }
    if (
      sourceNeedsFastStart &&
      sourceHasFastStart !== true &&
      (await hasFastStartMp4Layout(source).catch(() => false)) !== true
    ) {
      throw new Error("Could not prepare this video as a fast-start MP4.", {
        cause: error,
      });
    }
    console.warn("Video attachment compression failed; retaining its original audio-safe source.", error);
    // Audio preservation is more important than publishing a silent derivative.
    return source;
  } finally {
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  }
}

const REEL_AUDIO_BITRATE = 96_000;
const REEL_1080P_H264_MAX_BITRATE = 2_600_000;
const REEL_1080P_MIN_BITRATE = 2_200_000;
const REEL_720P_MAX_BITRATE = 1_400_000;
const REEL_720P_MIN_BITRATE = 1_100_000;
const REEL_OUTPUT_HEADROOM = 1.2;
const REEL_CONTAINER_RESERVE_BYTES = 1_000_000;

export function getReelOutputBudgetBytes(durationSeconds: number, shortSide: number) {
  if (
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0 ||
    !Number.isFinite(shortSide) ||
    shortSide <= 0
  ) {
    throw new Error("The selected Reel details are invalid.");
  }
  const videoBitrate =
    shortSide > 720 ? REEL_1080P_H264_MAX_BITRATE : REEL_720P_MAX_BITRATE;
  return Math.ceil(
    (durationSeconds * (videoBitrate + REEL_AUDIO_BITRATE) * REEL_OUTPUT_HEADROOM) /
      8 +
      REEL_CONTAINER_RESERVE_BYTES,
  );
}

export async function compressReelVideoBlob(
  source: Blob,
  onProgress?: ProgressFn,
) {
  if (!source.type.startsWith("video/") || source.size === 0) {
    throw new Error("The selected file is not a video.");
  }
  const sourceUrl = URL.createObjectURL(source);
  let metadata: VideoMetadata | null;
  try {
    metadata = await readVideoMetadata(sourceUrl);
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
  if (!metadata) {
    throw new Error("Video details could not be read for Reel compression.");
  }
  const outputTier = qualityTierForOutput(
    metadata.width,
    metadata.height,
    "1080p",
  );
  if (!outputTier) throw new Error("The video resolution is unsupported.");
  const outputSize = outputSizeForQuality(metadata, outputTier);
  const outputShortSide = Math.min(outputSize.width, outputSize.height);
  const is1080p = outputShortSide > 720;
  return compressVideoBlobToBudget(
    source,
    {
      targetTier: "1080p",
      maxBytes: getReelOutputBudgetBytes(metadata.duration, outputShortSide),
      maxVideoBitrate: is1080p
        ? REEL_1080P_H264_MAX_BITRATE
        : REEL_720P_MAX_BITRATE,
      audioBitrate: REEL_AUDIO_BITRATE,
      minVideoBitrate: is1080p
        ? REEL_1080P_MIN_BITRATE
        : REEL_720P_MIN_BITRATE,
      sizeRetryCount: 2,
      smallSourceFallbackMaxBytes: SMALL_VIDEO_SOURCE_FALLBACK_BYTES,
      mustReencode: true,
      requireMaxBytes: true,
      ensureFastStart: true,
      mp4Only: true,
      variableBitrate: true,
      highQualityScaling: true,
    },
    onProgress,
  );
}

export async function transcodeVideoBlobToQuality(
  source: Blob,
  requestedTier: VideoQualityTier,
  onProgress?: ProgressFn,
): Promise<{ blob: Blob; quality: VideoQualityTier }> {
  if (!source.type.startsWith("video/")) {
    throw new Error("The selected file is not a video.");
  }
  const sourceUrl = URL.createObjectURL(source);
  let metadata: VideoMetadata | null;
  try {
    metadata = await readVideoMetadata(sourceUrl);
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
  if (!metadata) throw new Error("Video dimensions could not be read for quality conversion.");

  const actualTier = qualityTierForOutput(
    metadata.width,
    metadata.height,
    requestedTier,
  );
  if (!actualTier) throw new Error("Video dimensions could not be read for quality conversion.");
  const target = VIDEO_QUALITY_TIERS.find((candidate) => candidate.id === actualTier);
  if (!target) throw new Error("Unsupported video quality");
  const size = outputSizeForQuality(metadata, actualTier);
  const targetBits = targetBitrates(actualTier);
  const sourceBitsPerSecond = (source.size * 8) / metadata.duration;
  const needsResize = size.width < metadata.width || size.height < metadata.height;
  if (!needsResize && sourceBitsPerSecond <= targetBits.totalBitsPerSecond * 1.15) {
    onProgress?.(100, `Using source video (${actualTier})`);
    return { blob: source, quality: actualTier };
  }

  const mimeType = supportedMimeType();
  if (!mimeType) {
    throw new Error("This device cannot encode a video at the selected quality.");
  }

  const encodeUrl = URL.createObjectURL(source);
  try {
    const blob = await encodeVideo(
      encodeUrl,
      { ...metadata, ...size },
      actualTier,
      mimeType,
      1,
      size,
      (percent) => onProgress?.(percent, `Preparing ${actualTier} video · ${percent}%`),
    );
    if (!blob.size) throw new Error("Video quality conversion produced an empty file.");
    onProgress?.(100, `Prepared ${actualTier} video`);
    return { blob, quality: actualTier };
  } finally {
    URL.revokeObjectURL(encodeUrl);
  }
}

export async function optimizeVideoSource(
  sourceUrl: string,
  onProgress?: ProgressFn,
): Promise<Blob> {
  const response = await fetch(sourceUrl);
  if (!response.ok) throw new Error("The selected video is no longer available.");
  return optimizeVideoBlob(await response.blob(), onProgress);
}

export const MAX_LONG_VIDEO_INPUT_BYTES = 2_000_000_000;
export const MAX_LONG_VIDEO_STORAGE_BYTES = MAX_LONG_VIDEO_INPUT_BYTES;
export const MAX_LONG_VIDEO_REQUIRED_COMPRESSION_BYTES =
  LARGE_SOURCE_COMPRESSION_REQUIRED_BYTES;
export const MAX_LONG_VIDEO_LOCAL_COMPRESSION_BYTES = MAX_LONG_VIDEO_INPUT_BYTES;
export const MAX_LONG_VIDEO_LOCAL_COMPRESSION_DURATION_SECONDS = 5 * 60;
export const LONG_VIDEO_AUDIO_BITRATE = 96_000;
export const MAX_LONG_VIDEO_COMPRESSION_TARGET_BYTES = MAX_LONG_VIDEO_INPUT_BYTES;
export const LONG_VIDEO_QUALITY_TARGET_BITRATE = 2_400_000;
export const LONG_VIDEO_HEVC_TARGET_BITRATE = 1_800_000;
export const LONG_VIDEO_MAX_OUTPUT_BITRATE = LONG_VIDEO_QUALITY_TARGET_BITRATE;
export const LONG_VIDEO_LOW_RES_METADATA_RESERVE_BYTES = 1_000_000;
export const LONG_VIDEO_720P_MIN_OUTPUT_BITRATE = 1_200_000;
export const LONG_VIDEO_1080P_MIN_OUTPUT_BITRATE = 1_800_000;
export const LONG_VIDEO_720P_TARGET_BITRATE = 1_200_000;
export const LONG_VIDEO_480P_MIN_OUTPUT_BITRATE = 500_000;
export const LONG_VIDEO_480P_TARGET_BITRATE = 650_000;
export const LONG_VIDEO_360P_MIN_OUTPUT_BITRATE = 300_000;
export const LONG_VIDEO_360P_TARGET_BITRATE = 450_000;
export const LONG_VIDEO_240P_MIN_OUTPUT_BITRATE = 150_000;
export const LONG_VIDEO_240P_TARGET_BITRATE = 300_000;
const LONG_VIDEO_METADATA_RESERVE_BYTES = 8_000_000;
const LONG_VIDEO_ENCODER_OVERHEAD_FACTOR = 1.15;
const LONG_VIDEO_LOW_RES_METADATA_RESERVE_PER_FRAME_BYTES = 48;
const LONG_VIDEO_REFERENCE_FRAME_RATE = 60;
const LONG_VIDEO_MP4_RECORDER_MIME_CANDIDATES = [
  'video/mp4;codecs="hvc1.1.6.L93.B0"',
  'video/mp4;codecs="hev1.1.6.L93.B0"',
  'video/mp4;codecs="avc1.640028"',
  'video/mp4;codecs="avc1.4D401F"',
  'video/mp4;codecs="avc1.42E01E"',
  "video/mp4",
];

function longVideoMetadataReserveBytes(sourceShortSide: number, durationSeconds: number) {
  if (sourceShortSide > 720) return LONG_VIDEO_METADATA_RESERVE_BYTES;
  const estimatedMetadataBytes =
    durationSeconds *
    LONG_VIDEO_REFERENCE_FRAME_RATE *
    LONG_VIDEO_LOW_RES_METADATA_RESERVE_PER_FRAME_BYTES;
  return Math.min(
    LONG_VIDEO_METADATA_RESERVE_BYTES,
    Math.max(LONG_VIDEO_LOW_RES_METADATA_RESERVE_BYTES, Math.ceil(estimatedMetadataBytes)),
  );
}

export type LongVideoCompressionTier = "aggressive" | "balanced" | "light";

export type LongVideoCompressionPlan = {
  tier: LongVideoCompressionTier;
  qualityTier: VideoQualityTier;
  targetOutputBytes: number;
  videoBitrate: number;
  reuseSource: boolean;
};

export type LongVideoCompressionResult = {
  blob: Blob;
  width: number | null;
  height: number | null;
  tier: LongVideoCompressionTier | null;
  compressed: boolean;
};

export function shouldAttemptLongVideoLocalCompression(
  sourceBytes: number,
  durationSeconds: number,
  force = false,
) {
  const validInput =
    Number.isFinite(sourceBytes) &&
    sourceBytes > 0 &&
    Number.isFinite(durationSeconds) &&
    durationSeconds > 0;
  if (!validInput) return false;
  return force || sourceBytes > 0;
}

export function getLongVideoCompressionPlan(
  sourceBytes: number,
  durationSeconds: number,
  width = 1920,
  height = 1080,
): LongVideoCompressionPlan {
  if (!Number.isFinite(sourceBytes) || sourceBytes <= 0) {
    throw new Error("The selected video file is empty or invalid.");
  }
  if (sourceBytes > MAX_LONG_VIDEO_INPUT_BYTES) {
    throw new Error(LONG_VIDEO_SIZE_LIMIT_MESSAGE);
  }
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new Error("The selected video could not be prepared.");
  }
  if (durationSeconds < MIN_LONG_VIDEO_DURATION_SECONDS) {
    throw new Error(LONG_VIDEO_MIN_DURATION_MESSAGE);
  }
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    throw new Error("The selected video dimensions are invalid.");
  }

  const tier: LongVideoCompressionTier =
    sourceBytes >= LARGE_SOURCE_COMPRESSION_REQUIRED_BYTES ? "balanced" : "light";
  const sourceShortSide = Math.min(width, height);
  const qualityCeiling =
    durationSeconds > LONG_VIDEO_720P_DURATION_SECONDS ? "720p" : "1080p";
  const qualityTier = qualityTierForOutput(width, height, qualityCeiling) ??
    (sourceShortSide < 360 ? "360p" : null);
  if (!qualityTier) throw new Error("The selected video resolution is unsupported.");

  const targetVideoBitrate =
    sourceShortSide <= 240
      ? LONG_VIDEO_240P_TARGET_BITRATE
      : sourceShortSide <= 360
        ? LONG_VIDEO_360P_TARGET_BITRATE
        : sourceShortSide <= 480
          ? LONG_VIDEO_480P_TARGET_BITRATE
          : qualityTier === "720p"
            ? LONG_VIDEO_720P_TARGET_BITRATE
            : LONG_VIDEO_QUALITY_TARGET_BITRATE;
  const sourceAverageBitrate = (sourceBytes * 8) / durationSeconds;
  const metadataReserveBytes = longVideoMetadataReserveBytes(
    sourceShortSide,
    durationSeconds,
  );
  const sourceVideoBitrate = Math.max(
    1,
    Math.floor(
      ((sourceBytes - metadataReserveBytes) * 8) /
        durationSeconds /
        LONG_VIDEO_ENCODER_OVERHEAD_FACTOR -
        LONG_VIDEO_AUDIO_BITRATE,
    ),
  );
  const videoBitrate = Math.min(targetVideoBitrate, sourceVideoBitrate);
  const estimatedOutputBytes =
    Math.ceil(
      ((videoBitrate + LONG_VIDEO_AUDIO_BITRATE) *
        durationSeconds *
        LONG_VIDEO_ENCODER_OVERHEAD_FACTOR) /
        8,
    ) + metadataReserveBytes;
  const reuseSource =
    sourceShortSide <= VIDEO_QUALITY_TIERS.find((candidate) => candidate.id === qualityTier)!.shortSide &&
    sourceAverageBitrate <= targetVideoBitrate + LONG_VIDEO_AUDIO_BITRATE;
  const targetOutputBytes = reuseSource ? sourceBytes : estimatedOutputBytes;
  return {
    tier,
    qualityTier,
    targetOutputBytes: reuseSource ? sourceBytes : targetOutputBytes,
    videoBitrate,
    reuseSource,
  };
}

export function selectSupportedFastStartMp4MimeType(
  isSupported: (mimeType: string) => boolean,
) {
  return LONG_VIDEO_MP4_RECORDER_MIME_CANDIDATES.find(isSupported) ?? null;
}

export async function hasFastStartMp4Layout(blob: Blob) {
  if (!blob.type.toLowerCase().includes("mp4") || blob.size < 16) return false;

  let offset = 0;
  let sawMovieMetadata = false;
  let sawFileType = false;
  let boxesScanned = 0;
  while (offset + 8 <= blob.size && boxesScanned < 10_000) {
    const header = await blob.slice(offset, Math.min(blob.size, offset + 16)).arrayBuffer();
    if (header.byteLength < 8) return false;

    const view = new DataView(header);
    const size32 = view.getUint32(0);
    const type = String.fromCharCode(
      view.getUint8(4),
      view.getUint8(5),
      view.getUint8(6),
      view.getUint8(7),
    );
    if (offset === 0) {
      if (type !== "ftyp") return false;
      sawFileType = true;
    }
    if (type === "mdat") return sawFileType && sawMovieMetadata;
    if (type === "moov") sawMovieMetadata = true;
    if (size32 === 0) return false;

    let boxSize = size32;
    let headerSize = 8;
    if (size32 === 1) {
      if (header.byteLength < 16) return false;
      const extendedSize = view.getBigUint64(8);
      if (extendedSize > BigInt(Number.MAX_SAFE_INTEGER)) return false;
      boxSize = Number(extendedSize);
      headerSize = 16;
    }
    if (boxSize < headerSize || offset + boxSize > blob.size) return false;
    offset += boxSize;
    boxesScanned += 1;
  }
  return false;
}

function selectLongVideoRecorderMimeType() {
  if (typeof MediaRecorder === "undefined") return null;
  return selectSupportedFastStartMp4MimeType((mimeType) =>
    MediaRecorder.isTypeSupported(mimeType),
  );
}

function longVideoMinimumBitrateForTier(tier: VideoQualityTier) {
  if (tier === "1080p") return LONG_VIDEO_HEVC_TARGET_BITRATE;
  if (tier === "720p") return LONG_VIDEO_720P_MIN_OUTPUT_BITRATE;
  if (tier === "480p") return LONG_VIDEO_480P_MIN_OUTPUT_BITRATE;
  if (tier === "360p") return LONG_VIDEO_360P_MIN_OUTPUT_BITRATE;
  return LONG_VIDEO_240P_MIN_OUTPUT_BITRATE;
}

export async function compressLongVideoByTier(
  source: Blob,
  options: { signal?: AbortSignal; onProgress?: ProgressFn; force?: boolean } = {},
): Promise<LongVideoCompressionResult> {
  if (source.size > MAX_LONG_VIDEO_INPUT_BYTES) {
    throw new Error(LONG_VIDEO_SIZE_LIMIT_MESSAGE);
  }

  if (isVideoBlobUploadReady(source)) {
    if (source.size > MAX_LONG_VIDEO_INPUT_BYTES) {
      throw new Error(LONG_VIDEO_SIZE_LIMIT_MESSAGE);
    }
    return {
      blob: source,
      width: null,
      height: null,
      tier: null,
      compressed: isVideoBlobOptimized(source),
    };
  }

  let sourceUrl: string | null = null;
  let metadata: VideoMetadata | null = null;
  let plan: LongVideoCompressionPlan | null = null;
  try {
    if (!source.type.startsWith("video/") || source.size === 0) {
      throw new Error("The selected long video is invalid.");
    }
    if (typeof document === "undefined" || typeof MediaRecorder === "undefined") {
      throw new Error("This device cannot optimize the selected long video.");
    }
    sourceUrl = URL.createObjectURL(source);
    metadata = await readVideoMetadata(sourceUrl);
    if (options.signal?.aborted) {
      throw new DOMException("Video compression was cancelled.", "AbortError");
    }
    if (!metadata) throw new Error("Video details could not be read for compression.");

    plan = getLongVideoCompressionPlan(
      source.size,
      metadata.duration,
      metadata.width,
      metadata.height,
    );
    if (plan.reuseSource) {
      markVideoBlobAsUploadReady(source);
      return {
        blob: source,
        width: metadata.width,
        height: metadata.height,
        tier: plan.tier,
        compressed: false,
      };
    }

    const mimeType = selectLongVideoRecorderMimeType();
    if (!mimeType) throw new Error("This device cannot encode the selected long video.");

    const outputSize = outputSizeForQuality(metadata, plan.qualityTier);
    const codecBitrateCeiling = /(?:hvc1|hev1|hevc)/i.test(mimeType)
      ? LONG_VIDEO_HEVC_TARGET_BITRATE
      : LONG_VIDEO_QUALITY_TARGET_BITRATE;
    const selectedVideoBitrate = Math.max(
      1,
      Math.min(plan.videoBitrate, codecBitrateCeiling),
    );
    const minimumBitrate = longVideoMinimumBitrateForTier(plan.qualityTier);
    let currentVideoBitrate = selectedVideoBitrate;
    let encoded: Blob | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      encoded = await encodeVideo(
        sourceUrl,
        metadata,
        plan.qualityTier,
        mimeType,
        1,
        outputSize,
        (percent, detail) => options.onProgress?.(
          Math.round(((attempt + percent / 100) / 2) * 100),
          detail,
        ),
        currentVideoBitrate,
        options.signal,
        LONG_VIDEO_AUDIO_BITRATE,
        true,
      );
      if (options.signal?.aborted) {
        throw new DOMException("Video compression was cancelled.", "AbortError");
      }
      if (
        encoded.size > 0 &&
        encoded.size < source.size &&
        await hasFastStartMp4Layout(encoded)
      ) {
        break;
      }
      if (
        attempt > 0 ||
        encoded.size < source.size ||
        currentVideoBitrate <= minimumBitrate
      ) {
        break;
      }
      const nextVideoBitrate = getVideoSizeRetryBitrate(
        currentVideoBitrate,
        source.size,
        encoded.size,
        minimumBitrate,
      );
      if (nextVideoBitrate >= currentVideoBitrate) break;
      currentVideoBitrate = nextVideoBitrate;
    }
    const isUsableCompressedFile =
      encoded !== null &&
      encoded.size > 0 &&
      encoded.size < source.size &&
      await hasFastStartMp4Layout(encoded);
    if (!isUsableCompressedFile || encoded === null) {
      throw new Error("Could not produce an optimized video within the HD size target.");
    }

    markVideoBlobAsOptimized(encoded);
    options.onProgress?.(100, "Optimized video ready");
    return {
      blob: encoded,
      width: outputSize.width,
      height: outputSize.height,
      tier: plan.tier,
      compressed: true,
    };
  } catch (error) {
    if (options.signal?.aborted) {
      throw new DOMException("Video compression was cancelled.", "AbortError");
    }
    console.warn("Long-video compression failed; the original was not uploaded.", error);
    throw error instanceof Error
      ? error
      : new Error("Long-video compression failed. The original was not uploaded.");
  } finally {
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  }
}