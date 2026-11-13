export type MomentAudienceRow = {
  user_id?: unknown;
  privacy?: unknown;
  audience?: unknown;
  payload?: unknown;
};

/**
 * Applies the existing targeted-Moment recipient contract before private media
 * URLs are signed or a Moment is exposed in the feed.
 */
export function canViewMomentForUser(
  row: MomentAudienceRow,
  viewerId: string | null,
): boolean {
  const ownerId = typeof row.user_id === "string" ? row.user_id : null;
  if (viewerId && ownerId === viewerId) return true;

  const payload =
    row.payload && typeof row.payload === "object"
      ? (row.payload as Record<string, unknown>)
      : null;
  if (payload && Object.prototype.hasOwnProperty.call(payload, "recipientUserIds")) {
    const recipientIds = payload.recipientUserIds;
    return (
      !!viewerId &&
      Array.isArray(recipientIds) &&
      recipientIds.some((id) => typeof id === "string" && id === viewerId)
    );
  }

  const privacy = String(row.privacy ?? row.audience ?? "everyone").toLowerCase();
  return privacy !== "close" && privacy !== "onlyme" && privacy !== "only_me";
}
