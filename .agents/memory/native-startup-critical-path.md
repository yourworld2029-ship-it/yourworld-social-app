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
