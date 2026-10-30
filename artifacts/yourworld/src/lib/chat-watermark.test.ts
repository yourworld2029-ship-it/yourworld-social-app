import assert from "node:assert/strict";
import test from "node:test";
import { chatWatermarkPattern } from "./chat-watermark";

test("chat watermark is a repeating-ready diagonal username tile only", () => {
  const pattern = decodeURIComponent(chatWatermarkPattern("@creator.handle").slice(
    'url("data:image/svg+xml,'.length,
    -2,
  ));
  assert.match(pattern, /rotate\(-45 130 75\)/);
  assert.match(pattern, /@creator\.handle/);
  assert.doesNotMatch(pattern, /YourWorld ID|[0-9]{5,}/);
  assert.match(pattern, /rgba\(255,255,255,0\.055\)/);
});

test("chat watermark safely handles missing or markup-like usernames", () => {
  assert.match(decodeURIComponent(chatWatermarkPattern(null)), /@user/);
  assert.match(decodeURIComponent(chatWatermarkPattern("<admin>")), /&lt;admin&gt;/);
});
