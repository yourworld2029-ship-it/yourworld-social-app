import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { hasAdminConsoleAccess } from "@/lib/admin-access-policy";
import { escapeEmailHtml, sendTransactionalEmail } from "@/lib/email.server";
import { sendReviewEmail } from "@/lib/review-email.server";
import { buildVerificationApprovalEmail } from "@/lib/verification-approval-email";
import { buildPublicAppUrl } from "@/lib/public-app-url";
import {
  isNationalAwardCode,
  canRepairNationalAwardEvidence,
  NATIONAL_AWARD_TERMS_VERSION,
  NATIONAL_AWARD_OPTIONS,
  type NationalAwardCode,
  type NationalAwardEvidence,
  type NationalAwardEvidenceKind,
  type IndianIdentityProofType,
  type NationalAwardPublicBadge,
  type NationalAwardStatus,
  type NationalAwardVerificationDetails,
} from "@/lib/national-award";
import {
  countryCodeForSportsCountry,
  isIndianIdentityProofType,
} from "@/lib/sports-country";
import {
  VERIFICATION_DOCUMENT_MAX_BYTES,
  VERIFICATION_DOCUMENT_SIZE_ERROR,
  VERIFICATION_VIDEO_OUTPUT_MAX_BYTES,
  VERIFICATION_VIDEO_OUTPUT_SIZE_ERROR,
} from "@/lib/verification-upload-rules";
import {
  appendIntroductionRemovalNote,
  buildPublicIntroductionReelPost,
  getNationalAwardIntroductionReviewCandidates,
  getNationalAwardIntroductionRemovalTargets,
  isNationalAwardIntroductionPath,
  LEGACY_NATIONAL_AWARD_INTRO_REEL_PATH,
  NATIONAL_AWARD_INTRODUCTION_PATH,
  rejectedIntroductionPostPatch,
} from "@/lib/verification-intro-storage";

const evidenceBucket = "national-award-evidence";
const maxCertificateSize = VERIFICATION_DOCUMENT_MAX_BYTES;
const maxIdentitySize = VERIFICATION_DOCUMENT_MAX_BYTES;
const maxIntroductionSize = VERIFICATION_VIDEO_OUTPUT_MAX_BYTES;
const certificateMimeTypes = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const introductionMimeTypes = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);
const identityMimeTypes = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);

type NationalAwardRow = {
  user_id: string;
  full_name: string;
  father_name: string;
  date_of_birth: string;
  phone_number: string;
  email: string;
  village_town: string;
  district: string;
  state: string;
  country: "India";
  identity_details_confirmed: boolean;
  award_code: string;
  award_year: number;
  certificate_path: string;
  certificate_file_name: string;
  certificate_mime_type: string;
  certificate_size: number;
  introduction_path: string;
  introduction_file_name: string;
  introduction_mime_type: string;
  introduction_size: number;
  indian_identity_proof_path: string | null;
  indian_identity_proof_type: string | null;
  indian_identity_proof_file_name: string | null;
  indian_identity_proof_mime_type: string | null;
  indian_identity_proof_size: number | null;
  review_status: Exclude<NationalAwardStatus, "not_submitted">;
  review_reason: string | null;
  submitted_at: string | null;
};

async function getAdminClient() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

function emptyDetails(): NationalAwardVerificationDetails {
  return {
    fullName: "",
    fatherName: "",
    dateOfBirth: "",
    phoneNumber: "",
    email: "",
    villageTown: "",
    district: "",
    state: "",
    country: "India",
    identityDetailsConfirmed: false,
    awardCode: "",
    awardYear: "",
    indianIdentityProofType: "",
    indianIdentityProof: null,
    certificate: null,
    introductionVideo: null,
    status: "not_submitted",
    reviewReason: null,
    submittedAt: null,
  };
}

function evidenceFromRow(
  path: string,
  name: string,
  mimeType: string,
  size: number,
): NationalAwardEvidence {
  return { path, name, mimeType, size: Number(size) };
}

