import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { canPersistChatSnapshot, chatConversationHintKey, immediateChatPeerId, prefetchChatEntry } from "@/lib/chat-entry-loading";
import { useInfiniteQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { mediaApiUrl } from "@/lib/media-api-url";
import { subscribeToMediaInteractionChanges } from "@/lib/media-interaction-realtime";
import {
  announcePostDeletedFromRealtime,
  isPostDeleted,
  removeDeletedPostFromQueryCaches,
  subscribeToPostDeleted,
} from "@/lib/post-deletion";
import {
  announcePublishedPost,
  getOptimisticPosts,
  OPTIMISTIC_POST_EVENT,
  PUBLISHED_POST_EVENT,
  prependUniqueFeedItem,
  readOptimisticPostEvent,
  readPublishedPostEvent,
  removeOptimisticPost,
  type OptimisticPostDetail,
} from "@/lib/published-feed";
import {
  cacheDelete,
  cacheGet,
  cacheSet,
  getThreadClearedAt,
  markThreadCleared,
} from "@/lib/local-cache";
import { useThreadCachePolicy } from "@/lib/chat-cache-security";
import {
  loadCachedThread,
  loadCachedThreadSync,
  PAGE_SIZE,
  saveCachedThread,
  clearCachedThread,
} from "@/lib/chat-db";
import {
  IMMUTABLE_MEDIA_CACHE_CONTROL,
  STORAGE_BUCKETS,
  uploadWithProgress,
  type ProgressFn,
} from "@/lib/storage-upload";
import { optimizeVideoBlob } from "@/lib/video-compression";
import { generateVideoThumbnail } from "@/lib/video-frames";
import { uploadVideoThumbnail } from "@/lib/video-thumbnails";
import { flagChatMessage } from "@/lib/chat-compliance";
import {
  createChatClientMessageId,
  enqueueChatSendRetry,
  isRetryableChatSendError,
  withChatSendTimeout,
} from "@/lib/chat-send-queue";
import type { User } from "@/lib/yw-data";
import { missingColumn, normalizePostRow, postKind, writeCompat } from "@/lib/supabase-compat";
import { registerUniqueView } from "@/lib/unique-views";
import { getUserPreferences } from "@/lib/user-preferences";
import {
  VIDEO_FEED_SUPPRESSION_EVENT,
  type VideoFeedSuppressionDetail,
} from "@/lib/video-context-actions";
import {
  MAX_REEL_DURATION_MESSAGE,
  MAX_REEL_DURATION_SECONDS,
  MIN_REEL_DURATION_MESSAGE,
  MIN_REEL_DURATION_SECONDS,
} from "@/lib/reel-editor";
import { getReelVideoSizeError } from "@/lib/video-upload-limits";
import { isReelRow } from "@/lib/long-video-utils";
import { isVisibleModerationStatus } from "@/lib/moderation-policy";
import {
  isPublicFreeMediaRow,
  isStablePublicStreamManifest,
  offlineMediaPageKey,
  readOfflineMediaPage,
  writeOfflineMediaPage,
} from "@/lib/offline-media-cache";
import {
  clearInstantFeedSnapshot,
  readInstantFeedSnapshot,
  writeInstantFeedSnapshot,
} from "@/lib/instant-feed-cache";
import { parseSocialFeedRpcPage } from "@/lib/social-feed-rpc";
import { canCachePublicScreenImage } from "@/lib/screen-image-cache";
import { cloudflareStreamPosterUrl } from "@/lib/cloudflare-stream-media";
import { reviewUploadedPublicVideoPost } from "@/lib/moderation.functions";
import { sourceQualityTierFromDimensions } from "@/lib/video-quality";
import {
  AFTER_VIEW_DELAY_MS,
  afterViewExpiresAt,
  expiresAtForAutoDelete,
  isAutoDeleteExpired,
  normalizeChatAutoDeleteSetting,
  normalizeAutoDeleteSetting,
  vanishDelaySeconds,
  vanishDelaySecondsFromMetadata,
  type AutoDeleteSetting,
} from "@/lib/auto-delete";
import {
  clearSocialConversationWithMedia,
  deleteViewedSocialMessagesOnExit,
  purgeViewedSocialMedia,
} from "@/lib/chat-media.functions";

const liveSocialTable = (
  client: typeof supabase,
  table: "likes" | "comments",
) =>
  (client as unknown as {
    from: (name: "likes" | "comments") => ReturnType<typeof supabase.from>;
  }).from(table);

const liveCommentLikesTable = (client: typeof supabase) =>
  (client as unknown as {
    from: (name: "comment_likes") => ReturnType<typeof supabase.from>;
  }).from("comment_likes");

function canPollReelsOnCurrentNetwork() {
  if (typeof navigator === "undefined") return true;
  if (!navigator.onLine) return false;
  const connection = (navigator as Navigator & {
    connection?: { downlink?: number; effectiveType?: string; saveData?: boolean };
  }).connection;
  const type = connection?.effectiveType?.toLowerCase();
  return !connection?.saveData &&
    !["slow-2g", "2g", "3g"].includes(type ?? "") &&
    !(typeof connection?.downlink === "number" && connection.downlink > 0 && connection.downlink < 1);
}

async function requestChatMessagePush(messageId: string) {
  const { data, error } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token;
  if (error || !accessToken) return;

  const response = await fetch(mediaApiUrl("/api/messages/push"), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ messageId }),
    keepalive: true,
  });
  if (!response.ok) {
    console.debug("[chat-notifications] message push delivery pending");
  }
}

export type DbProfile = {
  id: string;
  username: string | null;
  display_name: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  profile_pic?: string | null;
  profile_image?: string | null;
};

export type DbPost = {
  id: string;
  user_id: string;
  kind: string;
  title?: string | null;
  media_url: string;
  video_url?: string | null;
  media_type: string;
  thumbnail_url?: string | null;
  cover_image?: string | null;
  duration_seconds?: number | null;
  cloudflare_stream_uid?: string | null;
  cloudflare_stream_id?: string | null;
  original_width?: number | null;
  original_height?: number | null;
  source_quality_tier?: string | null;
  caption: string;
  hashtags: string[];
  location: string | null;
  audio: string | null;
  allow_download: boolean;
  created_at: string;
  views?: number | null;
  views_count?: number | null;
  likes_count?: number | null;
  comments_count?: number | null;
  shares_count?: number | null;
  reposts_count?: number | null;
  hide_like_count?: boolean | null;
  hide_share_count?: boolean | null;
  comments_off?: boolean | null;
  pinned?: boolean | null;
  archived?: boolean | null;
  review_status?: string | null;
  review_note?: string | null;
  mentions?: string[] | null;
  tagged_user_ids?: string[] | null;
  category?: string | null;
  sports_tag?: string | null;
  series_title?: string | null;
  episode_number?: string | null;
  audience?: string | null;
};

export type SocialPost = DbPost & {
  author: User;
  authorAvatarUrl?: string | null;
  likeCount: number;
  commentCount: number;
  shareCount: number;
  repostCount: number;
  likedByMe: boolean;
};

let socialFeedRpcUnavailableUntil = 0;

async function loadSocialFeedRpcPage(
  client: typeof supabase,
  kind: "post" | "reel" | "video" | "creator-media",
  userId: string | undefined,
  page: number,
  pageSize: number,
  currentUserId: string | null,
): Promise<SocialPage | null> {
  if (Date.now() < socialFeedRpcUnavailableUntil) return null;
  const rpcClient = client as unknown as {
    rpc: (
      name: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;
  };
  const { data, error } = await rpcClient.rpc("get_social_feed_page", {
    p_kind: kind,
    p_user_id: userId ?? null,
    p_page: page,
    p_page_size: pageSize,
    p_apply_personal_filters: true,
  });
  if (error) {
    const missingFunction =
      error.code === "PGRST202" ||
      error.code === "42883" ||
      /get_social_feed_page.*(not found|does not exist|schema cache)/i.test(error.message ?? "");
    if (missingFunction) {
      socialFeedRpcUnavailableUntil = Date.now() + 5 * 60 * 1000;
      return null;
    }
    throw new Error(error.message || "The combined social feed request failed.");
  }

  const parsed = parseSocialFeedRpcPage(data);
  if (!parsed) throw new Error("The combined social feed returned an invalid response.");
  const posts: SocialPost[] = parsed.posts.flatMap((row) => {
    const rawPost = row.post as unknown as DbPost;
    const id = typeof rawPost.id === "string" ? rawPost.id : "";
    const authorId = typeof rawPost.user_id === "string" ? rawPost.user_id : "";
    if (!id || !authorId || isPostDeleted(id)) return [];
    if (!isVisibleModerationStatus((rawPost as DbPost & { review_status?: unknown }).review_status)) {
      return [];
    }
    if (kind === "reel" && !isReelRow(rawPost as unknown as Record<string, unknown>)) return [];
    const normalized = normalizePostRow(rawPost) as DbPost;
    const profile = row.profile as DbProfile | null;
    return [{
      ...normalized,
      views: Number(rawPost.views ?? rawPost.views_count ?? 0),
      author: toUser(profile ?? undefined, authorId),
      authorAvatarUrl: profileAvatarUrl(profile ?? undefined),
      likeCount: row.likeCount,
      commentCount: row.commentCount,
      shareCount: Number(rawPost.shares_count ?? 0),
      repostCount: Number(rawPost.reposts_count ?? 0),
      likedByMe: row.likedByMe,
    }];
  });
  return {
    posts,
    currentUserId: parsed.currentUserId ?? currentUserId,
    hasMore: parsed.hasMore,
  };
}

function optimisticSocialPost(post: OptimisticPostDetail): SocialPost {
  return {
    id: post.id,
    user_id: post.userId,
    kind: post.kind,
    title: post.title,
    media_url: post.mediaUrl,
    video_url: null,
    media_type: "video",
    thumbnail_url: post.thumbnailUrl,
    duration_seconds: post.durationSeconds,
    original_width: post.originalWidth,
    original_height: post.originalHeight,
    source_quality_tier: sourceQualityTierFromDimensions(
      post.originalWidth,
      post.originalHeight,
    ),
    caption: post.caption,
    hashtags: post.hashtags,
    location: null,
    audio: null,
    allow_download: post.allowDownload,
    created_at: post.createdAt,
    views: 0,
    views_count: 0,
    hide_like_count: false,
    hide_share_count: false,
    comments_off: false,
    pinned: false,
    archived: false,
    audience: "everyone",
    author: toUser(
      { id: post.userId, username: post.username, display_name: post.displayName },
      post.userId,
    ),
    authorAvatarUrl: post.avatarUrl,
    likeCount: 0,
    commentCount: 0,
    shareCount: 0,
    repostCount: 0,
    likedByMe: false,
  };
}

const hueFromId = (id: string) => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return h;
};

export const toUser = (p: DbProfile | undefined, id: string): User => ({
  id,
  username: p?.username ?? `user${id.slice(0, 4)}`,
  name: p?.display_name ?? p?.username ?? "YourWorld user",
  hue: hueFromId(id),
});

function profileAvatarUrl(profile?: DbProfile) {
  return [profile?.avatar_url, profile?.profile_pic, profile?.profile_image]
    .find((value) => typeof value === "string" && value.trim())?.trim() ?? null;
}

