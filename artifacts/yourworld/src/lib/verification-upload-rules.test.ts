import assert from "node:assert/strict";
import test from "node:test";
import {
  VERIFICATION_DOCUMENT_MAX_BYTES,
  VERIFICATION_VIDEO_MAX_BYTES,
  VERIFICATION_DOCUMENT_SIZE_ERROR,
  VERIFICATION_VIDEO_SIZE_ERROR,
  VERIFICATION_VIDEO_OUTPUT_MAX_BYTES,
  verificationVideoBitrateTargets,
  validateVerificationDocumentFile,
  validateVerificationVideoSize,
} from "./verification-upload-rules";

function file(name: string, type: string, size: number) {
  return { name, type, size } as unknown as File;
}

test("verification documents accept JPG, PNG, WebP, and PDF up to 20 MB", () => {
  assert.equal(
    validateVerificationDocumentFile(file("identity.jpg", "image/jpeg", VERIFICATION_DOCUMENT_MAX_BYTES)),
    "image/jpeg",
  );
  assert.equal(
    validateVerificationDocumentFile(file("passport.png", "image/png", 1024)),
    "image/png",
  );
  assert.equal(
    validateVerificationDocumentFile(file("certificate.pdf", "application/pdf", 1024)),
    "application/pdf",
  );
  assert.equal(
    validateVerificationDocumentFile(
      file("certificate.webp", "image/webp", VERIFICATION_DOCUMENT_MAX_BYTES),
    ),
    "image/webp",
  );
});

test("verification documents reject unsupported formats and files over 20 MB", () => {
  assert.throws(
    () => validateVerificationDocumentFile(file("identity.gif", "image/gif", 1024)),
    /Choose a JPG, JPEG, PNG, WebP, or PDF document/,
  );
  assert.throws(
    () =>
      validateVerificationDocumentFile(
        file("large.pdf", "application/pdf", VERIFICATION_DOCUMENT_MAX_BYTES + 1),
      ),
    new RegExp(VERIFICATION_DOCUMENT_SIZE_ERROR.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
});

test("introduction videos accept 200 MB inputs and use the exact over-limit message", () => {
  assert.doesNotThrow(() =>
    validateVerificationVideoSize(file("intro.mp4", "video/mp4", VERIFICATION_VIDEO_MAX_BYTES)),
  );
  assert.equal(VERIFICATION_VIDEO_MAX_BYTES, 200_000_000);
  assert.equal(VERIFICATION_VIDEO_OUTPUT_MAX_BYTES, 25_000_000);
  assert.equal(VERIFICATION_VIDEO_SIZE_ERROR, "Maximum video upload limit is 200 MB.");
  assert.throws(
    () => validateVerificationVideoSize(file("large.mp4", "video/mp4", VERIFICATION_VIDEO_MAX_BYTES + 1)),
    /Maximum video upload limit is 200 MB\./,
  );
});

test("introduction compression keeps a resolution-specific bitrate ladder", () => {
  assert.deepEqual(verificationVideoBitrateTargets(240), {
    maxVideoBitrate: 350_000,
    minVideoBitrate: 150_000,
  });
  assert.deepEqual(verificationVideoBitrateTargets(480), {
    maxVideoBitrate: 950_000,
    minVideoBitrate: 400_000,
  });
  assert.deepEqual(verificationVideoBitrateTargets(1080), {
    maxVideoBitrate: 3_600_000,
    minVideoBitrate: 1_200_000,
  });
});
