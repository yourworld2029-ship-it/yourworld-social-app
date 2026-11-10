import assert from "node:assert/strict";
import test from "node:test";
import { warmPlaybackQualityTiers } from "./playback-quality-warming";

const qualityOrder = ["480p", "360p", "720p", "1080p"] as const;

test("warms long-video quality tiers one at a time and continues after an unavailable tier", async () => {
  const calls: string[] = [];
  let activeCalls = 0;
  let maxActiveCalls = 0;

  await warmPlaybackQualityTiers(qualityOrder, async (quality) => {
    calls.push(quality);
    activeCalls += 1;
    maxActiveCalls = Math.max(maxActiveCalls, activeCalls);
    await Promise.resolve();
    activeCalls -= 1;
    if (quality === "360p") throw new Error("tier unavailable");
  });

  assert.deepEqual(calls, [...qualityOrder]);
  assert.equal(maxActiveCalls, 1);
});

test("stops warming when the viewed video changes", async () => {
  const calls: string[] = [];
  let currentVideo = "video-1";

  await warmPlaybackQualityTiers(
    qualityOrder,
    async (quality) => {
      calls.push(quality);
      currentVideo = "video-2";
    },
    () => currentVideo === "video-1",
  );

  assert.deepEqual(calls, ["480p"]);
});
