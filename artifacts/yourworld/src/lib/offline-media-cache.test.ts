import assert from "node:assert/strict";
import test from "node:test";
import {
  isPublicFreeMediaRow,
  isStablePublicStreamManifest,
  offlineMediaPageKey,
} from "./offline-media-cache";

test("offline media page keys are isolated by account and feed scope", () => {
  assert.notEqual(
    offlineMediaPageKey("user-a", "reel", null, 0),
    offlineMediaPageKey("user-b", "reel", null, 0),
  );
  assert.notEqual(
    offlineMediaPageKey("user-a", "reel", null, 0),
    offlineMediaPageKey("user-a", "creator-media", null, 0),
  );
});

test("only explicitly public, free, active media is eligible for an offline snapshot", () => {
  assert.equal(isPublicFreeMediaRow({ audience: "everyone", video_access: "free" }), true);
  assert.equal(isPublicFreeMediaRow({ audience: "followers" }), false);
  assert.equal(isPublicFreeMediaRow({ close_friends_only: true }), false);
  assert.equal(isPublicFreeMediaRow({ price: 10 }), false);
  assert.equal(isPublicFreeMediaRow({ price: "unknown" }), false);
  assert.equal(isPublicFreeMediaRow({ status: "pending" }), false);
  assert.equal(isPublicFreeMediaRow({ archived: true }), false);
});

test("private or signed stream URLs are never stored as offline playback sources", () => {
  assert.equal(
    isStablePublicStreamManifest("https://videodelivery.net/Abcd1234Efgh5678/manifest/video.m3u8"),
    true,
  );
  assert.equal(
    isStablePublicStreamManifest("https://videodelivery.net/Abcd1234Efgh5678/manifest/video.m3u8?token=secret"),
    false,
  );
  assert.equal(
    isStablePublicStreamManifest("https://example.com/Abcd1234Efgh5678/manifest/video.m3u8"),
    false,
  );
});
