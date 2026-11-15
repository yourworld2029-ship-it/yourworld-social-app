import { Capacitor, registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";
import {
  canUseSmallNativeReelFallback,
  markLongVideoStorageFallback,
  markVideoBlobAsOptimized,
  markVideoBlobAsUploadReady,
} from "@/lib/video-compression";
import { getCompactVideoInputSizeError } from "@/lib/video-upload-limits";
import {
  VERIFICATION_VIDEO_MAX_BYTES,
  VERIFICATION_VIDEO_SIZE_ERROR,
} from "@/lib/verification-upload-rules";

type VideoOptimizerPlugin = {
  pickAndOptimize(options?: { longVideo?: boolean; profile?: CompressionProfile }): Promise<{
    cancelled: boolean;
    path?: string;
    fileName?: string;
    size?: number;
    contentType?: string;
    compressed?: boolean;
    compressionFallback?: boolean;
    optimizationSkippedForStorage?: boolean;
    directUploadRequired?: boolean;
  }>;
  beginVideoTransfer(options: {
    transferId: string;
    size: number;
    contentType: string;
    profile: CompressionProfile;
  }): Promise<void>;
  appendVideoTransferChunk(options: {
    transferId: string;
    chunk: string;
  }): Promise<void>;
  optimizeVideoTransfer(options: {
    transferId: string;
    profile: CompressionProfile;
  }): Promise<{
    cancelled: boolean;
    path?: string;
    fileName?: string;
    size?: number;
    contentType?: string;
    compressed?: boolean;
  }>;
  cleanupVideoTransfer(options: { transferId: string }): Promise<void>;
  cancel(): Promise<void>;
  deleteOutput(options: { path: string }): Promise<void>;
  addListener(
    eventName: "optimizationProgress",
    listener: (event: { progress: number }) => void,
  ): Promise<PluginListenerHandle>;
};

export type CompressionProfile = "reel" | "moment" | "chat" | "verification";

const VideoOptimizer = registerPlugin<VideoOptimizerPlugin>("VideoOptimizer");

export function supportsNativeVideoOptimization() {
  return typeof window !== "undefined" && Capacitor.getPlatform() === "android";
}

export async function pickAndOptimizeNativeVideo(
  onProgress: (percent: number) => void,
  options?: {
    longVideo?: boolean;
    profile?: CompressionProfile;
    onStorageFallback?: (directPickerRequired: boolean) => void;
  },
): Promise<File | null> {
  let progressListener: PluginListenerHandle | null = null;
  let outputPath: string | null = null;
  try {
    progressListener = await VideoOptimizer.addListener(
      "optimizationProgress",
      ({ progress }) => onProgress(Math.max(0, Math.min(100, progress))),
    );
    const result = await VideoOptimizer.pickAndOptimize({
      longVideo: options?.longVideo,
      profile: options?.profile,
    });
    if (result.optimizationSkippedForStorage) {
      options?.onStorageFallback?.(result.directUploadRequired === true);
    }
    if (result.cancelled) return null;
    if (!result.path || !result.fileName) {
      throw new Error("The optimized video could not be opened.");
    }
    outputPath = result.path;
    const response = await fetch(Capacitor.convertFileSrc(outputPath));
    if (!response.ok) throw new Error("Could not read the optimized video from this device.");
    const blob = await response.blob();
    if (!blob.size || (result.size && blob.size !== result.size)) {
      throw new Error("The optimized video could not be read completely.");
    }
    const file = new File([blob], result.fileName, {
      type: result.contentType || "video/mp4",
      lastModified: Date.now(),
    });
    if (options?.longVideo && result.compressionFallback) {
      markLongVideoStorageFallback(file);
      return file;
    }
    if (result.compressionFallback && options?.profile === "reel") {
      if (!canUseSmallNativeReelFallback(file.size)) {
        throw new Error("The Reel could not be optimized. Please choose another video.");
      }
      // The native optimizer only reports this fallback for small sources.
      // Do not send that same file through the browser encoder a second time:
      // Android WebView may not support MP4 recording or can reject its size
      // target even though the source is already safe to upload.
      markVideoBlobAsUploadReady(file);
      return file;
    }
    if (result.compressed) markVideoBlobAsOptimized(file);
    else markVideoBlobAsUploadReady(file);
    return file;
  } finally {
    await progressListener?.remove().catch(() => undefined);
    if (outputPath) {
      await VideoOptimizer.deleteOutput({ path: outputPath }).catch((error) => {
        console.warn("Could not clean up the temporary optimized video", error);
      });
    }
  }
}

function encodeChunkBase64(bytes: Uint8Array) {
  let binary = "";
  const sliceSize = 32_768;
  for (let offset = 0; offset < bytes.length; offset += sliceSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + sliceSize));
  }
  return btoa(binary);
}

