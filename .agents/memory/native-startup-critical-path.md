---
name: Native startup critical path
description: Avoid reintroducing network waits before native first paint or chat rendering.
---

Keep the existing font families and weights available locally in the packaged app. Do not put a remote font stylesheet back on the native first-paint critical path.

**Why:** A local prerendered loading shell is insufficient when an external render-blocking stylesheet delays its first paint on weak connections. The user requires the existing visual design to remain unchanged.

**How to apply:** Preserve typography rather than replacing it with system fonts. Verify that the packaged HTML can paint without contacting Google Fonts.

Treat the client chat navigation gate as a rendering convenience, not the authorization boundary. An unexpired SDK session can render the existing chat while backend permissions and session enforcement remain authoritative.

**Why:** Requiring an online user lookup on each chat navigation can leave the outlet empty even when messages already exist in local cache.

**How to apply:** Keep expired/missing-session handling and all server authorization, 2FA, account-revocation enforcement, and chat locks intact. Never expose protected cached content to bypass a loading delay.

Security readiness must gate private message content, not replace the entire chat with a featureless black surface. During unresolved settings or native capture protection, render only non-sensitive chrome and loading placeholders.

**Why:** Optimizing route authentication and fonts did not remove the user's reported blank chat: the Android privacy gate deliberately rendered black while awaiting shared settings. Bypassing that gate would leak protected messages.

**How to apply:** Resolve the shared capture-protection row and participant Secret Lock settings together; neither can be skipped. Do not make message visibility wait for unrelated block-state reads. Protected Android chats still wait for FLAG_SECURE before mounting messages. Keep route-pending fallbacks explicit so lazy loading cannot replace the startup skeleton or chat shell with an empty outlet.

The native splash must hand off to a committed WebView frame, not a completed document download. Keep a bounded watchdog for a broken renderer.

**Why:** WebView load progress can reach 100 before React's first visible frame; releasing the splash then still exposes the black native background. Earlier loading-shell changes did not resolve the user's report.

**How to apply:** Confirm compositor readiness before releasing the splash. Do not require an animation frame while native pre-draw is blocked. The user's later clarification requires home readiness to mean the completed initial feed render, not its grey placeholder.

Use the app's deep-purple brand surface for the brief native launch splash instead of pure black, while retaining the first-frame handoff.

**Why:** The user identified the Android logo splash as a black page before the feed; releasing it before the WebView shell paints would expose a genuinely blank page.

**How to apply:** Preserve the feed shell and first-frame safety check. A splash recolor alone did not resolve the user's delay; do not treat changing the background as fixing startup.

Release the native splash only after both the local document commit and the React startup shell are ready, then wait for the WebView compositor's visual-state callback.

**Why:** Releasing on document commit alone can reveal the WebView before React has committed the visible shell, creating a black launch gap even though the HTML document is loaded.

**How to apply:** Gate compositor acknowledgement on both native `onPageCommitVisible` for the local app URL and React's startup bridge signal. Never release solely on download progress or document commit. For home, signal only after the initial feed exits loading; preserve the bounded native failure watchdog.

Retain the native splash with its exit overlay while awaiting the WebView compositor; do not use a keep-on-screen pre-draw condition tied to the compositor callback.

**Why:** A pre-draw gate and compositor-ready signal can wait on each other. The previous implementation blocked drawing until that signal or an eight-second deadline, despite repeated reports that the launch gap persisted. Native visual verification is still needed; source tests alone cannot prove the phone's handoff is seamless.

**How to apply:** Allow Android drawing immediately, retain the existing splash view provider, and remove it on compositor acknowledgement. Handle acknowledgement arriving before the provider and keep a bounded failure watchdog. Do not change feed styling or bypass authentication.

The user explicitly identified the grey loading-box page as the unwanted startup page, not the existing YourWorld logo splash.

**Why:** Their uploaded recording showed the branded splash followed by grey placeholders and then the feed; the user chose “Grey loading boxes wala page” when asked which stage to remove.

**How to apply:** Keep the existing logo visible through initial home loading and hand off to the committed feed or its terminal empty/error state. Do not remove the logo, restyle the feed, bypass visibility checks, or make sign-in/deep links wait for a home feed they are not opening. Preserve a bounded failure escape rather than covering a broken app forever.

