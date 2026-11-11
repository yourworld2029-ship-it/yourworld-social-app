---
name: Long-video captions
description: Scope and consent boundaries for generated subtitles in YourWorld.
---

For an authorized long-form video, queue original-language and English caption tracks in the background after it is saved, and load all already-persisted language tracks from Supabase when the player opens. A locked profile country selects its supported primary-language track when cached; otherwise use cached English immediately while preparing that local track in the background. Keep CC on/off and selection of cached tracks immediate, and cache timed JSON/WebVTT by video source and language. Generate a missing translation from saved timed cues in the background; never make playback wait for it or claim an uncached language can be translated instantly on-device.

**Why:** The user approved OpenAI audio processing for captions and later requested background preparation, instant CC toggling, country-locked language selection, and an English fallback. An arbitrary uncached translation still requires a translation model or a previously saved track; the approved server path can translate cached timed cues without retranscribing video audio. They explicitly excluded Reels, messaging, and all other screens or logic.

**How to apply:** Only enqueue default-track caption work after the owner saves a long-form video; keep country lookup, Supabase track prefetch, and CC controls in the long-form watch player. Reuse existing media authorization and per-video job deduplication, keep uncached translation in the background, and never process Reels or unrelated content.
