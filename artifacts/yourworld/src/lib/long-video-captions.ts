import { supabase } from "@/integrations/supabase/client";
import { mediaApiUrl } from "@/lib/media-api-url";

export const LONG_VIDEO_CAPTION_LANGUAGES = [
  { id: "auto", label: "Original (auto-detect)" },
  { id: "en", label: "English" },
  { id: "es", label: "Spanish" },
  { id: "fr", label: "French" },
  { id: "hi", label: "Hindi" },
  { id: "pt", label: "Portuguese" },
  { id: "de", label: "German" },
  { id: "it", label: "Italian" },
  { id: "ar", label: "Arabic" },
] as const;

export type LongVideoCaptionLanguage =
  (typeof LONG_VIDEO_CAPTION_LANGUAGES)[number]["id"];

export type LongVideoCaptionCue = {
  start: number;
  end: number;
  text: string;
};

export type LongVideoCaptionDocument = {
  version: 1;
  language: LongVideoCaptionLanguage;
  sourceLanguage: "auto";
  cues: LongVideoCaptionCue[];
  vtt: string;
};

const MAX_CACHED_CAPTION_DOCUMENTS = 24;
const captionDocumentCache = new Map<string, LongVideoCaptionDocument>();
const captionDocumentRequests = new Map<
  string,
  Promise<LongVideoCaptionDocument>
>();
const captionPrefetchRequests = new Map<string, Promise<void>>();

function captionCacheKey(postId: string, language: LongVideoCaptionLanguage) {
  return `${postId}:${language}`;
}

function rememberCaptionDocument(
  postId: string,
  language: LongVideoCaptionLanguage,
  document: LongVideoCaptionDocument,
) {
  const key = captionCacheKey(postId, language);
  captionDocumentCache.delete(key);
  captionDocumentCache.set(key, document);
  while (captionDocumentCache.size > MAX_CACHED_CAPTION_DOCUMENTS) {
    const oldestKey = captionDocumentCache.keys().next().value;
    if (!oldestKey) break;
    captionDocumentCache.delete(oldestKey);
  }
}

export function isLongVideoCaptionDocument(
  value: unknown,
): value is LongVideoCaptionDocument {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    row.version === 1 &&
    LONG_VIDEO_CAPTION_LANGUAGES.some((language) => language.id === row.language) &&
    row.sourceLanguage === "auto" &&
    typeof row.vtt === "string" &&
    row.vtt.startsWith("WEBVTT\n") &&
    Array.isArray(row.cues) &&
    row.cues.every(
      (cue) =>
        !!cue &&
        typeof cue === "object" &&
        Number.isFinite((cue as LongVideoCaptionCue).start) &&
        Number.isFinite((cue as LongVideoCaptionCue).end) &&
        typeof (cue as LongVideoCaptionCue).text === "string",
    )
  );
}

export function longVideoCaptionLanguageLabel(language: LongVideoCaptionLanguage) {
  return LONG_VIDEO_CAPTION_LANGUAGES.find((option) => option.id === language)?.label ?? "Captions";
}

export async function fetchLongVideoCaptions(
  postId: string,
  language: LongVideoCaptionLanguage,
  signal?: AbortSignal,
): Promise<LongVideoCaptionDocument> {
  const key = captionCacheKey(postId, language);
  const cached = captionDocumentCache.get(key);
  if (cached) {
    captionDocumentCache.delete(key);
    captionDocumentCache.set(key, cached);
    return cached;
  }
  const existingRequest = captionDocumentRequests.get(key);
  if (existingRequest) return existingRequest;

  const request = startLongVideoCaptionPrefetch(postId, language)
    .then(() => {
      const prepared = captionDocumentCache.get(key);
      if (prepared) {
        captionDocumentCache.delete(key);
        captionDocumentCache.set(key, prepared);
        return prepared;
      }
      return requestLongVideoCaptions(postId, language, signal);
    })
    .then((document) => {
      rememberCaptionDocument(postId, language, document);
      return document;
    });
  const trackedRequest = request.finally(() => {
    if (captionDocumentRequests.get(key) === trackedRequest) {
      captionDocumentRequests.delete(key);
    }
  });
  captionDocumentRequests.set(key, trackedRequest);
  return trackedRequest;
}

async function requestLongVideoCaptions(
  postId: string,
  language: LongVideoCaptionLanguage,
  signal?: AbortSignal,
) {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const accessToken = data.session?.access_token;
  if (!accessToken) throw new Error("Sign in to generate captions for this video.");

  const response = await fetch(mediaApiUrl("/api/media/captions"), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ postId, language }),
    signal: signal ?? AbortSignal.timeout(20 * 60 * 1000),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload &&
      typeof payload === "object" &&
      "error" in payload &&
      typeof payload.error === "string"
        ? payload.error
        : "Captions could not be generated for this video.";
    throw new Error(message);
  }
  if (!isLongVideoCaptionDocument(payload)) {
    throw new Error("The caption service returned invalid timed subtitles.");
  }
  return payload;
}

export function startLongVideoCaptionPrefetch(
  postId: string,
  language: LongVideoCaptionLanguage = "auto",
) {
  const key = captionCacheKey(postId, language);
  const existingRequest = captionPrefetchRequests.get(key);
  if (existingRequest) return existingRequest;

  const request = (async () => {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    const accessToken = data.session?.access_token;
    if (!accessToken) return;

    const response = await fetch(mediaApiUrl("/api/media/captions"), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        postId,
        language,
        background: true,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message =
        payload &&
        typeof payload === "object" &&
        "error" in payload &&
        typeof payload.error === "string"
          ? payload.error
          : "Caption generation could not be queued.";
      throw new Error(message);
    }
    if (isLongVideoCaptionDocument(payload)) {
      rememberCaptionDocument(postId, language, payload);
    }
  })();
  const trackedRequest = request.finally(() => {
    if (captionPrefetchRequests.get(key) === trackedRequest) {
      captionPrefetchRequests.delete(key);
    }
  });
  captionPrefetchRequests.set(key, trackedRequest);
  return trackedRequest;
}
