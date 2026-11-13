import assert from "node:assert/strict";
import test from "node:test";
import {
  appendIntroductionRemovalNote,
  buildPublicIntroductionReelPost,
  getNationalAwardIntroductionReviewCandidates,
  getNationalAwardIntroductionRemovalTargets,
  getSportsIntroductionRemovalTargets,
  getSportsIntroductionStoragePath,
  isNationalAwardIntroductionPath,
  LEGACY_NATIONAL_AWARD_INTRO_REEL_PATH,
  NATIONAL_AWARD_INTRODUCTION_PATH,
  rejectedIntroductionPostPatch,
  removeSportsIntroductionLine,
} from "./verification-intro-storage";
import { canRepairNationalAwardEvidence } from "./national-award";
import { isEvidenceFlaggedForReview } from "./verification-review";

test("Sports introduction paths remain owner-scoped and reject traversal", () => {
  assert.equal(
    getSportsIntroductionStoragePath("owner-1", "owner-1/sports-introduction/intro.mp4"),
    "owner-1/sports-introduction/intro.mp4",
  );
  assert.throws(() =>
    getSportsIntroductionStoragePath("owner-1", "other/sports-introduction/intro.mp4"),
  );
  assert.throws(() =>
    getSportsIntroductionStoragePath("owner-1", "owner-1/sports-introduction/../intro.mp4"),
  );
});

test("National Award introduction uses one canonical Reel path and recognizes the old path", () => {
  assert.equal(NATIONAL_AWARD_INTRODUCTION_PATH("owner-1"), "owner-1/introduction/evidence");
  assert.equal(LEGACY_NATIONAL_AWARD_INTRO_REEL_PATH("owner-1"), "owner-1/sports-verification-intro/national-award-intro");
  assert.equal(
    isNationalAwardIntroductionPath("owner-1", "owner-1/introduction/evidence"),
    true,
  );
  assert.equal(isNationalAwardIntroductionPath("owner-1", "other/introduction/evidence"), false);
});

test("both intro types publish one owner-scoped, visible Reel object", () => {
  const sportsPath = "owner-1/sports-introduction/intro.mp4";
  const awardPath = NATIONAL_AWARD_INTRODUCTION_PATH("owner-1");
  const sportsPost = buildPublicIntroductionReelPost("owner-1", sportsPath, "Sports intro");
  const awardPost = buildPublicIntroductionReelPost("owner-1", awardPath, "Award intro");

  assert.equal(sportsPost.media_url, sportsPath);
  assert.equal(awardPost.media_url, awardPath);
  assert.equal(sportsPost.audience, "everyone");
  assert.equal(awardPost.audience, "everyone");
  assert.equal(sportsPost.is_deleted, false);
  assert.equal(awardPost.is_deleted, false);
});

test("rejection cleanup targets only linked intro objects, not verification documents", () => {
  assert.deepEqual(getSportsIntroductionRemovalTargets("owner-1", "owner-1/sports-introduction/intro.mp4"), [
    { bucket: "reels", path: "owner-1/sports-introduction/intro.mp4" },
    { bucket: "videos", path: "owner-1/sports-introduction/intro.mp4" },
  ]);
  assert.deepEqual(getNationalAwardIntroductionRemovalTargets("owner-1"), [
    { bucket: "reels", path: "owner-1/introduction/evidence" },
    {
      bucket: "reels",
      path: LEGACY_NATIONAL_AWARD_INTRO_REEL_PATH("owner-1"),
    },
    {
      bucket: "national-award-evidence",
      path: "owner-1/introduction/evidence",
    },
  ]);
  assert.deepEqual(rejectedIntroductionPostPatch, { is_deleted: true });
});

test("admin review checks the same public Reel object first and keeps only a legacy fallback", () => {
  assert.deepEqual(getNationalAwardIntroductionReviewCandidates("owner-1"), [
    { bucket: "reels", path: "owner-1/introduction/evidence" },
    {
      bucket: "reels",
      path: LEGACY_NATIONAL_AWARD_INTRO_REEL_PATH("owner-1"),
    },
    {
      bucket: "national-award-evidence",
      path: "owner-1/introduction/evidence",
    },
  ]);
});

test("Sports rejection cleanup removes only its bio line and preserves other profile text", () => {
  assert.equal(
    removeSportsIntroductionLine(
      "Handball · Player\nSports Introduction: owner-1/sports-introduction/intro.mp4\nRepresentation: National",
    ),
    "Handball · Player\nRepresentation: National",
  );
  assert.equal(removeSportsIntroductionLine("Sports Introduction: owner-1/intro.mp4"), null);
});

test("rejection note can be safely appended more than once", () => {
  const withNote = appendIntroductionRemovalNote("The video is unclear.");
  assert.equal(appendIntroductionRemovalNote(withNote), withNote);
  assert.match(withNote, /The video is unclear/);
  assert.match(withNote, /upload a new video before resubmitting/);
});

test("rejection cleanup unlocks only the removed intro plus evidence named by the reviewer", () => {
  const sportsKinds = ["sportsCertificate", "indianIdentityProof", "sportsIntroduction"] as const;
  const reason = appendIntroductionRemovalNote("The certificate is unreadable.");
  assert.equal(isEvidenceFlaggedForReview(reason, "sportsIntroduction", sportsKinds), true);
  assert.equal(isEvidenceFlaggedForReview(reason, "sportsCertificate", sportsKinds), true);
  assert.equal(isEvidenceFlaggedForReview(reason, "indianIdentityProof", sportsKinds), false);
  assert.equal(canRepairNationalAwardEvidence(reason, "introduction"), true);
  assert.equal(canRepairNationalAwardEvidence(reason, "certificate"), true);
  assert.equal(canRepairNationalAwardEvidence(reason, "identity"), false);
});
