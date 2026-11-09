import assert from "node:assert/strict";
import test from "node:test";
import { formatChatRelativeTime } from "./chat-time";

const now = Date.parse("2026-11-09T16:00:00.000Z");

test("chat list timestamps show clock time today, then day and date labels", () => {
  const today = formatChatRelativeTime("2026-11-09T15:55:00.000Z", now);
  assert.match(today, /:/);
  assert.notEqual(formatChatRelativeTime("2026-11-08T15:55:00.000Z", now), today);
  assert.equal(formatChatRelativeTime("2026-11-07T16:00:00.000Z", now), "Sat");
  assert.equal(formatChatRelativeTime("2026-10-30T16:00:00.000Z", now), "Oct 30");
  assert.equal(formatChatRelativeTime("2025-11-09T16:00:00.000Z", now), "Nov 9, 2025");
});

test("numeric second and millisecond timestamps both show the same local time", () => {
  const fiveMinutesAgo = now - 5 * 60_000;
  assert.equal(
    formatChatRelativeTime(fiveMinutesAgo / 1000, now),
    formatChatRelativeTime(fiveMinutesAgo, now),
  );
});

test("invalid times are not mislabeled as just sent", () => {
  assert.equal(formatChatRelativeTime("", now), "");
  assert.equal(formatChatRelativeTime(Number.NaN, now), "");
});

test("a clock-skewed future timestamp shows its date or clock time", () => {
  const future = formatChatRelativeTime("2026-11-10T16:00:00.000Z", now);
  assert.notEqual(future, "");
  assert.ok(future.length > 0);
});