function mapRow(row: NationalAwardRow | null): NationalAwardVerificationDetails {
  if (!row) return emptyDetails();

  return {
    fullName: row.full_name,
    fatherName: row.father_name,
    dateOfBirth: row.date_of_birth,
    phoneNumber: row.phone_number,
    email: row.email,
    villageTown: row.village_town,
    district: row.district,
    state: row.state,
    country: "India",
    identityDetailsConfirmed: row.identity_details_confirmed,
    awardCode: isNationalAwardCode(row.award_code) ? row.award_code : "",
    awardYear: String(row.award_year),
    indianIdentityProofType: isIndianIdentityProofType(row.indian_identity_proof_type)
      ? row.indian_identity_proof_type
      : "",
    indianIdentityProof:
      row.indian_identity_proof_path &&
      row.indian_identity_proof_file_name &&
      row.indian_identity_proof_mime_type &&
      row.indian_identity_proof_size
        ? evidenceFromRow(
            row.indian_identity_proof_path,
            row.indian_identity_proof_file_name,
            row.indian_identity_proof_mime_type,
            row.indian_identity_proof_size,
          )
        : null,
    certificate: evidenceFromRow(
      row.certificate_path,
      row.certificate_file_name,
      row.certificate_mime_type,
      row.certificate_size,
    ),
    introductionVideo: evidenceFromRow(
      row.introduction_path,
      row.introduction_file_name,
      row.introduction_mime_type,
      row.introduction_size,
    ),
    status: row.review_status,
    reviewReason: row.review_reason,
    submittedAt: row.submitted_at,
  };
}

export const getNationalAwardVerificationDetails = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const admin = await getAdminClient();
    const { data, error } = await admin
      .from("national_award_verifications")
      .select("*")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(`Could not load National Award Verification: ${error.message}`);
    return mapRow((data as NationalAwardRow | null) ?? null);
  });

export const assertNationalAwardEvidenceEditable = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => z.object({ kind: z.enum(["certificate", "introduction", "identity"]) }).parse(data))
  .handler(async ({ data, context }) => {
    const admin = await getAdminClient();
    const { data: application, error } = await admin
      .from("national_award_verifications")
      .select("review_status,review_reason")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);

    const status = application?.review_status;
    if (status && status !== "draft" && status !== "rejected") {
      throw new Error("National Award evidence is locked while verification is under review or approved.");
    }
    if (
      status === "rejected" &&
      !canRepairNationalAwardEvidence(application?.review_reason, data.kind)
    ) {
      throw new Error("Only the evidence mentioned in the review request can be changed.");
    }
    return { allowed: true };
  });

const submissionFieldsSchema = z.object({
  fullName: z.string().trim().min(1).max(120),
  fatherName: z.string().trim().min(1).max(120),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  phoneNumber: z
    .string()
    .trim()
    .regex(/^\+?[0-9()\s.-]{7,24}$/)
    .refine((value) => value.replace(/\D/g, "").length >= 7 && value.replace(/\D/g, "").length <= 15),
  email: z.string().trim().email().max(254),
  villageTown: z.string().trim().min(1).max(120),
  district: z.string().trim().min(1).max(120),
  state: z.string().trim().min(1).max(120),
  identityDetailsConfirmed: z.literal(true),
  awardCode: z.string().refine(isNationalAwardCode, "Select a valid National Award."),
  awardYear: z.coerce.number().int().min(1947).max(2026),
  indianIdentityProofType: z.string().refine(
    isIndianIdentityProofType,
    "Select Aadhaar, Indian Passport, or Voter ID.",
  ),
  indianIdentityProofPath: z.string().min(1).max(512),
  indianIdentityProofFileName: z.string().trim().min(1).max(255),
  certificatePath: z.string().min(1).max(512),
  certificateFileName: z.string().trim().min(1).max(255),
  introductionPath: z.string().min(1).max(512),
  introductionFileName: z.string().trim().min(1).max(255),
});

const submissionSchema = submissionFieldsSchema.extend({
  termsAccepted: z.literal(true),
});

