---
name: Sports introduction verification
description: Storage and persistence boundary for Sports Introduction videos and profile verification requests.
---

Sports and National Award introduction videos are compressed and stored once in the owner-scoped `reels` bucket. The profile bio or existing verification row stores that same object path; the admin preview and public Reel reference the object directly. Certificates and identity evidence remain in the private evidence buckets. Rejection hides the associated post, deletes the linked intro objects, and tells the applicant to upload a new intro before resubmitting.

**Why:** Copying an intro between private and public buckets duplicated large media and made review, publication, and deletion disagree about which copy was authoritative.

**How to apply:** Keep the existing profile/database path metadata and review authorization intact; upload intro bytes directly to `reels`, make publication idempotently point to that same path, and never move certificates or identity documents out of private storage.