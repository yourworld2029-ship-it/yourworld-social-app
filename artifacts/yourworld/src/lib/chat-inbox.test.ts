import assert from "node:assert/strict";
import test from "node:test";
import {
  countUnreadMessagesByPeer,
  conversationInboxEntries,
  clearChatPreviewForThread,
  latestVisibleChatPreview,
  latestVisibleChatPairPreview,
  resolveChatPreview,
  sortChatThreadsByActivity,
} from "./chat-inbox";

const me = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const peerOne = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const peerTwo = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

test("unread inbox counts include only incoming unread messages per peer", () => {
  assert.deepEqual(
    countUnreadMessagesByPeer(
      [
        { sender_id: peerOne, receiver_id: me, is_read: false },
        { sender_id: peerOne, receiver_id: me, is_read: false },
        { sender_id: peerTwo, receiver_id: me, is_read: false },
        { sender_id: peerOne, receiver_id: me, is_read: true },
        { sender_id: me, receiver_id: peerOne, is_read: false },
      ],
      me,
    ),
    new Map([[peerOne, 2], [peerTwo, 1]]),
  );
});

test("chat activity sort keeps newest conversations at the top and handles missing times", () => {
  assert.deepEqual(
    sortChatThreadsByActivity([
      { id: "older", lastMessageAt: "2026-11-01T10:00:00Z" },
      { id: "missing" },
      { id: "newest", lastMessageAt: "2026-11-10T10:00:00Z" },
    ]).map((thread) => thread.id),
    ["newest", "older", "missing"],
  );
});

test("inbox entries come from every persistent conversation, not a recent-message window", () => {
  const entries = conversationInboxEntries(
    [
      {
        id: "conversation-one",
        participant_one_id: me,
        participant_two_id: peerOne,
      },
      {
        id: "conversation-two",
        participant_one_id: peerTwo,
        participant_two_id: me,
      },
    ],
    me,
  );

  assert.deepEqual(entries, [
    {
      conversationId: "conversation-one",
      threadId: `dm_${[me, peerOne].sort().join("_")}`,
      peerId: peerOne,
    },
    {
      conversationId: "conversation-two",
      threadId: `dm_${[me, peerTwo].sort().join("_")}`,
      peerId: peerTwo,
    },
  ]);
});

test("inbox entries exclude unrelated and invalid conversation rows", () => {
  const entries = conversationInboxEntries(
    [
      {
        id: "unrelated",
        participant_one_id: peerOne,
        participant_two_id: peerTwo,
      },
      {
        id: "self",
        participant_one_id: me,
        participant_two_id: me,
      },
      null,
      { id: "missing-participants" },
    ],
    me,
  );

  assert.deepEqual(entries, []);
});

test("a deleted latest message never falls back to its stale cached preview", () => {
  assert.deepEqual(
    resolveChatPreview(undefined, {
      lastMessage: "deleted text",
      lastMessageAt: "2026-11-09T10:00:00Z",
    }, true),
    { lastMessage: "" },
  );
  assert.deepEqual(
    resolveChatPreview(undefined, {
      lastMessage: "cached while offline",
      lastMessageAt: "2026-11-09T10:00:00Z",
    }, false),
    {
      lastMessage: "cached while offline",
      lastMessageAt: "2026-11-09T10:00:00Z",
    },
  );
});

test("a hidden message is skipped when selecting the inbox preview", () => {
  const preview = latestVisibleChatPreview(
    [{ id: "hidden", content: "deleted" }, { id: "visible", content: "keep" }],
    new Set(["hidden"]),
  );
  assert.deepEqual(preview, { id: "visible", content: "keep" });
});

test("pair fallback finds legacy messages and skips hidden or deleted rows", () => {
  const rows = [
    { id: "hidden", sender_id: "me", receiver_id: "peer", is_deleted: false },
    { id: "deleted", sender_id: "peer", receiver_id: "me", is_deleted: true },
    { id: "legacy", sender_id: "peer", receiver_id: "me", is_deleted: false },
    { id: "other", sender_id: "me", receiver_id: "other-peer", is_deleted: false },
  ];

  assert.equal(
    latestVisibleChatPairPreview(rows, ["me", "peer"], new Set(["hidden"]))?.id,
    "legacy",
  );
});

test("deleting a message clears its cached inbox preview immediately", () => {
  assert.deepEqual(
    clearChatPreviewForThread([
      { id: "thread-a", lastMessage: "deleted", lastMessageAt: "yesterday", lastMessageId: "msg-a" },
      { id: "thread-b", lastMessage: "keep", lastMessageId: "msg-b" },
    ], "thread-a"),
    [
      { id: "thread-a", lastMessage: "", lastMessageAt: undefined, lastMessageId: undefined },
      { id: "thread-b", lastMessage: "keep", lastMessageId: "msg-b" },
    ],
  );
});
