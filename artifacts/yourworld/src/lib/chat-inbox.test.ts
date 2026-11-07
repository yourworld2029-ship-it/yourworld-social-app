import assert from "node:assert/strict";
import test from "node:test";
import { conversationInboxEntries } from "./chat-inbox";

const me = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const peerOne = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const peerTwo = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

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
