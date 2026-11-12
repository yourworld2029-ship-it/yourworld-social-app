export type FollowListSort = "default" | "latest" | "earliest";
export type ProfileFollowLabel = "Follow" | "Follow back" | "Following";

export function canViewConnections(input: {
  isPrivate: boolean;
  isOwner: boolean;
  approvedFollower: boolean;
}) {
  return input.isOwner || !input.isPrivate || input.approvedFollower;
}

export function profileFollowLabel(input: {
  isFollowing: boolean;
  followsViewer: boolean;
}): ProfileFollowLabel {
  if (input.isFollowing) return "Following";
  return input.followsViewer ? "Follow back" : "Follow";
}

export function sortFollowUsers<T extends { createdAt: string | null }>(
  users: T[],
  sort: FollowListSort,
) {
  if (sort === "default") return users;
  const direction = sort === "latest" ? -1 : 1;
  return users
    .map((user, index) => ({ user, index, time: Date.parse(user.createdAt ?? "") }))
    .sort((a, b) => {
      const aTime = Number.isFinite(a.time) ? a.time : 0;
      const bTime = Number.isFinite(b.time) ? b.time : 0;
      return (aTime - bTime) * direction || a.index - b.index;
    })
    .map(({ user }) => user);
}
