import { compressImageBlob } from "@/lib/image-compress";
import {
  compressNativeVideoBlob,
  supportsNativeVideoOptimization,
} from "@/lib/native-video-optimization";
import {
  compressVideoBlobToBudget,
  readVideoMetadata,
} from "@/lib/video-compression";
import type { ProgressFn } from "@/lib/storage-upload";
import {
  VERIFICATION_DOCUMENT_MAX_BYTES,
  VERIFICATION_IMAGE_MAX_DIMENSION,
  VERIFICATION_IMAGE_TARGET_MAX_BYTES,
  VERIFICATION_VIDEO_MAX_BYTES,
  VERIFICATION_VIDEO_OUTPUT_MAX_BYTES,
  VERIFICATION_VIDEO_OUTPUT_SIZE_ERROR,
  verificationVideoBitrateTargets,
} from "@/lib/verification-upload-rules";

const VERIFICATION_AUDIO_BITRATE = 128_000;
const VERIFICATION_MAX_SHORT_SIDE = 1080;

function fileNameWithMimeExtension(fileName: string, mimeType: string) {
  const extensionByMimeType: Record<string, string> = {
    "image/webp": "webp",
    "image/jpeg": "jpg",
    "image/png": "png",
    "application/pdf": "pdf",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "video/mp4": "mp4",
  };
  const extension = extensionByMimeType[mimeType] ?? "bin";
  const baseName = fileName.replace(/\.[^.]+$/, "").trim() || "verification-evidence";
  return `${baseName}.${extension}`;
}

function fileWithBlob(fileName: string, blob: Blob, fallbackType: string) {
  const type = blob.type || fallbackType;
  return new File([blob], fileNameWithMimeExtension(fileName, type), {
    type,
    lastModified: Date.now(),
  });
}

export async function optimizeVerificationDocumentImage(
  source: File,
  normalizedMimeType: string,
) {
  if (source.size <= 0 || source.size > VERIFICATION_DOCUMENT_MAX_BYTES) {
    throw new Error("Verification documents must be 20 MB or smaller.");
  }
  if (!normalizedMimeType.startsWith("image/")) return source;

  const typedSource =
    source.type === normalizedMimeType
      ? source
      : new File([source], source.name, { type: normalizedMimeType });
  const optimized = await compressImageBlob(typedSource, {
    maxDim: VERIFICATION_IMAGE_MAX_DIMENSION,
    quality: 0.92,
    qualitySteps: [0.92, 0.9, 0.88, 0.86, 0.84, 0.82, 0.8, 0.78, 0.76, 0.74, 0.72, 0.7],
    maxBytes: VERIFICATION_IMAGE_TARGET_MAX_BYTES,
  });
  return fileWithBlob(source.name, optimized, normalizedMimeType);
}

export async function optimizeVerificationIntroductionVideo(
  source: File,
  onProgress?: ProgressFn,
) {
  if (source.size <= 0 || source.size > VERIFICATION_VIDEO_MAX_BYTES) {
    throw new Error("Maximum video upload limit is 200 MB.");
  }

  if (supportsNativeVideoOptimization()) {
    return compressNativeVideoBlob(source, "verification", (percent) =>
      onProgress?.(percent, `Optimizing introduction video ${percent}%`),
    );
  }

  const sourceUrl = URL.createObjectURL(source);
  let metadata;
  try {
    metadata = await readVideoMetadata(sourceUrl);
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
  if (!metadata) throw new Error("Video details could not be read for compression.");

  const shortSide = Math.min(metadata.width, metadata.height);
  const bitrateTargets = verificationVideoBitrateTargets(shortSide);
  const averageSourceBitrate = (source.size * 8) / metadata.duration;
  const alreadyWithinProfile =
    source.size <= VERIFICATION_VIDEO_OUTPUT_MAX_BYTES &&
    shortSide <= VERIFICATION_MAX_SHORT_SIDE &&
    averageSourceBitrate <= bitrateTargets.maxVideoBitrate + VERIFICATION_AUDIO_BITRATE;
  if (alreadyWithinProfile) return source;

  const compressed = await compressVideoBlobToBudget(
    source,
    {
      targetTier: "1080p",
      maxBytes: VERIFICATION_VIDEO_OUTPUT_MAX_BYTES,
      maxVideoBitrate: bitrateTargets.maxVideoBitrate,
      minVideoBitrate: bitrateTargets.minVideoBitrate,
      audioBitrate: VERIFICATION_AUDIO_BITRATE,
      force: true,
      mustReencode: true,
      requireMaxBytes: true,
      ensureFastStart: true,
    },
    (percent, message) =>
      onProgress?.(percent, message ?? `Optimizing introduction video ${percent}%`),
  );
  if (compressed.size <= 0 || compressed.size > VERIFICATION_VIDEO_OUTPUT_MAX_BYTES) {
    throw new Error(VERIFICATION_VIDEO_OUTPUT_SIZE_ERROR);
  }
  return fileWithBlob(source.name, compressed, "video/mp4");
}