async function readOptimizerOutput(
  result: {
    cancelled: boolean;
    path?: string;
    fileName?: string;
    size?: number;
    contentType?: string;
    compressed?: boolean;
  },
) {
  if (result.cancelled) return null;
  if (!result.path || !result.fileName) {
    throw new Error("The optimized video could not be opened.");
  }
  const response = await fetch(Capacitor.convertFileSrc(result.path));
  if (!response.ok) throw new Error("Could not read the optimized video from this device.");
  const blob = await response.blob();
  if (!blob.size || (result.size && blob.size !== result.size)) {
    throw new Error("The optimized video could not be read completely.");
  }
  const file = new File([blob], result.fileName, {
    type: result.contentType || "video/mp4",
    lastModified: Date.now(),
  });
  if (result.compressed) markVideoBlobAsOptimized(file);
  else markVideoBlobAsUploadReady(file);
  return file;
}

/** Sends a selected WebView Blob to the native decoder in bounded chunks. */
export async function compressNativeVideoBlob(
  source: Blob,
  profile: CompressionProfile,
  onProgress: (percent: number) => void = () => undefined,
): Promise<File> {
  if (!supportsNativeVideoOptimization()) {
    throw new Error("Native video compression is only available on Android.");
  }
  if (!source.type.startsWith("video/") || source.size <= 0) {
    throw new Error("The selected file is not a video.");
  }
  const inputSizeError =
    profile === "reel"
      ? null
      : profile === "verification"
        ? source.size > VERIFICATION_VIDEO_MAX_BYTES
          ? VERIFICATION_VIDEO_SIZE_ERROR
          : null
        : getCompactVideoInputSizeError(profile, source.size);
  if (inputSizeError) throw new Error(inputSizeError);
  const transferId = `media-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  // Chat transfers use the native bridge's full 1 MiB chunk allowance to
  // reduce sequential bridge round-trips. Other media profiles stay unchanged.
  const chunkBytes = profile === "chat" ? 1_048_576 : 768 * 1024;
  let progressListener: PluginListenerHandle | null = null;
  let outputPath: string | null = null;
  try {
    progressListener = await VideoOptimizer.addListener(
      "optimizationProgress",
      ({ progress }) => onProgress(20 + Math.round(Math.max(0, Math.min(100, progress)) * 0.8)),
    );
    await VideoOptimizer.beginVideoTransfer({
      transferId,
      size: source.size,
      contentType: source.type || "video/mp4",
      profile,
    });
    for (let offset = 0; offset < source.size; offset += chunkBytes) {
      const bytes = new Uint8Array(
        await source.slice(offset, Math.min(source.size, offset + chunkBytes)).arrayBuffer(),
      );
      await VideoOptimizer.appendVideoTransferChunk({
        transferId,
        chunk: encodeChunkBase64(bytes),
      });
      onProgress(Math.min(19, Math.round(((offset + bytes.length) / source.size) * 19)));
    }
    const result = await VideoOptimizer.optimizeVideoTransfer({ transferId, profile });
    outputPath = result.path ?? null;
    const file = await readOptimizerOutput(result);
    if (!file) throw new Error("Video optimization was cancelled.");
    return file;
  } finally {
    await progressListener?.remove().catch(() => undefined);
    if (outputPath) {
      await VideoOptimizer.deleteOutput({ path: outputPath }).catch((error) => {
        console.warn("Could not clean up the temporary optimized video", error);
      });
    }
    await VideoOptimizer.cleanupVideoTransfer({ transferId }).catch(() => undefined);
  }
}

export async function cancelNativeVideoOptimization() {
  if (!supportsNativeVideoOptimization()) return;
  await VideoOptimizer.cancel().catch(() => undefined);
}