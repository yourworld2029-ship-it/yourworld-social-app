import { createStore, del, entries, get, set } from "idb-keyval";

type ImageCacheEntry = {
  blob: Blob;
  bytes: number;
};

const PERSISTENT_IMAGE_STORE =
  typeof window === "undefined" ? null : createStore("yw-offline-media", "images");
const PERSISTENT_IMAGE_PREFIX = "image:";
const PERSISTENT_IMAGE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PERSISTENT_IMAGE_MAX_ENTRIES = 48;

/** Small RAM-only LRU. Persistent image caching remains governed by HTTP headers. */
export class ScreenImageBlobLru {
  private readonly entries = new Map<string, ImageCacheEntry>();
  private bytes = 0;

  constructor(
    private readonly maxBytes: number,
    private readonly maxEntries = 80,
  ) {}

  get(key: string): Blob | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.blob;
  }

  set(key: string, blob: Blob): void {
    if (!key || blob.size <= 0 || blob.size > this.maxBytes) return;
    this.delete(key);
    this.entries.set(key, { blob, bytes: blob.size });
    this.bytes += blob.size;
    this.evict();
  }

  clear(): void {
    this.entries.clear();
    this.bytes = 0;
  }

  private delete(key: string): void {
    const previous = this.entries.get(key);
    if (!previous) return;
    this.bytes -= previous.bytes;
    this.entries.delete(key);
  }

  private evict(): void {
    while (this.bytes > this.maxBytes || this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value as string | undefined;
      if (oldestKey === undefined) return;
      this.delete(oldestKey);
    }
  }
}

export function canCachePublicScreenImage(source: string): boolean {
  try {
    const url = new URL(source);
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    if (url.username || url.password || /\/token\//i.test(url.pathname)) return false;
    if (
      ["token", "auth", "signature", "expires", "jwt"].some((key) =>
        url.searchParams.has(key),
      )
    ) {
      return false;
    }

    if (/\/storage\/v1\/object\/public\//i.test(url.pathname)) return true;
    const isCloudflareStream =
      url.hostname === "videodelivery.net" ||
      url.hostname.endsWith(".cloudflarestream.com");
    return isCloudflareStream && /\/thumbnails\//i.test(url.pathname);
  } catch {
    return false;
  }
}

export async function readPersistentScreenImage(source: string): Promise<Blob | null> {
  if (!PERSISTENT_IMAGE_STORE || !canCachePublicScreenImage(source)) return null;
  try {
    const entry = await get<{ blob: Blob; savedAt: number }>(
      `${PERSISTENT_IMAGE_PREFIX}${source}`,
      PERSISTENT_IMAGE_STORE,
    );
    if (
      !entry ||
      !(entry.blob instanceof Blob) ||
      !Number.isFinite(entry.savedAt) ||
      Date.now() - entry.savedAt > PERSISTENT_IMAGE_TTL_MS
    ) {
      if (entry) await del(`${PERSISTENT_IMAGE_PREFIX}${source}`, PERSISTENT_IMAGE_STORE);
      return null;
    }
    return entry.blob;
  } catch {
    return null;
  }
}

export async function writePersistentScreenImage(source: string, blob: Blob) {
  if (
    !PERSISTENT_IMAGE_STORE ||
    !canCachePublicScreenImage(source) ||
    blob.size <= 0 ||
    blob.size > 512 * 1024
  ) {
    return;
  }
  try {
    await set(
      `${PERSISTENT_IMAGE_PREFIX}${source}`,
      { blob, savedAt: Date.now() },
      PERSISTENT_IMAGE_STORE,
    );
    const cachedEntries = await entries(PERSISTENT_IMAGE_STORE);
    const images = cachedEntries
      .filter(([key]) => typeof key === "string" && key.startsWith(PERSISTENT_IMAGE_PREFIX))
      .map(([key, entry]) => ({
        key: key as string,
        savedAt:
          entry && typeof entry === "object" && "savedAt" in entry
            ? Number((entry as { savedAt: unknown }).savedAt)
            : 0,
        size:
          entry && typeof entry === "object" && "blob" in entry &&
          (entry as { blob?: unknown }).blob instanceof Blob
            ? ((entry as { blob: Blob }).blob).size
            : 0,
      }))
      .sort((left, right) => right.savedAt - left.savedAt);
    let retainedBytes = 0;
    const remove: string[] = [];
    images.forEach((image, index) => {
      if (index >= PERSISTENT_IMAGE_MAX_ENTRIES || retainedBytes + image.size > 8 * 1024 * 1024) {
        remove.push(image.key);
      } else {
        retainedBytes += image.size;
      }
    });
    await Promise.all(remove.map((key) => del(key, PERSISTENT_IMAGE_STORE)));
  } catch {
    // Keep disk caching best-effort; full-size media downloads remain separate.
  }
}

const deviceMemory =
  typeof navigator !== "undefined" && "deviceMemory" in navigator
    ? Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory)
    : 2;

// Treat reported 4 GB devices conservatively; decoded pixels are not retained.
export const screenImageBlobCache = new ScreenImageBlobLru(
  (Number.isFinite(deviceMemory) && deviceMemory > 4 ? 24 : 8) * 1024 * 1024,
);
