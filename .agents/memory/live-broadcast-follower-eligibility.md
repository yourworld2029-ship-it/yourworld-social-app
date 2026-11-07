---
name: Live broadcast follower eligibility
description: The app owner's live access exception and the follower threshold for all other broadcasters.
---

Require at least 1,000 actual follow rows before a non-owner account can start a live broadcast. The owner account remains exempt. Enforce the threshold in the database start-live RPC, and show the app's follower requirement dialog when that RPC rejects a below-threshold account.

**Why:** The user explicitly requested the owner exception and a 1,000-follower minimum for everyone else.

**How to apply:** Preserve the exemption and server-side check whenever live-start logic or its database function is changed.
