---
name: Profile post count
description: YourWorld profile Posts count behavior for Videos, Reels, and deletion.
---

The profile Posts number should count all active Videos and Reels across pagination, not just the currently loaded page. Exclude archived media, Moments, Live replay backing posts, deleted rows, and duplicate collaboration entries; include accepted collaboration Reels.

**Why:** Profile grids load media in pages, so deriving the header count from the current page undercounts creators with older media, while an unfiltered database count can include items that are not shown in Video/Reel tabs.

**How to apply:** Use an exact count query with the same active-media inclusion rules as the profile tabs, and refresh it after local or realtime deletion events.
