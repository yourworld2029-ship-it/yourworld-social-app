import type { NotificationKind } from "@/lib/notifications-store";

export type NotificationBadgeCounts = {
  comments: number;
  likes: number;
  followers: number;
};

export function selectNotificationBadgeCounts(
  unreadByKind: Readonly<Partial<Record<NotificationKind, number>>>,
): NotificationBadgeCounts {
  const count = (kind: NotificationKind) => {
    const value = unreadByKind[kind];
    return typeof value === "number" && Number.isFinite(value)
      ? Math.max(0, Math.floor(value))
      : 0;
  };

  return {
    comments: count("comment"),
    likes: count("like"),
    followers: count("follower"),
  };
}

export function formatNotificationBadgeCount(count: number) {
  return count > 99 ? "99+" : String(count);
}
