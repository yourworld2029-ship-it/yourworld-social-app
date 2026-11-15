import assert from "node:assert/strict";
import test from "node:test";
import { applyFollowCountChange } from "./follow-data";

const counts = {
  followers: 8,
  following: 3,
  unavailable: false,
  error: null,
};

test("follow count deltas update known counts optimistically and never go negative", () => {
  assert.deepEqual(
    applyFollowCountChange(counts, { followersDelta: 1, followingDelta: -1 }),
    { ...counts, followers: 9, following: 2 },
  );
  assert.deepEqual(
    applyFollowCountChange(counts, { followersDelta: -20 }),
    { ...counts, followers: 0 },
  );
});

test("authoritative follow counts replace optimistic values", () => {
  assert.deepEqual(
    applyFollowCountChange(
      { ...counts, followers: 9, following: 2 },
      { followers: 8, following: 3 },
    ),
    counts,
  );
});

test("an optimistic delta does not invent a count before initial hydration", () => {
  assert.equal(
    applyFollowCountChange(
      { followers: null, following: null, unavailable: false, error: null },
      { followersDelta: 1, followingDelta: 1 },
    ).followers,
    null,
  );
});
