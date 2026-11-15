import assert from "node:assert/strict";
import test from "node:test";
import {
  isReelCollaborationInviteExpired,
  REEL_COLLABORATION_INVITE_TTL_MS,
} from "./reel-collaboration-invite-expiry";

test("pending Reel collaboration invites expire at the exact 48-hour boundary", () => {
  const sentAt = Date.parse("2026-11-13T12:00:00.000Z");
  assert.equal(isReelCollaborationInviteExpired("pending", sentAt, sentAt), false);
  assert.equal(
    isReelCollaborationInviteExpired(
      "pending",
      sentAt,
      sentAt + REEL_COLLABORATION_INVITE_TTL_MS - 1,
    ),
    false,
  );
  assert.equal(
    isReelCollaborationInviteExpired(
      "pending",
      sentAt,
      sentAt + REEL_COLLABORATION_INVITE_TTL_MS,
    ),
    true,
  );
});

test("only pending invitations expire by age; explicit expired status always hides", () => {
  const oldSentAt = Date.parse("2026-11-01T12:00:00.000Z");
  const now = Date.parse("2026-11-15T12:00:00.000Z");
  assert.equal(isReelCollaborationInviteExpired("accepted", oldSentAt, now), false);
  assert.equal(isReelCollaborationInviteExpired("declined", oldSentAt, now), false);
  assert.equal(isReelCollaborationInviteExpired("expired", now, now), true);
});
