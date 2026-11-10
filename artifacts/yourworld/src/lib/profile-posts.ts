import { supabase } from "@/integrations/supabase/client";
import { missingColumn, normalizePostRow } from "@/lib/supabase-compat";
import type { DbPost } from "@/lib/social-data";
import { excludeLiveReplayPosts } from "@/lib/live-replay-visibility";

type PostsResult = {
  data: unknown[] | null;
  error: unknown | null;
};

type PostsQuery = {
  eq: (column: string, value: unknown) => PostsQuery;
  in: (column: string, values: string[]) => PostsQuery;
  order: (
    column: string,
    options: { ascending: boolean; nullsFirst?: boolean },
  ) => PostsQuery;
  range: (from: number, to: number) => PromiseLike<PostsResult>;
};

type ProfilePostsClient = {
  from: (table: "posts") => {
    select: (columns: "*") => PostsQuery;
  };
};

type PostCountResult = {
  count: number | null;
  data: unknown[] | null;
  error: unknown | null;
};

type PostCountQuery = PromiseLike<PostCountResult> & {
  eq: (column: string, value: unknown) => PostCountQuery;
  in: (column: string, values: string[]) => PostCountQuery;
  not: (column: string, operator: "in" | "eq", value: string) => PostCountQuery;
  limit: (count: number) => PostCountQuery;
};

type ProfilePostCountClient = {
  from: (
    table: "posts" | "live_replays" | "reel_collaboration_invites",
  ) => {
    select: (
      columns: string,
      options?: { count?: "exact"; head?: boolean },
    ) => PostCountQuery;
  };
};

const defaultClient = supabase as unknown as ProfilePostsClient;
const countClient = supabase as unknown as ProfilePostCountClient;

