---
name: Production Android signing continuity
description: Preserve the established YourWorld Android release certificate across APK builds and updates.
---

Build and deliver production Android releases only with the established signing identity. A new initial Play upload key was created after the user confirmed no earlier AAB had been uploaded; reuse that exact keystore for every future AAB. Never regenerate or rotate it, and never treat an unsigned or debug-signed build as a production release.

**Why:** Android updates must retain a consistent signing identity. The upload key also needs to match the key registered with Play Console; Play App Signing manages the separate app-signing key.

**How to apply:** Keep the approved upload keystore and its password secrets. If that signing material is unavailable, stop and use Play Console's upload-key reset process rather than generating another key. Request any existing user-owned signing material through Replit Secrets.

Exception for the current email-security rollout: the user explicitly chose
“Testing APK” for the public download, rather than an official signed release.
Keep it clearly labeled as testing and explicitly opt in to the testing channel.

**Why:** The user selected public testing without supplying production signing
material. This does not authorize a new production key or an unlabeled release.

**How to apply:** Limit this exception to the approved testing rollout. Preserve
release-only defaults and the established production identity for official builds.