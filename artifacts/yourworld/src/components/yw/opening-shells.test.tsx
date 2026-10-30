import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatOpeningShell } from "./ChatOpeningShell";
import { StartupFeedSkeleton } from "./StartupFeedSkeleton";

test("security-pending chat renders navigable public chrome, not a blank screen", () => {
  const html = renderToStaticMarkup(createElement(ChatOpeningShell, {
    name: "Public profile name",
    onBack() {},
  }));
  assert.match(html, /chat-opening-shell/);
  assert.match(html, /Public profile name/);
  assert.match(html, /Back to Chat/);
  assert.match(html, /Loading messages/);
  assert.match(html, /animate-pulse/);
  assert.doesNotMatch(html, /chat-messages-container|textarea|<input|role="log"/);
});

test("startup route pending state retains the existing visible feed skeleton", () => {
  const html = renderToStaticMarkup(createElement(StartupFeedSkeleton));
  assert.match(html, /startup-feed-skeleton/);
  assert.match(html, /Loading YourWorld/);
  assert.match(html, /bg-neutral-900/);
  assert.match(html, /aria-busy="true"/);
});
