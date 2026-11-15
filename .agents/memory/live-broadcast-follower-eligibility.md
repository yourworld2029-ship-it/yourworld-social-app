---
name: Live broadcast follower eligibility
description: The app owner's live access exception and the follower threshold for all other broadcasters.
---

Require at least 500 actual follow rows before a non-owner account can start a live broadcast. The owner account remains exempt. Enforce the threshold in the database start-live RPC, and show the app's follower requirement dialog when that RPC rejects a below-threshold account.

**Why:** The user changed the live eligibility minimum from 1,000 followers to 500 while preserving the owner exception.

**How to apply:** Preserve the exemption and server-side check whenever live-start logic or its database function is changed.
