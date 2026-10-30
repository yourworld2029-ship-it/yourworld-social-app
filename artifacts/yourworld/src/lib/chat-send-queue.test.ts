import test from "node:test";
import assert from "node:assert/strict";
import {
  chatSendRetryDelay,
  createChatClientMessageId,
  isRetryableChatSendError,
} from "./chat-send-queue";

test("chat send retries transient network and server errors only", () => {
  assert.equal(isRetryableChatSendError(new TypeError("Failed to fetch")), true);
  assert.equal(isRetryableChatSendError({ status: 503, message: "Service unavailable" }), true);
  assert.equal(isRetryableChatSendError({ code: "ETIMEDOUT", message: "request timed out" }), true);
  assert.equal(isRetryableChatSendError({ code: "42501", message: "row-level security denied" }), false);
  assert.equal(isRetryableChatSendError({ status: 403, message: "Forbidden" }), false);
});

test("chat send retry delays back off and stay bounded", () => {
  assert.equal(chatSendRetryDelay(0), 750);
  assert.equal(chatSendRetryDelay(1), 1500);
  assert.equal(chatSendRetryDelay(12), 30_000);
});

test("chat client message IDs are UUIDs suitable for idempotent inserts", () => {
  assert.match(
    createChatClientMessageId(),
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  );
});
