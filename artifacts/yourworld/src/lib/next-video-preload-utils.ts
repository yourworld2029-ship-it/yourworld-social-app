export const NEXT_VIDEO_PRELOAD_SECONDS = 1.5;
export const ACTIVE_VIDEO_HEADSTART_SECONDS = 1.5;

export type BufferedRanges = Pick<TimeRanges, "length" | "start" | "end">;

export function hasActiveVideoHeadstart(
  ranges: BufferedRanges,
  currentTime: number,
  paused: boolean,
  readyState: number,
): boolean {
  if (
    paused ||
    readyState < 2 ||
    !Number.isFinite(currentTime) ||
    currentTime < 0
  ) {
    return false;
  }

  const targetEnd = currentTime + ACTIVE_VIDEO_HEADSTART_SECONDS;
  for (let index = 0; index < ranges.length; index += 1) {
    if (
      ranges.start(index) <= currentTime + 0.25 &&
      ranges.end(index) >= targetEnd
    ) {
      return true;
    }
  }

  return false;
}

export function hasNextVideoPrebuffer(
  ranges: BufferedRanges,
  duration: number,
): boolean {
  const targetSeconds =
    Number.isFinite(duration) && duration > 0
      ? Math.min(NEXT_VIDEO_PRELOAD_SECONDS, duration)
      : NEXT_VIDEO_PRELOAD_SECONDS;

  for (let index = 0; index < ranges.length; index += 1) {
    if (ranges.start(index) <= 0.25 && ranges.end(index) >= targetSeconds) {
      return true;
    }
  }

  return false;
}
