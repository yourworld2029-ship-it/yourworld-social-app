export type OwnerProfileCacheSnapshot<TProfile, TPost> = {
  profile: TProfile;
  posts: TPost[];
  postCount: number | null;
  mediaLoaded?: boolean;
};

/** Reject cache data belonging to a different account before it reaches the UI. */
export function resolveOwnerProfileCacheSnapshot<
  TProfile extends { id: string },
  TPost extends { id: string },
>(
  value: unknown,
  ownerId: string,
): OwnerProfileCacheSnapshot<TProfile, TPost> | null {
  if (!value || typeof value !== "object" || !ownerId) return null;
  const snapshot = value as Partial<OwnerProfileCacheSnapshot<TProfile, TPost>>;
  if (
    !snapshot.profile ||
    typeof snapshot.profile !== "object" ||
    snapshot.profile.id !== ownerId ||
    !Array.isArray(snapshot.posts)
  ) {
    return null;
  }

  const posts = snapshot.posts.filter(
    (post): post is TPost =>
      Boolean(post) &&
      typeof post === "object" &&
      typeof (post as TPost).id === "string",
  );
  const postCount =
    typeof snapshot.postCount === "number" &&
    Number.isFinite(snapshot.postCount) &&
    snapshot.postCount >= 0
      ? snapshot.postCount
      : null;
  const mediaLoaded =
    snapshot.mediaLoaded === true || (snapshot.mediaLoaded === undefined && posts.length > 0);

  return {
    profile: snapshot.profile,
    posts,
    postCount,
    mediaLoaded,
  };
}
