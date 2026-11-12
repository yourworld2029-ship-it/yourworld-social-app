import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  getFullscreenGestureZone,
  isVerticalAdjustmentGesture,
} from "./video-player-gestures";

test("fullscreen left 40 percent is reserved for brightness", () => {
  assert.equal(getFullscreenGestureZone(0, 1000), "brightness");
  assert.equal(getFullscreenGestureZone(399, 1000), "brightness");
  assert.equal(getFullscreenGestureZone(400, 1000), "navigation");
});

test("only the center navigation zone can swipe between videos", () => {
  assert.equal(getFullscreenGestureZone(500, 1000), "navigation");
  assert.equal(getFullscreenGestureZone(599, 1000), "navigation");
  assert.equal(getFullscreenGestureZone(600, 1000), "volume");
  assert.equal(getFullscreenGestureZone(1000, 1000), "volume");
});

test("brightness and volume gestures require a dominant vertical movement", () => {
  assert.equal(isVerticalAdjustmentGesture(2, -12), true);
  assert.equal(isVerticalAdjustmentGesture(13, 4), false);
  assert.equal(isVerticalAdjustmentGesture(2, 7), false);
});

test("app surfaces suppress accidental text selection while editors remain selectable", () => {
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /#root,\s*#root \*\s*\{[^}]*-webkit-user-select:\s*none;[^}]*user-select:\s*none;[^}]*-webkit-touch-callout:\s*none;/);
  assert.match(css, /#root :is\(input, textarea, \[contenteditable\]:not\(\[contenteditable="false"\]\)\)\s*\{[^}]*-webkit-user-select:\s*text;[^}]*user-select:\s*text;/);
});
