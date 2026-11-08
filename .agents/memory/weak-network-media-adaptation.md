---
name: Weak-network media adaptation
description: Use observed media-network conditions rather than signal bars to adapt video playback and calls.
---

Cellular/Wi-Fi signal bars are not a portable indication of usable throughput. Adapt using measured HLS fragment bandwidth and WebRTC selected-candidate-pair bitrate/round-trip time plus audio jitter and packet loss; lower video before audio and recover with hysteresis. Start HLS at a low available rendition until multiple fragments verify bandwidth. After bounded HLS.js retries become fatal, retry the existing HLS source at the current position before switching to a direct MP4 or poster fallback. A stationary playhead during `waiting`/`stalled` also needs bounded recovery; the event alone may not become a fatal HLS error.

**Why:** A strong 5G/Wi-Fi label or one bar does not reliably predict the bandwidth available to the media stream, and browser APIs generally do not expose signal strength. A weak 4G request can also exhaust HLS.js retries; dropping straight to a source or poster fallback can make a temporary network dip appear like a permanent media failure. A player can also remain on one frame without emitting a fatal error.

**How to apply:** Start HLS conservatively while bandwidth is unverified, allow bounded retries for transient slow requests, and select published lower renditions from measured bandwidth. On fatal network timeouts, retry the current HLS source and position a bounded number of times before falling back. Also watch for `waiting`/`stalled` with no playhead movement, then retry after a fixed grace period; never reload a deliberately paused player. For calls, prioritize audio, tune or pause only video at critical congestion, preserve durable SDP/ICE signaling, and resume video after several healthy samples. Do not promise uninterrupted media when the connection cannot carry it.
