---
name: Settings overlay viewport
description: Keep Settings panels independent of the app's transformed scroll layer.
---

Full-screen Settings panels must render in a portal attached to `document.body`, not as descendants of the app scroll container.

**Why:** The app scroll container uses `transform: translateZ(0)`, which makes fixed descendants position relative to that scroll layer and traps their z-index below the global bottom navigation. This can move panel headers out of reach and leave the underlying page visible.

**How to apply:** When building or revising a full-screen Settings overlay, portal it to `document.body`, keep a server-render guard, and place it above the bottom navigation stacking level.
