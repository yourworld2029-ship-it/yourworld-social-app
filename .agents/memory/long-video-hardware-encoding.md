---
name: Long Video hardware encoding
description: The user's choice of hardware bitrate targeting instead of a software CRF encoder for Long Videos.
---

Long Videos should use hardware bitrate targeting, not a software FFmpeg/CRF encoder. The user selected this tradeoff when asked how to handle the requested CRF 23 quality setting.

**Why:** Android Media3 hardware encoding and browser MediaRecorder expose bitrate targets, not a literal CRF value; adding software encoding would increase package size, CPU use, battery use, and encoding time.

**How to apply:** Keep this decision scoped to Long Video optimization. Use an explicit quality bitrate target and resolution-aware floor, and describe it as an approximation rather than claiming exact CRF 23. Do not change Reels or other media profiles.