async function findStoredEvidence(
  admin: Awaited<ReturnType<typeof getAdminClient>>,
  userId: string,
  kind: NationalAwardEvidenceKind,
  path: string,
) {
  const expectedPath = `${userId}/${kind}/evidence`;
  if (path !== expectedPath) {
    throw new Error("The uploaded evidence does not belong to this account.");
  }

  if (kind === "introduction" && !isNationalAwardIntroductionPath(userId, path)) {
    throw new Error("The Award Introduction video path is invalid.");
  }
  const bucket = kind === "introduction" ? "reels" : evidenceBucket;
  const { data, error } = await admin.storage
    .from(bucket)
    .list(`${userId}/${kind}`, { limit: 20, search: "evidence" });
  if (error) throw new Error(`Could not confirm uploaded evidence: ${error.message}`);

  const file = data?.find((entry) => entry.name === "evidence");
  if (!file) throw new Error("Upload the required verification evidence before submitting.");

  const metadata = (file.metadata ?? {}) as Record<string, unknown>;
  const mimeType = String(metadata.mimetype ?? metadata.contentType ?? "");
  const size = Number(metadata.size ?? 0);
  const allowedTypes =
    kind === "certificate"
      ? certificateMimeTypes
      : kind === "identity"
        ? identityMimeTypes
        : introductionMimeTypes;
  const maxSize =
    kind === "certificate"
      ? maxCertificateSize
      : kind === "identity"
        ? maxIdentitySize
        : maxIntroductionSize;

  if (!allowedTypes.has(mimeType) || !Number.isFinite(size) || size <= 0 || size > maxSize) {
    throw new Error(
      size > maxSize
        ? kind === "introduction"
          ? VERIFICATION_VIDEO_OUTPUT_SIZE_ERROR
          : VERIFICATION_DOCUMENT_SIZE_ERROR
        : kind === "certificate"
          ? "Use a PDF, JPG, PNG, or WebP certificate."
          : kind === "identity"
            ? "Use Aadhaar, Indian Passport, or Voter ID as a PDF, JPG, PNG, or WebP."
            : "Use an MP4, WebM, or MOV introduction video.",
    );
  }

  return {
    path,
    mimeType,
    size,
  };
}

async function storageObjectExists(
  admin: Awaited<ReturnType<typeof getAdminClient>>,
  bucket: string,
  path: string,
) {
  const separator = path.lastIndexOf("/");
  const directory = separator < 0 ? "" : path.slice(0, separator);
  const fileName = separator < 0 ? path : path.slice(separator + 1);
  const { data, error } = await admin.storage
    .from(bucket)
    .list(directory, { limit: 100, search: fileName });
  if (error) throw new Error(`Could not check verification video storage: ${error.message}`);
  return data?.some((entry) => entry.name === fileName) === true;
}

async function ensureNationalAwardIntroductionInReels(
  admin: Awaited<ReturnType<typeof getAdminClient>>,
  userId: string,
  sourcePath: string,
) {
  const canonicalPath = NATIONAL_AWARD_INTRODUCTION_PATH(userId);
  if (sourcePath !== canonicalPath) {
    throw new Error("The Award Introduction video path is invalid.");
  }

  const legacyReelPath = LEGACY_NATIONAL_AWARD_INTRO_REEL_PATH(userId);
  const canonicalExists = await storageObjectExists(admin, "reels", canonicalPath);
  if (!canonicalExists) {
    const legacyReelExists = await storageObjectExists(admin, "reels", legacyReelPath);
    const privateSourceExists = await storageObjectExists(admin, evidenceBucket, canonicalPath);
    const sourceBucket = legacyReelExists ? "reels" : privateSourceExists ? evidenceBucket : null;
    const sourcePath = legacyReelExists ? legacyReelPath : privateSourceExists ? canonicalPath : null;
    if (!sourceBucket || !sourcePath) {
      throw new Error("Upload the required verification evidence before submitting.");
    }
    const { data: source, error: downloadError } = await admin.storage
      .from(sourceBucket)
      .download(sourcePath);
    if (downloadError || !source) {
      throw new Error(downloadError?.message ?? "The Award Introduction video is unavailable.");
    }
    const { error: uploadError } = await admin.storage.from("reels").upload(canonicalPath, source, {
      cacheControl: "86400",
      contentType: source.type || "video/mp4",
      upsert: true,
    });
    if (uploadError) throw new Error(uploadError.message);
  }

  // Remove only the two known legacy copies of this applicant's intro.
  const [{ error: privateCleanupError }, { error: legacyReelCleanupError }] = await Promise.all([
    admin.storage.from(evidenceBucket).remove([canonicalPath]),
    admin.storage.from("reels").remove([legacyReelPath]),
  ]);
  if (privateCleanupError || legacyReelCleanupError) {
    throw new Error(
      privateCleanupError?.message ??
        legacyReelCleanupError?.message ??
        "Could not remove the old introduction video copy.",
    );
  }
  const { error: legacyPostHideError } = await admin
    .from("posts")
    .update(rejectedIntroductionPostPatch)
    .eq("user_id", userId)
    .eq("kind", "reel")
    .eq("media_url", legacyReelPath);
  if (legacyPostHideError) throw new Error(legacyPostHideError.message);
  return canonicalPath;
}

function validateDateOfBirth(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value ||
    value > new Date().toISOString().slice(0, 10)
  ) {
    throw new Error("Enter a valid date of birth that is not in the future.");
  }
}

type SubmissionFields = z.infer<typeof submissionFieldsSchema>;

