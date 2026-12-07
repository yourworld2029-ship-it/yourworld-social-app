import assert from "node:assert/strict";
import test from "node:test";
import {
  interleaveLocalDemoAds,
  isLocalDemoAdBoundary,
  LOCAL_MOMENT_DEMO_INTERVAL,
} from "./local-demo-ad-slots";

test("local demo ads appear after each eighth eligible video", () => {
  const videos = Array.from({ length: 19 }, (_, index) => ({
    id: `video-${index + 1}`,
    kind: index === 4 ? "vertical-shelf" : "video",
  }));

  const slots = interleaveLocalDemoAds(
    videos,
    8,
    (item) => item.id,
    (item) => item.kind === "video",
  );

  assert.deepEqual(
    slots.filter((slot) => slot.kind === "demo-ad"),
    [
      { kind: "demo-ad", key: "local-demo-ad-after-video-9", afterCount: 8 },
      { kind: "demo-ad", key: "local-demo-ad-after-video-17", afterCount: 16 },
    ],
  );
  assert.deepEqual(
    slots.filter((slot) => slot.kind === "content").map((slot) => slot.item.id),
    videos.map((video) => video.id),
  );
});

test("local demo ad interval rejects invalid values", () => {
  assert.throws(
    () => interleaveLocalDemoAds(["video"], 0, (item) => item),
    /positive integer/,
  );
});

test("Moment demo boundary is reached after every seventh real Moment", () => {
  assert.equal(isLocalDemoAdBoundary(6, LOCAL_MOMENT_DEMO_INTERVAL), false);
  assert.equal(isLocalDemoAdBoundary(7, LOCAL_MOMENT_DEMO_INTERVAL), true);
  assert.equal(isLocalDemoAdBoundary(14, LOCAL_MOMENT_DEMO_INTERVAL), true);
  assert.equal(isLocalDemoAdBoundary(0, LOCAL_MOMENT_DEMO_INTERVAL), false);
});
