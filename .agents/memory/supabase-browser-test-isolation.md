---
name: Supabase browser test isolation
description: Keep diagnostic browser fixtures isolated from the live backend when the SDK uses a lazy facade.
---

Use transport-level mocks and block external HTTP/WebSocket traffic before loading diagnostic fixtures.

**Why:** Assigning methods on the lazy Supabase facade did not replace calls returned by its read proxy. An intended offline fixture made anonymous live requests instead, producing misleading empty-history results.

**How to apply:** Stub the underlying REST/realtime transport rather than facade methods, assert the mock is actually called, and install browser-level network guards before navigation. Never treat an unexercised mock as successful backend isolation.

For Android-only browser diagnostics, install a Capacitor accessor before loading
the app instead of assigning a plain `window.Capacitor` object.

**Why:** Capacitor core can overwrite a plain mock with its browser defaults,
incorrectly leaving the test on the download gate.

**How to apply:** Keep native emulation confined to the browser harness, never
application code, and stub session-registration/activity RPCs consistently so
synthetic sessions are not immediately treated as remotely revoked.
