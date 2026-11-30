export const INSTANT_FEED_CACHE_TTL_MS = 30 * 60 * 1000;
const INSTANT_FEED_CACHE_VERSION = 1;
const INSTANT_FEED_CACHE_PREFIX = "yw:instant-public-feed:v1:";
const MAX_SNAPSHOT_CHARACTERS = 700_000;

export type InstantFeedSnapshot<T> = {
  savedAt: number;
  value: T;
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function storageKey(ownerId: string, feedKey: string) {
  return `${INSTANT_FEED_CACHE_PREFIX}${encodeURIComponent(ownerId)}:${encodeURIComponent(feedKey)}`;
}

export function readInstantFeedSnapshot<T>(
  ownerId: string | null | undefined,
  feedKey: string,
  now = Date.now(),
  storage?: StorageLike,
): InstantFeedSnapshot<T> | null {
  if (!ownerId || !feedKey) return null;
  try {
    const source = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!source) return null;
    const key = storageKey(ownerId, feedKey);
    const serialized = source.getItem(key);
    if (!serialized || serialized.length > MAX_SNAPSHOT_CHARACTERS) {
      if (serialized) source.removeItem(key);
      return null;
    }
    const entry = JSON.parse(serialized) as {
      version?: unknown;
      savedAt?: unknown;
      value?: unknown;
    };
    const savedAt = Number(entry.savedAt);
    if (
      entry.version !== INSTANT_FEED_CACHE_VERSION ||
      !Number.isFinite(savedAt) ||
      savedAt > now ||
      now - savedAt > INSTANT_FEED_CACHE_TTL_MS ||
      entry.value == null
    ) {
      source.removeItem(key);
      return null;
    }
    return { savedAt, value: entry.value as T };
  } catch {
    return null;
  }
}

export function writeInstantFeedSnapshot<T>(
  ownerId: string | null | undefined,
  feedKey: string,
  value: T,
  now = Date.now(),
  storage?: StorageLike,
) {
  if (!ownerId || !feedKey || value == null) return false;
  try {
    const source = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!source) return false;
    const serialized = JSON.stringify({
      version: INSTANT_FEED_CACHE_VERSION,
      savedAt: now,
      value,
    });
    if (serialized.length > MAX_SNAPSHOT_CHARACTERS) return false;
    source.setItem(storageKey(ownerId, feedKey), serialized);
    return true;
  } catch {
    // Storage is best-effort; never delay a live feed response for quota errors.
    return false;
  }
}

export function clearInstantFeedSnapshot(
  ownerId: string | null | undefined,
  feedKey: string,
  storage?: StorageLike,
) {
  if (!ownerId || !feedKey) return;
  try {
    const source = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    source?.removeItem(storageKey(ownerId, feedKey));
  } catch {
    // Cache invalidation must not block the live interaction.
  }
}
