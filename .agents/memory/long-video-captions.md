---
name: Long-video captions
description: Scope and consent boundaries for generated subtitles in YourWorld.
---

Generate captions only after a viewer explicitly chooses CC on an authorized long-form video. The user approved sending that video’s audio to the connected OpenAI integration for transcription and translation. Store the resulting timed JSON and WebVTT in the private video storage area, keyed by video source and language, and reuse saved captions where available.

**Why:** The user approved audio processing specifically for long-video captions and explicitly excluded Reels, messaging, and all other screens or logic.

**How to apply:** Keep CC controls and caption loading limited to the long-form watch player. Reuse existing media authorization and do not add audio processing to uploads, feeds, Reels, or unrelated content.
