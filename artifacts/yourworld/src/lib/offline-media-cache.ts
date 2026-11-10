import { createStore, del, entries, get, set } from "idb-keyval";

const STORE =
  typeof window === "undefined" ? null : createStore("yw-offline-media", "pages");
const PAGE_PREFIX = "page:";
const MAX_PAGE_ENTRIES = 36;
const PAGE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function offlineMediaPageKey(
  ownerId: string,
  kind: string,
  targetUserId: string | null,
  page: number,
) {
  return `${PAGE_PREFIX}${encodeURIComponent(ownerId)}:${encodeURIComponent(kind)}:${encodeURIComponent(targetUserId ?? "all")}:${page}`;
}

export async function readOfflineMediaPage<T>(key: string): Promise<T | null> {
  if (!STORE || !key.startsWith(PAGE_PREFIX)) return null;
  try {
    const entry = await get<{ savedAt: number; value: T }>(key, STORE);
    if (!entry || !Number.isFinite(entry.savedAt) || Date.now() - entry.savedAt > PAGE_TTL_MS) {
      if (entry) await del(key, STORE);
      return null;
    }
    return entry.value;
  } catch {
    return null;
  }
}

export async function writeOfflineMediaPage<T>(key: string, value: T) {
  if (!STORE || !key.startsWith(PAGE_PREFIX)) return;
  try {
    await set(key, { savedAt: Date.now(), value }, STORE);
    const cachedEntries = await entries(STORE);
    const pages = cachedEntries
      .filter(([entryKey]) => typeof entryKey === "string" && entryKey.startsWith(PAGE_PREFIX))
      .map(([entryKey, entry]) => ({
        key: entryKey as string,
        savedAt:
          entry && typeof entry === "object" && "savedAt" in entry
            ? Number((entry as { savedAt: unknown }).savedAt)
            : 0,
      }))
      .sort((left, right) => right.savedAt - left.savedAt);
    await Promise.all(pages.slice(MAX_PAGE_ENTRIES).map(({ key: staleKey }) => del(staleKey, STORE)));
  } catch {
    // Offline snapshots are an enhancement; quota or IndexedDB failures must
    // never block the live feed.
  }
}

export function isPublicFreeMediaRow(row: Record<string, unknown>) {
  const text = (value: unknown) => typeof value === "string" ? value.trim().toLowerCase() : "";
  const audienceValues = [row.audience, row.privacy, row.visibility]
    .map(text)
    .filter(Boolean);
  const access = text(row.video_access ?? row.access);
  const status = text(row.status);
  const reviewStatus = text(row.review_status);
  const price = Number(row.price ?? 0);

  return row.is_private !== true &&
    row.is_followers_only !== true &&
    row.close_friends_only !== true &&
    row.archived !== true &&
    row.is_archived !== true &&
    row.is_deleted !== true &&
    !row.deleted_at &&
    (!status || status === "published") &&
    (!reviewStatus || reviewStatus === "approved") &&
    (!access || ["public", "free", "everyone", "open"].includes(access)) &&
    Number.isFinite(price) &&
    price <= 0 &&
    audienceValues.every((value) =>
      ["public", "everyone", "all", "open"].includes(value),
    );
}

export function isStablePublicStreamManifest(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(value);
    const trustedHost =
      url.hostname === "videodelivery.net" ||
      url.hostname.endsWith(".cloudflarestream.com");
    return url.protocol === "https:" &&
      trustedHost &&
      /^\/[a-zA-Z0-9_-]{8,128}\/manifest\/video\.m3u8$/.test(url.pathname) &&
      url.search.length === 0;
  } catch {
    return false;
  }
}
