import assert from "node:assert/strict";
import test from "node:test";
import { formatChatRelativeTime } from "./chat-time";

const now = Date.parse("2026-11-09T16:00:00.000Z");

test("chat timestamps show the elapsed time for older messages", () => {
  assert.equal(
    formatChatRelativeTime("2026-11-09T15:55:00.000Z", now),
    "5m ago",
  );
  assert.equal(
    formatChatRelativeTime("2026-11-09T14:00:00.000Z", now),
    "2h ago",
  );
  assert.equal(
    formatChatRelativeTime("2026-11-07T16:00:00.000Z", now),
    "2d ago",
  );
});

test("numeric second and millisecond timestamps both retain their real age", () => {
  const fiveMinutesAgo = now - 5 * 60_000;
  assert.equal(formatChatRelativeTime(fiveMinutesAgo / 1000, now), "5m ago");
  assert.equal(formatChatRelativeTime(fiveMinutesAgo, now), "5m ago");
});

test("invalid times are not mislabeled as just sent", () => {
  assert.equal(formatChatRelativeTime("", now), "");
  assert.equal(formatChatRelativeTime(Number.NaN, now), "");
});

test("a clock-skewed future timestamp is shown as a date instead of just now", () => {
  const future = formatChatRelativeTime("2026-11-10T16:00:00.000Z", now);
  assert.notEqual(future, "Just now");
  assert.ok(future.length > 0);
});
