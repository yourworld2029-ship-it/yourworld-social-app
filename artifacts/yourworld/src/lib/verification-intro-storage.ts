export const NATIONAL_AWARD_INTRODUCTION_PATH = (userId: string) =>
  `${userId}/introduction/evidence`;

export const LEGACY_NATIONAL_AWARD_INTRO_REEL_PATH = (userId: string) =>
  `${userId}/sports-verification-intro/national-award-intro`;

export const INTRODUCTION_REMOVAL_NOTE =
  "The introduction video was removed after rejection; upload a new video before resubmitting.";

export const rejectedIntroductionPostPatch = { is_deleted: true } as const;

export function buildPublicIntroductionReelPost(userId: string, path: string, caption: string) {
  return {
    user_id: userId,
    kind: "reel",
    is_reel: true,
    media_url: path,
    media_type: "video",
    thumbnail_url: null,
    title: "Sports Verification Intro",
    caption,
    hashtags: [],
    audio: null,
    allow_download: true,
    audience: "everyone",
    is_deleted: false,
    tagged_user_ids: [],
    viewer_user_ids: [],
  } as const;
}

export function getSportsIntroductionStoragePath(userId: string, path: string) {
  const prefix = `${userId}/sports-introduction/`;
  if (
    !userId ||
    !path.startsWith(prefix) ||
    path.includes("..") ||
    path.split("/").some((segment) => !segment)
  ) {
    throw new Error("The Sports Introduction video path is invalid.");
  }
  return path;
}

export function getSportsIntroductionRemovalTargets(userId: string, path: string) {
  const safePath = getSportsIntroductionStoragePath(userId, path);
  return [
    { bucket: "reels", path: safePath },
    { bucket: "videos", path: safePath },
  ] as const;
}

export function isNationalAwardIntroductionPath(userId: string, path: string) {
  return Boolean(userId) && path === NATIONAL_AWARD_INTRODUCTION_PATH(userId);
}

export function getNationalAwardIntroductionRemovalTargets(userId: string) {
  return [
    { bucket: "reels", path: NATIONAL_AWARD_INTRODUCTION_PATH(userId) },
    { bucket: "reels", path: LEGACY_NATIONAL_AWARD_INTRO_REEL_PATH(userId) },
    { bucket: "national-award-evidence", path: NATIONAL_AWARD_INTRODUCTION_PATH(userId) },
  ] as const;
}

export function getNationalAwardIntroductionReviewCandidates(userId: string) {
  return [
    { bucket: "reels", path: NATIONAL_AWARD_INTRODUCTION_PATH(userId) },
    { bucket: "reels", path: LEGACY_NATIONAL_AWARD_INTRO_REEL_PATH(userId) },
    {
      bucket: "national-award-evidence",
      path: NATIONAL_AWARD_INTRODUCTION_PATH(userId),
    },
  ] as const;
}

export function removeSportsIntroductionLine(bio: string | null) {
  if (!bio) return bio;
  const nextBio = bio
    .split(/\r?\n/)
    .filter((line) => !/^\s*Sports Introduction(?: Video)?\s*:/i.test(line))
    .join("\n")
    .trim();
  return nextBio || null;
}

export function appendIntroductionRemovalNote(reason: string | null) {
  const trimmedReason = reason?.trim() ?? "";
  if (trimmedReason.toLowerCase().includes(INTRODUCTION_REMOVAL_NOTE.toLowerCase())) {
    return trimmedReason;
  }
  return trimmedReason
    ? `${trimmedReason}\n\n${INTRODUCTION_REMOVAL_NOTE}`
    : INTRODUCTION_REMOVAL_NOTE;
}
