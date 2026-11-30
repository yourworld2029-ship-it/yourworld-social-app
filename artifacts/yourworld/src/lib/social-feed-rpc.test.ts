import assert from "node:assert/strict";
import test from "node:test";
import { parseSocialFeedRpcPage } from "./social-feed-rpc";

test("parses a combined feed payload and clamps aggregate counts", () => {
  assert.deepEqual(
    parseSocialFeedRpcPage({
      posts: [{
        post: { id: "post-1", user_id: "creator-1" },
        profile: { id: "creator-1", username: "creator" },
        likeCount: 3.9,
        commentCount: 2,
        likedByMe: true,
      }],
      currentUserId: "viewer-1",
      hasMore: true,
    }),
    {
      posts: [{
        post: { id: "post-1", user_id: "creator-1" },
        profile: { id: "creator-1", username: "creator" },
        likeCount: 3,
        commentCount: 2,
        likedByMe: true,
      }],
      currentUserId: "viewer-1",
      hasMore: true,
    },
  );
});

test("rejects incomplete RPC shapes instead of silently showing partial feed data", () => {
  assert.equal(parseSocialFeedRpcPage(null), null);
  assert.equal(parseSocialFeedRpcPage({ posts: [{ post: {} }] }), null);
  assert.equal(parseSocialFeedRpcPage({ posts: "not-an-array" }), null);
});
