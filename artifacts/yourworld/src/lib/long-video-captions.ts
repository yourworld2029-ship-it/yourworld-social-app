import { supabase } from "@/integrations/supabase/client";
import { mediaApiUrl } from "@/lib/media-api-url";
import { countryCodeForSportsCountry } from "@/lib/sports-country";
import { createStore, del, entries, get, set } from "idb-keyval";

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

export type LongVideoCaptionLanguage = (typeof LONG_VIDEO_CAPTION_LANGUAGES)[number]["id"];

const COUNTRY_PRIMARY_CAPTION_LANGUAGES: Record<string, LongVideoCaptionLanguage> = {
  AE: "ar",
  AR: "es",
  BH: "ar",
  BE: "fr",
  BO: "es",
  BR: "pt",
  CH: "fr",
  CL: "es",
  CO: "es",
  CR: "es",
  CU: "es",
  DE: "de",
  DO: "es",
  DZ: "ar",
  EC: "es",
  EG: "ar",
  ES: "es",
  FR: "fr",
  GT: "es",
  HN: "es",
  IN: "hi",
  IQ: "ar",
  IT: "it",
  JO: "ar",
  KW: "ar",
  LB: "ar",
  MA: "ar",
  MX: "es",
  NI: "es",
  OM: "ar",
  PA: "es",
  PE: "es",
  PY: "es",
  PT: "pt",
  QA: "ar",
  SA: "ar",
  SV: "es",
  TN: "ar",
  AT: "de",
  UY: "es",
  VE: "es",
  YE: "ar",
};

const LOCKED_PROFILE_CAPTION_LANGUAGES: Record<string, LongVideoCaptionLanguage> = {
  AU: "en",
  CA: "en",
  GB: "en",
  IE: "en",
  NZ: "en",
  SG: "en",
  US: "en",
  ...COUNTRY_PRIMARY_CAPTION_LANGUAGES,
};

export function lockedProfileCaptionLanguage(country: string, countryLocked: boolean) {
  if (!countryLocked) return null;
  const countryCode = countryCodeForSportsCountry(country);
  return countryCode ? LOCKED_PROFILE_CAPTION_LANGUAGES[countryCode] ?? "en" : null;
}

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
const CAPTION_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const captionDocumentCache = new Map<string, LongVideoCaptionDocument>();
const captionDocumentRequests = new Map<string, Promise<LongVideoCaptionDocument>>();
const captionPrefetchRequests = new Map<string, Promise<LongVideoCaptionDocument | null>>();
const captionCacheStore =
  typeof window === "undefined" ? null : createStore("yw-long-video-captions", "tracks");

type PersistedCaptionDocument = {
  savedAt: number;
  document: LongVideoCaptionDocument;
};

function captionCacheKey(postId: string, language: LongVideoCaptionLanguage, userId: string) {
  return `${userId}:${postId}:${language}`;
}

function rememberCaptionDocument(
  postId: string,
  language: LongVideoCaptionLanguage,
  userId: string,
  document: LongVideoCaptionDocument,
) {
  const key = captionCacheKey(postId, language, userId);
  captionDocumentCache.delete(key);
  captionDocumentCache.set(key, document);
  while (captionDocumentCache.size > MAX_CACHED_CAPTION_DOCUMENTS) {
    const oldestKey = captionDocumentCache.keys().next().value;
    if (!oldestKey) break;
    captionDocumentCache.delete(oldestKey);
  }
  if (captionCacheStore) {
    void set(key, { savedAt: Date.now(), document }, captionCacheStore)
      .then(async () => {
        const cachedEntries = await entries(captionCacheStore);
        const captionEntries = cachedEntries
          .filter(([entryKey]) => typeof entryKey === "string")
          .map(([entryKey, entry]) => ({
            key: entryKey as string,
            savedAt:
              entry &&
              typeof entry === "object" &&
              "savedAt" in entry &&
              typeof entry.savedAt === "number"
                ? entry.savedAt
                : 0,
          }))
          .sort((left, right) => right.savedAt - left.savedAt);
        await Promise.all(
          captionEntries
            .slice(MAX_CACHED_CAPTION_DOCUMENTS)
            .map(({ key: staleKey }) => del(staleKey, captionCacheStore)),
        );
      })
      .catch(() => {
        // The session cache still works if IndexedDB is unavailable or full.
      });
  }
}

