import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatOpeningShell } from "./ChatOpeningShell";
import { StartupFeedSkeleton } from "./StartupFeedSkeleton";

test("Android launch splash uses a branded surface and waits for the first WebView frame", () => {
  const app = readFileSync(new URL("../../App.tsx", import.meta.url), "utf8");
  const theme = readFileSync(
    new URL("../../../android/app/src/main/res/values/styles.xml", import.meta.url),
    "utf8",
  );
  const activity = readFileSync(
    new URL("../../../android/app/src/main/java/com/yourworld/app/MainActivity.java", import.meta.url),
    "utf8",
  );
  assert.match(theme, /windowSplashScreenBackground">#24102F</);
  assert.match(theme, /windowSplashScreenAnimatedIcon">@mipmap\/ic_launcher</);
  assert.doesNotMatch(theme, /windowSplashScreenBackground">#000000</);
  assert.doesNotMatch(activity, /setKeepOnScreenCondition/);
  assert.match(activity, /postVisualStateCallback/);
  assert.match(activity, /addWebViewListener\(new WebViewListener/);
  const startupListener = activity.slice(
    activity.indexOf("getBridge().addWebViewListener"),
    activity.indexOf("prepareForIncomingCall(getIntent())"),
  );
  assert.match(startupListener, /onPageCommitVisible\(WebView view, String url\)/);
  assert.match(startupListener, /if \(!"https:\/\/localhost\/"\.equals\(url\)\) return;\s*localDocumentCommitted = true;\s*requestFirstWebFrameAcknowledgement\(view\);/);
  assert.doesNotMatch(startupListener, /evaluateJavascript\(/);
  assert.match(activity, /startupShellReady = true;\s*requestFirstWebFrameAcknowledgement\(webView\);/);
  assert.match(activity, /!localDocumentCommitted\s*\|\|\s*!startupShellReady/);
  assert.match(app, /notifyNativeStartupReady\(\)/);
  assert.match(activity, /setOnExitAnimationListener\(provider -> \{\s*startupSplash = provider;/);
  assert.match(activity, /webView\.invalidate\(\);\s*removeStartupSplash\(\);/);
  assert.match(activity, /postDelayed\(this::removeStartupSplash, 8000\)/);
});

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
  assert.match(html, /bg-neutral-800/);
  assert.match(html, /aria-busy="true"/);
});
