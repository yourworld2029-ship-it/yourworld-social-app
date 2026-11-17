import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { canPersistChatSnapshot, chatConversationHintKey, immediateChatPeerId, nativeChatBackDestination, prefetchChatEntry } from "./chat-entry-loading";
import { runInNewContext } from "node:vm";
import { CHAT_ROUTE_PENDING_MS } from "./chat-entry-loading";

test("chat route boundaries suppress short fallback flashes without a minimum hold", () => {
  assert.equal(CHAT_ROUTE_PENDING_MS, 250);
  for (const route of ["route.tsx", "chat.index.tsx", "chat.$threadId.tsx"]) {
    const source = readFileSync(new URL(`../routes/_authenticated/${route}`, import.meta.url), "utf8");
    assert.match(source, /pendingMs: CHAT_ROUTE_PENDING_MS/);
    assert.match(source, /pendingMinMs: 0/);
  }
});

test("inbox warms conversation code without mounting it or running destructive cleanup", () => {
  const source = readFileSync(new URL("../routes/_authenticated/chat.index.tsx", import.meta.url), "utf8");
  const warming = source.split("const firstVisibleThreadId")[1]?.split("const missingRevealedThreads")[0] ?? "";
  assert.match(warming, /router.preloadRoute/);
  assert.match(warming, /warmedChatRouteOwner.current === me/);
  assert.doesNotMatch(warming, /primeChatThreadOpen\(|navigate\(|deleteViewedSocialMessagesOnExit\(/);
});

const me = "11111111-1111-4111-8111-111111111111";
const them = "22222222-2222-4222-8222-222222222222";
const other = "33333333-3333-4333-8333-333333333333";

test("conversation lookup hints are participant and account scoped, not security decisions", () => {
  const thread = `dm_${me}_${them}`;
  assert.equal(chatConversationHintKey(thread, null), null);
  assert.equal(chatConversationHintKey(thread, other), null);
  assert.notEqual(chatConversationHintKey(thread, me), chatConversationHintKey(thread, them));
  assert.equal(chatConversationHintKey(thread, me), `chat-conversation-id:${me}:${thread}`);
});

test("native chat Back goes to the inbox, then Home, without leaving the app", () => {
  assert.equal(nativeChatBackDestination("/chat/dm_one_two"), "/chat");
  assert.equal(nativeChatBackDestination("/chat/dm_one_two/"), "/chat");
  assert.equal(nativeChatBackDestination("/chat"), "/");
  assert.equal(nativeChatBackDestination("/chat/"), "/");
  assert.equal(nativeChatBackDestination("/profile"), null);
  assert.equal(nativeChatBackDestination("/chat-settings"), null);
});

test("the actual Android Back script does not mutate router history or exit from a chat", () => {
  const activity = readFileSync(new URL("../../android/app/src/main/java/com/yourworld/app/MainActivity.java", import.meta.url), "utf8");
  const scriptSource = activity.split('webView.evaluateJavascript(').at(-1)!.split("result ->")[0]!;
  const script = [...scriptSource.matchAll(/"(?:\\.|[^"\\])*"/g)]
    .map(([literal]) => JSON.parse(literal)).join("");
  for (const path of ["/chat", "/chat/", "/chat/dm_one_two"]) {
    const events: string[] = [];
    const result = runInNewContext(script, {
      Event: class { constructor(public type: string) {} },
      window: {
        location: { pathname: path },
        history: {
          length: 1,
          back: () => assert.fail("Must not delegate chat Back to WebView history"),
          replaceState: () => assert.fail("Must not corrupt TanStack history state"),
        },
        dispatchEvent: (event: { type: string }) => events.push(event.type),
      },
    });
    assert.equal(result, "chat");
    assert.deepEqual(events, ["yw-native-chat-back"]);
  }
  assert.equal(runInNewContext(script, {
    window: { location: { pathname: "/" }, history: { length: 1 } },
  }), "exit", "Home behavior outside chat remains unchanged");
});

test("Android WebView consumes native long-press popups outside editable fields", () => {
  const activity = readFileSync(new URL("../../android/app/src/main/java/com/yourworld/app/MainActivity.java", import.meta.url), "utf8");
  assert.match(
    activity,
    /webView\.setOnLongClickListener\(view -> \{\s*WebView\.HitTestResult hit = webView\.getHitTestResult\(\);\s*return hit == null \|\| hit\.getType\(\) != WebView\.HitTestResult\.EDIT_TEXT_TYPE;\s*\}\);/,
  );
});

const readableSnapshot = {
  phase: "plain" as const,
  cacheOwnerId: me,
  viewerId: me,
  hydrationComplete: true,
  loading: false,
  messageCount: 2,
};

test("opening placeholders cannot erase history before IndexedDB hydration", () => {
  let disk = ["cached message"];
  const opening = { ...readableSnapshot, hydrationComplete: false, loading: true, messageCount: 0 };
  if (canPersistChatSnapshot(opening)) disk = [];
  assert.deepEqual(disk, ["cached message"]);
  // Even a fast server response must not race ahead of the pending disk read.
  assert.equal(canPersistChatSnapshot({ ...opening, loading: false }), false);
  assert.equal(canPersistChatSnapshot({ ...opening, hydrationComplete: true }), false);
});

test("only the resolved owner's hydrated history can be persisted", () => {
  for (const phase of ["pending", "transition"] as const) {
    assert.equal(canPersistChatSnapshot({ ...readableSnapshot, phase }), false);
  }
  assert.equal(canPersistChatSnapshot({ ...readableSnapshot, viewerId: null }), false);
  assert.equal(canPersistChatSnapshot({ ...readableSnapshot, cacheOwnerId: other }), false);
  assert.equal(canPersistChatSnapshot(readableSnapshot), true);
  assert.equal(canPersistChatSnapshot({ ...readableSnapshot, phase: "protected" }), true);
  // A completed, empty conversation is still allowed to remove old cached rows.
  assert.equal(canPersistChatSnapshot({ ...readableSnapshot, messageCount: 0 }), true);
});

test("peer identity is available without fetching the profile in either participant order", () => {
  assert.equal(immediateChatPeerId(`dm_${me}_${them}`, me), them);
  assert.equal(immediateChatPeerId(`dm_${them}_${me}`, me), them);
  assert.equal(immediateChatPeerId(them, me), them);
});

test("unknown and unrelated accounts cannot reuse a previous thread peer", () => {
  assert.equal(immediateChatPeerId(`dm_${me}_${them}`, null), null);
  assert.equal(immediateChatPeerId(`dm_${me}_${them}`, other), null);
  assert.equal(immediateChatPeerId("invalid", me), null);
});

test("prefetch overlaps cleanup, but cleanup-deleted messages are never released", async () => {
  let readStarted = false;
  const finishPage = prefetchChatEntry(async () => {
    readStarted = true;
    return [{ id: "viewed-vanish" }, { id: "keep" }];
  });
  assert.equal(readStarted, true);
  assert.deepEqual(
    await finishPage(new Set(["viewed-vanish"])),
    [{ id: "keep" }],
  );
});

test("prefetch rethrows fetch failures to the regular chat loader", async () => {
  const cause = new Error("offline");
  const finishPage = prefetchChatEntry(() => Promise.reject(cause));
  await new Promise((resolve) => setTimeout(resolve, 0));
  await assert.rejects(finishPage(new Set()), cause);
});

test("permanent history arrives while cleanup is pending, but Vanish and unknown rows stay withheld", async () => {
  const shown: string[][] = [];
  const rows = [
    { id: "permanent", auto_delete_mode: "off" },
    { id: "system", auto_delete_mode: "after_view", is_system_message: true },
    { id: "viewed-vanish", auto_delete_mode: "after_view" },
    { id: "unread-vanish", auto_delete_mode: "after_view" },
    { id: "legacy" },
    { id: "unknown", auto_delete_mode: "future-mode" },
  ];
  const finishPage = prefetchChatEntry(
    async () => rows,
    (permanent) => shown.push(permanent.map((row) => row.id)),
  );
  // No cleanup result has been supplied, so the old implementation showed nothing.
  await new Promise<void>((resolve) => queueMicrotask(resolve));
  assert.deepEqual(shown, [["permanent"]]);
  const cleaned = await finishPage(new Set(["viewed-vanish"]));
  assert.deepEqual(cleaned?.map((row) => row.id), [
    "permanent", "system", "unread-vanish", "legacy", "unknown",
  ]);
});

test("a Vanish-only page is never emitted before cleanup", async () => {
  let earlyEmissions = 0;
  const finishPage = prefetchChatEntry(
    async () => [{ id: "viewed", auto_delete_mode: "after_view" }],
    () => earlyEmissions++,
  );
  await new Promise<void>((resolve) => queueMicrotask(resolve));
  assert.equal(earlyEmissions, 0);
  assert.deepEqual(await finishPage(new Set(["viewed"])), []);
});

test("chat entry starts the first page and known-thread cleanup before conversation lookup", () => {
  const chatRoute = readFileSync(
    new URL("./social-data.ts", import.meta.url),
    "utf8",
  );
  const earlyPage = chatRoute.indexOf("const earlyPage = prefetchChatEntry");
  const earlyCleanup = chatRoute.indexOf("const earlyCleanup", earlyPage);
  const conversationResolution = chatRoute.indexOf(
    "const conversation = entryConversationId",
    earlyPage,
  );

  assert.ok(earlyPage >= 0 && earlyPage < conversationResolution);
  assert.ok(earlyCleanup >= 0 && earlyCleanup < conversationResolution);
  assert.match(
    chatRoute.slice(earlyPage, conversationResolution),
    /queryRows\(undefined, entryConversationId\)/,
  );
  assert.match(
    chatRoute.slice(conversationResolution, conversationResolution + 160),
    /const conversation = entryConversationId\s*\?\s*\{\s*id: entryConversationId\s*\}\s*:\s*await ensureThreadConversation\(threadId, pair\)/,
  );
});

test("chat row warms its first page before navigation and reuses the same secure cleanup", () => {
  const inbox = readFileSync(
    new URL("../routes/_authenticated/chat.index.tsx", import.meta.url),
    "utf8",
  );
  const chatRoute = readFileSync(
    new URL("./social-data.ts", import.meta.url),
    "utf8",
  );
  const pagePrefetchPosition = inbox.indexOf("primeChatThreadMessages(chat.id, me)");
  const rowPointerDown = inbox.lastIndexOf("onPointerDown={() => {", pagePrefetchPosition);
  const rowClick = inbox.indexOf("onClick={(e) => {", pagePrefetchPosition);
  const rowIntent = inbox.slice(rowPointerDown, rowClick);
  const pagePrefetch = rowIntent.indexOf("primeChatThreadMessages(chat.id, me)");
  const openCleanup = inbox.indexOf("primeChatThreadOpen(chat.id, me)", rowClick);

  assert.ok(rowPointerDown >= 0 && pagePrefetch >= 0 && openCleanup > pagePrefetchPosition);
  assert.match(inbox, /router\.preloadRoute\(\{\s*to: "\/chat\/\$threadId"/);
  assert.match(chatRoute, /entryPrefetch\?\.page \?\? queryRows\(undefined, entryConversationId\)/);
  assert.match(chatRoute, /entryPrefetch\?\.cleanup \?\?/);
  assert.match(
    chatRoute,
    /function getChatThreadEntryPrefetch\(\s*threadId: string,\s*ownerId: string,/,
  );
  assert.match(chatRoute, /conversationId: entryConversationId/);
});

test("known-thread protection checks keep the cached conversation hint on first mount", () => {
  const chatRoute = readFileSync(
    new URL("./social-data.ts", import.meta.url),
    "utf8",
  );
  assert.match(
    chatRoute,
    /conversationIdRef\.current = entryConversationId;\s*setConversationState\(\{ threadId, id: entryConversationId \}\);/,
  );
});

test("native splash waits for the committed WebView frame, not document progress", () => {
  const activity = readFileSync(new URL("../../android/app/src/main/java/com/yourworld/app/MainActivity.java", import.meta.url), "utf8");
  assert.doesNotMatch(activity, /setKeepOnScreenCondition/);
  assert.match(activity, /postVisualStateCallback/);
  assert.doesNotMatch(activity, /getProgress\(\)/);
});

test("conversation fixed surfaces cannot inherit a scrolled transformed containing block", () => {
  const root = readFileSync(new URL("../routes/__root.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(root, /style=\{isChatConversation\s*\?\s*\{\s*transform:\s*"none",\s*willChange:\s*"auto"\s*\}/);
  assert.match(css, /html:has\(\[data-chat-fixed-surface\]\),\s*body:has\(\[data-chat-fixed-surface\]\),\s*#root:has\(\[data-chat-fixed-surface\]\)\s*\{\s*transform:\s*none !important;\s*will-change:\s*auto !important;/);
});
