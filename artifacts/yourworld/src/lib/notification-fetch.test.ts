import assert from "node:assert/strict";
import test from "node:test";
import {
  assertNotificationQuerySucceeded,
  notificationFetchRetryDelay,
} from "./notification-fetch";

test("notification queries surface errors rather than treating them as empty data", () => {
  assert.doesNotThrow(() => assertNotificationQuerySucceeded("likes", null));
  assert.throws(
    () => assertNotificationQuerySucceeded("likes", { message: "connection lost" }),
    /Notification data query failed \(likes\): connection lost/,
  );
});

test("notification fetch retries use a bounded increasing delay", () => {
  assert.equal(notificationFetchRetryDelay(0), 1_000);
  assert.equal(notificationFetchRetryDelay(1), 3_000);
  assert.equal(notificationFetchRetryDelay(2), 10_000);
  assert.equal(notificationFetchRetryDelay(3), null);
  assert.equal(notificationFetchRetryDelay(-1), null);
});