Keep the home feed's loading surface visibly distinct from the black page background, and run independent feed metadata/visibility reads in parallel after the post IDs are known.

**Why:** The launch recording showed the shell painting while the main feed stayed empty; sequential live-replay, author/interaction, and per-user suppression reads extended that gap. The user explicitly chose strict server validation over cache-first display so deleted or newly private content is not shown from stale local feed data.

**How to apply:** Preserve the current live visibility and per-user suppression rules, but keep optional profile/interaction reads off the first-paint critical path. Do not skip security filters or display persisted feed content before the server validates it.

Derive a DM participant's identity from its canonical thread key immediately; profile name/avatar requests must not gate security settings. Start the first-page message read on row press, start known-thread Vanish cleanup only on intentional open, and reuse those in-flight promises when the route mounts. Vanish and unknown-mode rows must wait for cleanup IDs; explicitly permanent rows need not wait for an unrelated Vanish purge.

**Why:** Waiting for profile details or starting data work only after route mount leaves an avoidable blank/skeleton interval. Even with prefetch, holding all ordinary history behind authenticated storage deletion and cleanup RPC round trips extends that interval. A loading shell alone does not make data arrive sooner.

**How to apply:** Retain owner/thread scoping, fresh protection checks, and cleanup before releasing any possibly cleanup-eligible rows. Only an explicit permanent mode may enter the existing RLS-backed, protection-gated render path early; missing or unknown modes are not permanent. Use the cached conversation ID only as a routing hint; filter server-returned deleted IDs and reject stale generations after chat clear. Never run destructive cleanup merely from list rendering or a long-press.

Avoid zero-delay route-pending replacements for brief chat transitions; keep the committed inbox visible while fast route work finishes, and warm shared conversation code independently of private data.

**Why:** The user clarified that the remaining problem is a brief intermediate page, not a chat that fails to load. Immediate pending shells can themselves create that flash; faster message queries do not remove a route-level replacement.

**How to apply:** Keep a short fallback threshold with no minimum display hold. Retain the existing fallback for slow loads, all authentication checks, and the independent protection gate. Do not count headless router-store tests as evidence about visible fallback timing when their zero-delay baseline cannot reproduce the fallback; configuration checks are not Android visual verification.

Fixed conversation surfaces must not inherit a transformed containing block from any ancestor, including `html`, `body`, `#root`, or the app scroller. Both `transform` and `will-change: transform` establish that block; clearing only the app scroller is insufficient.

**Why:** An isolated browser reproduction showed that retained scroll moves the entire fixed chat offscreen, leaving a black viewport even when the chat and its loading shell are already rendered. Clearing only the app scroller left transformed root ancestors in place, so the viewport bug persisted; network-only fixes cannot correct that geometry.

**How to apply:** Neutralize every transformed ancestor only while the conversation or its public loading shell is mounted. Preserve other routes' rendering and the existing chat dimensions, colors, and controls.

Open conversations at the latest message, not the first unread message. Delayed read-receipt responses must not reposition the reader.

**Why:** The user explicitly requires the last message to be visible on entry and reports having to scroll down from the middle of the conversation.

**How to apply:** Keep unread markers and server receipt updates independent of initial scrolling. Retry initial positioning when the protected message surface actually mounts, and follow delayed media growth only while the reader remains at the bottom. Preserve manual reading of older history.

An empty mounting/loading state is not an authoritative cached conversation.

**Why:** Writing the initial empty array before IndexedDB hydration replaced saved history and forced repeat visits to wait for the network, despite earlier route/network optimizations.

**How to apply:** Finish the scoped cache read before persisting render state. During cleanup, distinguish unavailable/protection-gated cache from a genuinely empty snapshot. Preserve generation checks without restarting a disk read merely because Clear Chat invalidated an in-flight read.

An Android “keeps stopping” dialog is evidence of a native/process failure, not proof of a slow network or a React loading problem.

**Why:** Browser cache checks passed while the user's subsequent device recording still showed both a loading gap and an Android crash dialog.

**How to apply:** Treat loading and native lifecycle failures separately. Browser/unit checks can verify logic, but cannot establish the device's fatal exception or justify a “permanently fixed” claim without native crash evidence.
