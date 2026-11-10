import assert from "node:assert/strict";
import test from "node:test";
import {
  formatNotificationBadgeCount,
  selectNotificationBadgeCounts,
} from "./notification-badge";

test("notification shortcut shows unread comments, likes, and followers only", () => {
  assert.deepEqual(
    selectNotificationBadgeCounts({
      comment: 4,
      like: 12,
      follower: 3,
      message: 8,
      collaboration: 2,
    }),
    { comments: 4, likes: 12, followers: 3 },
  );
});

test("notification shortcut safely handles missing and invalid category counts", () => {
  assert.deepEqual(
    selectNotificationBadgeCounts({
      comment: -2,
      like: Number.NaN,
    }),
    { comments: 0, likes: 0, followers: 0 },
  );
});

test("notification shortcut caps only very large visual counts", () => {
  assert.equal(formatNotificationBadgeCount(12), "12");
  assert.equal(formatNotificationBadgeCount(99), "99");
  assert.equal(formatNotificationBadgeCount(100), "99+");
});
