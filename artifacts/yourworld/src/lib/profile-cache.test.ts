import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveOwnerProfileCacheSnapshot } from "./profile-cache";

test("profile cache accepts only the matching owner's snapshot", () => {
  const snapshot = {
    profile: { id: "owner-a", username: "alice" },
    posts: [{ id: "post-a" }],
    postCount: 1,
  };

  assert.deepEqual(
    resolveOwnerProfileCacheSnapshot(snapshot, "owner-a"),
    { ...snapshot, mediaLoaded: true },
  );
  assert.equal(resolveOwnerProfileCacheSnapshot(snapshot, "owner-b"), null);
});

test("profile cache ignores malformed posts and invalid counts", () => {
  const result = resolveOwnerProfileCacheSnapshot<{
    id: string;
  }, { id: string }>(
    {
      profile: { id: "owner-a" },
      posts: [{ id: "post-a" }, null, { title: "no id" }],
      postCount: Number.NaN,
      mediaLoaded: false,
    },
    "owner-a",
  );

  assert.deepEqual(result, {
    profile: { id: "owner-a" },
    posts: [{ id: "post-a" }],
    postCount: null,
    mediaLoaded: false,
  });
});
