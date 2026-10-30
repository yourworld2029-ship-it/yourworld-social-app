---
name: Supabase browser test isolation
description: Keep diagnostic browser fixtures isolated from the live backend when the SDK uses a lazy facade.
---

Use transport-level mocks and block external HTTP/WebSocket traffic before loading diagnostic fixtures.

**Why:** Assigning methods on the lazy Supabase facade did not replace calls returned by its read proxy. An intended offline fixture made anonymous live requests instead, producing misleading empty-history results.

**How to apply:** Stub the underlying REST/realtime transport rather than facade methods, assert the mock is actually called, and install browser-level network guards before navigation. Never treat an unexercised mock as successful backend isolation.
