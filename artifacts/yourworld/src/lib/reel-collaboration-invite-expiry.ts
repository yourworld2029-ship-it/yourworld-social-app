export const REEL_COLLABORATION_INVITE_TTL_MS = 48 * 60 * 60 * 1000;

export type ReelCollaborationInviteStatus =
  | "pending"
  | "accepted"
  | "declined"
  | "removed"
  | "expired";

export function isReelCollaborationInviteExpired(
  status: string | null | undefined,
  createdAt: string | number,
  now = Date.now(),
) {
  if (status === "expired") return true;
  if (status && status !== "pending") return false;

  const createdAtMs =
    typeof createdAt === "number" ? createdAt : Date.parse(createdAt);
  return Number.isFinite(createdAtMs) && now >= createdAtMs + REEL_COLLABORATION_INVITE_TTL_MS;
}
