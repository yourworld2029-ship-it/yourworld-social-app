export type VideoCaptionCue = {
  start: number;
  end: number;
  text: string;
};

export type VideoCaptionDocument = {
  version: 1;
  language: string;
  sourceLanguage: "auto";
  cues: VideoCaptionCue[];
  vtt: string;
};

export const VIDEO_CAPTION_LANGUAGES = {
  en: "English",
  es: "Spanish",
  fr: "French",
  hi: "Hindi",
  pt: "Portuguese",
  de: "German",
  it: "Italian",
  ar: "Arabic",
} as const;

export type VideoCaptionLanguage = keyof typeof VIDEO_CAPTION_LANGUAGES | "auto";

export function parseVideoCaptionLanguage(value: unknown): VideoCaptionLanguage | null {
  if (value === "auto") return value;
  return typeof value === "string" && value in VIDEO_CAPTION_LANGUAGES
    ? (value as keyof typeof VIDEO_CAPTION_LANGUAGES)
    : null;
}

function splitLongSentence(sentence: string, maxLength = 96) {
  const words = sentence.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (current && next.length > maxLength) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function splitTranscriptIntoCues(
  transcript: string,
  start: number,
  duration: number,
): VideoCaptionCue[] {
  const sentences = transcript
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?।؟])\s+/u)
    .flatMap((sentence) => splitLongSentence(sentence))
    .filter(Boolean);
  if (!sentences.length || !Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) {
    return [];
  }

  const weights = sentences.map((sentence) =>
    Math.max(1, sentence.trim().split(/\s+/).filter(Boolean).length),
  );
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const cues: VideoCaptionCue[] = [];
  let cursor = Math.max(0, start);
  const segmentEnd = cursor + duration;

  sentences.forEach((text, index) => {
    const remainingCues = sentences.length - index;
    const remainingDuration = segmentEnd - cursor;
    const durationForCue =
      remainingCues === 1
        ? remainingDuration
        : Math.min(
            remainingDuration - (remainingCues - 1) * 0.45,
            Math.max(0.8, duration * (weights[index] / totalWeight)),
          );
    const end = Math.min(segmentEnd, cursor + Math.max(0.45, durationForCue));
    cues.push({ start: cursor, end, text: text.trim() });
    cursor = end;
  });

  return cues;
}

function formatVttTime(seconds: number) {
  const milliseconds = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor((milliseconds % 3_600_000) / 60_000);
  const wholeSeconds = Math.floor((milliseconds % 60_000) / 1000);
  const remainder = milliseconds % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(wholeSeconds).padStart(2, "0")}.${String(remainder).padStart(3, "0")}`;
}

export function toWebVtt(cues: VideoCaptionCue[]) {
  const lines = cues.map(
    (cue, index) =>
      `${index + 1}\n${formatVttTime(cue.start)} --> ${formatVttTime(Math.max(cue.start + 0.45, cue.end))}\n${cue.text.replace(/-->/g, "→").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}`,
  );
  return `WEBVTT\n\n${lines.join("\n\n")}${lines.length ? "\n" : ""}`;
}

export function isVideoCaptionDocument(value: unknown): value is VideoCaptionDocument {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    row.version === 1 &&
    typeof row.language === "string" &&
    row.sourceLanguage === "auto" &&
    typeof row.vtt === "string" &&
    Array.isArray(row.cues) &&
    row.cues.every(
      (cue) =>
        !!cue &&
        typeof cue === "object" &&
        Number.isFinite((cue as VideoCaptionCue).start) &&
        Number.isFinite((cue as VideoCaptionCue).end) &&
        typeof (cue as VideoCaptionCue).text === "string",
    )
  );
}
