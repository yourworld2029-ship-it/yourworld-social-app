---
name: Long-video captions
description: Scope and consent boundaries for generated subtitles in YourWorld.
---

For an authorized long-form video, queue original-language captions in the background after it is saved, and eagerly prefetch the viewer’s remembered caption language when the player opens. Keep CC on/off immediate, and cache timed JSON/WebVTT by video source and language. Generate additional translations as needed and reuse saved tracks.

**Why:** The user approved OpenAI audio processing for captions and later requested background preparation and an instant CC toggle. They explicitly excluded Reels, messaging, and all other screens or logic.

**How to apply:** Only enqueue caption work after the owner saves a long-form video; keep eager client prefetch and CC controls in the long-form watch player. Reuse existing media authorization and never process Reels or unrelated content.