async function assertRejectedAwardCorrectionChangesOnlyFlaggedEvidence(
  admin: Awaited<ReturnType<typeof getAdminClient>>,
  userId: string,
  data: SubmissionFields,
) {
  const { data: existing, error } = await admin
    .from("national_award_verifications")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (existing?.review_status !== "rejected") return;

  const unchangedFields: Array<[unknown, unknown]> = [
    [data.fullName.trim(), existing.full_name],
    [data.fatherName.trim(), existing.father_name],
    [data.dateOfBirth, existing.date_of_birth],
    [data.phoneNumber.trim(), existing.phone_number],
    [data.email.trim().toLowerCase(), existing.email],
    [data.villageTown.trim(), existing.village_town],
    [data.district.trim(), existing.district],
    [data.state.trim(), existing.state],
    [data.identityDetailsConfirmed, existing.identity_details_confirmed],
    [data.awardCode, existing.award_code],
    [data.awardYear, Number(existing.award_year)],
    [data.indianIdentityProofType, existing.indian_identity_proof_type],
  ];
  if (unchangedFields.some(([submitted, saved]) => submitted !== saved)) {
    throw new Error("Applicant details are locked; only the requested evidence can be changed.");
  }

  const evidence = [
    {
      kind: "identity" as const,
      path: data.indianIdentityProofPath,
      name: data.indianIdentityProofFileName.trim(),
      savedPath: existing.indian_identity_proof_path,
      savedName: existing.indian_identity_proof_file_name,
    },
    {
      kind: "certificate" as const,
      path: data.certificatePath,
      name: data.certificateFileName.trim(),
      savedPath: existing.certificate_path,
      savedName: existing.certificate_file_name,
    },
    {
      kind: "introduction" as const,
      path: data.introductionPath,
      name: data.introductionFileName.trim(),
      savedPath: existing.introduction_path,
      savedName: existing.introduction_file_name,
    },
  ];
  for (const item of evidence) {
    if (
      !canRepairNationalAwardEvidence(existing.review_reason, item.kind) &&
      (item.path !== item.savedPath || item.name !== item.savedName)
    ) {
      throw new Error("Only the evidence mentioned in the review request can be changed.");
    }
  }
}

async function buildNationalAwardRpcArgs(
  admin: Awaited<ReturnType<typeof getAdminClient>>,
  userId: string,
  data: SubmissionFields,
) {
  validateDateOfBirth(data.dateOfBirth);
  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("country")
    .eq("id", userId)
    .maybeSingle();
  if (profileError) throw new Error(profileError.message);
  if (countryCodeForSportsCountry(profile?.country) !== "IN") {
    throw new Error("National Award applications are available only when your selected nationality is India.");
  }
  if (!isIndianIdentityProofType(data.indianIdentityProofType)) {
    throw new Error("Select Aadhaar, Indian Passport, or Voter ID.");
  }
  const [certificate, introduction, identity] = await Promise.all([
    findStoredEvidence(admin, userId, "certificate", data.certificatePath),
    findStoredEvidence(admin, userId, "introduction", data.introductionPath),
    findStoredEvidence(admin, userId, "identity", data.indianIdentityProofPath),
  ]);
  const awardCode = data.awardCode as NationalAwardCode;
  if (!NATIONAL_AWARD_OPTIONS.some((option) => option.value === awardCode)) {
    throw new Error("Select a valid National Award.");
  }

  return {
    identityProof: {
      path: identity.path,
      fileName: data.indianIdentityProofFileName,
      mimeType: identity.mimeType,
      size: identity.size,
      type: data.indianIdentityProofType as IndianIdentityProofType,
    },
    rpcArgs: {
      p_user_id: userId,
      p_full_name: data.fullName,
      p_father_name: data.fatherName,
      p_date_of_birth: data.dateOfBirth,
      p_phone_number: data.phoneNumber,
      p_email: data.email,
      p_village_town: data.villageTown,
      p_district: data.district,
      p_state: data.state,
      p_award_code: awardCode,
      p_award_year: data.awardYear,
      p_certificate_path: certificate.path,
      p_certificate_file_name: data.certificateFileName,
      p_certificate_mime_type: certificate.mimeType,
      p_certificate_size: certificate.size,
      p_introduction_path: introduction.path,
      p_introduction_file_name: data.introductionFileName,
      p_introduction_mime_type: introduction.mimeType,
      p_introduction_size: introduction.size,
    },
  };
}

