const VIDEO_MIME_BY_EXTENSION: Record<string, string> = {
  "3g2": "video/3gpp2",
  "3gp": "video/3gpp",
  m4v: "video/x-m4v",
  mkv: "video/x-matroska",
  mov: "video/quicktime",
  mp4: "video/mp4",
  webm: "video/webm",
};

export function normalizeReelVideoFile(file: File): File | null {
  const mimeType = file.type.trim().toLowerCase();
  if (mimeType.startsWith("video/")) return file;

  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const inferredMimeType = VIDEO_MIME_BY_EXTENSION[extension];
  if (!inferredMimeType) return null;

  return new File([file], file.name, {
    type: inferredMimeType,
    lastModified: file.lastModified,
  });
}

export function getReelPreviewFile(
  source: File | null,
  optimized: File | null,
  useOptimizedPreview: boolean,
) {
  if (useOptimizedPreview && optimized) return optimized;
  return source ?? optimized;
}
