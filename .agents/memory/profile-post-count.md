---
name: Profile post count
description: YourWorld profile Posts count behavior for Videos, Reels, and deletion.
---

The profile Posts number should count all active Videos and Reels across pagination, not just the currently loaded page. Exclude archived media, Moments, Live replay backing posts, deleted rows, and duplicate collaboration entries; include accepted collaboration Reels.

**Why:** Profile grids load media in pages, so deriving the header count from the current page undercounts creators with older media, while an unfiltered database count can include items that are not shown in Video/Reel tabs.

**How to apply:** Count the same complete active collection used by the Video/Reel tabs. Never pair an unbounded count with a first-page-only owner grid. Exhaust raw pages before excluding Moments or Live replay posts so a filtered page cannot falsely signal the end. Remove confirmed deleted IDs locally before any refresh.

Do not infer deletion from a truncated screenshot or hard-code the number visible in it.

**Why:** The reported mismatch came from loading only the first twelve raw records while the backend still contained additional media with existing storage objects. Automatically deleting the extra rows would destroy content without identifying which deletions the user intended.

**How to apply:** Keep all extant accessible media scrollable and make the header match that collection. Treat confirmed database deletion or explicit deletion markers as authoritative, not a missing thumbnail or a page boundary.
