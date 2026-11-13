export const MAX_MOMENT_PHOTO_INPUT_BYTES = 20_000_000;
export const MAX_CHAT_PHOTO_INPUT_BYTES = 20_000_000;
export const MAX_MOMENT_PHOTO_OUTPUT_BYTES = 600_000;
export const MAX_CHAT_PHOTO_OUTPUT_BYTES = 600_000;

export type PhotoUploadProfile = "moment" | "chat";

export type PhotoCompressionOptions = {
  maxDim: number;
  quality: number;
  qualitySteps: number[];
  maxBytes: number;
};

const PHOTO_COMPRESSION_OPTIONS: Record<
  PhotoUploadProfile,
  PhotoCompressionOptions
> = {
  moment: {
    maxDim: 1440,
    quality: 0.86,
    qualitySteps: [0.86, 0.8, 0.74, 0.68, 0.62, 0.56, 0.5, 0.44],
    maxBytes: MAX_MOMENT_PHOTO_OUTPUT_BYTES,
  },
  chat: {
    maxDim: 1080,
    quality: 0.82,
    qualitySteps: [0.82, 0.76, 0.7, 0.64, 0.58, 0.52, 0.46, 0.4],
    maxBytes: MAX_CHAT_PHOTO_OUTPUT_BYTES,
  },
};

export function getPhotoInputSizeError(
  profile: PhotoUploadProfile,
  sizeBytes: number,
): string | null {
  const maxBytes =
    profile === "moment"
      ? MAX_MOMENT_PHOTO_INPUT_BYTES
      : MAX_CHAT_PHOTO_INPUT_BYTES;
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) {
    return "The selected photo size is invalid.";
  }
  if (sizeBytes <= maxBytes) return null;
  return `${profile === "moment" ? "Moment" : "Chat"} photos must be 20 MB or smaller.`;
}

export function getPhotoCompressionOptions(
  profile: PhotoUploadProfile,
): PhotoCompressionOptions {
  return {
    ...PHOTO_COMPRESSION_OPTIONS[profile],
    qualitySteps: [...PHOTO_COMPRESSION_OPTIONS[profile].qualitySteps],
  };
}

export function getPhotoOutputDimensions(
  sourceWidth: number,
  sourceHeight: number,
  maxDim: number,
) {
  if (
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0 ||
    !Number.isFinite(maxDim) ||
    maxDim <= 0
  ) {
    throw new Error("This image has invalid dimensions.");
  }
  const scale = Math.min(1, maxDim / Math.max(sourceWidth, sourceHeight));
  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
    resized: scale < 1,
  };
}
