import assert from "node:assert/strict";
import test from "node:test";
import {
  canPublishAfterModeration,
  canRetryPendingVideoReview,
  CHILD_SAFETY_REPORT_REASON,
  INITIAL_VIDEO_REVIEW_NOTE,
  isUrgentChildSafetyReport,
  isVisibleModerationStatus,
  RETRYABLE_VIDEO_REVIEW_NOTE,
} from "./moderation-policy";

test("only an explicit, non-skipped safe scan can publish automatically", () => {
  assert.equal(canPublishAfterModeration({ decision: "safe" }), true);
  assert.equal(canPublishAfterModeration({ decision: "safe", skipped: true }), false);
  assert.equal(canPublishAfterModeration({ decision: "review" }), false);
  assert.equal(canPublishAfterModeration({ decision: "block" }), false);
  assert.equal(canPublishAfterModeration(null), false);
  assert.equal(canPublishAfterModeration(undefined), false);
});

test("pending and rejected content stay out of public feeds", () => {
  assert.equal(isVisibleModerationStatus("approved"), true);
  assert.equal(isVisibleModerationStatus("pending_review"), false);
  assert.equal(isVisibleModerationStatus("rejected"), false);
  assert.equal(isVisibleModerationStatus(null), true);
});

test("only unreviewed or explicitly retryable scans can be retried", () => {
  assert.equal(
    canRetryPendingVideoReview("pending_review", INITIAL_VIDEO_REVIEW_NOTE),
    true,
  );
  assert.equal(
    canRetryPendingVideoReview("pending_review", RETRYABLE_VIDEO_REVIEW_NOTE),
    true,
  );
  assert.equal(
    canRetryPendingVideoReview(
      "pending_review",
      "Automated safety review is unavailable. This video must stay unpublished until it can be reviewed.",
    ),
    true,
  );
  assert.equal(
    canRetryPendingVideoReview("pending_review", "Human review required."),
    false,
  );
  assert.equal(
    canRetryPendingVideoReview("approved", INITIAL_VIDEO_REVIEW_NOTE),
    false,
  );
});

test("child-safety reports are recognized as urgent independent of casing", () => {
  assert.equal(isUrgentChildSafetyReport(CHILD_SAFETY_REPORT_REASON), true);
  assert.equal(isUrgentChildSafetyReport(CHILD_SAFETY_REPORT_REASON.toUpperCase()), true);
  assert.equal(isUrgentChildSafetyReport("Spam"), false);
});