async function persistNationalAwardIdentityProof(
  admin: Awaited<ReturnType<typeof getAdminClient>>,
  userId: string,
  identityProof: {
    path: string;
    fileName: string;
    mimeType: string;
    size: number;
    type: IndianIdentityProofType;
  },
) {
  const { data, error } = await admin
    .from("national_award_verifications")
    .update({
      indian_identity_proof_path: identityProof.path,
      indian_identity_proof_type: identityProof.type,
      indian_identity_proof_file_name: identityProof.fileName,
      indian_identity_proof_mime_type: identityProof.mimeType,
      indian_identity_proof_size: identityProof.size,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", userId)
    .eq("review_status", "draft")
    .select("user_id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("The National Award draft could not store its identity proof.");
}

async function loadSavedNationalAwardDetails(
  admin: Awaited<ReturnType<typeof getAdminClient>>,
  userId: string,
) {
  const { data, error } = await admin
    .from("national_award_verifications")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return mapRow((data as NationalAwardRow | null) ?? null);
}

async function publishNationalAwardIntroductionReel(
  admin: Awaited<ReturnType<typeof getAdminClient>>,
  userId: string,
  sourcePath: string,
) {
  const reelPath = await ensureNationalAwardIntroductionInReels(admin, userId, sourcePath);

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("username")
    .eq("id", userId)
    .maybeSingle();
  if (profileError) throw new Error(profileError.message);
  const caption = `Sports Verification Intro • @${profile?.username?.trim() || "you"}`;
  const { data: existing, error: existingError } = await admin
    .from("posts")
    .select("id,caption,title,is_deleted")
    .eq("user_id", userId)
    .eq("kind", "reel")
    .eq("media_url", reelPath)
    .maybeSingle();
  if (existingError) throw new Error(existingError.message);
  if (existing?.id) {
    if (
      existing.caption !== caption ||
      existing.title !== "Sports Verification Intro" ||
      existing.is_deleted
    ) {
      const { error } = await admin
        .from("posts")
        .update({
          caption,
          title: "Sports Verification Intro",
          is_deleted: false,
        })
        .eq("id", existing.id);
      if (error) throw new Error(error.message);
    }
    const { error: legacyPostHideError } = await admin
      .from("posts")
      .update({ is_deleted: true })
      .eq("user_id", userId)
      .eq("kind", "reel")
      .eq("media_url", LEGACY_NATIONAL_AWARD_INTRO_REEL_PATH(userId));
    if (legacyPostHideError) throw new Error(legacyPostHideError.message);
    return existing.id;
  }

  const legacyReelPath = LEGACY_NATIONAL_AWARD_INTRO_REEL_PATH(userId);
  const { data: legacyPost, error: legacyPostError } = await admin
    .from("posts")
    .select("id")
    .eq("user_id", userId)
    .eq("kind", "reel")
    .eq("media_url", legacyReelPath)
    .maybeSingle();
  if (legacyPostError) throw new Error(legacyPostError.message);
  if (legacyPost?.id) {
    const { error } = await admin
      .from("posts")
      .update({
        media_url: reelPath,
        caption,
        title: "Sports Verification Intro",
        is_deleted: false,
      })
      .eq("id", legacyPost.id);
    if (error) throw new Error(error.message);
    return legacyPost.id;
  }

  const { data: created, error: insertError } = await admin
    .from("posts")
    .insert(buildPublicIntroductionReelPost(userId, reelPath, caption))
    .select("id")
    .single();
  if (insertError) {
    const { data: raced } = await admin
      .from("posts")
      .select("id,caption,title,is_deleted")
      .eq("user_id", userId)
      .eq("kind", "reel")
      .eq("media_url", reelPath)
      .maybeSingle();
    if (raced?.id) {
      const { error: racedUpdateError } = await admin
        .from("posts")
        .update({
          caption,
          title: "Sports Verification Intro",
          is_deleted: false,
        })
        .eq("id", raced.id);
      if (racedUpdateError) throw new Error(racedUpdateError.message);
      return raced.id;
    }
    throw new Error(insertError.message);
  }
  return created.id;
}

export const saveNationalAwardVerificationDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => submissionFieldsSchema.parse(data))
  .handler(async ({ data, context }) => {
    const admin = await getAdminClient();
    await assertRejectedAwardCorrectionChangesOnlyFlaggedEvidence(
      admin,
      context.userId,
      data,
    );
    await ensureNationalAwardIntroductionInReels(
      admin,
      context.userId,
      data.introductionPath,
    );
    const { rpcArgs, identityProof } = await buildNationalAwardRpcArgs(
      admin,
      context.userId,
      data,
    );
    const { data: status, error } = await admin.rpc(
      "save_national_award_verification_draft",
      rpcArgs,
    );
    if (error) throw new Error(error.message);
    if (status !== "draft") {
      throw new Error("National Award Verification details could not be saved.");
    }
    await persistNationalAwardIdentityProof(admin, context.userId, identityProof);
    return loadSavedNationalAwardDetails(admin, context.userId);
  });

export const submitNationalAwardVerification = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => submissionSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { termsAccepted, ...submissionData } = data;
    const admin = await getAdminClient();
    await assertRejectedAwardCorrectionChangesOnlyFlaggedEvidence(
      admin,
      context.userId,
      submissionData,
    );
    await ensureNationalAwardIntroductionInReels(
      admin,
      context.userId,
      submissionData.introductionPath,
    );
    const { rpcArgs, identityProof } = await buildNationalAwardRpcArgs(
      admin,
      context.userId,
      submissionData,
    );
    const { data: draftStatus, error: draftError } = await admin.rpc(
      "save_national_award_verification_draft",
      rpcArgs,
    );
    if (draftError) throw new Error(draftError.message);
    if (draftStatus !== "draft") {
      throw new Error("National Award Verification details could not be prepared for submission.");
    }
    await persistNationalAwardIdentityProof(admin, context.userId, identityProof);
    await publishNationalAwardIntroductionReel(
      admin,
      context.userId,
      submissionData.introductionPath,
    );
    const { data: status, error } = await admin.rpc(
      "submit_national_award_verification",
      {
        ...rpcArgs,
        p_terms_accepted: termsAccepted,
        p_terms_version: NATIONAL_AWARD_TERMS_VERSION,
      },
    );
    if (error) throw new Error(error.message);
    if (status !== "pending") {
      throw new Error("National Award Verification could not be submitted.");
    }

    return loadSavedNationalAwardDetails(admin, context.userId);
  });

