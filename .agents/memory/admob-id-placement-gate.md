---
name: AdMob IDs and placement gate
description: YourWorld's production AdMob configuration and the rule that live placements remain inactive until approved.
---

Keep the production AdMob app ID and ad-unit IDs in Android Release configuration, with every live placement disabled until the owner finalizes and approves placement rules. Refresh UMP consent each Android launch, show required consent forms, and initialize Google Mobile Ads only when UMP reports that ad requests are allowed. The web preview must never initialize Android ad SDKs.

Keep the owner-admin test plugin Debug-only. Debug builds use Google's official demo app ID and demo interstitial unit; never load production ad units from the test panel. Offer UMP privacy options from native Android Settings when required.

**Why:** The owner asked to configure real AdMob IDs and UMP while explicitly keeping Banner, Interstitial, Rewarded, and Rewarded Interstitial placements inactive.

**How to apply:** Preserve the inactive placement flag and absence of production ad-load call sites. Only enable an ad placement after a separate owner decision and required provider/store approval.
