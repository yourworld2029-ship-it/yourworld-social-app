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
import { canManageAndroidAdPrivacy } from "./admob-consent";

test("Android UMP controls stay unavailable in the web preview", () => {
  assert.equal(canManageAndroidAdPrivacy(), false);
});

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

test("runtime permission requests are tied to the feature instead of app startup", () => {
  const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
  const privacyBridge = readFileSync(
    new URL("../../android/app/src/main/java/com/yourworld/app/PrivacyBridgePlugin.java", import.meta.url),
    "utf8",
  );
  const privacyClient = readFileSync(new URL("./native-privacy.ts", import.meta.url), "utf8");
  const callStore = readFileSync(new URL("./call-store.tsx", import.meta.url), "utf8");
  const callMedia = readFileSync(new URL("./webrtc-media.ts", import.meta.url), "utf8");
  const videoPicker = readFileSync(
    new URL("../../android/app/src/main/java/com/yourworld/app/VideoOptimizerPlugin.java", import.meta.url),
    "utf8",
  );
  const androidManifest = readFileSync(
    new URL("../../android/app/src/main/AndroidManifest.xml", import.meta.url),
    "utf8",
  );
  const callNotifications = readFileSync(
    new URL("../../android/app/src/main/java/com/yourworld/app/CallPushPlugin.java", import.meta.url),
    "utf8",
  );
  const backgroundUploads = readFileSync(
    new URL("../../android/app/src/main/java/com/yourworld/app/UploadResiliencePlugin.java", import.meta.url),
    "utf8",
  );
  const galleryExport = readFileSync(
    new URL("../../android/app/src/main/java/com/yourworld/app/ReelGalleryExportPlugin.java", import.meta.url),
    "utf8",
  );
  const liveCapture = readFileSync(new URL("../routes/live.create.tsx", import.meta.url), "utf8");
  const momentCapture = readFileSync(new URL("../routes/moment.create.tsx", import.meta.url), "utf8");

  assert.doesNotMatch(app, /requestStartupRuntimePermissions/);
  assert.doesNotMatch(privacyClient, /requestStartupRuntimePermissions|requestCallMediaPermissions/);
  assert.doesNotMatch(privacyBridge, /requestStartupRuntimePermissions|requestCallMediaPermissions/);
  assert.match(callStore, /getCallMedia/);
  assert.match(callMedia, /navigator\.mediaDevices\.getUserMedia/);
  assert.match(liveCapture, /navigator\.mediaDevices\.getUserMedia/);
  assert.match(momentCapture, /navigator\.mediaDevices\.getUserMedia/);
  assert.match(videoPicker, /ACTION_PICK_IMAGES/);
  assert.match(videoPicker, /ACTION_GET_CONTENT/);
  assert.doesNotMatch(videoPicker, /requestPermissionForAlias|READ_MEDIA_VIDEO|READ_EXTERNAL_STORAGE/);
  assert.doesNotMatch(
    androidManifest,
    /READ_MEDIA_IMAGES|READ_MEDIA_VIDEO|READ_MEDIA_VISUAL_USER_SELECTED|READ_EXTERNAL_STORAGE/,
  );
  assert.match(
    androidManifest,
    /android:name="android.permission.WRITE_EXTERNAL_STORAGE"\s+android:maxSdkVersion="28"/,
  );
  assert.match(androidManifest, /android:usesCleartextTraffic="false"/);
  assert.match(callNotifications, /register\(PluginCall call\)[\s\S]*requestPermissionForAlias/);
  assert.match(backgroundUploads, /start\(PluginCall call\)[\s\S]*requestPermissionForAlias/);
  assert.match(galleryExport, /beginSave[\s\S]*requestPermissionForAlias/);
});

