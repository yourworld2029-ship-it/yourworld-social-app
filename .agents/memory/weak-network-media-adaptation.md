---
name: Weak-network media adaptation
description: Use observed media-network conditions rather than signal bars to adapt video playback and calls.
---

Cellular/Wi-Fi signal bars are not a portable indication of usable throughput. Adapt using measured HLS fragment bandwidth and WebRTC selected-candidate-pair bitrate/round-trip time plus audio jitter and packet loss; lower video before audio and recover with hysteresis.

**Why:** A strong 5G/Wi-Fi label or one bar does not reliably predict the bandwidth available to the media stream, and browser APIs generally do not expose signal strength.

**How to apply:** Start HLS conservatively when actual downlink is unknown, allow bounded retries for transient slow requests, and select published lower renditions from measured bandwidth. For calls, prioritize audio, tune or pause only video at critical congestion, preserve durable SDP/ICE signaling, and resume video after several healthy samples. Do not promise uninterrupted media when the connection cannot carry it.
