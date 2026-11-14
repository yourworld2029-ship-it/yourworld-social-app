/** Instagram/WhatsApp-style maximum duration for one video Moment part. */
export const MAX_MOMENT_PART_SECONDS = 30;
export const MAX_MOMENT_VIDEO_INPUT_BYTES = 300_000_000;
export const MAX_MOMENT_PHOTO_INPUT_BYTES = 20_000_000;
export const MAX_MOMENT_PHOTO_LONG_EDGE = 1_440;
export const MOMENT_VIDEO_AUDIO_BITRATE = 96_000;

export function momentVideoTargetBitrate(
  shortSide: number,
  codec: "hevc" | "h264",
) {
  if (shortSide <= 480) return codec === "hevc" ? 550_000 : 750_000;
  if (shortSide <= 720) return codec === "hevc" ? 900_000 : 1_200_000;
  return codec === "hevc" ? 1_600_000 : 2_000_000;
}

export function momentVideoMinimumBitrate(shortSide: number) {
  if (shortSide <= 480) return 300_000;
  if (shortSide <= 720) return 700_000;
  return 1_400_000;
}

/** Leaves a small muxing allowance around the target video and AAC bitrates. */
export function momentVideoOutputBudgetBytes(
  durationSeconds: number,
  videoBitrate: number,
  audioBitrate = MOMENT_VIDEO_AUDIO_BITRATE,
) {
  if (
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0 ||
    !Number.isFinite(videoBitrate) ||
    videoBitrate <= 0
  ) {
    throw new Error("The selected Moment video duration is invalid.");
  }
  const mediaBytes = (durationSeconds * (videoBitrate + audioBitrate)) / 8;
  return Math.ceil(mediaBytes * 1.05 + 300_000);
}

export type MomentPart = {
  start: number;
  end: number;
};

export type MomentPlaybackWindow = {
  start: number;
  end: number;
};

/** Returns the playable trim window, including a safe 30-second bound for shared sources with unknown duration. */
export function getMomentPlaybackWindow(
  trim: { start?: number; end?: number } | undefined,
  mediaDuration: number,
  isSharedContent: boolean,
): MomentPlaybackWindow | null {
  const hasDuration = Number.isFinite(mediaDuration) && mediaDuration > 0;
  if (!hasDuration && !isSharedContent) return null;

  const requestedStart = Number(trim?.start ?? 0);
  const start = Number.isFinite(requestedStart)
    ? Math.max(
        0,
        hasDuration
          ? Math.min(requestedStart, Math.max(0, mediaDuration - 0.05))
          : requestedStart,
      )
    : 0;
  const requestedEnd = Number(trim?.end ?? (hasDuration ? mediaDuration : Number.NaN));
  const storedEnd =
    Number.isFinite(requestedEnd) && requestedEnd > start
      ? hasDuration
        ? Math.min(mediaDuration, requestedEnd)
        : requestedEnd
      : hasDuration
        ? mediaDuration
        : start + MAX_MOMENT_PART_SECONDS;
  const end = isSharedContent
    ? Math.min(storedEnd, start + MAX_MOMENT_PART_SECONDS)
    : storedEnd;

  return { start, end };
}

/** Splits a duration into consecutive moment-sized segments. */
export function splitMomentIntoParts(duration: number): MomentPart[] {
  if (!duration || duration <= MAX_MOMENT_PART_SECONDS) {
    return [{ start: 0, end: duration || 0 }];
  }

  const count = Math.ceil(duration / MAX_MOMENT_PART_SECONDS);
  return Array.from({ length: count }, (_, index) => ({
    start: index * MAX_MOMENT_PART_SECONDS,
    end: Math.min(duration, (index + 1) * MAX_MOMENT_PART_SECONDS),
  }));
}