test("privacy disclosures name observed data, fingerprinting purposes, and active providers", () => {
  const policy = readFileSync(new URL("../routes/privacy.tsx", import.meta.url), "utf8");
  for (const text of [
    "pseudonymous device/browser fingerprint",
    "Android ID",
    "offline-audio",
    "validate video watch sessions",
    "camera and microphone access is requested when",
    "saving media to the gallery may request storage access at",
    "Supabase",
    "Cloudflare Stream",
    "Google Gemini",
    "selected video frames",
    "Firebase Cloud Messaging",
    "Google Mobile Ads and Google UMP",
    "consent status and displays any required choice form",
    "live ad placements are currently disabled",
    "Gmail SMTP",
    "Replit-injected Umami analytics",
    "EU/UK Privacy Rights Request",
  ]) {
    assert.ok(policy.includes(text), `Privacy policy should disclose ${text}.`);
  }
});

test("production AdMob IDs are configured while live placements stay disabled", () => {
  const gradle = readFileSync(
    new URL("../../android/app/build.gradle", import.meta.url),
    "utf8",
  );
  const mainManifest = readFileSync(
    new URL("../../android/app/src/main/AndroidManifest.xml", import.meta.url),
    "utf8",
  );
  const mainResources = readFileSync(
    new URL("../../android/app/src/main/res/values/admob.xml", import.meta.url),
    "utf8",
  );
  const debugResources = readFileSync(
    new URL("../../android/app/src/debug/res/values/admob.xml", import.meta.url),
    "utf8",
  );
  const activity = readFileSync(
    new URL("../../android/app/src/main/java/com/yourworld/app/MainActivity.java", import.meta.url),
    "utf8",
  );
  const consentManager = readFileSync(
    new URL("../../android/app/src/main/java/com/yourworld/app/AdMobConsentManager.java", import.meta.url),
    "utf8",
  );
  const sdkInitializer = readFileSync(
    new URL("../../android/app/src/main/java/com/yourworld/app/AdMobSdkInitializer.java", import.meta.url),
    "utf8",
  );
  const consentPlugin = readFileSync(
    new URL("../../android/app/src/main/java/com/yourworld/app/AdMobConsentPlugin.java", import.meta.url),
    "utf8",
  );
  const debugPlugin = readFileSync(
    new URL("../../android/app/src/debug/java/com/yourworld/app/AdMobTestPlugin.java", import.meta.url),
    "utf8",
  );
  const client = readFileSync(new URL("./admob-test.ts", import.meta.url), "utf8");
  const config = readFileSync(new URL("./admob-config.ts", import.meta.url), "utf8");

  assert.match(debugPlugin, /@CapacitorPlugin\(name = "AdMobTest"\)/);
  assert.match(gradle, /implementation ['"]com\.google\.android\.gms:play-services-ads:/);
  assert.match(gradle, /implementation ['"]com\.google\.android\.ump:user-messaging-platform:/);
  assert.doesNotMatch(gradle, /debugImplementation ['"]com\.google\.android\.gms:play-services-ads:/);
  assert.doesNotMatch(gradle, /debugImplementation ['"]com\.google\.android\.ump:user-messaging-platform:/);
  assert.match(mainManifest, /com\.google\.android\.gms\.ads\.APPLICATION_ID/);
  assert.match(mainManifest, /@string\/admob_app_id/);
  assert.match(mainResources, /ca-app-pub-2963166533214717~1882840450/);
  assert.match(mainResources, /ca-app-pub-2963166533214717\/4525702707/);
  assert.match(mainResources, /ca-app-pub-2963166533214717\/6681092756/);
  assert.match(mainResources, /ca-app-pub-2963166533214717\/6613964946/);
  assert.match(mainResources, /ca-app-pub-2963166533214717\/3536054661/);
  assert.match(debugResources, /ca-app-pub-3940256099942544~3347511713/);
  assert.match(activity, /ApplicationInfo\.FLAG_DEBUGGABLE\) == 0\) return/);
  assert.match(client, /Capacitor\.isPluginAvailable\("AdMobTest"\)/);
  assert.match(activity, /AdMobConsentManager\.requestConsentAndInitialize\(this\)/);
  assert.match(consentManager, /requestConsentInfoUpdate/);
  assert.match(consentManager, /loadAndShowConsentFormIfRequired/);
  assert.match(consentManager, /consent\.canRequestAds\(\)/);
  assert.match(sdkInitializer, /MobileAds\.initialize/);
  assert.match(consentPlugin, /showPrivacyOptionsForm/);
  assert.match(debugPlugin, /ca-app-pub-3940256099942544\/1033173712/);
  assert.doesNotMatch(debugPlugin, /ca-app-pub-2963166533214717\//);
  assert.match(config, /livePlacementsEnabled: false/);
  assert.match(config, /ca-app-pub-2963166533214717~1882840450/);
  assert.match(config, /ca-app-pub-2963166533214717\/4525702707/);
  assert.match(config, /ca-app-pub-2963166533214717\/6681092756/);
  assert.match(config, /ca-app-pub-2963166533214717\/6613964946/);
  assert.match(config, /ca-app-pub-2963166533214717\/3536054661/);
});

test("iOS privacy manifest does not claim address-book, purchase-history, or diagnostic collection", () => {
  const manifest = readFileSync(
    new URL("../../ios/App/App/PrivacyInfo.xcprivacy", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(
    manifest,
    /NSPrivacyCollectedDataType(?:Contacts|PurchaseHistory|OtherDiagnosticData)/,
  );
});

test("generated dependency inventory contains complete direct Android license texts", () => {
  const generatorPath = new URL("../../scripts/generate-open-source-licenses.mjs", import.meta.url).pathname;
  const appDirectory = new URL("../..", import.meta.url).pathname;
  execFileSync("node", [generatorPath], { cwd: appDirectory, encoding: "utf8" });

  const generated = readFileSync(new URL("./open-source-licenses.generated.ts", import.meta.url), "utf8");
  const catalogMatch = generated.match(
    /export const DIRECT_DEPENDENCY_LICENSES = ([\s\S]*?) as const;\s*$/,
  );
  assert.ok(catalogMatch, "License generator must emit the inventory.");
  const entries = JSON.parse(catalogMatch[1]!) as Array<{
    name: string;
    version: string;
    license: string;
    licenseText: string;
    platform: string;
  }>;
  assert.ok(entries.length > 70);
  assert.ok(entries.every((entry) => entry.name && entry.version && entry.license && entry.licenseText.trim()));

  const androidEntries = entries.filter((entry) => entry.platform === "Android runtime");
  const expectedAndroidDependencies = new Set([
    "@capacitor/android",
    "androidx.appcompat:appcompat",
    "androidx.coordinatorlayout:coordinatorlayout",
    "androidx.core:core",
    "androidx.core:core-splashscreen",
    "androidx.media3:media3-effect",
    "androidx.media3:media3-muxer",
    "androidx.media3:media3-transformer",
    "androidx.activity:activity",
    "androidx.fragment:fragment",
    "androidx.webkit:webkit",
    "com.google.android.gms:play-services-ads",
    "com.google.android.ump:user-messaging-platform",
    "com.google.firebase:firebase-messaging",
    "io.ionic.libs:ionfilesystem-android",
    "org.apache.cordova:framework",
    "org.jetbrains.kotlinx:kotlinx-coroutines-core",
  ]);
  assert.deepEqual(
    new Set(androidEntries.map((entry) => entry.name)),
    expectedAndroidDependencies,
  );
  assert.ok(androidEntries.every((entry) => entry.licenseText.length > 500));
  assert.equal(
    androidEntries.find((entry) => entry.name === "com.google.firebase:firebase-messaging")?.version,
    "24.1.1",
  );
  assert.ok(
    androidEntries.find((entry) => entry.name === "io.ionic.libs:ionfilesystem-android")?.licenseText
      .includes("Copyright (c) 2025 Ionic"),
  );
});
