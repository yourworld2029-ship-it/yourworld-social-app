import assert from "node:assert/strict";
import test from "node:test";
import { isNativeStartupContentReady } from "./native-startup-readiness";

const ready = (path: string, ...selectors: string[]) =>
  isNativeStartupContentReady(path, (selector) => selectors.includes(selector));

test("prerendered grey startup boxes cannot release the logo splash", () => {
  assert.equal(ready("/", '[data-testid="startup-feed-skeleton"]'), false);
});

test("home feed loading surface without its app shell cannot release the logo splash", () => {
  assert.equal(ready("/", ".yw-app-scroll-container > *"), false);
  assert.equal(ready("/", '[data-native-feed-ready="false"]'), false);
});

test("the committed home shell releases the logo while server-checked feed loads", () => {
  assert.equal(
    ready("/", '[data-native-startup-shell-ready="true"]', '[data-native-feed-ready="false"]'),
    true,
  );
});

test("a ready populated or terminal empty feed remains a safe fallback", () => {
  assert.equal(ready("/", '[data-native-feed-ready="true"]'), true);
});

test("sign-in and deep links release their own committed content without waiting for feed", () => {
  assert.equal(ready("/auth", ".yw-app-scroll-container > *"), true);
  assert.equal(ready("/chat/test", ".yw-app-scroll-container > *"), true);
  assert.equal(ready("/auth"), false);
});

test("pending shell wins over an underlying ready route", () => {
  assert.equal(ready("/", '[data-native-feed-ready="true"]',
    '[data-testid="startup-feed-skeleton"]'), false);
});
