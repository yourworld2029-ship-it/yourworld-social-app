export const VERIFICATION_DOCUMENT_MAX_BYTES = 20_000_000;
export const VERIFICATION_VIDEO_MAX_BYTES = 200_000_000;
export const VERIFICATION_VIDEO_OUTPUT_MAX_BYTES = 25_000_000;
export const VERIFICATION_IMAGE_MAX_DIMENSION = 1920;
export const VERIFICATION_IMAGE_TARGET_MAX_BYTES = 800_000;
export const VERIFICATION_DOCUMENT_ACCEPT =
  ".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf";

const DOCUMENT_MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
};

export const VERIFICATION_DOCUMENT_SIZE_ERROR =
  "File size exceeds 20 MB. Please choose a smaller file.";
export const VERIFICATION_VIDEO_SIZE_ERROR =
  "Maximum video upload limit is 200 MB.";
export const VERIFICATION_VIDEO_OUTPUT_SIZE_ERROR =
  "Optimized introduction video must be 25 MB or smaller.";

export function verificationDocumentMimeType(file: File): string | null {
  const mimeType = file.type.trim().toLowerCase();
  if (Object.values(DOCUMENT_MIME_BY_EXTENSION).includes(mimeType)) return mimeType;
  if (mimeType && mimeType !== "application/octet-stream") return null;
  const extension = file.name.split(".").pop()?.trim().toLowerCase() ?? "";
  return DOCUMENT_MIME_BY_EXTENSION[extension] ?? null;
}

export function validateVerificationDocumentFile(file: File): string {
  if (file.size > VERIFICATION_DOCUMENT_MAX_BYTES) {
    throw new Error(VERIFICATION_DOCUMENT_SIZE_ERROR);
  }
  if (file.size <= 0 || !verificationDocumentMimeType(file)) {
    throw new Error("Choose a JPG, JPEG, PNG, WebP, or PDF document.");
  }
  return verificationDocumentMimeType(file)!;
}

export function validateVerificationVideoSize(file: File) {
  if (file.size > VERIFICATION_VIDEO_MAX_BYTES) {
    throw new Error(VERIFICATION_VIDEO_SIZE_ERROR);
  }
}

export function verificationVideoBitrateTargets(shortSide: number) {
  if (shortSide <= 240) return { maxVideoBitrate: 350_000, minVideoBitrate: 150_000 };
  if (shortSide <= 360) return { maxVideoBitrate: 600_000, minVideoBitrate: 250_000 };
  if (shortSide <= 480) return { maxVideoBitrate: 950_000, minVideoBitrate: 400_000 };
  if (shortSide <= 720) return { maxVideoBitrate: 1_800_000, minVideoBitrate: 800_000 };
  return { maxVideoBitrate: 3_600_000, minVideoBitrate: 1_200_000 };
}
