import { Capacitor, registerPlugin } from "@capacitor/core";
import type { PluginListenerHandle } from "@capacitor/core";

export type IncomingSharedMedia = {
  id: string;
  uri: string;
  fileName: string;
  mimeType: string;
  size: number;
};

export type IncomingSharedContent = {
  id: string;
  text: string;
  targetThreadId?: string | null;
  media: IncomingSharedMedia[];
  mediaError?: string;
  preparing?: boolean;
};

type ShareIntentPlugin = {
  getPendingShare(): Promise<{ share: IncomingSharedContent | null }>;
  addListener(
    eventName: "shareReceived",
    listener: (event: { share: IncomingSharedContent }) => void,
  ): Promise<PluginListenerHandle>;
  clearPendingShare(options: { shareId: string }): Promise<void>;
  deleteSharedFiles(options: { shareId: string; mediaIds: string[] }): Promise<void>;
  setDirectShareShortcuts(options: {
    shortcuts: Array<{
      threadId: string;
      name: string;
      avatarUrl: string | null;
    }>;
  }): Promise<void>;
};

export const AndroidShareIntent = registerPlugin<ShareIntentPlugin>("ShareIntent");

const sharedFiles = new Map<string, Promise<File>>();

export function isAndroidShareTargetAvailable() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export async function getIncomingSharedFile(
  shareId: string,
  media: IncomingSharedMedia,
): Promise<File> {
  const cacheKey = `${shareId}:${media.id}`;
  const cached = sharedFiles.get(cacheKey);
  if (cached) return cached;

  const filePromise = (async () => {
    const url = Capacitor.convertFileSrc(media.uri);
    const response = await fetch(url);
    if (!response.ok) throw new Error("Could not read the shared file.");
    const blob = await response.blob();
    const type = media.mimeType || blob.type || "application/octet-stream";
    return new File([blob], media.fileName || "shared-file", { type });
  })();
  sharedFiles.set(cacheKey, filePromise);
  try {
    return await filePromise;
  } catch (error) {
    sharedFiles.delete(cacheKey);
    throw error;
  }
}

export async function disposeIncomingSharedContent(share: IncomingSharedContent) {
  for (const media of share.media) {
    sharedFiles.delete(`${share.id}:${media.id}`);
  }
  if (!isAndroidShareTargetAvailable()) return;
  await Promise.allSettled([
    AndroidShareIntent.clearPendingShare({ shareId: share.id }),
    AndroidShareIntent.deleteSharedFiles({
      shareId: share.id,
      mediaIds: share.media.map((media) => media.id),
    }),
  ]);
}
