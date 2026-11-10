import { supabase } from "@/integrations/supabase/client";
import { cacheDelete, cacheGet, cacheSet } from "@/lib/local-cache";
import {
  resolveOwnerProfileCacheSnapshot,
  type OwnerProfileCacheSnapshot,
} from "@/lib/profile-cache";
import { resolveNormalProfileCategories } from "@/lib/profile-category";
import type { DbPost } from "@/lib/social-data";
import type { MyProfile } from "@/lib/profile-data";

export const ownProfileCacheKey = (userId: string) => `own-profile:${userId}`;

export function readOwnProfileCache(userId: string) {
  return resolveOwnerProfileCacheSnapshot<MyProfile, DbPost>(
    cacheGet<unknown>(ownProfileCacheKey(userId)),
    userId,
  );
}

export function clearOwnProfileCache(userId: string) {
  cacheDelete(ownProfileCacheKey(userId));
}

export function writeOwnProfileCache(
  userId: string,
  snapshot: OwnerProfileCacheSnapshot<MyProfile, DbPost>,
) {
  cacheSet(ownProfileCacheKey(userId), snapshot);
}

export function profileFromRow(
  userId: string,
  row: Record<string, unknown> | null,
  email = "",
): MyProfile {
  const usernameFromEmail = email.split("@")[0] || `user${userId.slice(0, 4)}`;
  const username =
    typeof row?.username === "string" ? row.username : usernameFromEmail;
  const category = typeof row?.category === "string" ? row.category : "";
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  return {
    id: userId,
    username,
    display_name: text(row?.display_name) || username || "YourWorld user",
    bio: text(row?.bio),
    country: text(row?.country),
    country_change_count: Number(row?.country_change_count ?? 0),
    country_locked: row?.country_locked === true,
    category,
    normal_categories: resolveNormalProfileCategories(
      row?.normal_categories,
      category,
    ),
    location: text(row?.location),
    website: text(row?.website),
    avatar_url: text(row?.avatar_url) || null,
    cover_url: text(row?.cover_url) || null,
    is_verified: row?.is_verified === true,
    verification_requested: row?.verification_requested === true,
  };
}

const ownProfileRowRequests = new Map<
  string,
  Promise<{ row: Record<string, unknown> | null; failed: boolean }>
>();

export function requestOwnProfileRow(userId: string) {
  const existing = ownProfileRowRequests.get(userId);
  if (existing) return existing;
  const request = (async () => {
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", userId)
        .maybeSingle();
      return {
        row: (data as Record<string, unknown> | null) ?? null,
        failed: Boolean(error),
      };
    } catch {
      return { row: null, failed: true };
    }
  })().finally(() => {
    ownProfileRowRequests.delete(userId);
  });
  ownProfileRowRequests.set(userId, request);
  return request;
}

const ownProfileWarmups = new Map<string, Promise<void>>();

/** Warm only the signed-in owner's small profile row after the feed settles. */
export function warmOwnProfileSummaryCache(userId: string, email = "") {
  if (!userId || readOwnProfileCache(userId)) return Promise.resolve();
  const existing = ownProfileWarmups.get(userId);
  if (existing) return existing;

  const request = (async () => {
    const { row, failed } = await requestOwnProfileRow(userId);
    if (failed || !row) return;
    const current = readOwnProfileCache(userId);
    if (current) return;
    cacheSet(ownProfileCacheKey(userId), {
      profile: profileFromRow(userId, row, email),
      posts: [],
      postCount: null,
      mediaLoaded: false,
    } satisfies OwnerProfileCacheSnapshot<MyProfile, DbPost>);
  })().finally(() => {
    ownProfileWarmups.delete(userId);
  });
  ownProfileWarmups.set(userId, request);
  return request;
}
