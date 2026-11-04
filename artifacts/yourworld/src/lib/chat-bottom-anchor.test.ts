import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createChatBottomAnchor } from "./chat-bottom-anchor";

test("late image/video sizing keeps latest message visible", () => {
  const viewport = { scrollTop: 400, scrollHeight: 1000, clientHeight: 600 };
  const anchor = createChatBottomAnchor(viewport);
  anchor.onScroll();
  viewport.scrollHeight = 1600;
  anchor.onResize();
  assert.equal(viewport.scrollTop, 1600);
});

test("resizing never pulls a reader away from older messages", () => {
  const viewport = { scrollTop: 100, scrollHeight: 1600, clientHeight: 600 };
  const anchor = createChatBottomAnchor(viewport);
  anchor.onScroll();
  viewport.scrollHeight = 1900;
  anchor.onResize();
  assert.equal(viewport.scrollTop, 100);
  viewport.scrollTop = 1300;
  anchor.onScroll();
  viewport.clientHeight = 400;
  anchor.onResize();
  assert.equal(viewport.scrollTop, 1900);
});

test("entry waits for the security surface then anchors latest without fetching unread history", () => {
  const route = readFileSync(new URL("../routes/_authenticated/chat.$threadId.tsx", import.meta.url), "utf8");
  const entry = route.slice(route.indexOf("const didFirstScroll"), route.indexOf("const onScrollMessages"));
  assert.match(entry, /if \(hideChatUntilSecure \|\| \(secretLock && !chatUnlocked\)\) return/);
  assert.match(entry, /scrollToLatest\(null, true\)/);
  assert.doesNotMatch(entry, /initialUnread|loadOlder\(/);
  assert.match(entry, /observer\.disconnect\(\)/);
});

test("conversation and its security fallback escape the inbox compositing layer", () => {
  const portal = readFileSync(new URL("../components/yw/ChatViewport.tsx", import.meta.url), "utf8");
  const route = readFileSync(new URL("../routes/_authenticated/chat.$threadId.tsx", import.meta.url), "utf8");
  const shell = readFileSync(new URL("../components/yw/ChatOpeningShell.tsx", import.meta.url), "utf8");
  assert.match(portal, /createPortal\(children, document\.body\)/);
  assert.match(route, /<ChatViewport>/);
  assert.match(shell, /<ChatViewport>/);
});
