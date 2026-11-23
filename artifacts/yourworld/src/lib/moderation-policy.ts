export const CHILD_SAFETY_REPORT_REASON =
  "Child safety / exploitation concern";

export function isUrgentChildSafetyReport(reason: string | null | undefined) {
  return reason?.trim().toLowerCase() === CHILD_SAFETY_REPORT_REASON.toLowerCase();
}

export type ModerationDecision = "safe" | "review" | "block";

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
