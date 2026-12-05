export const CHILD_SAFETY_REPORT_REASON =
  "Child safety / exploitation concern";

export function isUrgentChildSafetyReport(reason: string | null | undefined) {
  return reason?.trim().toLowerCase() === CHILD_SAFETY_REPORT_REASON.toLowerCase();
}

export type ModerationDecision = "safe" | "review" | "block";

export const INITIAL_VIDEO_REVIEW_NOTE =
  "Waiting for automated safety review.";
export const RETRYABLE_VIDEO_REVIEW_NOTE =
  "Automatic safety scan could not finish. One retry is available.";
export const FINAL_VIDEO_REVIEW_RETRY_NOTE =
  "Automatic safety scan could not finish again. Manual review is required.";

const LEGACY_RETRYABLE_VIDEO_REVIEW_NOTES = new Set([
  "Automated safety review is unavailable. This video must stay unpublished until it can be reviewed.",
  "No video frames were available for safety review.",
  "Automated scan unavailable.",
  "Automated scan inconclusive.",
]);

export function canRetryPendingVideoReview(status: unknown, note: unknown) {
  return (
    status === "pending_review" &&
    (note === INITIAL_VIDEO_REVIEW_NOTE ||
      note === RETRYABLE_VIDEO_REVIEW_NOTE ||
      (typeof note === "string" &&
        LEGACY_RETRYABLE_VIDEO_REVIEW_NOTES.has(note)))
  );
}

/** A skipped, missing, or malformed scan can never authorize publication. */
export function canPublishAfterModeration(
  verdict:
    | { decision: ModerationDecision; skipped?: boolean }
    | null
    | undefined,
) {
  return verdict?.decision === "safe" && verdict.skipped !== true;
}

export function isVisibleModerationStatus(status: unknown) {
  if (typeof status !== "string" || !status.trim()) return true;
  return status.trim().toLowerCase() === "approved";
}