function requireAdminStepUp(claims: unknown) {
  const aal = (claims as { aal?: string } | null | undefined)?.aal ?? "aal1";
  if (aal !== "aal2") {
    throw new Error(
      "Admin MFA is required. Complete the two-step verification challenge and try again.",
    );
  }
}

async function requireNationalAwardAdmin(userId: string, claims: unknown) {
  const admin = await getAdminClient();
  const email = (claims as { email?: string } | null | undefined)?.email;
  if (!hasAdminConsoleAccess(email, null)) {
    const { data, error } = await admin
      .from("user_roles")
      .select("role")
      .eq("user_id", userId)
      .eq("role", "admin")
      .maybeSingle();
    if (error || !hasAdminConsoleAccess(email, data?.role)) {
      throw new Error("Forbidden: National Award Verification admin access is required.");
    }
  }
  requireAdminStepUp(claims);
  return admin;
}

async function createNationalAwardIntroductionReviewUrl(
  admin: Awaited<ReturnType<typeof getAdminClient>>,
  userId: string,
  path: string,
) {
  if (!isNationalAwardIntroductionPath(userId, path)) {
    throw new Error("The Award Introduction video path is invalid.");
  }
  for (const candidate of getNationalAwardIntroductionReviewCandidates(userId)) {
    const { data, error } = await admin.storage
      .from(candidate.bucket)
      .createSignedUrl(candidate.path, 300);
    if (!error && data?.signedUrl) return data.signedUrl;
  }
  throw new Error("Could not create a secure link for the Award Introduction video.");
}

export const listNationalAwardVerificationApplications = createServerFn({
  method: "POST",
})
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const admin = await requireNationalAwardAdmin(context.userId, context.claims);
    const { data, error } = await admin
      .from("national_award_verifications")
      .select("*")
      .in("review_status", ["pending", "pending_verification"])
      .not("submitted_at", "is", null)
      .order("submitted_at", { ascending: true })
      .limit(100);
    if (error) throw new Error(`Could not load Award Verification requests: ${error.message}`);

    const applications = await Promise.all(
      ((data ?? []) as NationalAwardRow[]).map(async (row) => {
        const [certificateResult, introductionResult, identityProofResult] = await Promise.all([
          admin.storage
            .from(evidenceBucket)
            .createSignedUrl(row.certificate_path, 300),
          createNationalAwardIntroductionReviewUrl(
            admin,
            row.user_id,
            row.introduction_path,
          ),
          row.indian_identity_proof_path
            ? admin.storage
                .from(evidenceBucket)
                .createSignedUrl(row.indian_identity_proof_path, 300)
            : Promise.resolve({ data: null, error: null }),
        ]);
        if (
          certificateResult.error ||
          identityProofResult.error
        ) {
          throw new Error("Could not create secure links for the submitted evidence.");
        }

        return {
          userId: row.user_id,
          fullName: row.full_name,
          fatherName: row.father_name,
          dateOfBirth: row.date_of_birth,
          phoneNumber: row.phone_number,
          email: row.email,
          villageTown: row.village_town,
          district: row.district,
          state: row.state,
          country: "India" as const,
          awardCode: row.award_code as NationalAwardCode,
          awardYear: row.award_year,
          status: row.review_status,
          reviewReason: row.review_reason,
          submittedAt: row.submitted_at,
          certificateName: row.certificate_file_name,
          certificateUrl: certificateResult.data.signedUrl,
          introductionName: row.introduction_file_name,
          introductionUrl: introductionResult,
          indianIdentityProofType: row.indian_identity_proof_type,
          indianIdentityProofName: row.indian_identity_proof_file_name,
          indianIdentityProofUrl: identityProofResult.data?.signedUrl ?? null,
        };
      }),
    );

    return { applications };
  });

