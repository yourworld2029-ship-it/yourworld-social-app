type ImageCacheEntry = {
  blob: Blob;
  bytes: number;
};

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

const deviceMemory =
  typeof navigator !== "undefined" && "deviceMemory" in navigator
    ? Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory)
    : 2;

// Treat reported 4 GB devices conservatively; decoded pixels are not retained.
export const screenImageBlobCache = new ScreenImageBlobLru(
  (Number.isFinite(deviceMemory) && deviceMemory > 4 ? 24 : 8) * 1024 * 1024,
);
