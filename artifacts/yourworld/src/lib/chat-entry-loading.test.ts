import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { immediateChatPeerId } from "./chat-entry-loading";

const me = "11111111-1111-4111-8111-111111111111";
const them = "22222222-2222-4222-8222-222222222222";
const other = "33333333-3333-4333-8333-333333333333";

test("peer identity is available without fetching the profile in either participant order", () => {
  assert.equal(immediateChatPeerId(`dm_${me}_${them}`, me), them);
  assert.equal(immediateChatPeerId(`dm_${them}_${me}`, me), them);
  assert.equal(immediateChatPeerId(them, me), them);
});

test("unknown and unrelated accounts cannot reuse a previous thread peer", () => {
  assert.equal(immediateChatPeerId(`dm_${me}_${them}`, null), null);
  assert.equal(immediateChatPeerId(`dm_${me}_${them}`, other), null);
  assert.equal(immediateChatPeerId("invalid", me), null);
});

test("native splash waits for the committed WebView frame, not document progress", () => {
  const activity = readFileSync(new URL("../../android/app/src/main/java/com/yourworld/app/MainActivity.java", import.meta.url), "utf8");
  assert.match(activity, /!firstWebFrameReady &&/);
  assert.match(activity, /postVisualStateCallback/);
  assert.doesNotMatch(activity, /getProgress\(\)/);
});

test("conversation fixed surfaces cannot inherit a scrolled transformed containing block", () => {
  const root = readFileSync(new URL("../routes/__root.tsx", import.meta.url), "utf8");
  assert.match(root, /style=\{isChatConversation\s*\?\s*\{\s*transform:\s*"none",\s*willChange:\s*"auto"\s*\}/);
});
