---
name: Long-video playback quality
description: Manual quality switching for long-video HLS playback and retained-MP4 fallbacks.
---

Keep playback quality separate from download permissions. Continue switching Cloudflare HLS quality through its real manifest levels. When a long video is playing from a direct MP4 fallback, resolve a genuine, access-checked on-demand rendition for the selected tier; do not reuse the offline-source endpoint, because a creator may disable downloads while still allowing playback. Reject responses that do not match the requested quality, and preserve playback time and play/pause state during the source switch. Keep Reels unchanged.

**Why:** Playback quality controls how an authorized viewer watches a video, not whether they may retain an offline copy; long videos can use either adaptive HLS or a retained MP4 source.

**How to apply:** Limit the rendition resolver to the long-video detail player. Authenticate and check video access server-side, apply existing source-resolution bounds and rendition caching, and return only the exact requested tier. Do not invent Stream variant URLs or expose download behavior through playback controls.

Manual quality labels apply to both portrait and landscape long videos. Match HLS renditions by their short side, so a 720×1280 portrait stream is treated as 720p rather than 1280p.

**Why:** HLS manifests report full portrait height, which otherwise makes valid lower tiers appear unavailable or select inconsistently.

**How to apply:** Use live manifest levels when the user taps a quality option and match by `min(width, height)` when both dimensions are known. Use HLS.js's seamless next-fragment switch, not its immediate buffer-flushing switch: flushing the playing fragment introduces a visible interruption. Deduplicate against the requested manual level while the old level is still playing.

**Why:** The user reported slow manual quality changes in the long-video recording. A quality change must preserve continuous playback while the selected rendition loads; it cannot guarantee a network download in microseconds.

For direct MP4 playback, an uncached quality can trigger a complete source fetch, FFmpeg conversion, and storage write on the first request; this has taken over 100 seconds for the same clip. Reuse the owner-scoped rendition cache and share in-flight requests; acknowledge the selection immediately, but do not claim the decoded media can switch in microseconds.

**Why:** The recorded 480p selection remained in “Preparing” while the server performed first-use conversion, rather than because the menu itself was unresponsive.

**How to apply:** Prefer already prepared long-video renditions and let HLS switch at the next safe fragment boundary. Any background preparation must stay scoped to the active long video, share cache promises with taps, and stop when the viewer leaves; keep Reels unchanged.

Prepare adaptive streaming qualities ahead of taps for existing long videos, preserving original files and existing access/download rules. Keep this processing limited to long videos, not Reels or UI changes.

**Why:** The user explicitly approved preparing existing long videos on Cloudflare after the first-use MP4 conversion delay was explained.

**How to apply:** Verify Stream permissions for the configured account before importing; an active API token alone does not prove account-level Stream access. Do not switch stored playback sources until the imported asset is ready.

When Stream is inaccessible, pre-prepare real MP4 tiers using the existing owner-scoped Supabase rendition cache instead of requiring a Cloudflare migration. Preserve originals, access checks, truthful source-resolution bounds and download settings.

**Why:** Repeated credential prompts did not unblock the configured Cloudflare account, and the user objected to being repeatedly asked to reconnect an already connected service.

**How to apply:** Do not repeat an unchanged credential request after dismissal. Existing-file preparation is a bounded operator job, not a new public route. Distinguish prepared existing files from future uploads; do not claim cold transcoding or network media downloads are instantaneous.

Give offline preparation a separate, bounded encoding budget without increasing interactive API request timeouts. Use ignored workspace scratch space for large originals and remove each intermediate after upload.

**Why:** Long originals can exceed the interactive encoder timeout; the container's `/tmp` is a 4 GiB filesystem and may not fit an original plus multiple encoded copies.

**How to apply:** Retry only failed files, reuse already uploaded tiers, preserve original files, and report completed versus failed preparation rather than presenting a partial batch as fully ready.
