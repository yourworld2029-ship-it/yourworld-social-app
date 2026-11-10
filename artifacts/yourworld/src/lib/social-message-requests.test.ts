import assert from "node:assert/strict";
import test from "node:test";
import { resolveSocialMessageRoute } from "./social-message-requests";

test("Everyone routes new messages directly", () => {
  assert.equal(resolveSocialMessageRoute({
    permission: "everyone",
    privateAccount: false,
    senderFollowsRecipient: false,
    recipientFollowsSender: false,
    existingConversation: false,
  }), "direct");
});

test("Followers mode sends approved followers directly and others to requests", () => {
  const base = {
    permission: "followers" as const,
    privateAccount: false,
    recipientFollowsSender: false,
    existingConversation: false,
  };
  assert.equal(resolveSocialMessageRoute({ ...base, senderFollowsRecipient: true }), "direct");
  assert.equal(resolveSocialMessageRoute({ ...base, senderFollowsRecipient: false }), "request");
});

test("Private accounts route non-followers to requests even for existing threads", () => {
  assert.equal(resolveSocialMessageRoute({
    permission: "everyone",
    privateAccount: true,
    senderFollowsRecipient: false,
    recipientFollowsSender: false,
    existingConversation: true,
  }), "request");
  assert.equal(resolveSocialMessageRoute({
    permission: "following",
    privateAccount: true,
    senderFollowsRecipient: false,
    recipientFollowsSender: false,
    existingConversation: true,
  }), "request");
});

test("Only People You Follow sends allowed people direct and others to requests", () => {
  const base = {
    permission: "following" as const,
    privateAccount: false,
    senderFollowsRecipient: false,
    existingConversation: true,
  };
  assert.equal(resolveSocialMessageRoute({ ...base, recipientFollowsSender: true }), "direct");
  assert.equal(resolveSocialMessageRoute({ ...base, recipientFollowsSender: false }), "request");
});
