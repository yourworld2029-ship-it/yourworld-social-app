export type SocialFeedRpcRow = {
  post: Record<string, unknown>;
  profile: Record<string, unknown> | null;
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
};

export type SocialFeedRpcPage = {
  posts: SocialFeedRpcRow[];
  currentUserId: string | null;
  hasMore: boolean;
};

export function parseSocialFeedRpcPage(value: unknown): SocialFeedRpcPage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const payload = value as Record<string, unknown>;
  if (!Array.isArray(payload.posts)) return null;
  const posts: SocialFeedRpcRow[] = [];
  for (const valueRow of payload.posts) {
    if (!valueRow || typeof valueRow !== "object" || Array.isArray(valueRow)) return null;
    const row = valueRow as Record<string, unknown>;
    if (!row.post || typeof row.post !== "object" || Array.isArray(row.post)) return null;
    const profile =
      row.profile && typeof row.profile === "object" && !Array.isArray(row.profile)
        ? row.profile as Record<string, unknown>
        : null;
    const likeCount = Number(row.likeCount);
    const commentCount = Number(row.commentCount);
    if (!Number.isFinite(likeCount) || !Number.isFinite(commentCount)) return null;
    posts.push({
      post: row.post as Record<string, unknown>,
      profile,
      likeCount: Math.max(0, Math.floor(likeCount)),
      commentCount: Math.max(0, Math.floor(commentCount)),
      likedByMe: row.likedByMe === true,
    });
  }
  return {
    posts,
    currentUserId:
      typeof payload.currentUserId === "string" ? payload.currentUserId : null,
    hasMore: payload.hasMore === true,
  };
}
