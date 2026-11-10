import assert from "node:assert/strict";
import test from "node:test";
import {
  clampZoomOffset,
  isChatMediaDoubleTap,
  nextChatMediaZoomScale,
  pinchZoomScale,
} from "./chat-media-gestures";

test("chat media double-tap detection is scoped to one message and its time window", () => {
  assert.equal(isChatMediaDoubleTap({ messageId: "photo-1", at: 100 }, "photo-1", 350), true);
  assert.equal(isChatMediaDoubleTap({ messageId: "photo-1", at: 100 }, "photo-1", 500), false);
  assert.equal(isChatMediaDoubleTap({ messageId: "photo-1", at: 100 }, "video-2", 200), false);
  assert.equal(isChatMediaDoubleTap({ messageId: "photo-1", at: 200 }, "photo-1", 100), false);
});

test("chat media pinch zoom stays between one and four times", () => {
  assert.equal(pinchZoomScale(1, 100, 150), 1.5);
  assert.equal(pinchZoomScale(3, 100, 200), 4);
  assert.equal(pinchZoomScale(2, 100, 10), 1);
});

test("zoom panning stays within the scaled media bounds", () => {
  assert.equal(clampZoomOffset(60, 300, 200, 2), 50);
  assert.equal(clampZoomOffset(-60, 300, 200, 2), -50);
  assert.equal(clampZoomOffset(40, 300, 200, 1), 0);
});

test("double-click zoom toggles between fit and 2x", () => {
  assert.equal(nextChatMediaZoomScale(1), 2);
  assert.equal(nextChatMediaZoomScale(2), 1);
});
