---
name: Debug-only AdMob testing
description: YourWorld's owner-only AdMob test path must not ship in Play release builds.
---

Keep Google's demo AdMob identifiers, test plugin, Mobile Ads SDK, and UMP SDK in Android Debug builds only. Do not add real ad serving unless the owner explicitly requests it and supplies the production AdMob configuration.

**Why:** The owner chose to keep the existing test ads only in Debug; they are not production advertising.

**How to apply:** When changing Android variants or license inventories, confirm the Release dependency graph and merged manifest contain no AdMob test surface while Debug can still use Google's official demo IDs.
