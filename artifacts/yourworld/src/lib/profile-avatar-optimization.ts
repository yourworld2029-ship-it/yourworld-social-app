const MAX_PROFILE_AVATAR_DIMENSION = 512;

/**
 * Store newly uploaded avatars at a mobile-friendly resolution. This avoids
 * requiring a billable remote image-transformation service for thumbnails.
 */
export async function optimizeProfileAvatarUpload(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || typeof createImageBitmap !== "function") return file;
  let bitmap: ImageBitmap | null = null;
  let canvas: HTMLCanvasElement | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const scale = Math.min(
      1,
      MAX_PROFILE_AVATAR_DIMENSION / Math.max(bitmap.width, bitmap.height),
    );
    if (scale >= 1) return file;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, width, height);
    const optimized = await new Promise<Blob | null>((resolve) =>
      canvas?.toBlob(resolve, "image/webp", 0.84),
    );
    if (!optimized || optimized.type !== "image/webp") return file;
    return new File(
      [optimized],
      `${file.name.replace(/\.[^.]+$/, "") || "avatar"}.webp`,
      { type: "image/webp", lastModified: file.lastModified },
    );
  } catch {
    // Unsupported formats keep their original upload behavior.
    return file;
  } finally {
    bitmap?.close();
    if (canvas) canvas.width = canvas.height = 0;
  }
}
