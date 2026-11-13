/** Client-side image compression for photo uploads. */

import {
  getPhotoCompressionOptions,
  getPhotoInputSizeError,
  getPhotoOutputDimensions,
  type PhotoCompressionOptions,
  type PhotoUploadProfile,
} from "@/lib/image-upload-limits";

type Options = {
  maxDim?: number;
  quality?: number;
  qualitySteps?: number[];
  maxBytes?: number;
};

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("Could not read this image."));
    reader.readAsDataURL(blob);
  });

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Resizes to the selected maximum edge and targets the configured byte budget.
 * WebP is preferred; JPEG is used when WebP encoding is unavailable.
 */
export async function compressImageBlob(
  source: Blob,
  options: Options = {},
): Promise<Blob> {
  const {
    maxDim = 1080,
    quality = 0.8,
    qualitySteps = [quality, 0.75, 0.7, 0.65],
    maxBytes = 500_000,
  } = options;
  if (!source.type.startsWith("image/") || source.type === "image/gif") return source;

  const sourceUrl = URL.createObjectURL(source);
  try {
    const image = new Image();
    image.src = sourceUrl;
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("This image could not be compressed."));
    });

    const dimensions = getPhotoOutputDimensions(
      image.naturalWidth,
      image.naturalHeight,
      maxDim,
    );
    const canvas = document.createElement("canvas");
    canvas.width = dimensions.width;
    canvas.height = dimensions.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This image could not be optimized.");
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    let best: Blob | null = null;
    for (const type of ["image/webp", "image/jpeg"]) {
      for (const nextQuality of qualitySteps) {
        const result = await canvasToBlob(canvas, type, nextQuality);
        if (!result || result.type !== type) break;
        if (!best || result.size < best.size) best = result;
        if (result.size <= maxBytes) break;
      }
      if (best?.size && best.size <= maxBytes) break;
    }
    if (!best) throw new Error("This image could not be optimized.");
    return dimensions.resized || source.size > maxBytes || best.size < source.size
      ? best
      : source;
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

export async function compressImageFile(
  file: File,
  options: Options = {},
): Promise<string> {
  return readAsDataUrl(await compressImageBlob(file, options));
}

export async function compressImageDataUrl(
  dataUrl: string,
  options: Options = {},
): Promise<string> {
  if (!dataUrl.startsWith("data:image/")) return dataUrl;
  const response = await fetch(dataUrl);
  if (!response.ok) return dataUrl;
  const compressed = await compressImageBlob(await response.blob(), options);
  return readAsDataUrl(compressed);
}

export async function preparePhotoBlobForUpload(
  source: Blob,
  profile: PhotoUploadProfile,
  optimize: (
    source: Blob,
    options: PhotoCompressionOptions,
  ) => Promise<Blob> = compressImageBlob,
): Promise<Blob> {
  const sizeError = getPhotoInputSizeError(profile, source.size);
  if (sizeError) throw new Error(sizeError);
  return optimize(source, getPhotoCompressionOptions(profile));
}

export async function compressPhotoFileForUpload(
  file: File,
  profile: PhotoUploadProfile,
): Promise<string> {
  return readAsDataUrl(await preparePhotoBlobForUpload(file, profile));
}

export async function compressPhotoDataUrlForUpload(
  dataUrl: string,
  profile: PhotoUploadProfile,
): Promise<string> {
  if (!dataUrl.startsWith("data:image/")) return dataUrl;
  const response = await fetch(dataUrl);
  if (!response.ok) throw new Error("This photo could not be prepared for upload.");
  return readAsDataUrl(
    await preparePhotoBlobForUpload(await response.blob(), profile),
  );
}

export async function uploadOptimizedPhoto<T>(
  source: Blob,
  profile: PhotoUploadProfile,
  upload: (optimized: Blob) => Promise<T>,
  optimize: (
    source: Blob,
    options: PhotoCompressionOptions,
  ) => Promise<Blob> = compressImageBlob,
): Promise<T> {
  const optimized = await preparePhotoBlobForUpload(source, profile, optimize);
  return upload(optimized);
}