const reviewSchema = z.object({
  applicantUserId: z.string().uuid(),
  action: z.enum(["approve", "reject"]),
  reason: z.string().trim().max(1000).optional().nullable(),
  identityProofConfirmed: z.boolean().optional(),
});

async function cleanupRejectedNationalAwardIntroduction(
  admin: Awaited<ReturnType<typeof getAdminClient>>,
  userId: string,
  path: string,
) {
  if (!isNationalAwardIntroductionPath(userId, path)) {
    throw new Error("The Award Introduction video path is invalid.");
  }
  const reelPaths = [path, LEGACY_NATIONAL_AWARD_INTRO_REEL_PATH(userId)];
  const { error: postError } = await admin
    .from("posts")
    .update(rejectedIntroductionPostPatch)
    .eq("user_id", userId)
    .eq("kind", "reel")
    .in("media_url", reelPaths);
  if (postError) throw new Error(`Could not hide the rejected Award Introduction Reel: ${postError.message}`);

  const removals = await Promise.all(
    getNationalAwardIntroductionRemovalTargets(userId).map(({ bucket, path: targetPath }) =>
      admin.storage.from(bucket).remove([targetPath]),
    ),
  );
  const removalError = removals.find((result) => result.error)?.error;
  if (removalError) {
    throw new Error(`Could not remove the rejected Award Introduction video: ${removalError.message}`);
  }
}

