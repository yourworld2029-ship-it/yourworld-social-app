---
name: Apple universal-link setup
description: Account-specific setup needed for YourWorld's iOS OAuth callbacks and HTTPS app links.
---

YourWorld's iOS HTTPS sign-in callback depends on an Apple Associated Domains entitlement and an AASA response containing the owner's exact `APPLE_TEAM_ID` plus the app bundle ID. The app code alone cannot activate the link; the Team ID must be configured for the server and the capability enabled for the Apple App ID.

**Why:** Apple Team IDs and capability enrollment are owner-account facts, and no Team ID was supplied during the store-readiness work.

**How to apply:** Before an iOS release, verify `/.well-known/apple-app-site-association` returns the correct app identifier, enable Associated Domains in the Apple Developer account, and test OAuth return on an iPhone.
