---
name: Media3 transform diagnostics
description: Surface nested causes and error codes from native video export failures.
---

AndroidX Media3 `ExportException` can have a generic message such as “Unexpected runtime error” while its cause chain contains the actionable codec or muxer failure; `errorCodeName` identifies the broad failure class.

**Why:** The app UI otherwise hides the cause of native export failures, encouraging repeated speculative changes to encoding settings.

Media3 `Mp4Muxer` can throw `IllegalArgumentException("Unsupported metadata")` when a source carries metadata entries it cannot write. This metadata is not required to encode the video content.

**Why:** The muxer otherwise aborts the entire compression even though video and audio samples are valid.

**How to apply:** Ignore only the exact unsupported-metadata exception at the muxer boundary; propagate every other error. When handling `ExportException`, log the full throwable and report its error code plus the deepest safe cause message. Do not change encoding or upload policy based only on a generic top-level message.