export const reviewNationalAwardVerification = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => reviewSchema.parse(data))
  .handler(async ({ data, context }) => {
    const admin = await requireNationalAwardAdmin(context.userId, context.claims);
    const submittedReason = data.reason?.trim() || null;
    const reason =
      data.action === "reject"
        ? appendIntroductionRemovalNote(submittedReason)
        : submittedReason;
    let approvalProfileName = "";
    let approvalBadgeTitle = "";
    let approvalAvatarUrl: string | null = null;
    let approvalCountry: string | null = null;
    if (data.action === "reject" && !submittedReason) {
      throw new Error("A reason is required when rejecting an Award Verification request.");
    }
    let rejectionApplication: NationalAwardRow | null = null;
    if (data.action === "reject") {
      const { data: application, error: applicationError } = await admin
        .from("national_award_verifications")
        .select("*")
        .eq("user_id", data.applicantUserId)
        .maybeSingle();
      if (applicationError) throw new Error(applicationError.message);
      if (!application) throw new Error("This National Award Verification request was not found.");
      rejectionApplication = application as NationalAwardRow;
      if (!["pending", "pending_verification"].includes(rejectionApplication.review_status)) {
        const cleanupWasRequested =
          rejectionApplication.review_status === "rejected" &&
          Boolean(
            rejectionApplication.review_reason
              ?.toLowerCase()
              .includes("introduction video was removed after rejection"),
          );
        if (!cleanupWasRequested) {
          throw new Error("This National Award Verification request is no longer pending.");
        }
        await cleanupRejectedNationalAwardIntroduction(
          admin,
          data.applicantUserId,
          rejectionApplication.introduction_path,
        );
        return {
          status: "rejected" as const,
          reason: rejectionApplication.review_reason,
          emailSent: false,
          emailReason: "No new notification was sent during cleanup retry.",
        };
      }
    }
    if (data.action === "approve") {
      const { data: application, error: applicationError } = await admin
        .from("national_award_verifications")
        .select("*")
        .eq("user_id", data.applicantUserId)
        .in("review_status", ["pending", "pending_verification"])
        .maybeSingle();
      if (applicationError) throw new Error(applicationError.message);
      if (!application) throw new Error("This National Award Verification request is no longer pending.");
      const awardOption = NATIONAL_AWARD_OPTIONS.find(
        (option) => option.value === application.award_code,
      );
      if (!awardOption) {
        throw new Error("The selected National Award could not be identified for the approval email.");
      }
      approvalBadgeTitle = awardOption.label;

      const { data: applicantProfile, error: applicantProfileError } = await admin
        .from("profiles")
        .select("country,display_name,username,avatar_url")
        .eq("id", data.applicantUserId)
        .maybeSingle();
      if (applicantProfileError) throw new Error(applicantProfileError.message);
      approvalAvatarUrl = applicantProfile?.avatar_url ?? null;
      approvalCountry = applicantProfile?.country ?? null;
      approvalProfileName =
        applicantProfile?.display_name?.trim() ||
        applicantProfile?.username?.trim() ||
        application.full_name.trim() ||
        "YourWorld Creator";
      if (countryCodeForSportsCountry(applicantProfile?.country) !== "IN") {
        throw new Error("National Award approval requires India as the selected nationality.");
      }
      if (
        !application.indian_identity_proof_path ||
        !isIndianIdentityProofType(application.indian_identity_proof_type)
      ) {
        throw new Error("Aadhaar, an Indian Passport, or Voter ID is required before approval.");
      }
      if (data.identityProofConfirmed !== true) {
        throw new Error("Confirm that the uploaded identity proof is Indian-issued before approval.");
      }
      const identity = await findStoredEvidence(
        admin,
        data.applicantUserId,
        "identity",
        application.indian_identity_proof_path,
      );
      if (
        identity.mimeType !== application.indian_identity_proof_mime_type ||
        identity.size !== Number(application.indian_identity_proof_size)
      ) {
        throw new Error("The Indian identity proof no longer matches its private upload.");
      }
    }

    const { data: status, error } = await admin.rpc(
      "review_national_award_verification",
      {
        p_user_id: data.applicantUserId,
        p_admin_user_id: context.userId,
        p_action: data.action,
        p_reason: reason,
      },
    );
    if (error) throw new Error(error.message);
    if (status !== "approved" && status !== "rejected") {
      throw new Error("The Award Verification request could not be reviewed.");
    }
    if (status === "rejected" && rejectionApplication) {
      await cleanupRejectedNationalAwardIntroduction(
        admin,
        data.applicantUserId,
        rejectionApplication.introduction_path,
      );
    }
    let emailSent = false;
    let emailReason = "Applicant has no confirmed email address.";
    const { data: applicantAuth, error: applicantAuthError } =
      await admin.auth.admin.getUserById(data.applicantUserId);
    if (applicantAuthError && status === "approved") {
      console.warn("[national-award] Could not retrieve applicant email for the review update.");
    } else if (status === "rejected" || (applicantAuth.user?.email && applicantAuth.user.email_confirmed_at)) {
      const approved = status === "approved";
      let subject = "Your YourWorld National Award verification needs attention";
      let text = `Your National Award Verification was not approved. Reviewer note: ${reason ?? "Please review your application in YourWorld."}`;
      let html = `<p>${escapeEmailHtml(text)}</p><p>Open YourWorld to review your Award Verification.</p><p>— YourWorld Creator Admin</p>`;
      if (approved) {
        const approvalEmail = buildVerificationApprovalEmail({
          profileName: approvalProfileName,
          badgeKind: "award",
          badgeTitle: approvalBadgeTitle,
          quotaTier: "special",
          country: approvalCountry,
          avatarUrl: approvalAvatarUrl,
          profileUrl: buildPublicAppUrl(`/u/${encodeURIComponent(data.applicantUserId)}`),
        });
        subject = `Your YourWorld ${approvalEmail.badgeTitle} badge is approved`;
        text = approvalEmail.text;
        html = approvalEmail.html;
      }
      const result = approved ? await sendTransactionalEmail({
        to: applicantAuth.user?.email,
        subject,
        text,
        html,
      }) : await sendReviewEmail({
        eventKey: `award:${data.applicantUserId}:${crypto.randomUUID()}`,
        userId: data.applicantUserId,
        subject,
        text,
        html,
      });
      emailSent = result.sent;
      if (!result.sent) {
        emailReason = result.reason;
        console.warn("[national-award] Applicant status email was not sent.");
      }
    }
    return { status, reason, emailSent, emailReason };
  });

export type { NationalAwardPublicBadge };