export function timeAgo(iso: string) {
  const timestamp = new Date(iso).getTime();
  if (!Number.isFinite(timestamp)) return "Just now";
  const s = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export const SOCIAL_PAGE_SIZE = 12;

type SocialPage = {
  posts: SocialPost[];
  currentUserId: string | null;
  hasMore: boolean;
};

function applyPage<T extends { limit: (count: number) => T }>(
  query: T,
  page: number,
  pageSize: number,
): T {
  const rangeQuery = query as T & {
    range?: (from: number, to: number) => T;
  };
  return typeof rangeQuery.range === "function"
    ? rangeQuery.range(page * pageSize, page * pageSize + pageSize - 1)
    : query.limit(pageSize);
}

/* -------------------------------------------------------------------------
 * Media URL resolution for reels/posts
 * ---------------------------------------------------------------------- */

/** Local blob URLs kept for media the current session just uploaded. */
const localMedia = new Map<string, string>();

/** Remember a local blob/object URL as a fallback for a remote media URL. */
export function rememberLocalMedia(remoteUrl: string, localUrl: string) {
  if (remoteUrl && /^(blob:|data:)/.test(localUrl)) localMedia.set(remoteUrl, localUrl);
}

export function getLocalMedia(remoteUrl: string) {
  return localMedia.get(remoteUrl) ?? null;
}

const signedCache = new Map<string, { url: string; expiresAt: number }>();
const pendingSignedUrlRequests = new Map<string, Promise<string>>();

function storagePathFrom(url: string, bucket: string): string | null {
  if (!/^https?:/.test(url)) return url.replace(/^\/+/, "");
  const m = url.match(new RegExp(`/storage/v1/object/(?:sign|public)/${bucket}/([^?]+)`));
  return m ? decodeURIComponent(m[1]) : null;
}

function storageBucketFrom(url: string, fallbackBucket: string): string {
  const match = url.match(/\/storage\/v1\/object\/(?:sign|public)\/([^/]+)\//);
  return match?.[1] ? decodeURIComponent(match[1]) : fallbackBucket;
}

/**
 * Turns a stored media reference into a URL the <video>/<img> tag can load.
 * Handles bare storage paths and expired signed URLs by re-signing, and falls
 * back to the bucket's public URL.
 */
export async function resolveMediaUrl(
  url: string,
  bucket = "reels",
  forceRefresh = false,
): Promise<string> {
  if (!url) return url;
  if (/^(blob:|data:)/.test(url)) return url;
  const cached = signedCache.get(url);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) return cached.url;
  if (cached) signedCache.delete(url);

  const resolvedBucket = storageBucketFrom(url, bucket);
  const path = storagePathFrom(url, resolvedBucket);
  if (!path) return url;

  const pending = pendingSignedUrlRequests.get(url);
  if (pending) return pending;
  const request = (async () => {
    const { data, error } = await supabase.storage
      .from(resolvedBucket)
      .createSignedUrl(path, 60 * 60 * 24);
    if (error || !data?.signedUrl) return url;
    const next = data.signedUrl;
    // Keep a safety margin below the one-day signed URL lifetime so a long-lived
    // SPA never deliberately reuses a URL at the edge of expiry.
    signedCache.set(url, { url: next, expiresAt: Date.now() + 22 * 60 * 60 * 1000 });
    return next;
  })();
  pendingSignedUrlRequests.set(url, request);
  try {
    return await request;
  } finally {
    if (pendingSignedUrlRequests.get(url) === request) {
      pendingSignedUrlRequests.delete(url);
    }
  }
}

/** Live list of posts of a given kind, with author, like and comment counts. */
export async function loadSocialPosts(
  kind: "post" | "reel" | "video" | "creator-media",
  client: typeof supabase = supabase,
  userId?: string,
  page = 0,
  pageSize = SOCIAL_PAGE_SIZE,
  onlyIds?: string[],
  options: {
    throwOnPostsError?: boolean;
    currentUserId?: string | null;
    applyPersonalFeedFilters?: boolean;
  } = {},
): Promise<SocialPage> {
  const uid = options.currentUserId !== undefined
    ? options.currentUserId
    : (await client.auth.getSession()).data.session?.user.id ?? null;
  let query = client.from("posts").select("*");
  if (kind === "creator-media") query = query.in("kind", ["reel", "video"]);
  else query = query.eq("kind", kind);
  if (userId) query = query.eq("user_id", userId);
  if (onlyIds) query = query.in("id", onlyIds);
  let { data: posts, error } = await applyPage(
    query.order("created_at", { ascending: false }),
    page,
    pageSize,
  );

  if (missingColumn(error) === "kind") {
    const legacyKind = kind === "post" ? "story" : kind;
    let legacyQuery = client
      .from("posts")
      .select("*")
      .eq("type" as "kind", legacyKind);
    if (userId) legacyQuery = legacyQuery.eq("user_id", userId);
    if (onlyIds) legacyQuery = legacyQuery.in("id", onlyIds);
    const legacy = await applyPage(
      legacyQuery.order("created_at", { ascending: false }),
      page,
      pageSize,
    );
    posts = legacy.data;
    error = legacy.error;
    if (missingColumn(error) === "type" || kind === "creator-media") {
      let unfilteredQuery = client.from("posts").select("*");
      if (userId) unfilteredQuery = unfilteredQuery.eq("user_id", userId);
      if (onlyIds) unfilteredQuery = unfilteredQuery.in("id", onlyIds);
      const unfiltered = await applyPage(
        unfilteredQuery.order("created_at", { ascending: false }),
        page,
        pageSize,
      );
      posts = (unfiltered.data ?? []).filter((row) =>
        kind === "creator-media"
          ? postKind(row) === "reel" || postKind(row) === "video"
          : postKind(row) === kind,
      );
      error = unfiltered.error;
    }
  }

  if (error || !posts?.length) {
    if (error) console.error(`Unable to load ${kind} feed`, error);
    if (error && options.throwOnPostsError) throw error;
    return { posts: [], currentUserId: uid, hasMore: false };
  }

  const visiblePosts = posts.filter((post) =>
    !isPostDeleted(post.id) &&
    isVisibleModerationStatus(
      (post as unknown as Record<string, unknown>).review_status,
    ) &&
    (kind !== "reel" || isReelRow(post as unknown as Record<string, unknown>)),
  );
  if (!visiblePosts.length) {
    return { posts: [], currentUserId: uid, hasMore: posts.length >= pageSize };
  }
  const ids = visiblePosts.map((p) => p.id);
  const authorIds = [...new Set(visiblePosts.map((p) => p.user_id))];

  const isReelOnlyFeed = kind === "reel";
  const suppressionPromise: Promise<{
    hiddenPostIds: Set<string>;
    suppressedCreatorIds: Set<string>;
  } | null> = options.applyPersonalFeedFilters
    ? loadFeedSuppressions(client, uid, visiblePosts)
    : Promise.resolve(null);
  const likesQuery = liveSocialTable(client, "likes")
    .select("post_id,user_id")
    .in("post_id", ids);
  const likesPromise = isReelOnlyFeed
    ? uid
      ? likesQuery.eq("user_id", uid)
      : Promise.resolve({
          data: [] as Array<{ post_id: string; user_id: string }>,
          error: null,
        })
    : likesQuery;
  const commentsPromise = isReelOnlyFeed
    ? Promise.resolve({ data: [] as Array<{ post_id: string }>, error: null })
    : liveSocialTable(client, "comments").select("post_id").in("post_id", ids);
  const [profilesResult, likesResult, commentsResult, suppressions] = await Promise.all([
    client.rpc("get_public_profiles", { ids: authorIds }),
    likesPromise,
    commentsPromise,
    suppressionPromise,
  ]);
  const { data: profiles } = profilesResult;
  const { data: likes, error: likesError } = likesResult;
  const { data: comments, error: commentsError } = commentsResult;
  if (likesError) console.error(`Unable to load ${kind} likes`, likesError);
  if (commentsError) console.error(`Unable to load ${kind} comments`, commentsError);

  const profileById = new Map(
    ((profiles ?? []) as DbProfile[]).map((p) => [p.id, p]),
  );

  const likeRows = (likes ?? []) as Array<{ post_id: string; user_id: string }>;
  const commentRows = (comments ?? []) as Array<{ post_id: string }>;
  const likesByPost = new Map<string, number>();
  const likedPostIds = new Set<string>();
  const commentsByPost = new Map<string, number>();
  for (const like of likeRows) {
    likesByPost.set(like.post_id, (likesByPost.get(like.post_id) ?? 0) + 1);
    if (uid && like.user_id === uid) likedPostIds.add(like.post_id);
  }
  for (const comment of commentRows) {
    commentsByPost.set(
      comment.post_id,
      (commentsByPost.get(comment.post_id) ?? 0) + 1,
    );
  }
  const next: SocialPost[] = visiblePosts.map((p) => ({
    ...(normalizePostRow(p) as DbPost),
    views: Number(
      p.views ??
        (p as typeof p & { views_count?: number | null }).views_count ??
        0,
    ),
    author: toUser(profileById.get(p.user_id), p.user_id),
    authorAvatarUrl: profileAvatarUrl(profileById.get(p.user_id)),
    likeCount:
      postKind(p) === "reel"
        ? Number(p.likes_count ?? 0)
        : likesByPost.get(p.id) ?? 0,
    commentCount:
      postKind(p) === "reel"
        ? Number(p.comments_count ?? 0)
        : commentsByPost.get(p.id) ?? 0,
    shareCount: postKind(p) === "reel" ? Number(p.shares_count ?? 0) : 0,
    repostCount: postKind(p) === "reel" ? Number(p.reposts_count ?? 0) : 0,
    likedByMe: likedPostIds.has(p.id),
  }));

  return {
    posts: next.filter((post) =>
      !isPostDeleted(post.id) &&
      !suppressions?.hiddenPostIds.has(post.id) &&
      !suppressions?.suppressedCreatorIds.has(post.user_id),
    ),
    currentUserId: uid,
    hasMore: posts.length >= pageSize,
  };
}

async function loadFeedSuppressions(
  client: typeof supabase,
  userId: string | null,
  posts: Array<Pick<DbPost, "id" | "user_id">>,
): Promise<{ hiddenPostIds: Set<string>; suppressedCreatorIds: Set<string> }> {
  const empty = {
    hiddenPostIds: new Set<string>(),
    suppressedCreatorIds: new Set<string>(),
  };
  if (!userId || posts.length === 0) return empty;
  const postIds = [...new Set(posts.map((post) => post.id))];
  const creatorIds = [...new Set(posts.map((post) => post.user_id))];
  const [preferencesResult, mutedResult, hiddenResult] = await Promise.all([
    client.from("user_post_preferences").select("post_id")
      .eq("user_id", userId).in("post_id", postIds),
    client.from("user_muted_creators").select("creator_id")
      .eq("user_id", userId).in("creator_id", creatorIds),
    client.from("user_hidden_creators").select("creator_id")
      .eq("user_id", userId).in("creator_id", creatorIds),
  ]);
  if (preferencesResult.error) throw preferencesResult.error;
  if (mutedResult.error) throw mutedResult.error;
  if (hiddenResult.error) throw hiddenResult.error;

  return {
    hiddenPostIds: new Set((preferencesResult.data ?? []).map((row) => row.post_id)),
    suppressedCreatorIds: new Set([
      ...(mutedResult.data ?? []).map((row) => row.creator_id),
      ...(hiddenResult.data ?? []).map((row) => row.creator_id),
    ]),
  };
}

function publicOfflineSocialPage(page: SocialPage): SocialPage {
  return {
    ...page,
    posts: page.posts
      .filter((post) => isPublicFreeMediaRow(post as unknown as Record<string, unknown>))
      .map((post) => {
        const publicStream = isStablePublicStreamManifest(post.media_url);
        const streamId = publicStream
          ? post.cloudflare_stream_id ?? post.cloudflare_stream_uid ?? null
          : null;
        const publicThumbnail = post.thumbnail_url && canCachePublicScreenImage(post.thumbnail_url)
          ? post.thumbnail_url
          : publicStream
            ? cloudflareStreamPosterUrl(post.media_url)
            : null;
        return {
          ...post,
          media_url: publicStream ? post.media_url : "",
          video_url: null,
          cloudflare_stream_id: streamId,
          cloudflare_stream_uid: streamId,
          thumbnail_url: publicThumbnail,
          authorAvatarUrl:
            post.authorAvatarUrl && canCachePublicScreenImage(post.authorAvatarUrl)
              ? post.authorAvatarUrl
              : null,
          location: null,
          mentions: null,
          tagged_user_ids: null,
          likedByMe: false,
        };
      }),
  };
}

/** Loads one post/reel for the dedicated media viewer without inventing a
 * second data model. The profile grid and the public viewer now share the
 * same live likes/comments rows. */
export function useMediaPost(postId: string | null) {
  const cleanPostId = (() => {
    if (typeof postId !== "string") return "";
    try {
      return decodeURIComponent(postId).replace(/[^a-zA-Z0-9-]/g, "");
    } catch {
      return postId.replace(/[^a-zA-Z0-9-]/g, "");
    }
  })();
  const [post, setPost] = useState<SocialPost | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const pendingLike = useRef(false);
  const viewedRef = useRef(false);

  const load = useCallback(async () => {
    if (!cleanPostId) {
      setPost(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const uid = sessionData.session?.user.id ?? null;
      setMe(uid);

      const { data: row, error: rowError } = await supabase
        .from("posts")
        .select("*")
        .eq("id", cleanPostId)
        .maybeSingle();
      if (rowError || !row) {
        setPost(null);
        setError(rowError?.message ?? "This post is no longer available.");
        return;
      }

      const normalized = normalizePostRow(row) as DbPost;
      const isReel = postKind(row as Record<string, unknown>) === "reel";
      const [{ data: profiles }, { data: likes }, { data: comments }] = await Promise.all([
        supabase.rpc("get_public_profiles", { ids: [normalized.user_id] }),
        (() => {
          const query = liveSocialTable(supabase, "likes")
            .select("post_id,user_id")
            .eq("post_id", cleanPostId);
          return isReel && uid ? query.eq("user_id", uid) : isReel
            ? Promise.resolve({ data: [] as Array<{ post_id: string; user_id: string }>, error: null })
            : query;
        })(),
        isReel
          ? Promise.resolve({ data: [] as Array<{ post_id: string }>, error: null })
          : liveSocialTable(supabase, "comments")
              .select("post_id")
              .eq("post_id", cleanPostId),
      ]);
      const profile = ((profiles ?? []) as DbProfile[])[0];
      const likeRows = (likes ?? []) as Array<{ post_id: string; user_id: string }>;
      const next: SocialPost = {
        ...normalized,
        views: Number(normalized.views ?? normalized.views_count ?? 0),
        author: toUser(profile, normalized.user_id),
        authorAvatarUrl: profileAvatarUrl(profile),
        likeCount: isReel ? Number(normalized.likes_count ?? 0) : likeRows.length,
        commentCount: isReel
          ? Number(normalized.comments_count ?? 0)
          : ((comments ?? []) as Array<{ post_id: string }>).length,
        shareCount: isReel ? Number(normalized.shares_count ?? 0) : 0,
        repostCount: isReel ? Number(normalized.reposts_count ?? 0) : 0,
        likedByMe: !!uid && likeRows.some((like) => like.user_id === uid),
      };
      setPost(next);
      setError(null);
    } catch (cause) {
      console.error("Unable to load media viewer post", cause);
      setPost(null);
      setError(cause instanceof Error ? cause.message : "This media could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [cleanPostId]);

  useEffect(() => {
    viewedRef.current = false;
    void load();
  }, [load]);

  const toggleLike = useCallback(async () => {
    if (!post || !me) throw new Error("Sign in required");
    if (pendingLike.current) return;
    pendingLike.current = true;
    const wasLiked = post.likedByMe;
    setPost((current) =>
      current
        ? {
            ...current,
            likedByMe: !wasLiked,
            likeCount: Math.max(0, current.likeCount + (wasLiked ? -1 : 1)),
          }
        : current,
    );
    try {
      const result = wasLiked
        ? await liveSocialTable(supabase, "likes").delete().eq("post_id", post.id).eq("user_id", me)
        : await liveSocialTable(supabase, "likes").upsert(
            { post_id: post.id, user_id: me },
            { onConflict: "post_id,user_id", ignoreDuplicates: true },
          );
      if (result.error) throw result.error;
    } catch (cause) {
      setPost((current) =>
        current
          ? {
              ...current,
              likedByMe: wasLiked,
              likeCount: Math.max(0, current.likeCount + (wasLiked ? 1 : -1)),
            }
          : current,
      );
      throw cause;
    } finally {
      pendingLike.current = false;
    }
  }, [me, post]);

  const countView = useCallback(async () => {
    if (!post || viewedRef.current) return;
    const contentType = post.kind === "reel" ? "reel" : post.kind === "video" ? "video" : "post";
    const counted = await registerUniqueView(post.id, contentType);
    if (!counted) return;
    viewedRef.current = true;
    setPost((current) => (current ? { ...current, views: (current.views ?? 0) + 1 } : current));
  }, [post]);

  return { post, loading, error, currentUserId: me, toggleLike, countView, reload: load };
}

export function useSocialPosts(
  kind: "post" | "reel" | "video" | "creator-media",
  userId?: string,
  sessionUserId?: string | null,
) {
  const queryClient = useQueryClient();
  const ownerId = sessionUserId ?? null;
  const instantCacheKey = `${kind}:${userId ?? "all"}`;
  const queryKey = useMemo(
    () => ["social-posts", kind, userId ?? null, ownerId] as const,
    [kind, ownerId, userId],
  );
  const muteUntil = useRef(0);
  const pendingLikes = useRef(new Set<string>());
  const viewedRef = useRef(new Set<string>());
  const removedRef = useRef(new Set<string>());
  const suppressedByCreatorRef = useRef(new Map<string, Set<string>>());
  const feedQuery = useInfiniteQuery({
    queryKey,
    initialPageParam: 0,
    initialData: () => {
      const cached = readInstantFeedSnapshot<SocialPage>(ownerId, instantCacheKey);
      if (!cached) return undefined;
      const sanitized = publicOfflineSocialPage(cached.value);
      sanitized.posts = sanitized.posts.filter((post) =>
        !isPostDeleted(post.id) &&
        isVisibleModerationStatus(
          (post as unknown as Record<string, unknown>).review_status,
        ) &&
        (kind !== "reel" || isReelRow(post as unknown as Record<string, unknown>)),
      );
      return { pages: [sanitized], pageParams: [0] };
    },
    staleTime: 0,
    refetchOnMount: "always",
    networkMode: "always",
    retry: false,
    refetchInterval:
      kind === "reel"
        ? () => (canPollReelsOnCurrentNetwork() ? 15_000 : false)
        : false,
    refetchIntervalInBackground: false,
    queryFn: async ({ pageParam }) => {
      const { data: sessionData } = await supabase.auth.getSession();
      const activeOwnerId = sessionData.session?.user.id ?? ownerId;
      const useOfflineCache = !!activeOwnerId && (kind === "reel" || kind === "creator-media");
      const cacheKey = useOfflineCache
        ? offlineMediaPageKey(activeOwnerId!, kind, userId ?? null, pageParam)
        : null;
      const readCachedPage = async () => {
        if (!cacheKey) return null;
        const cached = await readOfflineMediaPage<SocialPage>(cacheKey);
        if (!cached) return null;
        return {
          ...cached,
          posts: cached.posts.filter((post) => !isPostDeleted(post.id)),
        };
      };
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        const cached = await readCachedPage();
        if (cached) return cached;
      }

      try {
        const combinedPage = await loadSocialFeedRpcPage(
          supabase,
          kind,
          userId,
          pageParam,
          SOCIAL_PAGE_SIZE,
          activeOwnerId,
        );
        if (combinedPage) {
          if (cacheKey && activeOwnerId) {
            void writeOfflineMediaPage(cacheKey, publicOfflineSocialPage(combinedPage))
              .catch(() => undefined);
          }
          if (pageParam === 0 && activeOwnerId) {
            writeInstantFeedSnapshot(
              activeOwnerId,
              instantCacheKey,
              publicOfflineSocialPage(combinedPage),
            );
          }
          return combinedPage;
        }
        const result = await loadSocialPosts(
          kind,
          supabase,
          userId,
          pageParam,
          SOCIAL_PAGE_SIZE,
          undefined,
          {
            throwOnPostsError: true,
            currentUserId: activeOwnerId,
            applyPersonalFeedFilters: true,
          },
        );
        if (cacheKey && activeOwnerId) {
          // Keep offline snapshots fresh without delaying the visible feed.
          void writeOfflineMediaPage(cacheKey, publicOfflineSocialPage(result))
            .catch(() => undefined);
        }
        if (pageParam === 0 && activeOwnerId) {
          writeInstantFeedSnapshot(
            activeOwnerId,
            instantCacheKey,
            publicOfflineSocialPage(result),
          );
        }
        return result;
      } catch (error) {
        const cached = await readCachedPage();
        if (cached) return cached;
        throw error;
      }
    },
    getNextPageParam: (lastPage, _allPages, lastPageParam) =>
      lastPage.hasMore ? lastPageParam + 1 : undefined,
  });
  const [optimisticPosts, setOptimisticPosts] = useState<OptimisticPostDetail[]>([]);
  const rows = useMemo(() => {
    const pendingRows = optimisticPosts.map(optimisticSocialPost);
    const persistedRows = (feedQuery.data?.pages ?? []).flatMap((page) => page.posts);
    return [...pendingRows, ...persistedRows].filter(
      (post) => !removedRef.current.has(post.id),
    );
  }, [feedQuery.data, optimisticPosts]);
  const me = feedQuery.data?.pages[0]?.currentUserId ?? null;
  const loading = feedQuery.isLoading;

  const updateRows = useCallback(
    (update: (post: SocialPost) => SocialPost | null) => {
      queryClient.setQueryData<InfiniteData<SocialPage, number>>(queryKey, (current) => {
        if (!current) return current;
        return {
          ...current,
          pages: current.pages.map((page) => ({
            ...page,
            posts: page.posts.flatMap((post) => {
              const next = update(post);
              return next ? [next] : [];
            }),
          })),
        };
      });
    },
    [queryClient, queryKey],
  );

  useEffect(() => {
    removedRef.current.clear();
    const matchesQuery = (post: OptimisticPostDetail) =>
      (kind === post.kind ||
        (kind === "creator-media" && (post.kind === "reel" || post.kind === "video"))) &&
      (!userId || userId === post.userId);
    setOptimisticPosts(getOptimisticPosts().filter(matchesQuery));
    const onOptimisticPost = (event: Event) => {
      const update = readOptimisticPostEvent(event);
      if (!update) return;
      if (update.action === "remove") {
        setOptimisticPosts((current) => current.filter((post) => post.id !== update.id));
        return;
      }
      if (!matchesQuery(update.post)) return;
      setOptimisticPosts((current) => [
        update.post,
        ...current.filter((post) => post.id !== update.post.id),
      ]);
    };
    window.addEventListener(OPTIMISTIC_POST_EVENT, onOptimisticPost);
    const unsubscribeFromDeletes = subscribeToPostDeleted((postId) => {
      removedRef.current.add(postId);
      clearInstantFeedSnapshot(ownerId, instantCacheKey);
      removeDeletedPostFromQueryCaches(queryClient, postId);
    });
    // Coalesce realtime bursts so a flood of likes never triggers a refetch storm.
    let timer: number | undefined;
    const queue = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (Date.now() >= muteUntil.current) {
          void queryClient.invalidateQueries({ queryKey });
        }
      }, 500);
    };
    const onPostsChange = (payload: unknown) => {
      announcePostDeletedFromRealtime(payload);
      queue();
    };
    const onPublishedPost = (event: Event) => {
      const detail = readPublishedPostEvent(event);
      if (!detail || (detail.kind === "post" && detail.mediaType !== "video")) return;
      removeOptimisticPost(detail.optimisticId);
      const matchesKind =
        kind === detail.kind ||
        (kind === "creator-media" && (detail.kind === "reel" || detail.kind === "video"));
      if (!matchesKind) return;

      void loadSocialPosts(
        kind,
        supabase,
        userId,
        0,
        1,
        [detail.id],
        { applyPersonalFeedFilters: true },
      )
        .then((page) => {
          const publishedPost = page.posts[0];
          if (!publishedPost) {
            void queryClient.invalidateQueries({ queryKey });
            return;
          }
          let updated = false;
          queryClient.setQueryData<InfiniteData<SocialPage, number>>(queryKey, (current) => {
            if (!current?.pages.length) return current;
            updated = true;
            return {
              ...current,
              pages: current.pages.map((page, index) => ({
                ...page,
                posts:
                  index === 0
                    ? prependUniqueFeedItem(page.posts, publishedPost, SOCIAL_PAGE_SIZE)
                    : page.posts.filter((post) => post.id !== publishedPost.id),
              })),
            };
          });
          if (!updated) void queryClient.invalidateQueries({ queryKey });
        })
        .catch((error) => {
          console.warn("Could not add the published upload to the feed", error);
          void queryClient.invalidateQueries({ queryKey });
        });
    };
    const onVideoFeedSuppression = (event: Event) => {
      clearInstantFeedSnapshot(ownerId, instantCacheKey);
      const detail = (event as CustomEvent<VideoFeedSuppressionDetail>).detail;
      if (detail?.restoredPostId) {
        removedRef.current.delete(detail.restoredPostId);
        void queryClient.invalidateQueries({ queryKey });
        return;
      }
      if (detail?.restoredCreatorId) {
        for (const postId of suppressedByCreatorRef.current.get(detail.restoredCreatorId) ?? []) {
          removedRef.current.delete(postId);
        }
        suppressedByCreatorRef.current.delete(detail.restoredCreatorId);
        void queryClient.invalidateQueries({ queryKey });
        return;
      }
      if (!detail?.postId && !detail?.creatorId) return;
      const cached = queryClient.getQueryData<InfiniteData<SocialPage, number>>(queryKey);
      if (!cached) return;
      const suppressedIds = new Set<string>();
      for (const page of cached.pages) {
        for (const post of page.posts) {
          if (
            (detail.postId && post.id === detail.postId) ||
            (detail.creatorId && post.user_id === detail.creatorId)
          ) {
            suppressedIds.add(post.id);
            removedRef.current.add(post.id);
            if (detail.creatorId && post.user_id === detail.creatorId) {
              const creatorPostIds =
                suppressedByCreatorRef.current.get(detail.creatorId) ?? new Set<string>();
              creatorPostIds.add(post.id);
              suppressedByCreatorRef.current.set(detail.creatorId, creatorPostIds);
            }
          }
        }
      }
      if (!suppressedIds.size) return;
      queryClient.setQueryData<InfiniteData<SocialPage, number>>(queryKey, (current) =>
        current
          ? {
              ...current,
              pages: current.pages.map((page) => ({
                ...page,
                posts: page.posts.filter((post) => !suppressedIds.has(post.id)),
              })),
            }
          : current,
      );
    };
    window.addEventListener(PUBLISHED_POST_EVENT, onPublishedPost);
    window.addEventListener(VIDEO_FEED_SUPPRESSION_EVENT, onVideoFeedSuppression);
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let unsubscribeFromMediaInteractions = () => {};
    // Subscribe after first paint so the socket handshake doesn't delay render.
    const boot = window.setTimeout(() => {
      channel = supabase
        .channel(`social-${kind}-${userId ?? "all"}-${ownerId ?? "guest"}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "posts" }, onPostsChange)
        .on("postgres_changes", { event: "*", schema: "public", table: "likes" }, queue)
        .on("postgres_changes", { event: "*", schema: "public", table: "comments" }, queue)
        .subscribe();
      if (kind !== "post") {
        unsubscribeFromMediaInteractions = subscribeToMediaInteractionChanges(queue);
      }
    }, 300);
    return () => {
      window.clearTimeout(boot);
      window.clearTimeout(timer);
      unsubscribeFromMediaInteractions();
      unsubscribeFromDeletes();
      window.removeEventListener(OPTIMISTIC_POST_EVENT, onOptimisticPost);
      window.removeEventListener(PUBLISHED_POST_EVENT, onPublishedPost);
      window.removeEventListener(VIDEO_FEED_SUPPRESSION_EVENT, onVideoFeedSuppression);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [instantCacheKey, kind, ownerId, queryClient, queryKey, userId]);

  const toggleLike = useCallback(
    async (postId: string) => {
      if (!me) throw new Error("Sign in required");
      if (pendingLikes.current.has(postId)) return;
      pendingLikes.current.add(postId);
      muteUntil.current = Date.now() + 1500;
      const current = rows.find((row) => row.id === postId);
      if (!current) {
        pendingLikes.current.delete(postId);
        return;
      }
      const wasLiked = current.likedByMe;
      updateRows((row) =>
        row.id === postId
          ? {
              ...row,
              likedByMe: !row.likedByMe,
              likeCount: Math.max(0, row.likeCount + (row.likedByMe ? -1 : 1)),
            }
          : row,
      );
      try {
        if (wasLiked) {
          const { error } = await liveSocialTable(supabase, "likes").delete().eq("post_id", postId).eq("user_id", me);
          if (error) {
            throw error;
          }
        } else {
          const { error } = await liveSocialTable(supabase, "likes").upsert(
            { post_id: postId, user_id: me },
            { onConflict: "post_id,user_id", ignoreDuplicates: true },
          );
          if (error) {
            throw error;
          }
        }
      } catch (error) {
        // Realtime reloads are muted briefly after a tap. Roll back directly
        // so an RLS/network failure can never leave a false optimistic like.
        updateRows((row) => {
          if (row.id !== postId) return row;
          const optimisticLiked = row.likedByMe;
          return {
            ...row,
            likedByMe: wasLiked,
            likeCount: Math.max(
              0,
              row.likeCount + (optimisticLiked === wasLiked ? 0 : wasLiked ? 1 : -1),
            ),
          };
        });
        throw error;
      } finally {
        pendingLikes.current.delete(postId);
      }
    },
    [me, rows, updateRows],
  );

  const countView = useCallback(
    async (postId: string) => {
      if (viewedRef.current.has(postId)) return false;
      const current = rows.find((row) => row.id === postId);
      const contentType =
        current?.kind === "reel" ? "reel" : current?.kind === "post" ? "post" : "video";
      const counted = await registerUniqueView(postId, contentType);
      if (!counted) return false;
      viewedRef.current.add(postId);
      updateRows((row) =>
        row.id === postId ? { ...row, views: (row.views ?? 0) + 1 } : row,
      );
      return true;
    },
    [rows, updateRows],
  );

  /** Optimistically bump a post's comment count (call when a comment is posted). */
  const bumpComment = useCallback((postId: string, delta = 1) => {
    muteUntil.current = Date.now() + 1500;
    updateRows((row) =>
      row.id === postId
        ? { ...row, commentCount: Math.max(0, row.commentCount + delta) }
        : row,
    );
  }, [updateRows]);

  const bumpShare = useCallback((postId: string, delta = 1) => {
    updateRows((row) =>
      row.id === postId
        ? { ...row, shareCount: Math.max(0, row.shareCount + delta) }
        : row,
    );
  }, [updateRows]);

  const bumpRepost = useCallback((postId: string, delta = 1) => {
    updateRows((row) =>
      row.id === postId
        ? { ...row, repostCount: Math.max(0, row.repostCount + delta) }
        : row,
    );
  }, [updateRows]);

  const removePost = useCallback((postId: string) => {
    removedRef.current.add(postId);
    updateRows((row) => (row.id === postId ? null : row));
  }, [updateRows]);

  return {
    posts: rows,
    loading,
    currentUserId: me,
    toggleLike,
    countView,
    bumpComment,
    bumpShare,
    bumpRepost,
    removePost,
    reload: () => feedQuery.refetch(),
    loadMore: () => feedQuery.fetchNextPage(),
    hasNextPage: feedQuery.hasNextPage,
    isFetchingNextPage: feedQuery.isFetchingNextPage,
  };
}

async function deterministicRepostPostId(userId: string, originalPostId: string) {
  const bytes = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-1",
      new TextEncoder().encode(`yourworld:reel-repost:v1:${userId}:${originalPostId}`),
    ),
  ).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Adds a public Reel to the signed-in user's feed/profile with stable attribution. */
export async function repostReelToProfile(
  original: SocialPost,
): Promise<{ alreadyExists: boolean; eventRecorded: boolean }> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw new Error(sessionError.message);
  const userId = sessionData.session?.user.id;
  if (!userId) throw new Error("Sign in to repost this Reel.");
  if (postKind(original as unknown as Record<string, unknown>) !== "reel") {
    throw new Error("Only Reels can be reposted.");
  }
  if (original.user_id === userId) {
    throw new Error("You can't repost your own Reel.");
  }

  const sourcePolicy = original as SocialPost & {
    audience?: string | null;
    price?: number | null;
    video_access?: string | null;
  };
  const audience = sourcePolicy.audience?.toLowerCase();
  const videoAccess = sourcePolicy.video_access?.toLowerCase();
  if (
    (audience && !["everyone", "public"].includes(audience)) ||
    Number(sourcePolicy.price ?? 0) > 0 ||
    (videoAccess && !["free", "public", "everyone", "open"].includes(videoAccess))
  ) {
    throw new Error("Only public, free Reels can be reposted.");
  }
  if (!original.media_url?.trim()) {
    throw new Error("This Reel no longer has playable media.");
  }

  const id = await deterministicRepostPostId(userId, original.id);
  const originalUsername =
    original.author.username?.trim().replace(/^@+/, "") || "creator";
  const attribution = `↻ Reposted from @${originalUsername}`;
  const originalCaption = original.caption?.trim();
  const caption = originalCaption
    ? `${attribution}\n\n${originalCaption}`
    : attribution;

  const result = await writeCompat(
    (payload) => supabase.from("posts").insert(payload as never),
    {
      id,
      user_id: userId,
      kind: "reel",
      media_url: original.media_url,
      media_type: original.media_type,
      thumbnail_url: original.thumbnail_url ?? null,
      title: original.title ?? null,
      caption,
      hashtags: original.hashtags ?? [],
      audio: original.audio ?? null,
      location: original.location ?? null,
      audience: "everyone",
      allow_download: original.allow_download,
      duration_seconds: original.duration_seconds ?? null,
      original_width: original.original_width ?? null,
      original_height: original.original_height ?? null,
      source_quality_tier: original.source_quality_tier ?? null,
      comments_off: original.comments_off ?? false,
      hide_like_count: original.hide_like_count ?? false,
      hide_share_count: original.hide_share_count ?? false,
    },
    { kind: "type" },
  );

  let alreadyExists = false;
  if (result.error?.code === "23505") {
    const { data: existing, error } = await supabase
      .from("posts")
      .select("id")
      .eq("id", id)
      .eq("user_id", userId)
      .maybeSingle();
    if (!error && existing?.id === id) {
      alreadyExists = true;
    } else {
      throw new Error(error?.message ?? result.error.message);
    }
  }
  if (result.error && !alreadyExists) throw new Error(result.error.message);

  const { error: repostEventError } = await supabase
    .from("post_reel_reposts")
    .insert({ post_id: original.id, repost_post_id: id, user_id: userId });
  if (repostEventError && repostEventError.code !== "23505") {
    if (!alreadyExists) {
      const { error: rollbackError } = await supabase
        .from("posts")
        .delete()
        .eq("id", id)
        .eq("user_id", userId);
      if (rollbackError) {
        console.error("Could not roll back a Reel repost after count recording failed", rollbackError);
      }
    }
    throw new Error(repostEventError.message);
  }

  return {
    alreadyExists,
    eventRecorded: !repostEventError,
  };
}

export type ReelShareMethod = "copy" | "native" | "chat" | "moment";

export async function recordReelShare(
  postId: string,
  method: ReelShareMethod,
): Promise<void> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw new Error(sessionError.message);
  const userId = sessionData.session?.user.id;
  if (!userId) throw new Error("Sign in to share this Reel.");

  const { error } = await supabase
    .from("post_reel_shares")
    .insert({ post_id: postId, user_id: userId, method });
  if (error) throw new Error(error.message);
}

export type DbMessage = {
  id: string;
  sender_id: string;
  receiver_id: string;
  content: string;
  media_url: string | null;
  voice_note_url: string | null;
  metadata?: Record<string, unknown> | null;
  auto_delete_setting: AutoDeleteSetting;
  auto_delete_mode: AutoDeleteSetting;
  expires_at: string | null;
  is_deleted: boolean;
  is_viewed: boolean;
  viewed_at: string | null;
  is_system_message: boolean;
  conversation_id: string | null;
  moment_id?: string | null;
  moment_media_url?: string | null;
  moment_created_at?: string | null;
  /** UI compatibility field derived from the messages URL columns. */
  media_type: string;
  is_read: boolean;
  created_at: string;
};

type PublicMessageRow = {
  id: string;
  sender_id: string;
  receiver_id: string;
  content: string;
  media_url: string | null;
  voice_note_url: string | null;
  metadata?: Record<string, unknown> | null;
  is_read: boolean;
  created_at: string;
  auto_delete_setting?: AutoDeleteSetting | null;
  auto_delete_mode?: AutoDeleteSetting | null;
  expires_at?: string | null;
  is_deleted?: boolean | null;
  is_viewed?: boolean;
  viewed_at?: string | null;
  is_system_message?: boolean | null;
  conversation_id?: string | null;
  moment_id?: string | null;
  moment_media_url?: string | null;
  moment_created_at?: string | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function isCaptureAlertMessage(
  row: Pick<PublicMessageRow, "content" | "metadata" | "is_system_message">,
) {
  const metadata = asRecord(row.metadata);
  return (
    row.is_system_message === true &&
    (metadata?.capture_kind === "screenshot" ||
      metadata?.capture_kind === "recording" ||
      /^📸 .*took a screenshot$/.test(row.content?.trim() ?? "") ||
      /^📸 .*attempted to take a screenshot$/.test(row.content?.trim() ?? "") ||
      /^📹 .*started screen recording$/.test(row.content?.trim() ?? "") ||
      /^📹 .*attempted to take a screen recording$/.test(row.content?.trim() ?? ""))
  );
}

function momentContextFromRow(row: PublicMessageRow) {
  const metadata = asRecord(row.metadata);
  const preview = asRecord(metadata?.preview);
  const momentId =
    typeof row.moment_id === "string"
      ? row.moment_id
      : typeof metadata?.moment_id === "string"
        ? metadata.moment_id
        : null;
  if (!momentId) {
    return {
      moment_id: null,
      moment_media_url: null,
      moment_created_at: null,
    };
  }
  return {
    moment_id: momentId,
    moment_media_url:
      typeof row.moment_media_url === "string"
        ? row.moment_media_url
        : typeof metadata?.moment_media_url === "string"
          ? metadata.moment_media_url
          : typeof preview?.media_url === "string"
            ? preview.media_url
            : null,
    moment_created_at:
      typeof row.moment_created_at === "string"
        ? row.moment_created_at
        : typeof metadata?.moment_created_at === "string"
          ? metadata.moment_created_at
          : typeof preview?.created_at === "string"
            ? preview.created_at
            : null,
  };
}

const toDbMessage = (row: PublicMessageRow): DbMessage => ({
  id: typeof row.id === "string" ? row.id : "",
  sender_id: typeof row.sender_id === "string" ? row.sender_id : "",
  receiver_id: typeof row.receiver_id === "string" ? row.receiver_id : "",
  content: typeof row.content === "string" ? row.content : "",
  media_url: typeof row.media_url === "string" ? row.media_url : null,
  voice_note_url: typeof row.voice_note_url === "string" ? row.voice_note_url : null,
  metadata: asRecord(row.metadata),
  is_read: row.is_read === true,
  created_at:
    typeof row.created_at === "string" && Number.isFinite(Date.parse(row.created_at))
      ? row.created_at
      : new Date().toISOString(),
  ...momentContextFromRow(row),
  auto_delete_setting: row.auto_delete_setting ?? "off",
  auto_delete_mode: row.auto_delete_mode ?? row.auto_delete_setting ?? "off",
  expires_at: row.expires_at ?? null,
  is_deleted: row.is_deleted === true,
  is_viewed: row.is_viewed === true,
  viewed_at: row.viewed_at ?? null,
  is_system_message: row.is_system_message === true,
  conversation_id: row.conversation_id ?? null,
  media_type: row.voice_note_url ? "audio" : row.media_url ? "image" : "text",
});

const isRenderablePublicMessage = (
  value: unknown,
  viewerId: string | null,
  now = Date.now(),
  hideConsumedAfterView = false,
): value is PublicMessageRow => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Partial<PublicMessageRow>;
  if (
    typeof row.id !== "string" ||
    !row.id.trim() ||
    typeof row.sender_id !== "string" ||
    !row.sender_id.trim() ||
    typeof row.receiver_id !== "string" ||
    !row.receiver_id.trim() ||
    typeof row.created_at !== "string" ||
    !Number.isFinite(Date.parse(row.created_at))
  ) {
    return false;
  }
  if (
    row.content !== undefined &&
    row.content !== null &&
    typeof row.content !== "string"
  ) {
    return false;
  }
  if (
    (row.media_url !== undefined &&
      row.media_url !== null &&
      typeof row.media_url !== "string") ||
    (row.voice_note_url !== undefined &&
      row.voice_note_url !== null &&
      typeof row.voice_note_url !== "string")
  ) {
    return false;
  }
  if (viewerId && row.sender_id !== viewerId && row.receiver_id !== viewerId) {
    return false;
  }
  const mode = normalizeAutoDeleteSetting(
    row.auto_delete_mode ?? row.auto_delete_setting,
  );
  const metadata = asRecord(row.metadata);
  const viewOnce = metadata?.view_once === true || metadata?.view_once === "true";
  const vanishDelay = vanishDelaySecondsFromMetadata(metadata);
  const isTimedVanish = mode === "after_view" && !viewOnce && vanishDelay > 0;
  if (
    mode === "after_view" &&
    !viewOnce &&
    !isTimedVanish &&
    hideConsumedAfterView &&
    (row.is_read === true || row.is_viewed === true)
  ) {
    return false;
  }
  if (isTimedVanish && row.is_viewed === true) {
    const viewedAt = typeof row.viewed_at === "string" ? Date.parse(row.viewed_at) : NaN;
    if (Number.isFinite(viewedAt) && viewedAt + vanishDelay * 1000 <= now) return false;
  }
  if (mode === "after_view" && viewOnce && row.is_viewed === true) {
    const viewedAt = typeof row.viewed_at === "string" ? Date.parse(row.viewed_at) : NaN;
    const expiresAt = Number.isFinite(viewedAt)
      ? viewedAt + AFTER_VIEW_DELAY_MS
      : typeof row.expires_at === "string"
        ? Date.parse(row.expires_at)
        : NaN;
    if (Number.isFinite(expiresAt) && expiresAt <= now) return false;
  }
  const isTimedMode = mode === "5_hours" || mode === "24_hours";
  const isOrdinaryVanish = mode === "after_view" && !viewOnce;
  if (isTimedMode && isAutoDeleteExpired(mode, row.created_at, now)) return false;
  if (!isTimedMode && !isOrdinaryVanish && row.expires_at !== null && row.expires_at !== undefined) {
    if (
      typeof row.expires_at !== "string" ||
      !Number.isFinite(Date.parse(row.expires_at)) ||
      Date.parse(row.expires_at) <= now
    ) {
      return false;
    }
  }

  return row.is_deleted !== true && !isCaptureAlertMessage(toDbMessage(row as PublicMessageRow));
};

function normalizeCachedThreadRows(
  value: unknown,
  pair: [string, string] | null,
  viewerId: string | null = null,
): DbMessage[] {
  if (!Array.isArray(value) || !pair) return [];
  return value.flatMap((candidate) => {
    if (!isRenderablePublicMessage(candidate, viewerId, Date.now(), true)) return [];
    const row = candidate;
    const belongsToPair =
      (row.sender_id === pair[0] && row.receiver_id === pair[1]) ||
      (row.sender_id === pair[1] && row.receiver_id === pair[0]);
    return belongsToPair ? [toDbMessage(row)] : [];
  });
}

function isMissingAutoDeleteColumn(error: unknown): boolean {
  const text =
    typeof error === "string"
      ? error
      : error && typeof error === "object"
        ? String((error as { message?: unknown }).message ?? "")
        : "";
  return /schema cache|does not exist/i.test(text) &&
    /\b(auto_delete_mode|expires_at|is_deleted)\b/i.test(text);
}

async function queryThreadMessageRows(
  threadId: string,
  pair: [string, string] | null,
  targetConversationId: string | null,
  before?: string,
): Promise<PublicMessageRow[]> {
  if (!pair) return [];
  try {
    const fetchRows = async (
      withDeletedFilter: boolean,
      useConversationIndex: boolean,
    ) => {
      let query = supabase.from("messages" as never).select("*" as never);
      if (targetConversationId && useConversationIndex) {
        query = query.eq("conversation_id" as never, targetConversationId as never);
      } else {
        query = query.or(
          `and(sender_id.eq.${pair[0]},receiver_id.eq.${pair[1]}),and(sender_id.eq.${pair[1]},receiver_id.eq.${pair[0]})`,
        );
      }
      if (before) query = query.lt("created_at" as never, before as never);
      if (withDeletedFilter) query = query.eq("is_deleted", false);
      return await query.order("created_at", { ascending: false }).limit(PAGE_SIZE);
    };

    let result = await fetchRows(true, Boolean(targetConversationId));
    if (result.error && isMissingAutoDeleteColumn(result.error)) {
      result = await fetchRows(false, Boolean(targetConversationId));
    }
    if (
      targetConversationId &&
      result.error &&
      /conversation_id|schema cache|does not exist/i.test(result.error.message)
    ) {
      result = await fetchRows(false, false);
    }
    if (
      targetConversationId &&
      !getThreadClearedAt(threadId) &&
      !result.error &&
      !(result.data?.length)
    ) {
      const fallback = await fetchRows(true, false);
      if (fallback.error && isMissingAutoDeleteColumn(fallback.error)) {
        result = await fetchRows(false, false);
      } else if (!fallback.error && fallback.data?.length) {
        result = fallback;
      }
    }
    if (result.error) throw new Error(result.error.message);

    const rows = (result.data ?? []) as unknown as PublicMessageRow[];
    const clearedAt = getThreadClearedAt(threadId);
    if (!clearedAt) return rows;
    const clearTime = Date.parse(clearedAt);
    return rows.filter((row) => {
      if (!row || typeof row.created_at !== "string") return false;
      const createdAt = Date.parse(row.created_at);
      return Number.isFinite(createdAt) && createdAt > clearTime;
    });
  } catch (cause) {
    console.error("[social-chat] message fetch failed", cause);
    throw cause;
  }
}

type MutationResult = Promise<{ error: { message: string } | null }>;
// Migration 0015 is intentionally newer than generated Supabase types. Keep
// that boundary narrow rather than changing generated files.
const migrationTables = supabase as unknown as {
  from: (table: string) => {
    insert: (values: object) => MutationResult;
    upsert: (values: object, options: { onConflict: string }) => MutationResult;
    delete: () => {
      eq: (column: string, value: string) => {
        eq: (column: string, value: string) => MutationResult;
      };
    };
  };
};

export async function setUserBlock(blockerId: string, blockedId: string, blocked: boolean) {
  const result = blocked
    ? await migrationTables.from("user_blocks").insert({ blocker_id: blockerId, blocked_id: blockedId })
    : await migrationTables.from("user_blocks").delete().eq("blocker_id", blockerId).eq("blocked_id", blockedId);
  return result.error?.message ?? null;
}

export async function reportSocialUser(
  reporterId: string,
  reportedUserId: string,
  threadId: string,
  reason: string,
  reportedMessageId?: string,
) {
  let lookup = supabase
    .from("user_reports")
    .select("id")
    .eq("reporter_id", reporterId)
    .eq("surface", "social");
  lookup = reportedMessageId
    ? lookup.eq("reported_content_id", reportedMessageId)
    : lookup.eq("reported_user_id", reportedUserId).is("reported_content_id", null);
  const { data: existing, error: lookupError } = await lookup.maybeSingle();
  if (lookupError) return lookupError.message;

  // User-owned report rows are insert-only under RLS. A duplicate tap is an
  // already-submitted report, not a reason to update moderator-owned fields.
  if (existing) return null;

  const result = await supabase.from("user_reports").insert({
    reporter_id: reporterId,
    reported_user_id: reportedUserId,
    surface: "social",
    thread_id: threadId,
    ...(reportedMessageId
      ? {
          message_id: reportedMessageId,
          reported_content_id: reportedMessageId,
          content_type: "message",
        }
      : {}),
    reason,
  });
  return result.error?.message ?? null;
}

/** Uploads a rendered reel and inserts it into the posts table (kind = "reel"). */
export async function publishReel(opts: {
  id?: string;
  fileUrl: string;
  file?: Blob | null;
  thumbnail?: Blob | string | null;
  caption?: string;
  hashtags?: string[];
  audio?: string | null;
  allowDownload?: boolean;
  paidPromotion?: boolean;
  location?: string | null;
  link?: string | null;
  audience?: "everyone" | "close_friends";
  taggedUserIds?: string[];
  viewerUserIds?: string[];
  durationSeconds?: number;
  originalWidth?: number | null;
  originalHeight?: number | null;
  onProgress?: ProgressFn;
}): Promise<{ error: string | null; pendingReview?: boolean }> {
  const selectedFileSizeError = opts.file
    ? getReelVideoSizeError(opts.file.size)
    : null;
  if (selectedFileSizeError) return { error: selectedFileSizeError };

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) {
    console.error("Could not authorize reel publishing", sessionError);
    return { error: sessionError.message };
  }
  const uid = sessionData.session?.user.id;
  if (!uid) return { error: "You need to sign in to post a reel." };
  if (opts.durationSeconds != null && opts.durationSeconds < MIN_REEL_DURATION_SECONDS) {
    return { error: MIN_REEL_DURATION_MESSAGE };
  }
  if (opts.durationSeconds != null && opts.durationSeconds > MAX_REEL_DURATION_SECONDS) {
    return { error: MAX_REEL_DURATION_MESSAGE };
  }

  let mediaUrl = opts.fileUrl;
  let uploadedSourcePath: string | null = null;
  let uploadedStreamUid: string | null = null;
  let uploadedDurationSeconds: number | null = null;
  let sourceBlob: Blob | null = opts.file ?? null;
  let uploadedWidth = opts.originalWidth ?? null;
  let uploadedHeight = opts.originalHeight ?? null;

  if (!sourceBlob && /^(blob:|data:)/.test(opts.fileUrl)) {
    try {
      const response = await fetch(opts.fileUrl);
      if (!response.ok) return { error: "Could not read the selected Reel video." };
      sourceBlob = await response.blob();
    } catch (error) {
      console.error("Could not read the selected Reel video for its thumbnail", error);
      return { error: "Could not prepare a thumbnail for this Reel." };
    }
  }
  if (sourceBlob) {
    const sourceSizeError = getReelVideoSizeError(sourceBlob.size);
    if (sourceSizeError) return { error: sourceSizeError };
  }

  let generatedThumbnail: Blob | null = null;
  if (!opts.thumbnail) {
    if (!sourceBlob) {
      return { error: "A video thumbnail is required before publishing this Reel." };
    }
    try {
      generatedThumbnail = await generateVideoThumbnail(sourceBlob, 1);
    } catch (error) {
      console.warn("Could not generate the Reel thumbnail", error);
    }
    if (!generatedThumbnail) {
      return { error: "Could not capture a thumbnail frame from this Reel. Please try again." };
    }
  }

  // Blob/object URLs must be uploaded to storage first.
  if (/^(blob:|data:)/.test(opts.fileUrl)) {
    try {
      const blob = sourceBlob!;
      const uploadBlob = await optimizeVideoBlob(
        blob,
        (percent, detail) => opts.onProgress?.(Math.round(percent * 0.45), detail),
        (dimensions) => {
          uploadedWidth = dimensions.width;
          uploadedHeight = dimensions.height;
        },
      );
      const ext = uploadBlob.type.includes("webm") ? "webm" : "mp4";
      const path = `${uid}/${Date.now()}.${ext}`;
      const {
        url,
        storagePath,
        streamUid,
        durationSeconds,
        error: upErr,
      } = await uploadWithProgress(
        STORAGE_BUCKETS.reels,
        path,
        uploadBlob,
        uploadBlob.type || "video/mp4",
        (percent) => opts.onProgress?.(
          45 + Math.round(percent * 0.55),
        ),
        IMMUTABLE_MEDIA_CACHE_CONTROL,
        {
          cloudflareStream: true,
          requireSignedURLs: opts.audience === "close_friends",
        },
      );
      if (upErr || !url || !storagePath) {
        console.error("Reel storage upload failed", upErr);
        return { error: upErr ?? "Upload failed" };
      }
      mediaUrl = url;
      uploadedSourcePath = storagePath;
      uploadedStreamUid = streamUid ?? null;
      uploadedDurationSeconds = durationSeconds ?? null;
    } catch (e) {
      console.error("Reel upload preparation failed", e);
      return { error: e instanceof Error ? e.message : "Upload failed" };
    }
  } else {
    opts.onProgress?.(100);
  }

  const thumbnailSource = opts.thumbnail || generatedThumbnail;
  if (!thumbnailSource) {
    return { error: "A video thumbnail is required before publishing this Reel." };
  }
  const thumbnail = await uploadVideoThumbnail(
    thumbnailSource,
    uid,
    undefined,
    STORAGE_BUCKETS.thumbnails,
  );
  if (thumbnail.error || !thumbnail.url) {
    console.warn("Rendered reel thumbnail upload failed", thumbnail.error);
    return { error: thumbnail.error ?? "Thumbnail upload failed. Please try again." };
  }
  const thumbnailUrl = thumbnail.url;

  const postId = opts.id ?? crypto.randomUUID();
  const result = await writeCompat((payload) => supabase.from("posts").insert(payload as never), {
    id: postId,
    user_id: uid,
    kind: "reel",
    media_url: mediaUrl,
    cloudflare_stream_uid: uploadedStreamUid,
    video_url: uploadedSourcePath
      ? `${STORAGE_BUCKETS.reels}/${uploadedSourcePath}`
      : null,
    media_type: "video",
    thumbnail_url: thumbnailUrl,
    caption: opts.caption ?? "",
    hashtags: opts.hashtags ?? [],
    audio: opts.audio ?? null,
    allow_download: opts.allowDownload ?? true,
    paid_promotion: opts.paidPromotion ?? false,
    location: opts.location ?? null,
    link: opts.link ?? null,
    audience: opts.audience ?? "everyone",
    tagged_user_ids: opts.taggedUserIds ?? [],
    viewer_user_ids: opts.viewerUserIds ?? [],
    duration_seconds: uploadedDurationSeconds
      ? Math.round(uploadedDurationSeconds)
      : opts.durationSeconds
        ? Math.round(opts.durationSeconds)
        : null,
    original_width: uploadedWidth,
    original_height: uploadedHeight,
    source_quality_tier: sourceQualityTierFromDimensions(uploadedWidth, uploadedHeight),
  }, { kind: "type" }, uploadedSourcePath ? ["video_url"] : []);
  const error =
    uploadedSourcePath && missingColumn(result.error) === "video_url"
      ? { message: "The video source could not be saved for offline downloads. Please update the video schema and try again." }
      : result.error;
  if (error) console.error("Reel database insert failed", error);
  let pendingReview = false;
  if (!error) {
    rememberLocalMedia(mediaUrl, opts.fileUrl);
    try {
      const moderation = await reviewUploadedPublicVideoPost({
        data: { postId },
      });
      pendingReview = moderation.status !== "approved";
    } catch (moderationError) {
      console.warn("Reel safety review is pending", moderationError);
      pendingReview = true;
    }
  }
  return { error: error?.message ?? null, pendingReview: !error && pendingReview };
}

/** Publishes the selected Reel directly to Stream without a Supabase video copy. */
export async function publishDirectReel(opts: {
  file: File;
  title: string;
  optimisticId?: string;
  caption?: string;
  hashtags?: string[];
  allowDownload?: boolean;
  collaboratorUserId?: string | null;
  paidPromotion?: boolean;
  durationSeconds: number;
  originalWidth?: number | null;
  originalHeight?: number | null;
  thumbnail?: Blob | null;
  onProgress?: ProgressFn;
  signal?: AbortSignal;
}): Promise<{ error: string | null; collaborationError?: string | null; pendingReview?: boolean }> {
  const sizeError = getReelVideoSizeError(opts.file.size);
  if (sizeError) return { error: sizeError };

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) {
    console.error("Could not authorize direct reel publishing", sessionError);
    return { error: sessionError.message };
  }

  const uid = sessionData.session?.user.id;
  if (!uid) return { error: "You need to sign in to post a reel." };
  if (opts.signal?.aborted) return { error: "Upload cancelled" };
  if (opts.durationSeconds < MIN_REEL_DURATION_SECONDS) {
    return { error: MIN_REEL_DURATION_MESSAGE };
  }
  if (opts.durationSeconds > MAX_REEL_DURATION_SECONDS) {
    return { error: MAX_REEL_DURATION_MESSAGE };
  }

  let thumbnailSource: Blob | string | null = opts.thumbnail ?? null;
  if (!thumbnailSource) {
    try {
      thumbnailSource = await generateVideoThumbnail(opts.file, 1);
    } catch (error) {
      console.warn("Could not generate the direct Reel thumbnail", error);
    }
    if (!thumbnailSource) {
      return { error: "Could not capture a thumbnail frame from this Reel. Please try again." };
    }
  }

  const uploadedWidth = opts.originalWidth ?? null;
  const uploadedHeight = opts.originalHeight ?? null;
  const uploadBlob = opts.file;
  const uploadType = uploadBlob.type || "video/mp4";
  const extension =
    uploadType.split("/")[1]?.split(";")[0]?.toLowerCase() ||
    opts.file.name.split(".").pop()?.toLowerCase() ||
    "mp4";
  const path = `${uid}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;
  const {
    url: mediaUrl,
    storagePath,
    streamUid,
    durationSeconds,
    error: uploadError,
  } = await uploadWithProgress(
    STORAGE_BUCKETS.reels,
    path,
    uploadBlob,
    uploadType,
    (percent, detail) =>
      opts.onProgress?.(Math.min(88, Math.round(percent * 0.88)), detail),
    IMMUTABLE_MEDIA_CACHE_CONTROL,
    {
      cloudflareStream: true,
      cloudflareStreamOnly: true,
      fallbackToStorage: true,
      requireSignedURLs: false,
      signal: opts.signal,
    },
  );
  if (opts.signal?.aborted) return { error: "Upload cancelled" };
  if (uploadError || !mediaUrl || (!streamUid && !storagePath)) {
    console.error("Direct Reel Stream upload failed", uploadError);
    return { error: uploadError ?? "Upload failed" };
  }

  const thumbnailUpload = await uploadVideoThumbnail(
    thumbnailSource,
    uid,
    (percent, detail) => opts.onProgress?.(88 + Math.round(percent * 0.1), detail),
    STORAGE_BUCKETS.thumbnails,
    opts.signal,
  );
  if (opts.signal?.aborted) return { error: "Upload cancelled" };
  if (thumbnailUpload.error || !thumbnailUpload.url) {
    console.warn("Direct reel thumbnail upload failed", thumbnailUpload.error);
    return { error: thumbnailUpload.error ?? "Thumbnail upload failed. Please try again." };
  }
  const thumbnailUrl = thumbnailUpload.url;
  const postId = crypto.randomUUID();

  const result = await writeCompat(
    (payload) => supabase.from("posts").insert(payload as never),
    {
      id: postId,
      user_id: uid,
      kind: "reel",
      is_reel: true,
      media_url: mediaUrl,
      cloudflare_stream_uid: streamUid,
      video_url: storagePath ? `${STORAGE_BUCKETS.reels}/${storagePath}` : null,
      media_type: "video",
      thumbnail_url: thumbnailUrl,
      title: opts.title.trim(),
      caption: opts.caption?.trim() ?? "",
      hashtags: opts.hashtags ?? [],
      audio: null,
      allow_download: opts.allowDownload ?? true,
      paid_promotion: opts.paidPromotion ?? false,
      audience: "everyone",
      viewer_user_ids: [],
      duration_seconds: Math.round(durationSeconds ?? opts.durationSeconds),
      original_width: uploadedWidth,
      original_height: uploadedHeight,
    },
    { kind: "type" },
    [],
  );
  const error = result.error;
  if (error) console.error("Direct reel database insert failed", error);
  let collaborationError: string | null = null;
  let pendingReview = false;
  if (!error) {
    try {
      const moderation = await reviewUploadedPublicVideoPost({
        data: { postId },
      });
      pendingReview = moderation.status !== "approved";
    } catch (moderationError) {
      console.warn("Reel safety review is pending", moderationError);
      pendingReview = true;
    }
  }
  if (!error && !pendingReview && opts.collaboratorUserId) {
    const { error: inviteError } = await supabase.rpc("create_reel_collaboration_invite", {
      p_post_id: postId,
      p_collaborator_id: opts.collaboratorUserId,
    });
    if (inviteError) {
      collaborationError = inviteError.message;
      console.error("Direct Reel collaboration invite failed", inviteError);
    }
  }
  if (!error && !pendingReview) {
    announcePublishedPost({
      id: postId,
      kind: "reel",
      mediaType: "video",
      optimisticId: opts.optimisticId,
    });
  } else if (!error) {
    removeOptimisticPost(opts.optimisticId);
    if (opts.collaboratorUserId) {
      collaborationError = "The collaboration invite was not sent because the Reel is awaiting safety review.";
    }
  }
  if (!opts.signal?.aborted) opts.onProgress?.(100);
  return { error: error?.message ?? null, collaborationError, pendingReview: !error && pendingReview };
}

/** Uploads a photo/video and inserts it into the posts table (kind = "post"). */
export async function publishPost(opts: {
  fileUrl: string;
  file?: Blob | null;
  thumbnail?: Blob | string | null;
  mediaType: "image" | "video";
  caption?: string;
  hashtags?: string[];
  location?: string | null;
  allowDownload?: boolean;
  audience?: "everyone" | "close_friends";
  onProgress?: ProgressFn;
  signal?: AbortSignal;
}): Promise<{ error: string | null; pendingReview?: boolean }> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) {
    console.error("Could not authorize post publishing", sessionError);
    return { error: sessionError.message };
  }
  const uid = sessionData.session?.user.id;
  if (!uid) return { error: "You need to sign in to create a post." };
  if (opts.signal?.aborted) return { error: "Upload cancelled" };

  let mediaUrl = opts.fileUrl;
  let uploadedSourcePath: string | null = null;
  let uploadedStreamUid: string | null = null;
  let uploadedDurationSeconds: number | null = null;
  let sourceBlob: Blob | null = opts.file ?? null;
  if (
    opts.mediaType === "video" &&
    !sourceBlob &&
    /^(blob:|data:)/.test(opts.fileUrl)
  ) {
    try {
      const response = await fetch(opts.fileUrl, { signal: opts.signal });
      if (!response.ok) return { error: "Could not read the selected video." };
      sourceBlob = await response.blob();
    } catch (error) {
      console.error("Could not read the selected video for its thumbnail", error);
      return { error: "Could not prepare a thumbnail for this video." };
    }
  }

  let thumbnailSource: Blob | string | null = opts.thumbnail ?? null;
  if (opts.mediaType === "video" && !thumbnailSource) {
    if (!sourceBlob) {
      return { error: "A video thumbnail is required before publishing this post." };
    }
    try {
      thumbnailSource = await generateVideoThumbnail(sourceBlob, 1);
    } catch (error) {
      console.warn("Could not generate the video post thumbnail", error);
    }
    if (!thumbnailSource) {
      return { error: "Could not capture a thumbnail frame from this video. Please try again." };
    }
  }

  if (/^(blob:|data:)/.test(opts.fileUrl)) {
    try {
      const blob = sourceBlob ?? await (await fetch(opts.fileUrl, { signal: opts.signal })).blob();
      sourceBlob = blob;
      const type = blob.type || (opts.mediaType === "video" ? "video/mp4" : "image/jpeg");
      const uploadBlob = opts.mediaType === "video"
        ? await optimizeVideoBlob(
            blob,
            (percent, detail) => opts.onProgress?.(Math.round(percent * 0.45), detail),
          )
        : blob;
      const uploadType = uploadBlob.type || type;
      const ext = uploadType.split("/")[1]?.split(";")[0] || (opts.mediaType === "video" ? "mp4" : "jpg");
      const path = `${uid}/post-${Date.now()}.${ext}`;
      const {
        url,
        storagePath,
        streamUid,
        durationSeconds,
        error: upErr,
      } = await uploadWithProgress(
        STORAGE_BUCKETS.videos,
        path,
        uploadBlob,
        uploadType,
        (percent) => opts.onProgress?.(
          opts.mediaType === "video" ? 45 + Math.round(percent * 0.55) : percent,
        ),
        opts.mediaType === "video" ? IMMUTABLE_MEDIA_CACHE_CONTROL : undefined,
        opts.mediaType === "video"
          ? {
              cloudflareStream: true,
              requireSignedURLs: opts.audience === "close_friends",
              fallbackToStorage: opts.audience === "everyone",
              signal: opts.signal,
            }
          : { signal: opts.signal },
      );
      if (opts.signal?.aborted) return { error: "Upload cancelled" };
      if (upErr || !url || (opts.mediaType === "video" && !storagePath)) {
        console.error("Post storage upload failed", upErr);
        return { error: upErr ?? "Upload failed" };
      }
      mediaUrl = url;
      uploadedSourcePath = storagePath ?? null;
      uploadedStreamUid = streamUid ?? null;
      uploadedDurationSeconds = durationSeconds ?? null;
    } catch (e) {
      console.error("Post upload preparation failed", e);
      return { error: e instanceof Error ? e.message : "Upload failed" };
    }
  } else {
    opts.onProgress?.(100);
  }
  if (opts.signal?.aborted) return { error: "Upload cancelled" };

  let thumbnailUrl: string | null = null;
  if (opts.mediaType === "video") {
    if (!thumbnailSource) {
      return { error: "A video thumbnail is required before publishing this post." };
    }
    const thumbnail = await uploadVideoThumbnail(
      thumbnailSource,
      uid,
      undefined,
      STORAGE_BUCKETS.thumbnails,
      opts.signal,
    );
    if (opts.signal?.aborted) return { error: "Upload cancelled" };
    if (thumbnail.error || !thumbnail.url) {
      console.warn("Post thumbnail upload failed", thumbnail.error);
      return { error: thumbnail.error ?? "Thumbnail upload failed. Please try again." };
    }
    thumbnailUrl = thumbnail.url;
  }

  const postId = opts.mediaType === "video" ? crypto.randomUUID() : null;
  const result = await writeCompat((payload) => supabase.from("posts").insert(payload as never), {
    ...(postId ? { id: postId } : {}),
    user_id: uid,
    kind: "post",
    media_url: mediaUrl,
    cloudflare_stream_uid: uploadedStreamUid,
    video_url: uploadedSourcePath
      ? `${STORAGE_BUCKETS.videos}/${uploadedSourcePath}`
      : null,
    media_type: opts.mediaType,
    thumbnail_url: thumbnailUrl,
    caption: opts.caption ?? "",
    hashtags: opts.hashtags ?? [],
    location: opts.location ?? null,
    allow_download: opts.allowDownload ?? true,
    audience: opts.audience ?? "everyone",
    duration_seconds: uploadedDurationSeconds != null
      ? Math.round(uploadedDurationSeconds)
      : null,
    tagged_user_ids: [],
    viewer_user_ids: [],
  }, { kind: "type" }, uploadedSourcePath ? ["video_url"] : []);
  const error =
    uploadedSourcePath &&
    missingColumn(result.error) === "video_url"
      ? { message: "The video source could not be saved for offline downloads. Please update the video schema and try again." }
      : result.error;
  let pendingReview = false;
  if (error) {
    console.error("Post database insert failed", error);
  } else {
    rememberLocalMedia(mediaUrl, opts.fileUrl);
    if (postId && opts.mediaType === "video") {
      try {
        const moderation = await reviewUploadedPublicVideoPost({
          data: { postId },
        });
        pendingReview = moderation.status !== "approved";
      } catch (moderationError) {
        console.warn("Video post safety review is pending", moderationError);
        pendingReview = true;
      }
      if (!pendingReview) {
        announcePublishedPost({ id: postId, kind: "post", mediaType: "video" });
      }
    }
  }
  return { error: error?.message ?? null, pendingReview: !error && pendingReview };
}

type ConversationRow = {
  id: string;
  auto_delete_setting?: string | null;
};

export async function ensureThreadConversation(
  threadId: string,
  pair: [string, string],
): Promise<ConversationRow | null> {
  const [participantOneId, participantTwoId] = [...pair].sort();
  const existing = await supabase
    .from("conversations" as never)
    .select("id,auto_delete_setting" as never)
    .eq("thread_id" as never, threadId)
    .maybeSingle();
  if (!existing.error && existing.data) {
    return existing.data as unknown as ConversationRow;
  }
  if (existing.error && !/thread_id|schema cache|does not exist/i.test(existing.error.message)) {
    console.error("[social-chat] conversation lookup failed", existing.error);
    return null;
  }

  const created = await supabase
    .from("conversations" as never)
    .upsert({
      thread_id: threadId,
      participant_one_id: participantOneId,
      participant_two_id: participantTwoId,
      auto_delete_setting: "off",
    } as never, { onConflict: "thread_id" })
    .select("id,auto_delete_setting" as never)
    .maybeSingle();
  if (created.error || !created.data) {
    console.error("[social-chat] conversation create failed", created.error);
    return null;
  }
  return created.data as unknown as ConversationRow;
}

type ChatThreadEntryPrefetch = {
  ownerId: string;
  threadId: string;
  conversationId: string | null;
  page: Promise<PublicMessageRow[]>;
  cleanup: Promise<Awaited<ReturnType<typeof deleteViewedSocialMessagesOnExit>> | null> | null;
  timer: ReturnType<typeof setTimeout>;
};

const chatThreadEntryPrefetches = new Map<string, ChatThreadEntryPrefetch>();

function chatThreadEntryPrefetchKey(ownerId: string, threadId: string) {
  return `${ownerId}:${threadId}`;
}

function pairForChatEntry(threadId: string, ownerId: string): [string, string] | null {
  const pair = dmThreadPair(threadId);
  if (pair) return pair.includes(ownerId) ? pair : null;
  const peerId = immediateChatPeerId(threadId, ownerId);
  return peerId ? [ownerId, peerId] : null;
}

/** Start the read-only first-page fetch while the user is pressing a chat row. */
export function primeChatThreadMessages(threadId: string, ownerId: string) {
  if (typeof window === "undefined" || !threadId || !ownerId) return null;
  const pair = pairForChatEntry(threadId, ownerId);
  if (!pair) return null;

  const key = chatThreadEntryPrefetchKey(ownerId, threadId);
  const existing = chatThreadEntryPrefetches.get(key);
  if (existing) return existing;

  const hintKey = chatConversationHintKey(threadId, ownerId);
  const hint = hintKey ? cacheGet<unknown>(hintKey) : null;
  const conversationId =
    typeof hint === "string" && UUID_RE.test(hint) ? hint : null;
  const page = queryThreadMessageRows(threadId, pair, conversationId);
  // A user can long-press a row instead of opening it; keep the early read
  // handled until either the route consumes it or the short TTL expires.
  void page.catch(() => undefined);

  const entry = {
    ownerId,
    threadId,
    conversationId,
    page,
    cleanup: null,
    timer: setTimeout(() => {
      if (chatThreadEntryPrefetches.get(key) === entry) {
        chatThreadEntryPrefetches.delete(key);
      }
    }, 12_000),
  } satisfies ChatThreadEntryPrefetch;
  chatThreadEntryPrefetches.set(key, entry);
  return entry;
}

/** Begin the existing participant-checked Vanish cleanup on an intentional open. */
export function primeChatThreadOpen(threadId: string, ownerId: string) {
  const entry = primeChatThreadMessages(threadId, ownerId);
  if (!entry || !entry.conversationId || entry.cleanup) return entry;
  entry.cleanup = deleteViewedSocialMessagesOnExit({
    data: { conversationId: entry.conversationId },
  }).catch((cause) => {
    console.warn("[social-chat] entry Vanish cleanup failed", cause);
    return null;
  });
  return entry;
}

function getChatThreadEntryPrefetch(
  threadId: string,
  ownerId: string,
  conversationId: string | null,
) {
  const entry = chatThreadEntryPrefetches.get(
    chatThreadEntryPrefetchKey(ownerId, threadId),
  );
  if (
    !entry ||
    (conversationId && entry.conversationId && conversationId !== entry.conversationId)
  ) {
    return null;
  }
  // Keep the shared promises briefly so a StrictMode effect replay or route
  // remount reuses them rather than issuing a second page read or cleanup.
  return entry;
}

/** Live unread incoming-message count for the authenticated user. */
export function useUnreadMessageCount() {
  const [count, setCount] = useState(0);
  const meRef = useRef<string | null>(null);
  const unreadByThreadRef = useRef(new Map<string, number>());
  const openedThreadsRef = useRef(new Set<string>());

  const visibleUnreadCount = useCallback(() => {
    let total = 0;
    unreadByThreadRef.current.forEach((threadCount, threadId) => {
      if (!openedThreadsRef.current.has(threadId)) total += threadCount;
    });
    return total;
  }, []);

  const reload = useCallback(async () => {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const uid = sessionData.session?.user.id ?? null;
      if (meRef.current !== uid) {
        unreadByThreadRef.current.clear();
        openedThreadsRef.current.clear();
      }
      meRef.current = uid;
      if (!uid) {
        setCount(0);
        return;
      }

      const { data, error } = await supabase
        .from("messages" as never)
        .select("sender_id" as never)
        .eq("receiver_id" as never, uid)
        .eq("is_read" as never, false);
      if (error) return;
      const nextCounts = new Map<string, number>();
      for (const value of (Array.isArray(data) ? data : []) as unknown[]) {
        if (!value || typeof value !== "object") continue;
        const senderId = (value as Record<string, unknown>).sender_id;
        if (typeof senderId !== "string" || !senderId) continue;
        const threadId = dmThreadId(uid, senderId);
        nextCounts.set(threadId, (nextCounts.get(threadId) ?? 0) + 1);
      }
      unreadByThreadRef.current = nextCounts;
      openedThreadsRef.current.forEach((threadId) => {
        if (!nextCounts.has(threadId)) openedThreadsRef.current.delete(threadId);
      });
      setCount(visibleUnreadCount());
    } catch (cause) {
      console.warn("[social-chat] unread refresh failed", cause);
    }
  }, [visibleUnreadCount]);

  useEffect(() => {
    let alive = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let retryCount = 0;
    const refresh = () => {
      if (!alive) return;
      try {
        void reload();
      } catch (cause) {
        console.warn("[social-chat] unread refresh handler failed", cause);
      }
    };
    const scheduleRetry = () => {
      if (!alive || retry) return;
      const delay = Math.min(15_000, 1000 * 2 ** Math.min(retryCount, 4));
      retryCount += 1;
      retry = setTimeout(() => {
        retry = null;
        subscribe();
      }, delay);
    };
    const subscribe = () => {
      if (!alive) return;
      try {
        const nextChannel = supabase
          .channel(`chat-unread-${Math.random().toString(36).slice(2)}`)
          .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, (payload) => {
            if (!alive || channel !== nextChannel) return;
            try {
              const row = (payload.new ?? payload.old) as { receiver_id?: unknown } | null;
              if (typeof row?.receiver_id === "string" && row.receiver_id === meRef.current) {
                refresh();
              }
            } catch (cause) {
              console.warn("[social-chat] unread realtime handler failed", cause);
            }
          });
        channel = nextChannel;
        nextChannel.subscribe((status) => {
          if (!alive || channel !== nextChannel) return;
          try {
            if (status === "SUBSCRIBED") {
              retryCount = 0;
              refresh();
              return;
            }
            if (!["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) return;
            channel = null;
            cleanupChatRealtimeChannel(nextChannel, "unread listener reconnect");
            scheduleRetry();
          } catch (cause) {
            console.warn("[social-chat] unread status handler failed", cause);
            channel = null;
            cleanupChatRealtimeChannel(nextChannel, "unread listener status failure");
            scheduleRetry();
          }
        });
      } catch (cause) {
        console.warn("[social-chat] unread subscription setup failed", cause);
        const failed = channel;
        channel = null;
        if (failed) cleanupChatRealtimeChannel(failed, "unread listener setup failure");
        scheduleRetry();
      }
    };
    refresh();
    subscribe();
    const onLocalRead = () => refresh();
    const onThreadOpened = (event: Event) => {
      try {
        const detail = (event as CustomEvent<{ threadId?: string }>).detail;
        if (!detail?.threadId) return;
        openedThreadsRef.current.add(detail.threadId);
        setCount(visibleUnreadCount());
        refresh();
      } catch (cause) {
        console.warn("[social-chat] thread-opened handler failed", cause);
      }
    };
    const onReadFailed = (event: Event) => {
      try {
        const detail = (event as CustomEvent<{ threadId?: string }>).detail;
        if (detail?.threadId) openedThreadsRef.current.delete(detail.threadId);
        setCount(visibleUnreadCount());
        refresh();
      } catch (cause) {
        console.warn("[social-chat] read-failed handler failed", cause);
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const onAuthChange = () => refresh();
    window.addEventListener("yw:chat-unread-changed", onLocalRead);
    window.addEventListener("yw:chat-thread-opened", onThreadOpened);
    window.addEventListener("yw:chat-read-failed", onReadFailed);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    const { data: auth } = supabase.auth.onAuthStateChange(onAuthChange);
    return () => {
      window.removeEventListener("yw:chat-unread-changed", onLocalRead);
      window.removeEventListener("yw:chat-thread-opened", onThreadOpened);
      window.removeEventListener("yw:chat-read-failed", onReadFailed);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
      alive = false;
      if (retry) clearTimeout(retry);
      try {
        auth.subscription.unsubscribe();
      } catch (cause) {
        console.warn("[social-chat] unread auth listener cleanup failed", cause);
      }
      if (channel) cleanupChatRealtimeChannel(channel, "unread listener cleanup");
      channel = null;
    };
  }, [reload, visibleUnreadCount]);

  return count;
}

/** Best-effort Realtime teardown; cleanup must never reject into React. */
export function cleanupChatRealtimeChannel(
  channel: ReturnType<typeof supabase.channel>,
  source: string,
) {
  try {
    void Promise.resolve(channel.unsubscribe()).catch((cause) => {
      console.warn(`[social-chat] ${source} unsubscribe failed`, cause);
    });
  } catch (cause) {
    console.warn(`[social-chat] ${source} unsubscribe threw`, cause);
  }
  try {
    void Promise.resolve(supabase.removeChannel(channel)).catch((cause) => {
      console.warn(`[social-chat] ${source} channel removal failed`, cause);
    });
  } catch (cause) {
    console.warn(`[social-chat] ${source} channel removal threw`, cause);
  }
}

function sendChatBroadcastSafely(
  channel: ReturnType<typeof supabase.channel> | null,
  event: string,
  payload: Record<string, unknown>,
  source: string,
) {
  if (!channel) return;
  try {
    void Promise.resolve(channel.send({ type: "broadcast", event, payload })).catch((cause) => {
      console.warn(`[social-chat] ${source} broadcast failed`, cause);
    });
  } catch (cause) {
    console.warn(`[social-chat] ${source} broadcast threw`, cause);
  }
}

function maintainChatBroadcastSubscription(
  topic: string,
  event: string,
  source: string,
  onPayload: (payload: Record<string, unknown>) => void,
  onChannelChange?: (channel: ReturnType<typeof supabase.channel> | null) => void,
) {
  let alive = true;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let retryCount = 0;
  let channel: ReturnType<typeof supabase.channel> | null = null;

  const scheduleRetry = () => {
    if (!alive || retry) return;
    const delay = Math.min(15_000, 1000 * 2 ** Math.min(retryCount, 4));
    retryCount += 1;
    retry = setTimeout(() => {
      retry = null;
      subscribe();
    }, delay);
  };

  const subscribe = () => {
    if (!alive) return;
    try {
      const nextChannel = supabase.channel(topic).on("broadcast", { event }, ({ payload }) => {
        if (!alive || channel !== nextChannel) return;
        try {
          const safePayload =
            payload && typeof payload === "object"
              ? (payload as Record<string, unknown>)
              : {};
          onPayload(safePayload);
        } catch (cause) {
          console.error(`[social-chat] ${source} handler failed`, cause);
        }
      });
      channel = nextChannel;
      onChannelChange?.(nextChannel);
      nextChannel.subscribe((status) => {
        if (!alive || channel !== nextChannel) return;
        try {
          if (status === "SUBSCRIBED") {
            retryCount = 0;
            return;
          }
          if (!["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) return;
          channel = null;
          onChannelChange?.(null);
          cleanupChatRealtimeChannel(nextChannel, `${source} reconnect`);
          scheduleRetry();
        } catch (cause) {
          console.error(`[social-chat] ${source} status handler failed`, cause);
          channel = null;
          onChannelChange?.(null);
          cleanupChatRealtimeChannel(nextChannel, `${source} status failure`);
          scheduleRetry();
        }
      });
    } catch (cause) {
      console.error(`[social-chat] ${source} subscription setup failed`, cause);
      const failed = channel;
      channel = null;
      onChannelChange?.(null);
      if (failed) cleanupChatRealtimeChannel(failed, `${source} setup failure`);
      scheduleRetry();
    }
  };

  subscribe();
  return () => {
    alive = false;
    if (retry) clearTimeout(retry);
    const current = channel;
    channel = null;
    onChannelChange?.(null);
    if (current) cleanupChatRealtimeChannel(current, `${source} cleanup`);
  };
}

/** Live public.messages records for the canonical two-person route id. */
export function useThreadMessages(
  threadId: string,
  _opts: { staleTime?: number; initialUserId?: string | null } = {},
) {
  const initialUserId = _opts.initialUserId ?? null;
  const pair = useMemo(() => dmThreadPair(threadId), [threadId]);
  // A conversation ID is a lookup hint, not an authorization/settings cache.
  // Fresh settings can start alongside the conversation lookup on repeat opens.
  const entryConversationId = useMemo(() => {
    const key = chatConversationHintKey(threadId, initialUserId);
    const value = key ? cacheGet<unknown>(key) : null;
    return typeof value === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
      ? value : null;
  }, [threadId, initialUserId]);
  const cacheProtection = useThreadCachePolicy(threadId);
  const initialCachedMessagesRef = useRef<DbMessage[] | null>(null);
  if (initialCachedMessagesRef.current === null) {
    initialCachedMessagesRef.current = normalizeCachedThreadRows(
      loadCachedThreadSync<unknown>(`social:${threadId}`) ??
        cacheGet<unknown>(`thread:${threadId}`) ??
        [],
      pair,
    ).slice(-PAGE_SIZE);
  }
  const initialCachedMessages = initialCachedMessagesRef.current ?? [];
  const [messages, setMessages] = useState<DbMessage[]>(initialCachedMessages);
  const [messagesThreadId, setMessagesThreadId] = useState(threadId);
  const messagesThreadIdRef = useRef(threadId);
  const threadIdRef = useRef(threadId);
  threadIdRef.current = threadId;
  const [conversationState, setConversationState] = useState<{ threadId: string; id: string | null }>({
    threadId,
    id: entryConversationId,
  });
  const conversationId = conversationState.threadId === threadId ? conversationState.id : entryConversationId;
  const conversationIdRef = useRef<string | null>(conversationId);
  conversationIdRef.current = conversationId;
  const [me, setMe] = useState<string | null>(initialUserId);
  const [loading, setLoading] = useState(initialCachedMessages.length === 0);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreLockRef = useRef<symbol | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState<string | null>(pair ? null : "Invalid chat address.");
  const messagesRef = useRef<DbMessage[]>([]);
  const meRef = useRef<string | null>(initialUserId);
  const clearChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const deletionChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const hiddenChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const clearGenerationRef = useRef(0);
  const threadCacheGeneration = clearGenerationRef.current;
  const cacheHydrationKey = JSON.stringify([
    threadId, cacheProtection.ownerId, cacheProtection.phase,
  ]);
  const [hydratedCacheKey, setHydratedCacheKey] = useState<string | null>(null);
  const afterViewTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const exitCleanupTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    if (
      threadCacheGeneration !== clearGenerationRef.current ||
      messagesThreadId !== threadId ||
      threadIdRef.current !== threadId
    ) return;
    messagesRef.current = messages;
    // Mount/reset starts with [] while IndexedDB and protection resolve.
    // Never let that placeholder overwrite the history we are about to read.
    if (!canPersistChatSnapshot({
      phase: cacheProtection.phase,
      cacheOwnerId: cacheProtection.ownerId,
      viewerId: meRef.current,
      hydrationComplete: hydratedCacheKey === cacheHydrationKey,
      loading,
      messageCount: messages.length,
    })) return;
    const retained = messages.filter((m) => !m.id.startsWith("tmp-")).slice(-PAGE_SIZE);
    cacheSet(`thread:${threadId}`, retained);
    saveCachedThread(`social:${threadId}`, retained);
  }, [cacheProtection, messages, messagesThreadId, threadId, threadCacheGeneration,
    hydratedCacheKey, cacheHydrationKey, loading]);

  useEffect(() => {
    const cachedRows = normalizeCachedThreadRows(
      loadCachedThreadSync<unknown>(`social:${threadId}`) ??
        cacheGet<unknown>(`thread:${threadId}`) ??
        [],
      pair,
    ).slice(-PAGE_SIZE);
    messagesThreadIdRef.current = threadId;
    setMessagesThreadId(threadId);
    messagesRef.current = cachedRows;
    setMessages(cachedRows);
    setLoading(cachedRows.length === 0);
    setLoadingMore(false);
    loadingMoreLockRef.current = null;
    setHasMore(true);
    setError(pair ? null : "Invalid chat address.");
    // Retain the participant-scoped conversation hint while the authenticated
    // bootstrap refreshes it; dropping it here restarts protection/settings
    // reads and leaves Android on the opening shell unnecessarily.
    conversationIdRef.current = entryConversationId;
    setConversationState({ threadId, id: entryConversationId });
  }, [pair, threadId]);

  useEffect(() => {
    if (cacheProtection.phase !== "plain" && cacheProtection.phase !== "protected") return;
    let cancelled = false;
    const cacheReadGeneration = clearGenerationRef.current;
    const cachedSync = normalizeCachedThreadRows(
      loadCachedThreadSync<unknown>(`social:${threadId}`) ??
        cacheGet<unknown>(`thread:${threadId}`) ??
        [],
      pair,
    ).slice(-PAGE_SIZE);
    if (cachedSync.length && !messagesRef.current.length) {
      messagesRef.current = cachedSync;
      setMessages((current) => current.length ? current : cachedSync);
    }
    void loadCachedThread<unknown>(`social:${threadId}`).then((rows) => {
      if (
        cancelled ||
        cacheReadGeneration !== clearGenerationRef.current ||
        threadIdRef.current !== threadId ||
        messagesThreadIdRef.current !== threadId ||
        !rows?.length
      ) return;
      const safeRows = normalizeCachedThreadRows(rows, pair, meRef.current).slice(-PAGE_SIZE);
      setMessages((current) => {
        if (
          cacheReadGeneration !== clearGenerationRef.current ||
          threadIdRef.current !== threadId ||
          messagesThreadIdRef.current !== threadId ||
          current.length
        ) return current;
        messagesRef.current = safeRows;
        return safeRows;
      });
      setLoading(false);
    }).catch((cause) => {
      if (!cancelled) console.warn("[social-chat] protected cache load failed", cause);
    }).finally(() => {
      if (
        !cancelled &&
        threadIdRef.current === threadId
      ) setHydratedCacheKey(cacheHydrationKey);
    });
    return () => {
      cancelled = true;
    };
  }, [cacheProtection, pair, threadId, cacheHydrationKey]);

  const belongs = useCallback((row: PublicMessageRow) => !!pair &&
    ((row.sender_id === pair[0] && row.receiver_id === pair[1]) || (row.sender_id === pair[1] && row.receiver_id === pair[0])), [pair]);
  const merge = useCallback((rows: PublicMessageRow[], hideConsumedAfterView = false) => setMessages((prev) => {
    if (threadIdRef.current !== threadId || messagesThreadIdRef.current !== threadId) return prev;
    const next = new Map(prev.map((m) => [m.id, m]));
    rows
      .filter(belongs)
      .filter((row) => isRenderablePublicMessage(
        row,
        meRef.current,
        Date.now(),
        hideConsumedAfterView,
      ))
      .map(toDbMessage)
      .forEach((m) => next.set(m.id, m));
    return [...next.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));
  }), [belongs, threadId]);
  const queryRows = useCallback((before?: string, conversationIdOverride?: string | null) => {
    const targetConversationId =
      conversationIdOverride === undefined ? conversationIdRef.current : conversationIdOverride;
    return queryThreadMessageRows(threadId, pair, targetConversationId, before);
  }, [pair, threadId]);
  const load = useCallback(async (
    conversationIdOverride?: string | null,
    hideConsumedAfterView = false,
    prefetchedRows?: Promise<PublicMessageRow[] | null>,
  ) => {
    const requestThreadId = threadId;
    if (!pair) {
      if (threadIdRef.current === requestThreadId) setLoading(false);
      return;
    }
    const generation = clearGenerationRef.current;
    try {
      const rows = await (prefetchedRows ?? queryRows(undefined, conversationIdOverride));
      if (threadIdRef.current !== requestThreadId || messagesThreadIdRef.current !== requestThreadId) return;
      if (rows === null) return;
      if (generation !== clearGenerationRef.current) return;
      if (rows.length === 0) {
        // An empty server result is authoritative after Clear Chat. Do not
        // merge an old local cache back into the thread on the next visit.
        clearGenerationRef.current += 1;
        const pendingMessages = messagesRef.current.filter((message) =>
          message.id.startsWith("tmp-"),
        );
        messagesRef.current = pendingMessages;
        setMessages(pendingMessages);
        cacheDelete(`thread:${threadId}`);
        void clearCachedThread(`social:${threadId}`, meRef.current).catch((cause) => {
          console.error("[social-chat] stale cache cleanup failed after empty sync", cause);
        });
        setHasMore(false);
      } else {
        merge(rows, hideConsumedAfterView);
        setHasMore(rows.length >= PAGE_SIZE);
      }
      setError(null);
    } catch (cause) {
      if (threadIdRef.current !== requestThreadId) return;
      console.error("[social-chat] message load failed", cause);
      setError(cause instanceof Error ? cause.message : "Couldn't load messages.");
    }
    finally {
      if (threadIdRef.current === requestThreadId) setLoading(false);
    }
  }, [pair, queryRows, merge, threadId]);
  const loadOlder = useCallback(async () => {
    if (
      loadingMoreLockRef.current ||
      messagesThreadIdRef.current !== threadId ||
      threadIdRef.current !== threadId
    ) return;
    const oldest = messagesRef.current.filter((m) => !m.id.startsWith("tmp-")).sort((a, b) => a.created_at.localeCompare(b.created_at))[0]?.created_at;
    if (!oldest || loadingMore || !hasMore) return;
    const requestThreadId = threadId;
    const generation = clearGenerationRef.current;
    const requestLock = Symbol("load-older");
    loadingMoreLockRef.current = requestLock;
    setLoadingMore(true);
    try {
      const rows = await queryRows(oldest);
      if (threadIdRef.current !== requestThreadId || messagesThreadIdRef.current !== requestThreadId) return;
      if (rows === null) return;
      if (generation !== clearGenerationRef.current) return;
       merge(rows);
      setHasMore(rows.length >= PAGE_SIZE);
      setError(null);
    } catch (cause) {
      if (threadIdRef.current !== requestThreadId) return;
      console.error("[social-chat] older message load failed", cause);
      setError(cause instanceof Error ? cause.message : "Couldn't load older messages.");
    }
    finally {
      if (loadingMoreLockRef.current === requestLock) {
        loadingMoreLockRef.current = null;
        if (threadIdRef.current === requestThreadId) setLoadingMore(false);
      }
    }
  }, [queryRows, merge, loadingMore, hasMore, messagesThreadIdRef, threadId]);

  const loadRef = useRef(load);
  loadRef.current = load;
  const belongsRef = useRef(belongs);
  belongsRef.current = belongs;
  const mergeRef = useRef(merge);
  mergeRef.current = merge;

  useEffect(() => {
    let alive = true;
    const bootstrap = async () => {
      try {
        const sessionUserId = initialUserId ??
          (await supabase.auth.getSession()).data.session?.user.id ?? null;
        if (!alive || threadIdRef.current !== threadId) return;
        const id = sessionUserId;
        meRef.current = id;
        setMe(id);
        if (id && pair) {
          const clearGenerationAtEntry = clearGenerationRef.current;
          const entryPrefetch = getChatThreadEntryPrefetch(
            threadId,
            id,
            entryConversationId,
          );
          // A tap on the inbox row may already have started the same RLS-backed
          // page read and the normal participant-checked Vanish cleanup.
          const earlyPage = prefetchChatEntry(
            () => entryPrefetch?.page ?? queryRows(undefined, entryConversationId),
            (permanentRows) => {
              if (
                !alive ||
                threadIdRef.current !== threadId ||
                messagesThreadIdRef.current !== threadId ||
                clearGenerationAtEntry !== clearGenerationRef.current
              ) return;
              // Entry cleanup deletes viewed after_view rows, never explicit
              // permanent rows. Do not make ordinary history wait for
              // its authenticated storage purge + RPC round trips.
              // Android capture protection and Secret Lock still gate rendering.
              merge(permanentRows, true);
            },
          );
          const earlyCleanup = entryPrefetch?.cleanup ?? (entryConversationId
            ? deleteViewedSocialMessagesOnExit({
                data: { conversationId: entryConversationId },
              }).catch((cause) => {
                console.warn("[social-chat] entry Vanish cleanup failed", cause);
                return null;
              })
            : null);
          // The inbox primes this routing hint from a participant-scoped
          // messages query. Reuse it on open instead of doing a second
          // conversations lookup before releasing the already-started page
          // read. RLS and the existing authenticated settings/cleanup calls
          // remain the authorization boundary.
          const conversation = entryConversationId
            ? { id: entryConversationId }
            : await ensureThreadConversation(threadId, pair);
          if (!alive || threadIdRef.current !== threadId) return;
          const resolvedConversationId = conversation?.id ?? null;
          const hintKey = chatConversationHintKey(threadId, sessionUserId);
          if (hintKey) {
            if (resolvedConversationId) cacheSet(hintKey, resolvedConversationId);
            else cacheDelete(hintKey);
          }
          conversationIdRef.current = resolvedConversationId;
          setConversationState({ threadId, id: resolvedConversationId });
          const finishInitialPage = resolvedConversationId
            ? entryConversationId === null || resolvedConversationId === entryConversationId
              ? earlyPage
              : prefetchChatEntry(() => queryRows(undefined, resolvedConversationId))
            : null;
          const cleanupDeletedMessageIds = new Set<string>();
          // Clear viewed Vanish rows on entry before hydrating either cache or
          // the server response. This is intentionally the authenticated
          // Social Chat cleanup path, not a client-side delete shortcut.
          if (resolvedConversationId) {
            try {
              const cleanup = earlyCleanup && resolvedConversationId === entryConversationId
                ? await earlyCleanup
                : await deleteViewedSocialMessagesOnExit({
                    data: { conversationId: resolvedConversationId },
                  });
              if (!cleanup) throw new Error("Vanish cleanup did not complete.");
              const deletedIds = new Set(cleanup.deletedMessageIds);
              deletedIds.forEach((deletedId) => cleanupDeletedMessageIds.add(deletedId));
              if (deletedIds.size) {
                const cachedSnapshot =
                  loadCachedThreadSync<unknown>(`social:${threadId}`) ??
                    cacheGet<unknown>(`thread:${threadId}`);
                // A pending protection policy can hide the cache temporarily.
                // Missing/unread history must not be mistaken for an empty one.
                if (cachedSnapshot != null) {
                  const cachedRows = normalizeCachedThreadRows(
                    cachedSnapshot, pair,
                  ).filter((message) => !deletedIds.has(message.id));
                  cacheSet(`thread:${threadId}`, cachedRows);
                  saveCachedThread(`social:${threadId}`, cachedRows);
                }
                if (messagesThreadIdRef.current === threadId) {
                  messagesRef.current = messagesRef.current.filter(
                    (message) => !deletedIds.has(message.id),
                  );
                  setMessages(messagesRef.current);
               }
             }
            } catch (cause) {
              console.warn("[social-chat] entry Vanish cleanup failed", cause);
           }
          }
          if (!alive || threadIdRef.current !== threadId) return;
          const cleanedRows = finishInitialPage &&
            clearGenerationAtEntry === clearGenerationRef.current
            ? finishInitialPage(new Set(cleanupDeletedMessageIds))
            : undefined;
          void load(resolvedConversationId, true, cleanedRows);
        } else {
          conversationIdRef.current = null;
          setConversationState({ threadId, id: null });
           void load(null, true);
        }
      } catch (cause) {
        console.error("[social-chat] session/bootstrap failed", cause);
        if (alive && threadIdRef.current === threadId) setLoading(false);
      }
    };
    void bootstrap();
    return () => {
      alive = false;
    };
  }, [threadId, pair, load, initialUserId, entryConversationId, queryRows, merge]);

  useEffect(() => {
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let retryCount = 0;
    let hasSubscribedBefore = false;
    const scheduleRetry = () => {
      if (!alive || retry) return;
      const delay = Math.min(15_000, 1000 * 2 ** Math.min(retryCount, 4));
      retryCount += 1;
      retry = setTimeout(() => {
        retry = null;
        subscribe();
      }, delay);
    };
    const subscribe = () => {
      if (!alive) return;
      try {
        const nextChannel = supabase
          .channel(`social-messages-${threadId}-${Math.random().toString(36).slice(2)}`)
          .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, (payload) => {
            if (!alive || channel !== nextChannel || threadIdRef.current !== threadId) return;
            try {
              if (!payload || typeof payload !== "object") return;
              const eventType = payload.eventType;
              if (
                eventType !== "INSERT" &&
                eventType !== "UPDATE" &&
                eventType !== "DELETE"
              ) {
                return;
              }
              const candidate =
                eventType === "DELETE" ? payload.old : payload.new;
              if (
                !candidate ||
                typeof candidate !== "object" ||
                Array.isArray(candidate)
              ) {
                return;
              }
              const row = candidate as PublicMessageRow;
              if (typeof row.id !== "string" || !row.id.trim()) return;
              const rowId = row.id;
              if (eventType === "DELETE") {
                if (!messagesRef.current.some((message) => message.id === rowId)) return;
                clearGenerationRef.current += 1;
                messagesRef.current = messagesRef.current.filter((message) => message.id !== rowId);
                setMessages(messagesRef.current);
                cacheSet(`thread:${threadId}`, messagesRef.current);
                saveCachedThread(`social:${threadId}`, messagesRef.current);
                return;
              }
              if (!belongsRef.current(row)) return;
              if (!isRenderablePublicMessage(row, meRef.current)) {
                setMessages((prev) => {
                  if (messagesThreadIdRef.current !== threadId) return prev;
                  return prev.filter((message) => message.id !== rowId);
                });
              } else {
                mergeRef.current([row]);
              }
            } catch (cause) {
              console.error("[social-chat] realtime message handler failed", cause);
              if (alive && threadIdRef.current === threadId) {
                setError(cause instanceof Error ? cause.message : "Couldn't apply a chat update.");
              }
            }
          });
        channel = nextChannel;
        nextChannel.subscribe((status) => {
          if (!alive || channel !== nextChannel) return;
          try {
            if (status === "SUBSCRIBED") {
              const shouldReloadAfterReconnect = hasSubscribedBefore;
              hasSubscribedBefore = true;
              retryCount = 0;
              if (shouldReloadAfterReconnect) void loadRef.current();
              return;
            }
            if (!["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) return;
            channel = null;
            cleanupChatRealtimeChannel(nextChannel, "message listener reconnect");
            scheduleRetry();
          } catch (cause) {
            console.error("[social-chat] realtime status handler failed", cause);
            channel = null;
            cleanupChatRealtimeChannel(nextChannel, "message listener status failure");
            scheduleRetry();
          }
        });
      } catch (cause) {
        console.error("[social-chat] realtime subscription setup failed", cause);
        const failed = channel;
        channel = null;
        if (failed) cleanupChatRealtimeChannel(failed, "message listener setup failure");
        scheduleRetry();
      }
    };
    subscribe();
    const resyncOnVisible = () => {
      if (alive && document.visibilityState === "visible") void loadRef.current();
    };
    const resyncOnOnline = () => {
      if (alive) void loadRef.current();
    };
    document.addEventListener("visibilitychange", resyncOnVisible);
    window.addEventListener("online", resyncOnOnline);
    return () => {
      alive = false;
      if (retry) clearTimeout(retry);
      document.removeEventListener("visibilitychange", resyncOnVisible);
      window.removeEventListener("online", resyncOnOnline);
      if (channel) cleanupChatRealtimeChannel(channel, "message listener cleanup");
      channel = null;
    };
  }, [threadId]);
  useEffect(() => {
    if (!conversationId) return;
    return maintainChatBroadcastSubscription(
      `social-chat-clear-${conversationId}`,
      "chat_cleared",
      "chat clear",
      (payload) => {
        if (payload.conversationId !== conversationId) return;
        markThreadCleared(
          threadId,
          typeof payload.clearedAt === "string"
            ? payload.clearedAt
            : new Date().toISOString(),
        );
        clearGenerationRef.current += 1;
        afterViewTimersRef.current.forEach((timer) => clearTimeout(timer));
        afterViewTimersRef.current.clear();
        messagesRef.current = [];
        setMessages([]);
        setHasMore(false);
        cacheDelete(`thread:${threadId}`);
        void clearCachedThread(`social:${threadId}`, meRef.current).catch((cause) => {
          console.error("[social-chat] remote clear cache cleanup failed", cause);
        });
      },
      (channel) => {
        clearChannelRef.current = channel;
      },
    );
  }, [conversationId, threadId]);

  useEffect(() => {
    if (!conversationId) return;
    return maintainChatBroadcastSubscription(
      `social-chat-events-${conversationId}`,
      "MESSAGE_DELETED",
      "message deletion",
      (payload) => {
        if (
          payload.conversationId !== conversationId ||
          typeof payload.messageId !== "string"
        ) return;
        clearGenerationRef.current += 1;
        messagesRef.current = messagesRef.current.filter((message) => message.id !== payload.messageId);
        setMessages(messagesRef.current);
        cacheSet(
          `thread:${threadId}`,
          messagesRef.current,
        );
        saveCachedThread(
          `social:${threadId}`,
          messagesRef.current,
        );
      },
      (channel) => {
        deletionChannelRef.current = channel;
      },
    );
  }, [conversationId, threadId]);
  useEffect(() => {
    if (!conversationId) return;
    return maintainChatBroadcastSubscription(
      `social-chat-hidden-${conversationId}`,
      "MESSAGE_HIDDEN",
      "message hide",
      (payload) => {
        if (
          payload.conversationId !== conversationId ||
          payload.userId !== meRef.current ||
          typeof payload.messageId !== "string"
        ) return;
        clearGenerationRef.current += 1;
        messagesRef.current = messagesRef.current.filter(
          (message) => message.id !== payload.messageId,
        );
        setMessages(messagesRef.current);
        cacheSet(`thread:${threadId}`, messagesRef.current);
        saveCachedThread(`social:${threadId}`, messagesRef.current);
      },
      (channel) => {
        hiddenChannelRef.current = channel;
      },
    );
  }, [conversationId, threadId]);
  useEffect(() => {
    const sweep = () => {
      try {
        setMessages((prev) =>
          prev.filter((message) => isRenderablePublicMessage(message, meRef.current)),
        );
        void supabase
          .rpc("delete_expired_chat_messages" as never)
          .then(
            ({ error: sweepError }) => {
              if (sweepError) console.warn("[social-chat] expiry sweep failed", sweepError);
            },
            (cause) => {
              console.warn("[social-chat] expiry sweep threw", cause);
            },
          );
      } catch (cause) {
        console.warn("[social-chat] expiry sweep handler failed", cause);
      }
    };
    sweep();
    const timer = window.setInterval(sweep, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const deleteAfterView = useCallback(async (id: string) => {
    if (!me) return false;
    try {
      const { data, error: deleteError } = await supabase.rpc(
        "delete_social_message_after_view" as never,
        { _message_id: id } as never,
      );
      if (threadIdRef.current !== threadId) return false;
      if (deleteError) {
        setError(deleteError.message);
        return false;
      }
      if (data !== true) return false;
      setMessages((prev) => prev.filter((message) => message.id !== id));
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete the viewed message.");
      return false;
    }
  }, [me, threadId]);

  const purgeViewedMedia = useCallback(async (id: string) => {
    const requestThreadId = threadId;
    try {
      const result = await purgeViewedSocialMedia({ data: { messageId: id } });
      if (threadIdRef.current !== requestThreadId) return { error: null as string | null };
      if (result.deleted) {
        const retained = messagesRef.current.filter((message) => message.id !== id);
        messagesRef.current = retained;
        setMessages(retained);
        cacheSet(`thread:${threadId}`, retained);
        sendChatBroadcastSafely(
          deletionChannelRef.current,
          "MESSAGE_DELETED",
          { conversationId, messageId: id },
          "viewed-media cleanup",
        );
      }
      return { error: null as string | null };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not remove viewed chat media.";
      return { error: message };
    }
  }, [conversationId, threadId]);

  useEffect(() => {
    if (!me) return;
    messages.forEach((message) => {
      const isViewOnce =
        message.metadata?.view_once === true || message.metadata?.view_once === "true";
      const vanishDelay = vanishDelaySecondsFromMetadata(message.metadata);
      if (
        message.receiver_id !== me ||
        message.auto_delete_mode !== "after_view" ||
        !message.is_viewed ||
        (!isViewOnce && vanishDelay === 0) ||
        message.is_deleted ||
        afterViewTimersRef.current.has(message.id)
      ) {
        return;
      }
      const viewedAt = message.viewed_at ? Date.parse(message.viewed_at) : Date.now();
      const storedExpiresAt = message.expires_at ? Date.parse(message.expires_at) : NaN;
      const expiresAt = isViewOnce
        ? viewedAt + AFTER_VIEW_DELAY_MS
        : Number.isFinite(storedExpiresAt)
          ? storedExpiresAt
          : viewedAt + vanishDelay * 1000;
      const delay = Math.max(0, expiresAt - Date.now());
      const requestThreadId = threadId;
      const scheduleRetry = () => {
        if (threadIdRef.current !== requestThreadId) return;
        const retry = setTimeout(() => void runCleanup(), 15_000);
        afterViewTimersRef.current.set(message.id, retry);
      };
      const runCleanup = async () => {
        afterViewTimersRef.current.delete(message.id);
        if (threadIdRef.current !== requestThreadId) return;
        try {
          if (message.media_url || message.voice_note_url) {
            const cleanup = await purgeViewedMedia(message.id);
            if (threadIdRef.current !== requestThreadId) return;
            if (cleanup.error) {
              setError(cleanup.error);
              scheduleRetry();
              return;
            }
          }
          const deleted = await deleteAfterView(message.id);
          if (threadIdRef.current !== requestThreadId) return;
          if (deleted) {
            sendChatBroadcastSafely(
              deletionChannelRef.current,
              "MESSAGE_DELETED",
              { conversationId, messageId: message.id },
              "after-view cleanup",
            );
          }
        } catch (cause) {
          if (threadIdRef.current !== requestThreadId) return;
          const messageText =
            cause instanceof Error ? cause.message : "Could not clean up viewed chat media.";
          setError(messageText);
          console.error("[social-chat] after-view cleanup failed", cause);
          scheduleRetry();
        }
      };
      const timer = setTimeout(() => void runCleanup(), delay);
      afterViewTimersRef.current.set(message.id, timer);
    });
  }, [messages, me, conversationId, threadId, deleteAfterView, purgeViewedMedia]);

  useEffect(() => () => {
    afterViewTimersRef.current.forEach((timer) => clearTimeout(timer));
    afterViewTimersRef.current.clear();
  }, [threadId]);

  const visibleMessages = useMemo(() => {
    if (messagesThreadId === threadId) return messages;
    return normalizeCachedThreadRows(
      loadCachedThreadSync<unknown>(`social:${threadId}`) ??
        cacheGet<unknown>(`thread:${threadId}`) ??
        [],
      pair,
      me,
    );
  }, [messages, messagesThreadId, threadId, pair, me]);
  const visibleLoading =
    messagesThreadId === threadId ? loading : Boolean(pair && visibleMessages.length === 0);
  const visibleLoadingMore = messagesThreadId === threadId ? loadingMore : false;
  const visibleHasMore = messagesThreadId === threadId ? hasMore : false;

  const send = useCallback(async (payload: {
    content?: string;
    media_url?: string | null;
    voice_note_url?: string | null;
    metadata?: Record<string, unknown> | null;
    expiringMedia?: boolean;
    viewOnce?: boolean;
    autoDeleteSetting?: AutoDeleteSetting;
    autoDeleteMode?: AutoDeleteSetting;
    isSystemMessage?: boolean;
    __retryInfo?: {
      clientMessageId: string;
      tempId: string;
      optimistic: DbMessage;
    };
  }) => {
    if (!me || !pair || !pair.includes(me)) return { error: "You are not authorized for this chat." };
    if (!conversationId) return { error: "Chat is still syncing. Try again in a moment." };
    const requestThreadId = threadId;
    const isCurrentThread = () =>
      threadIdRef.current === requestThreadId &&
      messagesThreadIdRef.current === requestThreadId;
    const receiverId = pair.find((id) => id !== me)!;
    const expiringMedia = Boolean(payload.expiringMedia || payload.viewOnce);
    const initialSetting = payload.isSystemMessage
      ? "off"
      : expiringMedia
        ? "after_view"
        : payload.autoDeleteMode ?? payload.autoDeleteSetting ?? "off";
    const initialMode = normalizeAutoDeleteSetting(initialSetting);
    const clientMessageId = payload.__retryInfo?.clientMessageId ?? createChatClientMessageId();
    const makeMetadata = (setting: unknown) => {
      const next: Record<string, unknown> = { ...(payload.metadata ?? {}) };
      delete next.vanish_delay_seconds;
      if (expiringMedia) next.expiring_media = true;
      if (payload.viewOnce) next.view_once = true;
      const delay = payload.isSystemMessage || expiringMedia ? 0 : vanishDelaySeconds(setting);
      if (delay > 0) next.vanish_delay_seconds = delay;
      return next;
    };
    let metadata = makeMetadata(initialSetting);
    const createdAt = new Date().toISOString();
    const tempId = payload.__retryInfo?.tempId ?? `tmp-${clientMessageId}`;
    const optimistic = payload.__retryInfo?.optimistic ?? toDbMessage({
      id: tempId,
      sender_id: me,
      receiver_id: receiverId,
      content: payload.content ?? "",
      media_url: payload.media_url ?? null,
      voice_note_url: payload.voice_note_url ?? null,
      metadata,
      is_read: false,
      created_at: createdAt,
      auto_delete_setting: initialMode,
      auto_delete_mode: initialMode,
      expires_at: expiresAtForAutoDelete(initialMode, Date.parse(createdAt)),
      is_deleted: false,
      is_viewed: false,
      viewed_at: null,
      is_system_message: payload.isSystemMessage === true,
      conversation_id: conversationId,
    });
    if (!payload.__retryInfo && isCurrentThread()) {
      messagesRef.current = [...messagesRef.current, optimistic];
      setMessages((prev) => isCurrentThread() ? [...prev, optimistic] : prev);
    }
    const rollbackOptimistic = () => {
      if (!isCurrentThread()) return;
      messagesRef.current = messagesRef.current.filter((message) => message.id !== tempId);
      setMessages((prev) => isCurrentThread() ? prev.filter((message) => message.id !== tempId) : prev);
    };
    const deferTransientFailure = (cause: unknown) => {
      if (!isRetryableChatSendError(cause)) return null;
      const message = cause instanceof Error ? cause.message : "Network interrupted; retrying message.";
      if (payload.__retryInfo) return { error: message, retryable: true as const };
      const retryInfo = { clientMessageId, tempId, optimistic };
      const queued = enqueueChatSendRetry(clientMessageId, async () => {
        const result = await send({ ...payload, __retryInfo: retryInfo });
        return {
          error: result.error,
          retryable: "retryable" in result && result.retryable === true,
        };
      });
      return queued ? { error: null, queued: true as const } : null;
    };

    try {
      const permissionResult = await withChatSendTimeout((signal) =>
        supabase.rpc(
          "can_start_social_message" as never,
          {
            p_sender_id: me,
            p_receiver_id: receiverId,
            p_conversation_id: conversationId,
          } as never,
        ).abortSignal(signal),
      ) as unknown as { data: boolean | null; error: { message: string } | null };
      const { data: canStartMessage, error: permissionError } = permissionResult;
      if (permissionError) {
        const queued = deferTransientFailure(permissionError);
        if (queued) return queued;
        rollbackOptimistic();
        return { error: permissionError.message };
      }
      if (canStartMessage !== true) {
        rollbackOptimistic();
        return { error: "This person only accepts messages from people they follow." };
      }

      const [blockResult, conversationResult] = await Promise.all([
        supabase
          .from("user_blocks" as never)
          .select("blocker_id" as never)
          .or(`and(blocker_id.eq.${me},blocked_id.eq.${receiverId}),and(blocker_id.eq.${receiverId},blocked_id.eq.${me})` as never)
          .limit(1)
          .maybeSingle(),
        supabase
          .from("conversations" as never)
          .select("auto_delete_setting" as never)
          .eq("id" as never, conversationId)
          .maybeSingle(),
      ]);
      const { data: blockRow, error: blockError } = blockResult;
      if (blockError) {
        const queued = deferTransientFailure(blockError);
        if (queued) return queued;
        rollbackOptimistic();
        return { error: blockError.message };
      }
      if (blockRow) {
        rollbackOptimistic();
        return { error: "This conversation is blocked." };
      }

      if (conversationResult.error || !conversationResult.data) {
        const queued = deferTransientFailure(conversationResult.error);
        if (queued) return queued;
        rollbackOptimistic();
        return { error: conversationResult.error?.message ?? "Could not read chat settings." };
      }

      const conversation = conversationResult.data as unknown as ConversationRow;
      const requestedSetting = payload.isSystemMessage
        ? "off"
        : expiringMedia
          ? "after_view"
          : payload.autoDeleteMode ??
        payload.autoDeleteSetting ??
        normalizeChatAutoDeleteSetting(conversation.auto_delete_setting);
      const autoDeleteMode = payload.isSystemMessage
        ? "off"
        : expiringMedia
          ? "after_view"
          : normalizeAutoDeleteSetting(requestedSetting);
      metadata = makeMetadata(requestedSetting);
      const expiresAt = expiresAtForAutoDelete(autoDeleteMode);
      const readyOptimistic = {
        ...optimistic,
        metadata,
        auto_delete_setting: autoDeleteMode,
        auto_delete_mode: autoDeleteMode,
        expires_at: expiresAt,
      };
      if (isCurrentThread()) {
        messagesRef.current = messagesRef.current.map((message) =>
          message.id === tempId ? readyOptimistic : message,
        );
        setMessages((prev) => isCurrentThread()
          ? prev.map((message) => message.id === tempId ? readyOptimistic : message)
          : prev);
      }

      const insertResult = await withChatSendTimeout((signal) =>
        supabase.from("messages" as never).insert({
          id: clientMessageId,
          sender_id: me,
          receiver_id: receiverId,
          content: readyOptimistic.content,
          media_url: readyOptimistic.media_url,
          voice_note_url: readyOptimistic.voice_note_url,
          metadata,
          conversation_id: conversationId,
          is_system_message: payload.isSystemMessage === true,
          auto_delete_setting: autoDeleteMode,
          auto_delete_mode: autoDeleteMode,
          expires_at: expiresAt,
          is_deleted: false,
        } as never).abortSignal(signal).select("id,created_at,sender_id,receiver_id,conversation_id").maybeSingle(),
      ) as unknown as {
        data: { id: string; created_at?: string | null; sender_id?: string | null; receiver_id?: string | null; conversation_id?: string | null } | null;
        error: { message: string; code?: string } | null;
      };
      let savedData = insertResult.data;
      let insertError = insertResult.error;
      if (insertError?.code === "23505") {
        const duplicateResult = await supabase
          .from("messages" as never)
          .select("id,created_at,sender_id,receiver_id,conversation_id" as never)
          .eq("id" as never, clientMessageId)
          .maybeSingle();
        const existing = duplicateResult.data as unknown as typeof savedData;
        if (
          !duplicateResult.error &&
          existing?.id === clientMessageId &&
          existing.sender_id === me &&
          existing.receiver_id === receiverId &&
          existing.conversation_id === conversationId
        ) {
          savedData = existing;
          insertError = null;
        } else if (duplicateResult.error) {
          insertError = duplicateResult.error;
        }
      }
      if (insertError) {
        const queued = deferTransientFailure(insertError);
        if (queued) return queued;
        rollbackOptimistic();
        if (isCurrentThread()) setError(insertError.message);
        return { error: insertError.message };
      }
      if (isCurrentThread() && savedData) {
        const saved = savedData as { id: string; created_at?: string | null };
        merge([{
          ...readyOptimistic,
          id: saved.id,
          created_at: saved.created_at ?? readyOptimistic.created_at,
        } as unknown as PublicMessageRow]);
      }
      rollbackOptimistic();
      const persistedMessageId = savedData?.id;
      if (persistedMessageId && payload.isSystemMessage !== true) {
        void requestChatMessagePush(persistedMessageId).catch(() => {
          // The message is already saved; notification delivery is best-effort.
        });
      }
      flagChatMessage({
        surface: "social",
        text: payload.content,
        threadId: requestThreadId,
        messageId: persistedMessageId ?? null,
      });
      return { error: null };
    } catch (cause) {
      const queued = deferTransientFailure(cause);
      if (queued) return queued;
      rollbackOptimistic();
      const message = cause instanceof Error ? cause.message : "Could not send this message.";
      if (isCurrentThread()) setError(message);
      return { error: message };
    }
  }, [me, pair, threadId, conversationId, merge]);
  const remove = useCallback(async (ids: string[]) => {
    if (!me || !ids.length) return { error: null };
    const targetIds = [...new Set(ids)].filter((id) =>
      messagesRef.current.some((message) => message.id === id && message.sender_id === me),
    );
    if (!targetIds.length) return { error: null };

    const previousRows = messagesRef.current.filter((message) => targetIds.includes(message.id));
    clearGenerationRef.current += 1;
    messagesRef.current = messagesRef.current.filter((message) => !targetIds.includes(message.id));
    setMessages(messagesRef.current);
    cacheSet(`thread:${threadId}`, messagesRef.current);
    saveCachedThread(`social:${threadId}`, messagesRef.current);

    const { data: deletedRows, error: deleteError } = await supabase
      .from("messages" as never)
      .delete()
      .in("id" as never, targetIds as never)
      .eq("sender_id" as never, me)
      .select("id" as never);
    if (deleteError) {
      clearGenerationRef.current += 1;
      messagesRef.current = [...messagesRef.current, ...previousRows]
        .sort((a, b) => a.created_at.localeCompare(b.created_at));
      setMessages(messagesRef.current);
      cacheSet(`thread:${threadId}`, messagesRef.current);
      saveCachedThread(`social:${threadId}`, messagesRef.current);
      setError(deleteError.message);
      return { error: deleteError.message };
    }

    const deletedIds = new Set(
      ((deletedRows ?? []) as unknown as Array<{ id: string }>).map((row) => row.id),
    );
    const possiblyStillPresent = targetIds.filter((id) => !deletedIds.has(id));
    if (possiblyStillPresent.length) {
      const { data: stillPresent, error: verifyError } = await supabase
        .from("messages" as never)
        .select("id" as never)
        .in("id" as never, possiblyStillPresent as never)
        .eq("sender_id" as never, me);
      if (verifyError || (stillPresent ?? []).length) {
        const message = verifyError?.message ?? "The message deletion was not confirmed.";
        clearGenerationRef.current += 1;
        messagesRef.current = [...messagesRef.current, ...previousRows]
          .sort((a, b) => a.created_at.localeCompare(b.created_at));
        setMessages(messagesRef.current);
        cacheSet(`thread:${threadId}`, messagesRef.current);
        saveCachedThread(`social:${threadId}`, messagesRef.current);
        setError(message);
        return { error: message };
      }
    }

    const channel = deletionChannelRef.current;
    if (channel && conversationIdRef.current) {
      await Promise.all(
        targetIds.map((messageId) =>
          channel.send({
            type: "broadcast",
            event: "MESSAGE_DELETED",
            payload: { conversationId: conversationIdRef.current, messageId },
          }),
        ),
      );
    }
    return { error: null };
  }, [me, threadId]);
  const notifyHidden = useCallback((ids: string[]) => {
    if (!me || !conversationIdRef.current) return;
    for (const messageId of new Set(ids)) {
      sendChatBroadcastSafely(
        hiddenChannelRef.current,
        "MESSAGE_HIDDEN",
        {
          conversationId: conversationIdRef.current,
          messageId,
          userId: me,
        },
        "message hidden",
      );
    }
  }, [me]);
  const clearForEveryone = useCallback(async () => {
    if (!me || !conversationId) {
      return { error: "Chat is still syncing. Try again in a moment." };
    }
      try {
        const clearResult = await clearSocialConversationWithMedia({
          data: { conversationId },
        });
        markThreadCleared(
          threadId,
          typeof clearResult?.clearedAt === "string"
            ? clearResult.clearedAt
            : new Date().toISOString(),
        );
      } catch (clearError) {
        const message =
          clearError instanceof Error
            ? clearError.message
            : "Could not clear this conversation.";
        setError(message);
        return { error: message };
    }
    clearGenerationRef.current += 1;
    afterViewTimersRef.current.forEach((timer) => clearTimeout(timer));
    afterViewTimersRef.current.clear();
    messagesRef.current = [];
    setMessages([]);
    setHasMore(false);
    cacheDelete(`thread:${threadId}`);
    try {
      await clearCachedThread(`social:${threadId}`, me);
    } catch (cause) {
      console.error("[social-chat] local cache clear failed after server clear", cause);
    }
    const channel = clearChannelRef.current;
    if (channel) {
      await channel.send({
        type: "broadcast",
        event: "chat_cleared",
        payload: {
          conversationId,
          clearedAt: getThreadClearedAt(threadId),
        },
      });
    }
    return { error: null };
  }, [conversationId, me, threadId]);
  const markRead = useCallback(async (ids: string[]) => {
    if (!me || !ids.length) return { error: null };
    if (conversationId) {
      const { data: pendingRequest, error: requestError } = await supabase
        .from("social_message_requests" as never)
        .select("recipient_id,status" as never)
        .eq("conversation_id" as never, conversationId as never)
        .maybeSingle();
      if (
        !requestError &&
        (pendingRequest as unknown as { recipient_id?: string; status?: string } | null)?.status !== "accepted" &&
        (pendingRequest as unknown as { recipient_id?: string } | null)?.recipient_id === me
      ) {
        return { error: null };
      }
    }
    const receiptsEnabled = getUserPreferences(me).readReceipts;
    if (receiptsEnabled) {
      const { error: updateError } = await supabase
        .from("messages" as never)
        .update({ is_read: true } as never)
        .in("id", ids)
        .eq("receiver_id", me);
      if (updateError) {
        setError(updateError.message);
        return { error: updateError.message };
      }
      setMessages((prev) => prev.map((message) =>
        ids.includes(message.id) && message.receiver_id === me
          ? { ...message, is_read: true }
          : message,
      ));
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("yw:chat-unread-changed"));
      }
    }
    const { data: viewedRows, error: viewedError } = await supabase
      .from("messages" as never)
      .update({ is_viewed: true } as never)
      .in("id", ids)
      .eq("receiver_id", me)
      .eq("auto_delete_mode", "after_view")
      .eq("is_deleted", false)
      .select("id,viewed_at,expires_at" as never);
    if (viewedError) { setError(viewedError.message); return { error: viewedError.message }; }
    const viewedById = new Map(
      ((viewedRows ?? []) as unknown as { id: string; viewed_at: string | null; expires_at: string | null }[])
        .map((row) => [row.id, row]),
    );
    const fallbackViewedAt = new Date().toISOString();
    setMessages((prev) => prev
      .map((m) => ids.includes(m.id) && m.receiver_id === me
        ? {
            ...m,
            is_read: receiptsEnabled ? true : m.is_read,
            is_viewed: m.auto_delete_mode === "after_view" ? true : m.is_viewed,
            viewed_at: m.auto_delete_mode === "after_view"
              ? viewedById.get(m.id)?.viewed_at ?? fallbackViewedAt
              : m.viewed_at,
            expires_at: m.auto_delete_mode === "after_view"
              ? viewedById.get(m.id)?.expires_at ??
                (m.metadata?.view_once === true
                  ? afterViewExpiresAt(Date.parse(viewedById.get(m.id)?.viewed_at ?? fallbackViewedAt))
                  : null)
              : m.expires_at,
          }
        : m)
      );
    return { error: null };
  }, [conversationId, me]);

  const markThreadRead = useCallback(async () => {
    if (!me || !pair) return { error: null, firstUnreadMessageId: null };
    const peerId = pair.find((participantId) => participantId !== me);
    if (!peerId) return { error: null, firstUnreadMessageId: null };

    const unreadIds: string[] = [];
    let firstUnreadMessageId: string | null = null;
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error: queryError } = await supabase
        .from("messages" as never)
        .select("id,auto_delete_mode,metadata,is_viewed,is_system_message" as never)
        .eq("sender_id" as never, peerId)
        .eq("receiver_id" as never, me)
        .eq("is_read" as never, false)
        .order("created_at" as never, { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (queryError) {
        setError(queryError.message);
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("yw:chat-read-failed", { detail: { threadId } }));
        }
        return { error: queryError.message, firstUnreadMessageId };
      }

      const batch = (data ?? []) as unknown as Array<{
        id: string;
        auto_delete_mode?: string | null;
        metadata?: Record<string, unknown> | null;
        is_viewed?: boolean;
        is_system_message?: boolean;
      }>;
      if (!firstUnreadMessageId) {
        firstUnreadMessageId =
          batch.find((row) => row.is_system_message !== true)?.id ?? null;
      }
      for (const row of batch) {
        const viewOnceNotOpened =
          row.auto_delete_mode === "after_view" &&
          row.metadata?.view_once === true &&
          row.is_viewed !== true;
        if (!viewOnceNotOpened) unreadIds.push(row.id);
      }
      if (batch.length < pageSize) break;
    }

    const result = await markRead([...new Set(unreadIds)]);
    if (result.error && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("yw:chat-read-failed", { detail: { threadId } }));
    }
    return { ...result, firstUnreadMessageId };
  }, [me, pair, markRead, threadId]);

  const removeThreadMessagesLocally = useCallback((
    threadIdAtExit: string,
    pairAtExit: ReturnType<typeof dmThreadPair>,
    messageIds: ReadonlySet<string>,
  ) => {
    if (!messageIds.size) return;

    const cachedRows = normalizeCachedThreadRows(
      loadCachedThreadSync<unknown>(`social:${threadIdAtExit}`) ??
        cacheGet<unknown>(`thread:${threadIdAtExit}`) ??
        [],
      pairAtExit,
    );
    const retainedRows = cachedRows.filter((message) => !messageIds.has(message.id));
    cacheSet(`thread:${threadIdAtExit}`, retainedRows);
    saveCachedThread(`social:${threadIdAtExit}`, retainedRows);

    if (messagesThreadIdRef.current === threadIdAtExit) {
      const retainedMessages = messagesRef.current.filter((message) => !messageIds.has(message.id));
      messagesRef.current = retainedMessages;
      setMessages(retainedMessages);
    }
  }, []);

  const removeViewedMessagesFromLocalState = useCallback((
    threadIdAtExit: string,
    pairAtExit: ReturnType<typeof dmThreadPair>,
  ) => {
    const cachedRows = normalizeCachedThreadRows(
      loadCachedThreadSync<unknown>(`social:${threadIdAtExit}`) ??
        cacheGet<unknown>(`thread:${threadIdAtExit}`) ??
        [],
      pairAtExit,
    );
    const localRows =
      messagesThreadIdRef.current === threadIdAtExit ? messagesRef.current : [];
    const viewedIds = new Set(
      [...cachedRows, ...localRows]
        .filter(
          (message) =>
            message.auto_delete_mode === "after_view" &&
            (message.is_read === true || message.is_viewed === true) &&
            message.is_system_message !== true &&
            message.metadata?.view_once !== true &&
            message.metadata?.view_once !== "true" &&
            vanishDelaySecondsFromMetadata(message.metadata) === 0,
        )
        .map((message) => message.id),
    );
    removeThreadMessagesLocally(threadIdAtExit, pairAtExit, viewedIds);
  }, [removeThreadMessagesLocally]);

  const flushViewedMessagesOnExit = useCallback(async (
    conversationIdAtExit: string,
    threadIdAtExit: string,
    pairAtExit: ReturnType<typeof dmThreadPair>,
  ) => {
    try {
      const result = await deleteViewedSocialMessagesOnExit({
        data: { conversationId: conversationIdAtExit },
      });
      const deletedIds = new Set(result.deletedMessageIds);
      if (!deletedIds.size) return;
      removeThreadMessagesLocally(threadIdAtExit, pairAtExit, deletedIds);
    } catch (cause) {
      console.warn("[social-chat] Vanish Mode exit cleanup failed", cause);
    }
  }, [removeThreadMessagesLocally]);

  useEffect(() => {
    const exitCleanupTimers = exitCleanupTimersRef.current;
    if (!conversationId || !me || !pair) return;
    const cleanupKey = `${threadId}:${conversationId}:${me}`;
    const pending = exitCleanupTimers.get(cleanupKey);
    if (pending) {
      clearTimeout(pending);
      exitCleanupTimers.delete(cleanupKey);
    }

    return () => {
      const timer = setTimeout(() => {
        exitCleanupTimers.delete(cleanupKey);
        void (async () => {
          // Remove locally known read/viewed Vanish Mode rows before any network
          // work so a fast reopen cannot hydrate them from the chat cache.
          removeViewedMessagesFromLocalState(threadId, pair);
          // Flush the chat's existing read-on-open behavior first, so a read
          // request still in flight cannot race the permanent delete.
          try {
            await markThreadRead();
          } catch (cause) {
            console.warn("[social-chat] read receipt flush on exit failed", cause);
          }
          // The read flush can mark additional loaded rows as viewed.
          removeViewedMessagesFromLocalState(threadId, pair);
          await flushViewedMessagesOnExit(conversationId, threadId, pair);
        })();
      }, 0);
      exitCleanupTimers.set(cleanupKey, timer);
    };
  }, [
    conversationId,
    me,
    pair,
    threadId,
    markThreadRead,
    flushViewedMessagesOnExit,
    removeViewedMessagesFromLocalState,
  ]);

  const consumeViewOnce = useCallback(async (id: string) => {
    if (!me) return { error: "Sign in to open view-once media." };
    const { data, error: consumeError } = await supabase.rpc(
      "consume_social_view_once" as never,
      { _message_id: id } as never,
    );
    if (consumeError) {
      setError(consumeError.message);
      return { error: consumeError.message };
    }
    if (data !== true) return { error: "This media has already been opened or is unavailable." };

    const viewedAt = new Date().toISOString();
    const expiresAt = afterViewExpiresAt(Date.parse(viewedAt));
    setMessages((prev) => prev.map((message) =>
      message.id === id && message.receiver_id === me
        ? { ...message, is_read: true, is_viewed: true, viewed_at: viewedAt, expires_at: expiresAt }
        : message,
    ));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("yw:chat-unread-changed"));
    }
    return { error: null };
  }, [me]);

  return useMemo(() => ({
    messages: visibleMessages,
    loading: visibleLoading,
    loadingMore: visibleLoadingMore,
    hasMore: visibleHasMore,
    loadOlder,
    currentUserId: me,
    conversationId,
    send,
    remove,
    notifyHidden,
    clearForEveryone,
    markRead,
    markThreadRead,
    consumeViewOnce,
    purgeViewedMedia,
    error,
    reload: load,
  }), [
    visibleMessages,
    visibleLoading,
    visibleLoadingMore,
    visibleHasMore,
    loadOlder,
    me,
    conversationId,
    send,
    remove,
    notifyHidden,
    clearForEveryone,
    markRead,
    markThreadRead,
    consumeViewOnce,
    purgeViewedMedia,
    error,
    load,
  ]);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Deterministic thread id for a 1:1 chat — identical for both users. */
export function dmThreadId(a: string, b: string) {
  return `dm_${[a, b].sort().join("_")}`;
}

/** Reads the two user ids out of a canonical thread id. */
export function dmThreadPair(threadId: string): [string, string] | null {
  const m = /^dm_([0-9a-f-]{36})_([0-9a-f-]{36})$/i.exec(threadId);
  return m ? [m[1]!, m[2]!] : null;
}

/** Resolves the other participant of a DM thread (id + display name). */
export async function resolveThreadPeer(
  threadId: string,
  me: string | null,
): Promise<{ peerId: string | null; peerName: string; avatarUrl: string | null }> {
  let peerId: string | null = null;

  // Canonical thread ids carry both user ids — no extra round trip needed.
  const pair = dmThreadPair(threadId);
  if (pair) peerId = pair.find((id) => id !== me) ?? pair[0];

  // A thread id can also simply be the peer's user id (legacy deep link).
  if (!peerId && UUID_RE.test(threadId) && threadId !== me) peerId = threadId;

  if (!peerId) return { peerId: null, peerName: "Unknown user", avatarUrl: null };

  const { data: profileRows } = await supabase.rpc("get_public_profiles", {
    ids: [peerId],
  });
  const profile = ((profileRows ?? []) as DbProfile[])[0] ?? null;
  const rawAvatarUrl =
    profile?.avatar_url ||
    profile?.profile_pic ||
    profile?.profile_image ||
    null;

  return {
    peerId,
    peerName:
      profile?.display_name || profile?.username || `User ${peerId.slice(0, 6)}`,
    avatarUrl: rawAvatarUrl ? await resolveMediaUrl(rawAvatarUrl, "avatars") : null,
  };
}

export function useThreadPeer(threadId: string, me: string | null) {
  const scopeKey = JSON.stringify([threadId, me]);
  const immediatePeerId = immediateChatPeerId(threadId, me);
  const [peer, setPeer] = useState<{
    scopeKey: string;
    peerId: string | null;
    peerName: string;
    avatarUrl: string | null;
  }>({ scopeKey, peerId: immediatePeerId, peerName: "", avatarUrl: null });

  useEffect(() => {
    let alive = true;
    if (!immediatePeerId) return;
    void resolveThreadPeer(threadId, me).then((p) => {
      if (alive) setPeer({ scopeKey, ...p });
    }).catch((cause) => {
      if (alive) console.warn("[social-chat] peer profile load failed", cause);
    });
    return () => {
      alive = false;
    };
  }, [threadId, me, scopeKey, immediatePeerId]);

  return peer.scopeKey === scopeKey
    ? { ...peer, peerId: immediatePeerId }
    : { peerId: immediatePeerId, peerName: "", avatarUrl: null };
}

export type PostComment = {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  body: string;
  createdAt: string;
  pinned: boolean;
  pinnedAt: string | null;
  parentCommentId: string | null;
  likesCount: number;
  likedByMe: boolean;
};

export const MAX_PINNED_COMMENTS = 4;

export async function createPostComment(
  postId: string,
  userId: string,
  body: string,
  client: typeof supabase = supabase,
  parentCommentId: string | null = null,
) {
  const text = body.trim();
  if (!text) return { data: null, error: null };
  const basePayload = { post_id: postId, user_id: userId, content: text };
  let result = await liveSocialTable(client, "comments")
    .insert(
      (parentCommentId ? { ...basePayload, parent_comment_id: parentCommentId } : basePayload) as never,
    )
    .select("id,created_at")
    .maybeSingle();
  if (result.error && parentCommentId && missingColumn(result.error)) {
    result = await liveSocialTable(client, "comments")
      .insert(basePayload)
      .select("id,created_at")
      .maybeSingle();
  }
  return {
    data: result.data as { id: string; created_at: string } | null,
    error: result.error as { message: string } | null,
  };
}

export async function deletePostComment(
  id: string,
  client: typeof supabase = supabase,
) {
  const result = await liveSocialTable(client, "comments").delete().eq("id", id);
  return { error: result.error as { message: string } | null };
}


/** Real comments for a post or reel: live fetch, optimistic post, realtime sync. */
export function usePostComments(postId: string | null) {
  const [comments, setComments] = useState<PostComment[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const [postOwnerId, setPostOwnerId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const loadRevisionRef = useRef(0);

  const load = useCallback(async () => {
    const revision = ++loadRevisionRef.current;
    const isCurrent = () => loadRevisionRef.current === revision;
    try {
      if (!postId) {
        setComments([]);
        setLoading(false);
        return;
      }
      const { data: sessionData } = await supabase.auth.getSession();
      if (!isCurrent()) return;
      const uid = sessionData.session?.user.id ?? null;
      setMe(uid);

      const { data: postRow } = await supabase
        .from("posts")
        .select("user_id")
        .eq("id", postId)
        .maybeSingle();
      if (!isCurrent()) return;
      setPostOwnerId(postRow?.user_id ?? null);

      let { data: rows, error: commentsError } = await liveSocialTable(supabase, "comments")
        .select("id,post_id,user_id,content,created_at,parent_comment_id,likes_count")
        .eq("post_id", postId)
        .order("created_at", { ascending: true });
      if (missingColumn(commentsError)) {
        const fallback = await liveSocialTable(supabase, "comments")
          .select("id,post_id,user_id,content,created_at")
          .eq("post_id", postId)
          .order("created_at", { ascending: true });
        rows = fallback.data as typeof rows;
        commentsError = fallback.error;
      }
      if (!isCurrent()) return;
      if (commentsError) {
        console.error("[usePostComments] unable to load comments", commentsError);
        setComments([]);
        setLoading(false);
        return;
      }

      const commentRows = (rows ?? []) as Array<{
        id: string;
        user_id: string;
        content: string;
        created_at: string;
        parent_comment_id?: string | null;
        likes_count?: number | null;
      }>;
      if (!commentRows.length) {
        setComments([]);
        setLoading(false);
        return;
      }

      const authorIds = [...new Set(commentRows.map((row) => row.user_id))];
      const [{ data: profiles }, likesResult] = await Promise.all([
        supabase.rpc("get_public_profiles", { ids: authorIds }),
        liveCommentLikesTable(supabase)
          .select("comment_id,user_id")
          .in("comment_id", commentRows.map((row) => row.id)),
      ]);
      if (!isCurrent()) return;
      const likeRows = (likesResult.data ?? []) as Array<{ comment_id: string; user_id: string }>;
      if (likesResult.error) {
        console.error("[usePostComments] unable to load comment likes", likesResult.error);
      }
      const profileById = new Map(
        ((profiles ?? []) as DbProfile[]).map((p) => [p.id, p]),
      );
      const likesByComment = new Map<string, number>();
      const likedCommentIds = new Set<string>();
      for (const like of likeRows) {
        likesByComment.set(like.comment_id, (likesByComment.get(like.comment_id) ?? 0) + 1);
        if (uid && like.user_id === uid) likedCommentIds.add(like.comment_id);
      }

      const mapped: PostComment[] = commentRows.map((r) => {
        const p = profileById.get(r.user_id);
        return {
          id: r.id,
          userId: r.user_id,
          username: p?.username ?? `user${r.user_id.slice(0, 4)}`,
          displayName: p?.display_name ?? p?.username ?? "YourWorld user",
          avatarUrl: p?.avatar_url ?? null,
          body: r.content,
          createdAt: r.created_at,
          pinned: false,
          pinnedAt: null,
          parentCommentId: r.parent_comment_id ?? null,
          likesCount: likesByComment.get(r.id) || Number(r.likes_count ?? 0),
          likedByMe: likedCommentIds.has(r.id),
        };
      });

      // Pinned comments always float to the top, oldest pin first.
      mapped.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (a.pinned && b.pinned) return (a.pinnedAt ?? "").localeCompare(b.pinnedAt ?? "");
        return a.createdAt.localeCompare(b.createdAt);
      });

      if (!isCurrent()) return;
      setComments(mapped);
      setLoading(false);
    } catch (error) {
      if (!isCurrent()) return;
      console.error("[usePostComments] comment load failed", error);
      setComments([]);
      setLoading(false);
    }
  }, [postId]);

  useEffect(() => {
    void load();
    if (!postId) return;
    // Unique channel name per hook instance: reusing the same topic across two
    // mounted cards makes supabase-js hand back an already-subscribed channel,
    // which throws "cannot add postgres_changes callbacks after subscribe()".
    const topic = `post-comments-${postId}-${Math.random().toString(36).slice(2)}`;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    try {
      channel = supabase
        .channel(topic)
        .on(
          "postgres_changes",
           { event: "*", schema: "public", table: "comments", filter: `post_id=eq.${postId}` },
          () => void load(),
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "comment_likes" },
          () => void load(),
        )
        .subscribe();
    } catch (err) {
      console.error("[usePostComments] realtime unavailable", err);
    }
    return () => {
      loadRevisionRef.current += 1;
      const ch = channel;
      channel = null;
      if (ch) setTimeout(() => void supabase.removeChannel(ch), 0);
    };
  }, [postId, load]);


  const sendReply = useCallback(
    async (body: string, parentCommentId: string | null = null) => {
      if (!postId || !me || !body.trim()) return false;
      const text = body.trim();
      const tempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      setComments((prev) => [
        ...prev,
        {
          id: tempId,
          userId: me,
          username: "you",
          displayName: "You",
          avatarUrl: null,
          body: text,
          createdAt: new Date().toISOString(),
          pinned: false,
          pinnedAt: null,
          parentCommentId,
          likesCount: 0,
          likedByMe: false,
        },
      ]);
      try {
        const { error } = await createPostComment(postId, me, text, supabase, parentCommentId);
        if (error) {
          setComments((prev) => prev.filter((c) => c.id !== tempId));
          return false;
        }
      } catch (error) {
        setComments((prev) => prev.filter((c) => c.id !== tempId));
        console.error("[usePostComments] comment send failed", error);
        return false;
      }
      void load();
      return true;
    },
    [postId, me, load],
  );

  const send = useCallback(
    async (body: string) => sendReply(body),
    [sendReply],
  );

  const toggleLike = useCallback(
    async (id: string) => {
      if (!me) return false;
      const target = comments.find((comment) => comment.id === id);
      if (!target || id.startsWith("tmp-")) return false;
      const wasLiked = target.likedByMe;
      setComments((prev) =>
        prev.map((comment) =>
          comment.id === id
            ? {
                ...comment,
                likedByMe: !wasLiked,
                likesCount: Math.max(0, comment.likesCount + (wasLiked ? -1 : 1)),
              }
            : comment,
        ),
      );
      let result: { error: { message: string } | null };
      try {
        result = wasLiked
          ? await liveCommentLikesTable(supabase).delete().eq("comment_id", id).eq("user_id", me)
          : await liveCommentLikesTable(supabase).upsert(
              { comment_id: id, user_id: me },
              { onConflict: "comment_id,user_id", ignoreDuplicates: true },
            );
      } catch (error) {
        console.error("[usePostComments] comment like failed", error);
        result = {
          error: {
            message: error instanceof Error ? error.message : "Couldn't update comment like.",
          },
        };
      }
      if (result.error) {
        setComments((prev) =>
          prev.map((comment) =>
            comment.id === id
              ? {
                  ...comment,
                  likedByMe: wasLiked,
                  likesCount: Math.max(0, comment.likesCount + (wasLiked ? 1 : -1)),
                }
              : comment,
          ),
        );
        return false;
      }
      return true;
    },
    [comments, me],
  );

  const isPostOwner = !!me && !!postOwnerId && me === postOwnerId;
  const pinnedCount = comments.filter((c) => c.pinned).length;

  /** Delete my own comment, or — as the post owner — any comment on my post. */
  const remove = useCallback(
    async (id: string) => {
      const target = comments.find((comment) => comment.id === id);
      if (!target) return true;
      const originalIndex = comments.findIndex((comment) => comment.id === id);
      setComments((prev) => prev.filter((c) => c.id !== id));
      try {
        const { error } = await deletePostComment(id);
        if (error) throw new Error(error.message);
        return true;
      } catch (error) {
        console.error("[usePostComments] comment delete failed", error);
        setComments((prev) => {
          if (prev.some((comment) => comment.id === id)) return prev;
          const next = [...prev];
          next.splice(Math.min(originalIndex, next.length), 0, target);
          return next;
        });
        return false;
      }
    },
    [comments],
  );

  /** Pinning is unavailable because the live comments table has no pin columns. */
  const togglePin = useCallback(
    async (id: string) => {
      const target = comments.find((c) => c.id === id);
      if (!target || !isPostOwner) return false;
      return false;
    },
    [comments, isPostOwner],
  );

  return {
    comments,
    loading,
    send,
    sendReply,
    toggleLike,
    remove,
    togglePin,
    me,
    postOwnerId,
    isPostOwner,
    pinnedCount,
  };
}

