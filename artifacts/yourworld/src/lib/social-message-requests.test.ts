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

test("Private accounts use follower request routing and preserve existing conversations", () => {
  assert.equal(resolveSocialMessageRoute({
    permission: "everyone",
    privateAccount: true,
    senderFollowsRecipient: false,
    recipientFollowsSender: false,
    existingConversation: false,
  }), "request");
  assert.equal(resolveSocialMessageRoute({
    permission: "following",
    privateAccount: true,
    senderFollowsRecipient: false,
    recipientFollowsSender: false,
    existingConversation: true,
  }), "direct");
});

test("Only People You Follow is strict for new conversations", () => {
  const base = {
    permission: "following" as const,
    privateAccount: false,
    senderFollowsRecipient: false,
    existingConversation: false,
  };
  assert.equal(resolveSocialMessageRoute({ ...base, recipientFollowsSender: true }), "direct");
  assert.equal(resolveSocialMessageRoute({ ...base, recipientFollowsSender: false }), "reject");
});
