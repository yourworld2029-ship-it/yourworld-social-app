import assert from "node:assert/strict";
import test from "node:test";
import {
  canViewConnections,
  profileFollowLabel,
  sortFollowUsers,
} from "./connections-policy";

test("private connections are limited to owners and approved followers", () => {
  assert.equal(canViewConnections({ isPrivate: true, isOwner: false, approvedFollower: false }), false);
  assert.equal(canViewConnections({ isPrivate: true, isOwner: false, approvedFollower: true }), true);
  assert.equal(canViewConnections({ isPrivate: true, isOwner: true, approvedFollower: false }), true);
  assert.equal(canViewConnections({ isPrivate: false, isOwner: false, approvedFollower: false }), true);
});

test("profile follow button reflects both relationship directions", () => {
  assert.equal(profileFollowLabel({ isFollowing: false, followsViewer: false }), "Follow");
  assert.equal(profileFollowLabel({ isFollowing: false, followsViewer: true }), "Follow back");
  assert.equal(profileFollowLabel({ isFollowing: true, followsViewer: true }), "Following");
});

test("followers can remain in default order or sort by latest and earliest", () => {
  const users = [
    { id: "middle", createdAt: "2026-06-02T00:00:00Z" },
    { id: "newest", createdAt: "2026-06-03T00:00:00Z" },
    { id: "oldest", createdAt: "2026-06-01T00:00:00Z" },
  ];
  assert.deepEqual(sortFollowUsers(users, "default").map((user) => user.id), ["middle", "newest", "oldest"]);
  assert.deepEqual(sortFollowUsers(users, "latest").map((user) => user.id), ["newest", "middle", "oldest"]);
  assert.deepEqual(sortFollowUsers(users, "earliest").map((user) => user.id), ["oldest", "middle", "newest"]);
});
