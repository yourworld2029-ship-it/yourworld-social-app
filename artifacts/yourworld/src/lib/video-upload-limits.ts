export const MAX_REEL_VIDEO_BYTES = 250 * 1024 * 1024;
export const MAX_REEL_OUTPUT_BYTES = 12_000_000;
const MIN_REEL_OUTPUT_TARGET_BYTES = 4_000_000;
export const MAX_LONG_VIDEO_BYTES = 2_000_000_000;
export const LONG_VIDEO_SIZE_LIMIT_MESSAGE =
  "This video is larger than 2 GB. Please select a video under 2 GB.";
export const MAX_MOMENT_VIDEO_INPUT_BYTES = 200_000_000;
export const MAX_CHAT_VIDEO_INPUT_BYTES = 200_000_000;

export type CompactVideoProfile = "moment" | "chat";

export function getCompactVideoInputSizeError(
  profile: CompactVideoProfile,
  sizeBytes: number,
): string | null {
  const maxBytes =
    profile === "moment"
      ? MAX_MOMENT_VIDEO_INPUT_BYTES
      : MAX_CHAT_VIDEO_INPUT_BYTES;
  if (sizeBytes <= maxBytes) return null;
  return `${profile === "moment" ? "Moment" : "Chat"} videos must be 200 MB or smaller.`;
}

export function getVideoUploadSizeError(
  bucket: string,
  contentType: string,
  sizeBytes: number,
): string | null {
  if (!contentType.toLowerCase().startsWith("video/")) return null;

  if (bucket === "reels" && sizeBytes > MAX_REEL_VIDEO_BYTES) {
    return "Reel video must be under 250 MB";
  }
  if (bucket === "videos" && sizeBytes > MAX_LONG_VIDEO_BYTES) {
    return LONG_VIDEO_SIZE_LIMIT_MESSAGE;
  }
  return null;
}

export function getReelVideoSizeError(sizeBytes: number) {
  return getVideoUploadSizeError("reels", "video/mp4", sizeBytes);
}

export function getReelOutputTargetBytes(inputSizeBytes: number) {
  if (!Number.isFinite(inputSizeBytes) || inputSizeBytes <= 0) {
    throw new Error("The selected Reel size is invalid.");
  }
  return Math.min(
    MAX_REEL_OUTPUT_BYTES,
    Math.min(
      inputSizeBytes,
      Math.max(MIN_REEL_OUTPUT_TARGET_BYTES, Math.floor(inputSizeBytes / 2)),
    ),
  );
}