/** Exhaust raw pages before filtering: hidden rows must not terminate paging. */
export async function readAllProfileRows<T>(
  read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  pageSize = 100,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const result = await read(from, from + pageSize - 1);
    if (result.error) throw result.error;
    const page = result.data ?? [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

export function isActiveProfileMedia(post: {
  kind?: unknown; archived?: unknown; is_deleted?: unknown; deleted_at?: unknown;
}) {
  return (post.kind === "video" || post.kind === "reel") &&
    post.archived !== true && post.is_deleted !== true && !post.deleted_at;
}

export function fetchCompleteProfilePosts(userId: string, includeArchived = false) {
  return fetchProfilePostsPage(userId, 0, Number.MAX_SAFE_INTEGER, { includeArchived })
    .then((posts) => posts.filter((post) => includeArchived
      ? post.kind === "video" || post.kind === "reel"
      : isActiveProfileMedia(post)));
}

/**
 * The profile header must match the media currently represented by its grid,
 * not a wider database result containing stale or not-yet-loaded rows.
 */
export function countProfileMediaRows(
  posts: readonly Pick<DbPost, "id" | "kind">[],
): number {
  return new Set(
    posts
      .filter((post) => post.kind === "video" || post.kind === "reel")
      .map((post) => post.id),
  ).size;
}

/** Use the fast server count only while the complete profile grid is loading. */
export function resolveProfilePostCount(
  mediaLoading: boolean,
  serverCount: number | null | undefined,
  loadedGridCount: number,
): number | null {
  return mediaLoading ? serverCount ?? null : loadedGridCount;
}

async function readOptionalRows(
  load: () => PromiseLike<PostCountResult>,
  label: string,
): Promise<unknown[]> {
  try {
    const result = await load();
    if (result.error) {
      console.warn(`[profile] ${label} unavailable; keeping authored post count`, result.error);
      return [];
    }
    return result.data ?? [];
  } catch (error) {
    console.warn(`[profile] ${label} unavailable; keeping authored post count`, error);
    return [];
  }
}

/**
 * Count all media rows represented in a profile grid, independent of the
 * currently loaded page. Live replay backing posts are shown in the Live tab,
 * while accepted Reel collaborations are also shown in the collaborator's
 * profile.
 */
export async function fetchProfilePostCount(
  userId: string,
  client: ProfilePostCountClient = countClient,
): Promise<number> {
  const cleanUserId = userId.trim();
  if (!cleanUserId) return 0;

  const [replayResult, collaborationResult] = await Promise.all([
    readOptionalRows(
      () =>
        client
          .from("live_replays")
          .select("post_id")
          .eq("broadcaster_id", cleanUserId),
      "live replay IDs",
    ),
    readOptionalRows(
      () =>
        client
          .from("reel_collaboration_invites")
          .select("post_id")
          .eq("collaborator_id", cleanUserId)
          .eq("status", "accepted"),
      "accepted Reel collaborations",
    ),
  ]);

  const liveReplayIds = [
    ...new Set(
      replayResult
        .map((row) =>
          row && typeof row === "object"
            ? (row as { post_id?: unknown }).post_id
            : null,
        )
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  const collaboratorPostIds = [
    ...new Set(
      collaborationResult
        .map((row) =>
          row && typeof row === "object"
            ? (row as { post_id?: unknown }).post_id
            : null,
        )
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];

  const runAuthoredCount = (filterArchived: boolean) => {
    // Use a bounded GET rather than HEAD: PostgREST HEAD errors have no
    // JSON body, hiding missing optional columns from the compatibility retry.
    let query = client
      .from("posts")
      .select("id", { count: "exact" })
      .eq("user_id", cleanUserId)
      .in("kind", ["video", "reel"])
      .limit(1);
    if (filterArchived) query = query.eq("archived", false);
    if (liveReplayIds.length > 0) {
      query = query.not("id", "in", `(${liveReplayIds.join(",")})`);
    }
    return query;
  };
  let authoredResult = await runAuthoredCount(true);
  if (authoredResult.error && missingColumn(authoredResult.error) === "archived") {
    authoredResult = await runAuthoredCount(false);
  }
  if (authoredResult.error) throw authoredResult.error;

  let collaboratorCount = 0;
  if (collaboratorPostIds.length > 0) {
    const runCollaboratorCount = (filterArchived: boolean) => {
      let query = client
        .from("posts")
        .select("id", { count: "exact" })
        .in("id", collaboratorPostIds)
        .eq("kind", "reel")
        .not("user_id", "eq", cleanUserId)
        .limit(1);
      if (filterArchived) query = query.eq("archived", false);
      return query;
    };
    let collaboratorCountResult = await runCollaboratorCount(true);
    if (
      collaboratorCountResult.error &&
      missingColumn(collaboratorCountResult.error) === "archived"
    ) {
      collaboratorCountResult = await runCollaboratorCount(false);
    }
    if (collaboratorCountResult.error) {
      console.warn(
        "[profile] accepted Reel collaboration count unavailable",
        collaboratorCountResult.error,
      );
    } else {
      collaboratorCount = collaboratorCountResult.count ?? 0;
    }
  }

  return Math.max(0, (authoredResult.count ?? 0) + collaboratorCount);
}

/**
 * Load profile media without joins so the posts RLS policy remains authoritative.
 * Some deployed schemas do not have the optional archived/pinned columns.
 */
export async function fetchProfilePostsPage(
  userId: string,
  offset: number,
  pageSize: number,
  options: { includeArchived?: boolean } = {},
): Promise<DbPost[]> {
  const cleanUserId = userId.trim();
  if (!cleanUserId) return [];

  const safeOffset = Math.max(0, Math.floor(offset));
  const safePageSize = Math.max(1, Math.floor(pageSize));
  let filterArchived = options.includeArchived !== true;
  let orderPinned = true;

  const runQuery = (from: number, to: number) => {
    let query = defaultClient
      .from("posts")
      .select("*")
      .eq("user_id", cleanUserId);
    if (filterArchived) query = query.eq("archived", false);
    if (orderPinned) {
      query = query.order("pinned", {
        ascending: false,
        nullsFirst: false,
      });
    }
    return query
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);
  };

  const authoredRows = await readAllProfileRows(async (from, to) => {
    let result = await runQuery(from, to);
    for (let retry = 0; result.error && retry < 2; retry += 1) {
      const absentColumn = missingColumn(result.error);
      if (absentColumn === "archived" && filterArchived) {
        filterArchived = false;
      } else if (absentColumn === "pinned" && orderPinned) {
        orderPinned = false;
      } else {
        break;
      }
      result = await runQuery(from, to);
    }
    return result;
  });

  const authoredPosts = authoredRows
    .filter(
      (row): row is Record<string, unknown> =>
        row !== null && typeof row === "object" && !Array.isArray(row),
    )
    .map(normalizePostRow)
    .filter((post) => (options.includeArchived === true || post.archived !== true) &&
      post.is_deleted !== true && !post.deleted_at) as DbPost[];

  const collaborationRows = await readAllProfileRows(async (from, to) => {
    const { data, error } = await supabase
      .from("reel_collaboration_invites" as never)
      .select("post_id" as never)
      .eq("collaborator_id" as never, cleanUserId as never)
      .eq("status" as never, "accepted" as never)
      .order("post_id" as never, { ascending: true })
      .range(from, to);
    return { data: (data ?? []) as Array<{ post_id?: unknown }>, error };
  });

  const collaboratorPostIds = [
    ...new Set(
      ((collaborationRows ?? []) as Array<{ post_id?: unknown }>)
        .map((row) => row.post_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  let collaboratorPosts: DbPost[] = [];
  for (let offset = 0; offset < collaboratorPostIds.length; offset += 100) {
    const data = await readAllProfileRows((from, to) => defaultClient
      .from("posts")
      .select("*")
      .in("id", collaboratorPostIds.slice(offset, offset + 100))
      .eq("kind", "reel")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to));
    collaboratorPosts.push(...((data ?? []) as Array<Record<string, unknown>>)
      .map(normalizePostRow)
      .filter(isActiveProfileMedia) as DbPost[]);
  }

  const uniquePosts = new Map<string, DbPost>();
  for (const post of [...authoredPosts, ...collaboratorPosts]) {
    if (post.kind === "reel" || post.user_id === cleanUserId) {
      uniquePosts.set(post.id, post);
    }
  }
  const combinedPosts = [...uniquePosts.values()].sort((left, right) => {
    const leftPinned = left.pinned === true ? 1 : 0;
    const rightPinned = right.pinned === true ? 1 : 0;
    return rightPinned - leftPinned ||
      Date.parse(right.created_at) - Date.parse(left.created_at);
  });
  const nonReplayPosts: DbPost[] = [];
  for (let offset = 0; offset < combinedPosts.length; offset += 100) {
    nonReplayPosts.push(...await excludeLiveReplayPosts(combinedPosts.slice(offset, offset + 100)));
  }
  return nonReplayPosts.slice(safeOffset, safeOffset + safePageSize);
}