export function isLongVideoCaptionDocument(value: unknown): value is LongVideoCaptionDocument {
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

export function longVideoCaptionTextAtTime(
  document: LongVideoCaptionDocument,
  currentTime: number,
) {
  if (!Number.isFinite(currentTime) || currentTime < 0 || document.cues.length === 0) {
    return "";
  }
  let low = 0;
  let high = document.cues.length - 1;
  let candidate = -1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const cue = document.cues[middle];
    if (cue.start <= currentTime) {
      candidate = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  if (candidate < 0) return "";
  const cue = document.cues[candidate];
  return currentTime < cue.end ? cue.text : "";
}

export async function getCachedLongVideoCaptions(
  postId: string,
  language: LongVideoCaptionLanguage,
): Promise<LongVideoCaptionDocument | null> {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.user.id) return null;
  const key = captionCacheKey(postId, language, data.session.user.id);
  const cached = captionDocumentCache.get(key);
  if (cached) {
    captionDocumentCache.delete(key);
    captionDocumentCache.set(key, cached);
    return cached;
  }
  if (!captionCacheStore) return null;
  try {
    const persisted = await get<PersistedCaptionDocument>(key, captionCacheStore);
    if (
      !persisted ||
      !Number.isFinite(persisted.savedAt) ||
      Date.now() - persisted.savedAt > CAPTION_CACHE_TTL_MS ||
      !isLongVideoCaptionDocument(persisted.document)
    ) {
      if (persisted) await del(key, captionCacheStore);
      return null;
    }
    rememberCaptionDocument(postId, language, data.session.user.id, persisted.document);
    return persisted.document;
  } catch {
    return null;
  }
}

export async function prefetchCachedLongVideoCaptionTracks(
  postId: string,
): Promise<LongVideoCaptionDocument[]> {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const session = data.session;
  if (!session?.access_token || !session.user.id) return [];

  const response = await fetch(mediaApiUrl("/api/media/captions"), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ postId, cachedOnly: true }),
    signal: AbortSignal.timeout(15_000),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) return [];
  const rows =
    payload && typeof payload === "object" && "documents" in payload
      ? (payload.documents as unknown)
      : null;
  if (!Array.isArray(rows)) return [];

  const documents = rows.filter(isLongVideoCaptionDocument);
  for (const document of documents) {
    rememberCaptionDocument(postId, document.language, session.user.id, document);
  }
  return documents;
}

export async function getLockedProfileLongVideoCaptionLanguage() {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  const userId = sessionData.session?.user.id;
  if (!userId) return null;

  const { data, error } = await supabase
    .from("profiles")
    .select("country,country_locked")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  return lockedProfileCaptionLanguage(
    typeof data?.country === "string" ? data.country : "",
    data?.country_locked === true,
  );
}

export async function fetchLongVideoCaptions(
  postId: string,
  language: LongVideoCaptionLanguage,
  signal?: AbortSignal,
): Promise<LongVideoCaptionDocument> {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const session = data.session;
  if (!session?.access_token || !session.user.id) {
    throw new Error("Sign in to generate captions for this video.");
  }
  const key = captionCacheKey(postId, language, session.user.id);
  const cached = captionDocumentCache.get(key);
  if (cached) {
    captionDocumentCache.delete(key);
    captionDocumentCache.set(key, cached);
    return cached;
  }
  const existingRequest = captionDocumentRequests.get(key);
  if (existingRequest) return existingRequest;
  const persisted = await getCachedLongVideoCaptions(postId, language);
  if (persisted) return persisted;
  const racedRequest = captionDocumentRequests.get(key);
  if (racedRequest) return racedRequest;

  const request = requestLongVideoCaptions(postId, language, session.access_token, signal).then(
    (document) => {
      rememberCaptionDocument(postId, language, session.user.id, document);
      return document;
    },
  );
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
  accessToken: string,
  signal?: AbortSignal,
) {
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

export async function startLongVideoCaptionPrefetch(
  postId: string,
  language: LongVideoCaptionLanguage = "auto",
): Promise<LongVideoCaptionDocument | null> {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const session = data.session;
  if (!session?.access_token || !session.user.id) return null;
  const key = captionCacheKey(postId, language, session.user.id);
  const existingRequest = captionPrefetchRequests.get(key);
  if (existingRequest) return existingRequest;

  const request = (async () => {
    const response = await fetch(mediaApiUrl("/api/media/captions"), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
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
      rememberCaptionDocument(postId, language, session.user.id, payload);
      return payload;
    }
    // A 202 response means generation is already running in the background.
    // Join that job now so its result is persisted locally before the viewer
    // taps CC, without delaying the player mount.
    if (
      payload &&
      typeof payload === "object" &&
      "status" in payload &&
      payload.status === "processing"
    ) {
      void fetchLongVideoCaptions(postId, language).catch(() => undefined);
    }
    return null;
  })();
  const trackedRequest = request.finally(() => {
    if (captionPrefetchRequests.get(key) === trackedRequest) {
      captionPrefetchRequests.delete(key);
    }
  });
  captionPrefetchRequests.set(key, trackedRequest);
  return trackedRequest;
}

export async function startLongVideoCaptionDefaultsPrefetch(postId: string) {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const session = data.session;
  if (!session?.access_token || !session.user.id) return;

  const response = await fetch(mediaApiUrl("/api/media/captions"), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ postId, defaultTracks: true }),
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
        : "Default captions could not be queued.";
    throw new Error(message);
  }
  if (
    payload &&
    typeof payload === "object" &&
    "documents" in payload &&
    Array.isArray(payload.documents)
  ) {
    for (const document of payload.documents.filter(isLongVideoCaptionDocument)) {
      rememberCaptionDocument(postId, document.language, session.user.id, document);
    }
    return;
  }
  if (payload && typeof payload === "object" && "status" in payload && payload.status === "processing") {
    void Promise.all([
      fetchLongVideoCaptions(postId, "auto"),
      fetchLongVideoCaptions(postId, "en"),
    ]).catch(() => undefined);
  }
}
