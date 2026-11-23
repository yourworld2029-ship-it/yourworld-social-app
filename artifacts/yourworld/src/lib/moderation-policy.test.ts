import assert from "node:assert/strict";
import test from "node:test";
import {
  canPublishAfterModeration,
  CHILD_SAFETY_REPORT_REASON,
  isUrgentChildSafetyReport,
  isVisibleModerationStatus,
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

test("child-safety reports are recognized as urgent independent of casing", () => {
  assert.equal(isUrgentChildSafetyReport(CHILD_SAFETY_REPORT_REASON), true);
  assert.equal(isUrgentChildSafetyReport(CHILD_SAFETY_REPORT_REASON.toUpperCase()), true);
  assert.equal(isUrgentChildSafetyReport("Spam"), false);
});
