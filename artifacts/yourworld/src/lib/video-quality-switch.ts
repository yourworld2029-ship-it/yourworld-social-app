/** Switch at the next safe fragment boundary without discarding playing media. */
export function switchPlaybackQuality(
  hls: { manualLevel: number; nextLevel: number },
  level: number,
) {
  // React's quality effect can run before LEVEL_SWITCHED. Compare the requested
  // manual level, not the still-playing old level, to avoid restarting twice.
  if (hls.manualLevel === level) return;
  hls.nextLevel = level;
}
