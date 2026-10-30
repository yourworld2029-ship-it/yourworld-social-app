import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  isChatProtectionDecisionReady,
  createCaptureMonitoringQueue,
  shouldHideAndroidChatUntilSecure,
} from "./native-privacy";

test("actual native capture teardown stays idempotent even when all Android removals throw", () => {
  const plugin = readFileSync(new URL("../../android/app/src/main/java/com/yourworld/app/PrivacyBridgePlugin.java", import.meta.url), "utf8");
  const cleanup = plugin.slice(plugin.indexOf("    private void stopCaptureMonitoring()"),
    plugin.indexOf("    @PluginMethod", plugin.indexOf("    private void stopCaptureMonitoring()")));
  assert.ok(cleanup.includes("private void stopCaptureMonitoring()"));
  const directory = mkdtempSync(join(tmpdir(), "yw-capture-cleanup-"));
  try {
    const path = join(directory, "CaptureCleanupCheck.java");
    // Execute the production method body against throwing platform doubles,
    // without claiming this replaces a physical Android crash-log check.
    writeFileSync(path, `class CaptureCleanupCheck {
      static int removals;
      static class Build { static class VERSION { static int SDK_INT = 35; } }
      static class Activity {}
      static class ContentObserver {}
      static class Log { static void w(String tag, String message, RuntimeException error) {} }
      static class Api34ScreenCaptureCallback {
        void unregister(Activity activity) { removals++; throw new IllegalStateException("already removed"); }
      }
      static class WindowManager {
        void removeScreenRecordingCallback(Object callback) { removals++; throw new IllegalArgumentException("gone"); }
      }
      static class Resolver {
        void unregisterContentObserver(ContentObserver observer) { removals++; throw new SecurityException("revoked"); }
      }
      static class Context { Resolver getContentResolver() { return new Resolver(); } }
      Context getContext() { return new Context(); }
      boolean captureMonitoringEnabled = true, screenshotMonitoringEnabled = true, recordingMonitoringEnabled = true;
      Activity screenshotActivity = new Activity();
      WindowManager recordingWindowManager = new WindowManager();
      Api34ScreenCaptureCallback screenCaptureCallback = new Api34ScreenCaptureCallback();
      ContentObserver legacyScreenshotObserver = new ContentObserver();
      Object screenRecordingCallback = new Object();
      ${cleanup}
      public static void main(String[] args) {
        CaptureCleanupCheck instance = new CaptureCleanupCheck();
        instance.stopCaptureMonitoring();
        if (removals != 3 || instance.captureMonitoringEnabled || instance.screenshotMonitoringEnabled ||
            instance.recordingMonitoringEnabled || instance.screenshotActivity != null ||
            instance.recordingWindowManager != null || instance.legacyScreenshotObserver != null)
          throw new AssertionError("All registrations must be cleared despite platform errors");
        instance.stopCaptureMonitoring();
        if (removals != 3) throw new AssertionError("Duplicate teardown retried stale callbacks");
        System.out.println("native-cleanup-ok");
      }
    }`);
    assert.match(execFileSync("java", ["--source", "17", path], {
      encoding: "utf8", timeout: 20_000,
    }), /native-cleanup-ok/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("capture monitoring transitions serialize and skip a chat already left", async () => {
  const calls: boolean[] = [];
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const queue = createCaptureMonitoringQueue(async (enabled) => {
    calls.push(enabled);
    if (calls.length === 1) await blocked;
  });
  const firstStart = queue(true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const stopOld = queue(false);
  const cancelledStart = queue(true, () => false);
  const startCurrent = queue(true);
  assert.deepEqual(calls, [true]);
  release();
  await Promise.all([firstStart, stopOld, cancelledStart, startCurrent]);
  assert.deepEqual(calls, [true, false, true]);
});

test("a failed native capture operation cannot poison the next chat's queue", async () => {
  const calls: boolean[] = [];
  const queue = createCaptureMonitoringQueue(async (enabled) => {
    calls.push(enabled);
    if (calls.length === 1) throw new Error("Activity already stopped");
  });
  await assert.rejects(queue(false), /Activity already stopped/);
  await queue(true);
  assert.deepEqual(calls, [false, true]);
});

test("does not resolve protection until the real conversation ID and settings are loaded", () => {
  assert.equal(isChatProtectionDecisionReady("user-a", "user-b", null, true), false);
  assert.equal(isChatProtectionDecisionReady("user-a", "user-b", "conversation-1", false), false);
  assert.equal(isChatProtectionDecisionReady("user-a", "user-b", "conversation-1", true), true);
});

test("Android message content stays hidden until its setting and FLAG_SECURE are ready", () => {
  assert.equal(shouldHideAndroidChatUntilSecure(true, false, false, false), true);
  assert.equal(shouldHideAndroidChatUntilSecure(true, true, true, false), true);
  assert.equal(shouldHideAndroidChatUntilSecure(true, true, true, true), false);
});

test("Android unprotected chats and non-Android chats do not wait for FLAG_SECURE", () => {
  assert.equal(shouldHideAndroidChatUntilSecure(true, true, false, false), false);
  assert.equal(shouldHideAndroidChatUntilSecure(false, false, true, false), false);
});
