export type ValidatedVideoKind = "reel" | "video";

export function getRequiredVideoViewSeconds(
  contentKind: ValidatedVideoKind,
  durationSeconds: number,
): number {
  if (contentKind === "reel") {
    if (
      Number.isFinite(durationSeconds) &&
      durationSeconds > 0 &&
      durationSeconds < 3
    ) {
      return Math.max(1, Math.ceil(durationSeconds));
    }
    return 3;
  }

  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return 30;
  return durationSeconds > 30 * 60 ? 30 : 12;
}
