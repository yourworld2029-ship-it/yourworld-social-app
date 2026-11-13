---
name: Long Video hardware encoding
description: The user's choice of hardware bitrate targeting instead of a software CRF encoder for Long Videos.
---

Long Videos should use hardware bitrate targeting, not a software FFmpeg/CRF encoder. The user selected this tradeoff when asked how to handle the requested CRF 23 quality setting.

**Why:** Android Media3 hardware encoding and browser MediaRecorder expose bitrate targets, not a literal CRF value; adding software encoding would increase package size, CPU use, battery use, and encoding time.

If hardware re-encoding makes a Long Video larger, keep the source only when it is at most 500 MB and no larger than 1080p on its short side; never use this path for a source above either ceiling.

**Why:** Low-bitrate sources can grow when encoding enforces the quality floor, and rejecting them prevents the preview/upload even though the original fits the file and resolution ceilings.

**How to apply:** Keep this decision scoped to Long Video optimization. Use an explicit quality bitrate target and resolution-aware floor, and describe it as an approximation rather than claiming exact CRF 23. Reuse the source only when re-encoding would not reduce size and it meets the stated file/resolution ceilings. Do not change Reels or other media profiles.
