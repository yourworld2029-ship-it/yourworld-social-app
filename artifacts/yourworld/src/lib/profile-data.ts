import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SetPostPinBody, SetPostPinResponse } from "@workspace/api-zod";
import { supabase } from "@/integrations/supabase/client";
import { optimizeProfileAvatarUpload } from "@/lib/profile-avatar-optimization";
import { normalizeSupabaseProjectUrl } from "@/integrations/supabase/url";
import { STORAGE_BUCKETS, uploadWithProgress, type ProgressFn } from "@/lib/storage-upload";
import { resolveMediaUrl, type DbPost } from "@/lib/social-data";
import { announcePostDeleted, isPostDeleted } from "@/lib/post-deletion";
import { writeCompat } from "@/lib/supabase-compat";
import {
  clearOwnProfileCache,
  profileFromRow,
  readOwnProfileCache,
  requestOwnProfileRow,
  writeOwnProfileCache,
} from "@/lib/own-profile-cache";
import type { OwnerProfileCacheSnapshot } from "@/lib/profile-cache";
import { isEvidenceFlaggedForReview } from "@/lib/verification-review";
import {
  VERIFICATION_DOCUMENT_MAX_BYTES,
  VERIFICATION_VIDEO_OUTPUT_MAX_BYTES,
  VERIFICATION_VIDEO_OUTPUT_SIZE_ERROR,
  validateVerificationDocumentFile,
  validateVerificationVideoSize,
} from "@/lib/verification-upload-rules";
import {
  optimizeVerificationDocumentImage,
  optimizeVerificationIntroductionVideo,
} from "@/lib/verification-media-optimization";
import {
  countProfileMediaRows,
  fetchCompleteProfilePosts,
  fetchProfilePostCount,
  isActiveProfileMedia,
} from "@/lib/profile-posts";
import {
  isSportsIdentityCategory,
  normalizeNormalProfileCategories,
} from "@/lib/profile-category";
import {
  isIndiaSportsCountry,
  isIndianIdentityProofType,
  type IndianIdentityProofType,
} from "@/lib/sports-country";

export type MyProfile = {
  id: string;
  username: string;
  display_name: string;
  bio: string;
  country: string;
  country_change_count: number;
  country_locked: boolean;
  category: string;
  normal_categories: string[];
  location: string;
  website: string;
  avatar_url: string | null;
  cover_url: string | null;
  is_verified: boolean;
  verification_requested: boolean;
};

export type MyProfileEdit = {
  name: string;
  username: string;
  country?: string;
  countryChangeCount?: number;
  countryLocked?: boolean;
  category: string;
  normalCategories: string[];
  bio: string;
  location?: string;
  website?: string;
  avatarUrl?: string;
  coverUrl?: string;
  avatarFile?: File;
  coverFile?: File;
  verificationRequested?: boolean;
  isVerified?: boolean;
};

export type SportsDocument = {
  path: string;
  name: string;
  mimeType: string;
  size: number | null;
  updatedAt: string | null;
};

export type SportsVerificationEvidenceKind =
  | "sportsCertificate"
  | "passportFirstPage"
  | "passportLastPage"
  | "passportVisaStampPage"
  | "passportVisaStampPage2"
  | "tournamentPhoto"
  | "indianIdentityProof";

export type SportsVerificationEvidence = {
  path: string;
  name: string;
  mimeType: string;
  size: number | null;
  updatedAt: string | null;
};

export type SportsVerificationDetails = {
  fullName: string;
  fatherName: string;
  dateOfBirth: string;
  address: string;
  passportNumber: string;
  certificateNumber: string;
  identityDetailsConfirmed: boolean;
  villageTown: string;
  district: string;
  state: string;
  country: string;
  indianIdentityProofType: IndianIdentityProofType | "";
  mobileNumber: string;
  email: string;
  reviewStatus?: "not_submitted" | "pending" | "approved" | "rejected" | "correction_requested";
  upgradeToInternational?: boolean;
  reviewReason?: string | null;
  submittedAt?: string | null;
  sportsCertificate: SportsVerificationEvidence | null;
  passportFirstPage: SportsVerificationEvidence | null;
  passportLastPage: SportsVerificationEvidence | null;
  passportVisaStampPage: SportsVerificationEvidence | null;
  passportVisaStampPage2: SportsVerificationEvidence | null;
  tournamentPhoto: SportsVerificationEvidence | null;
  indianIdentityProof: SportsVerificationEvidence | null;
};

export type ForeignSportsAddress = {
  streetAddress: string;
  postalCode: string;
};

const FOREIGN_STREET_LABEL = "Street Address / Apartment:";
const FOREIGN_POSTAL_LABEL = "Postal / Zip Code:";

export function parseForeignSportsAddress(address: string): ForeignSportsAddress {
  const lines = address.split(/\r?\n/);
  const streetLine = lines.find((line) => line.startsWith(FOREIGN_STREET_LABEL));
  const postalLine = lines.find((line) => line.startsWith(FOREIGN_POSTAL_LABEL));
  if (!streetLine && !postalLine) {
    return { streetAddress: address, postalCode: "" };
  }
  return {
    streetAddress: streetLine?.slice(FOREIGN_STREET_LABEL.length).trim() ?? "",
    postalCode: postalLine?.slice(FOREIGN_POSTAL_LABEL.length).trim() ?? "",
  };
}

export function serializeForeignSportsAddress(address: ForeignSportsAddress): string {
  const streetAddress = address.streetAddress.trim();
  const postalCode = address.postalCode.trim();
  if (!streetAddress && !postalCode) return "";
  return [
    `${FOREIGN_STREET_LABEL} ${streetAddress}`,
    `${FOREIGN_POSTAL_LABEL} ${postalCode}`,
  ].join("\n");
}

type StorageDocument = {
  id: string | null;
  name: string;
  metadata?: { mimetype?: string; size?: number };
  updated_at?: string | null;
  created_at?: string | null;
};

const empty: MyProfile = {
  id: "",
  username: "",
  display_name: "",
  bio: "",
  country: "",
  country_change_count: 0,
  country_locked: false,
  category: "",
  normal_categories: [],
  location: "",
  website: "",
  avatar_url: null,
  cover_url: null,
  is_verified: false,
  verification_requested: false,
};

async function signedIfNeeded(url: string | null) {
  if (!url) return null;
  return resolveMediaUrl(url, "avatars");
}

async function requireDocumentOwner(ownerId: string) {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw new Error(error.message);
  if (data.session?.user.id !== ownerId) {
    throw new Error("Only the document owner can access sports documents.");
  }
}

const lockedSportsVerificationStatuses = new Set(["pending", "approved"]);

type InternationalUpgradePassportKind =
  | "passportFirstPage"
  | "passportLastPage"
  | "passportVisaStampPage"
  | "passportVisaStampPage2";
type SportsCorrectionEvidenceKind = SportsVerificationEvidenceKind | "sportsIntroduction";
const sportsEvidenceKinds: readonly SportsVerificationEvidenceKind[] = [
  "sportsCertificate",
  "passportFirstPage",
  "passportLastPage",
  "passportVisaStampPage",
  "passportVisaStampPage2",
  "tournamentPhoto",
  "indianIdentityProof",
];
const sportsCorrectionEvidenceKinds: readonly SportsCorrectionEvidenceKind[] = [
  ...sportsEvidenceKinds,
  "sportsIntroduction",
];

async function requireMutableSportsVerification(
  ownerId: string,
  internationalUpgradePassportKind?: InternationalUpgradePassportKind,
  correctionEvidenceKind?: SportsCorrectionEvidenceKind,
) {
  await requireDocumentOwner(ownerId);

  const [{ data: profile, error: profileError }, { data: details, error: detailsError }] =
    await Promise.all([
      supabase
        .from("profiles")
        .select("is_verified,verification_requested,bio")
        .eq("id", ownerId)
        .maybeSingle(),
      supabase
        .from("sports_verification_details")
        .select("review_status,review_reason")
        .eq("user_id", ownerId)
        .maybeSingle(),
    ]);

  if (profileError) throw new Error(profileError.message);
  if (detailsError) throw new Error(detailsError.message);
  const status = String(details?.review_status ?? "not_submitted");
  const nationalInternationalUpgrade =
    internationalUpgradePassportKind !== undefined &&
    profile?.is_verified === true &&
    profile.verification_requested !== true &&
    /\brepresentation\s*:\s*national\b/i.test(profile.bio ?? "") &&
    ["approved", "rejected", "correction_requested"].includes(status);
  if (nationalInternationalUpgrade) return status;
  if (
    (status === "rejected" || status === "correction_requested") &&
    (!correctionEvidenceKind ||
      !isEvidenceFlaggedForReview(
        details?.review_reason,
        correctionEvidenceKind,
        sportsCorrectionEvidenceKinds,
      ))
  ) {
    throw new Error("Only the evidence mentioned in the review request can be changed.");
  }
  if (
    profile?.is_verified === true ||
    profile?.verification_requested === true ||
    lockedSportsVerificationStatuses.has(status)
  ) {
    throw new Error("Sports Verification files are locked while this request is under review or approved.");
  }
  return status;
}

function evidenceFromPath(
  path: string | null,
  kind: SportsVerificationEvidenceKind,
): SportsVerificationEvidence | null {
  if (!path) return null;
  return {
    path,
    name: path.split("/").at(-1) || kind,
    mimeType: "application/octet-stream",
    size: null,
    updatedAt: null,
  };
}

function emptySportsVerificationDetails(email = "", mobileNumber = ""): SportsVerificationDetails {
  return {
    fullName: "",
    fatherName: "",
    dateOfBirth: "",
    address: "",
    passportNumber: "",
    certificateNumber: "",
    identityDetailsConfirmed: false,
    villageTown: "",
    district: "",
    state: "",
    country: "",
    indianIdentityProofType: "",
    mobileNumber,
    email,
    reviewStatus: "not_submitted",
    upgradeToInternational: false,
    reviewReason: null,
    submittedAt: null,
    sportsCertificate: null,
    passportFirstPage: null,
    passportLastPage: null,
    passportVisaStampPage: null,
    passportVisaStampPage2: null,
    tournamentPhoto: null,
    indianIdentityProof: null,
  };
}

export async function getSportsVerificationDetails(ownerId: string): Promise<SportsVerificationDetails> {
  await requireDocumentOwner(ownerId);
  const { data: sessionData } = await supabase.auth.getSession();
  const sessionEmail = sessionData.session?.user.email ?? "";
  const sessionMobile = sessionData.session?.user.phone ?? "";
  const { data, error } = await supabase
    .from("sports_verification_details")
    .select("*")
    .eq("user_id", ownerId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return emptySportsVerificationDetails(sessionEmail, sessionMobile);
  const savedAddress = parseForeignSportsAddress(data.address ?? "");
  const streetAddress = data.street_address?.trim() || savedAddress.streetAddress;
  const postalCode = data.postal_code?.trim() || savedAddress.postalCode;
  const isIndia = isIndiaSportsCountry(data.country ?? "");

  return {
    fullName: data.full_name ?? "",
    fatherName: data.father_name ?? "",
    dateOfBirth: data.date_of_birth ?? "",
    address: isIndia
      ? data.address ?? ""
      : serializeForeignSportsAddress({ streetAddress, postalCode }),
    passportNumber: data.passport_number ?? "",
    certificateNumber: data.certificate_number ?? "",
    identityDetailsConfirmed: data.identity_details_confirmed === true,
    villageTown: isIndia
      ? data.village_town ?? ""
      : data.city?.trim() || (data.village_town ?? ""),
    district: data.district ?? "",
    state: isIndia
      ? data.state ?? ""
      : data.state_province?.trim() || (data.state ?? ""),
    country: data.country ?? "",
    indianIdentityProofType: isIndianIdentityProofType(data.indian_identity_proof_type)
      ? data.indian_identity_proof_type
      : "",
    mobileNumber: data.mobile_number || sessionMobile,
    email: data.email || sessionEmail,
    reviewStatus:
      data.review_status === "pending" ||
      data.review_status === "approved" ||
      data.review_status === "rejected" ||
      data.review_status === "correction_requested"
        ? data.review_status
        : "not_submitted",
    upgradeToInternational: data.upgrade_to_international === true,
    reviewReason: data.review_reason ?? null,
    submittedAt: data.submitted_at ?? null,
    sportsCertificate: evidenceFromPath(data.sports_certificate_path, "sportsCertificate"),
    passportFirstPage: evidenceFromPath(data.passport_first_page_path, "passportFirstPage"),
    passportLastPage: evidenceFromPath(data.passport_last_page_path, "passportLastPage"),
    passportVisaStampPage: evidenceFromPath(
      data.passport_visa_stamp_page_path,
      "passportVisaStampPage",
    ),
    passportVisaStampPage2: evidenceFromPath(
      data.passport_visa_stamp_page_2_path,
      "passportVisaStampPage2",
    ),
    tournamentPhoto: evidenceFromPath(data.tournament_photo_path, "tournamentPhoto"),
    indianIdentityProof: evidenceFromPath(
      data.indian_identity_proof_path,
      "indianIdentityProof",
    ),
  };
}

export async function getSportsVerificationCountry(ownerId: string): Promise<string> {
  await requireDocumentOwner(ownerId);
  const { data, error } = await supabase
    .from("sports_verification_details")
    .select("country")
    .eq("user_id", ownerId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.country ?? "";
}

export async function saveSportsVerificationDetails(
  ownerId: string,
  details: SportsVerificationDetails,
  internationalUpgradePassportKind?: InternationalUpgradePassportKind,
  correctionEvidenceKind?: SportsVerificationEvidenceKind,
): Promise<SportsVerificationDetails> {
  const reviewStatus = await requireMutableSportsVerification(
    ownerId,
    internationalUpgradePassportKind,
    correctionEvidenceKind,
  );
  if (
    !internationalUpgradePassportKind &&
    correctionEvidenceKind &&
    (reviewStatus === "rejected" || reviewStatus === "correction_requested")
  ) {
    const previous = await getSportsVerificationDetails(ownerId);
    const immutableFields: (keyof SportsVerificationDetails)[] = [
      "fullName",
      "fatherName",
      "dateOfBirth",
      "address",
      "passportNumber",
      "certificateNumber",
      "identityDetailsConfirmed",
      "villageTown",
      "district",
      "state",
      "country",
      "indianIdentityProofType",
      "mobileNumber",
      "email",
    ];
    for (const field of immutableFields) {
      if (details[field] !== previous[field]) {
        throw new Error("Applicant details are locked; only the requested evidence can be changed.");
      }
    }
    for (const kind of sportsEvidenceKinds) {
      if (kind !== correctionEvidenceKind && details[kind]?.path !== previous[kind]?.path) {
        throw new Error("Only the evidence mentioned in the review request can be changed.");
      }
    }
  }
  if (internationalUpgradePassportKind) {
    const evidence = details[internationalUpgradePassportKind];
    const path = evidence?.path ?? null;
    if (
      path &&
      (!path.startsWith(`${ownerId}/sports-verification/${internationalUpgradePassportKind}/`) ||
        path.includes(".."))
    ) {
      throw new Error("Invalid Sports Verification evidence path.");
    }
    const columnByKind: Record<InternationalUpgradePassportKind, string> = {
      passportFirstPage: "passport_first_page_path",
      passportLastPage: "passport_last_page_path",
      passportVisaStampPage: "passport_visa_stamp_page_path",
      passportVisaStampPage2: "passport_visa_stamp_page_2_path",
    };
    const column = columnByKind[internationalUpgradePassportKind];
    const { data, error } = await supabase
      .from("sports_verification_details")
      .update({ [column]: path, updated_at: new Date().toISOString() })
      .eq("user_id", ownerId)
      .select("upgrade_to_international,review_status")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("Sports verification evidence could not be saved.");
    return {
      ...details,
      upgradeToInternational: data.upgrade_to_international === true,
      reviewStatus:
        data.review_status === "pending" ||
        data.review_status === "approved" ||
        data.review_status === "rejected" ||
        data.review_status === "correction_requested"
          ? data.review_status
          : "not_submitted",
      [internationalUpgradePassportKind]: evidence
        ? { ...evidence, updatedAt: new Date().toISOString() }
        : null,
    };
  }
  const indianIdentityProofPath = details.indianIdentityProof?.path ?? null;
  if (
    indianIdentityProofPath &&
    (!indianIdentityProofPath.startsWith(
      `${ownerId}/sports-verification/indianIdentityProof/`,
    ) ||
      indianIdentityProofPath.includes(".."))
  ) {
    throw new Error("Invalid Indian identity proof path.");
  }
  if (
    details.indianIdentityProofType &&
    !isIndianIdentityProofType(details.indianIdentityProofType)
  ) {
    throw new Error("Select Aadhaar, Indian Passport, or Voter ID as the identity proof type.");
  }
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("country")
    .eq("id", ownerId)
    .maybeSingle();
  if (profileError) throw new Error(profileError.message);
  const selectedCountry = profile?.country?.trim() ?? "";
  if (!selectedCountry) {
    throw new Error("Choose your Country / Region in Edit Profile before saving verification details.");
  }
  const { data: sessionData } = await supabase.auth.getSession();
  const sessionEmail = sessionData.session?.user.email ?? "";
  const sessionMobile = sessionData.session?.user.phone ?? "";
  const isIndia = isIndiaSportsCountry(selectedCountry);
  const foreignAddress = parseForeignSportsAddress(details.address);
  const payload = {
    user_id: ownerId,
    full_name: details.fullName.trim(),
    father_name: details.fatherName.trim(),
    date_of_birth: details.dateOfBirth || null,
    address: details.address.trim(),
    passport_number: details.passportNumber.trim(),
    certificate_number: details.certificateNumber.trim(),
    identity_details_confirmed: details.identityDetailsConfirmed === true,
    village_town: details.villageTown.trim(),
    district: isIndia ? details.district.trim() : "",
    state: details.state.trim(),
    street_address: isIndia ? "" : foreignAddress.streetAddress.trim(),
    city: isIndia ? "" : details.villageTown.trim(),
    state_province: isIndia ? "" : details.state.trim(),
    postal_code: isIndia ? "" : foreignAddress.postalCode.trim(),
    country: selectedCountry,
    mobile_number: details.mobileNumber.trim(),
    email: details.email.trim(),
    sports_certificate_path: details.sportsCertificate?.path ?? null,
    passport_first_page_path: details.passportFirstPage?.path ?? null,
    passport_last_page_path: details.passportLastPage?.path ?? null,
    passport_visa_stamp_page_path: details.passportVisaStampPage?.path ?? null,
    passport_visa_stamp_page_2_path: details.passportVisaStampPage2?.path ?? null,
    tournament_photo_path: details.tournamentPhoto?.path ?? null,
    indian_identity_proof_path: indianIdentityProofPath,
    indian_identity_proof_type: details.indianIdentityProofType || null,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from("sports_verification_details")
    .upsert(payload)
    .select("*")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Sports verification details could not be saved.");

  return {
    fullName: data.full_name ?? "",
    fatherName: data.father_name ?? "",
    dateOfBirth: data.date_of_birth ?? "",
    address: isIndia
      ? data.address ?? ""
      : serializeForeignSportsAddress({
          streetAddress: data.street_address?.trim() || foreignAddress.streetAddress,
          postalCode: data.postal_code?.trim() || foreignAddress.postalCode,
        }),
    passportNumber: data.passport_number ?? "",
    certificateNumber: data.certificate_number ?? "",
    identityDetailsConfirmed: data.identity_details_confirmed === true,
    villageTown: isIndia
      ? data.village_town ?? ""
      : data.city?.trim() || (data.village_town ?? ""),
    district: data.district,
    state: isIndia
      ? data.state ?? ""
      : data.state_province?.trim() || (data.state ?? ""),
    country: data.country ?? "",
    indianIdentityProofType: isIndianIdentityProofType(data.indian_identity_proof_type)
      ? data.indian_identity_proof_type
      : "",
    mobileNumber: data.mobile_number || sessionMobile,
    email: data.email || sessionEmail,
    reviewStatus:
      data.review_status === "pending" ||
      data.review_status === "approved" ||
      data.review_status === "rejected" ||
      data.review_status === "correction_requested"
        ? data.review_status
        : "not_submitted",
    upgradeToInternational: data.upgrade_to_international === true,
    reviewReason: data.review_reason ?? null,
    submittedAt: data.submitted_at ?? null,
    sportsCertificate: evidenceFromPath(data.sports_certificate_path, "sportsCertificate"),
    passportFirstPage: evidenceFromPath(data.passport_first_page_path, "passportFirstPage"),
    passportLastPage: evidenceFromPath(data.passport_last_page_path, "passportLastPage"),
    passportVisaStampPage: evidenceFromPath(
      data.passport_visa_stamp_page_path,
      "passportVisaStampPage",
    ),
    passportVisaStampPage2: evidenceFromPath(
      data.passport_visa_stamp_page_2_path,
      "passportVisaStampPage2",
    ),
    tournamentPhoto: evidenceFromPath(data.tournament_photo_path, "tournamentPhoto"),
    indianIdentityProof: evidenceFromPath(
      data.indian_identity_proof_path,
      "indianIdentityProof",
    ),
  };
}

const verificationEvidenceRules: Record<
  SportsVerificationEvidenceKind,
  { allowedTypes: Set<string>; maxBytes: number; message: string }
> = {
  sportsCertificate: {
    allowedTypes: new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]),
    maxBytes: VERIFICATION_DOCUMENT_MAX_BYTES,
    message: "Upload a PDF, JPG, PNG, or WebP sports certificate up to 20 MB.",
  },
  passportFirstPage: {
    allowedTypes: new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]),
    maxBytes: VERIFICATION_DOCUMENT_MAX_BYTES,
    message: "Upload a PDF, JPG, PNG, or WebP passport page up to 20 MB.",
  },
  passportLastPage: {
    allowedTypes: new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]),
    maxBytes: VERIFICATION_DOCUMENT_MAX_BYTES,
    message: "Upload a PDF, JPG, PNG, or WebP passport page up to 20 MB.",
  },
  passportVisaStampPage: {
    allowedTypes: new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]),
    maxBytes: VERIFICATION_DOCUMENT_MAX_BYTES,
    message: "Upload a PDF, JPG, PNG, or WebP visa/stamp page up to 20 MB.",
  },
  passportVisaStampPage2: {
    allowedTypes: new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]),
    maxBytes: VERIFICATION_DOCUMENT_MAX_BYTES,
    message: "Upload a PDF, JPG, PNG, or WebP visa/stamp page up to 20 MB.",
  },
  tournamentPhoto: {
    allowedTypes: new Set(["image/jpeg", "image/png", "image/webp"]),
    maxBytes: 15 * 1024 * 1024,
    message: "Upload a JPG, PNG, or WebP tournament photo up to 15 MB.",
  },
  indianIdentityProof: {
    allowedTypes: new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]),
    maxBytes: VERIFICATION_DOCUMENT_MAX_BYTES,
    message: "Upload Aadhaar, an Indian passport, or Voter ID as a PDF, JPG, PNG, or WebP up to 20 MB.",
  },
};

export async function uploadSportsVerificationEvidence(
  ownerId: string,
  kind: SportsVerificationEvidenceKind,
  file: File,
  onProgress?: ProgressFn,
): Promise<SportsVerificationEvidence> {
  const upgradePassportKind =
    kind === "passportFirstPage" || kind === "passportVisaStampPage" ? kind : undefined;
  await requireMutableSportsVerification(ownerId, upgradePassportKind, kind);
  const rule = verificationEvidenceRules[kind];
  const mimeType =
    kind === "tournamentPhoto" ? file.type : validateVerificationDocumentFile(file);
  if (
    !rule.allowedTypes.has(mimeType) ||
    file.size <= 0 ||
    file.size > rule.maxBytes
  ) {
    throw new Error(rule.message);
  }

  const uploadFile =
    kind === "tournamentPhoto"
      ? file
      : await optimizeVerificationDocumentImage(file, mimeType);
  const uploadMimeType = uploadFile.type || mimeType;
  const name = safeDocumentFileName(uploadFile.name);
  const path = `${ownerId}/sports-verification/${kind}/${Date.now()}-${name}`;
  const result = await uploadWithProgress(
    STORAGE_BUCKETS.documents,
    path,
    uploadFile,
    uploadMimeType,
    onProgress,
    "3600",
  );
  if (result.error) throw new Error(result.error);

  return {
    path,
    name,
    mimeType: uploadMimeType,
    size: uploadFile.size,
    updatedAt: new Date().toISOString(),
  };
}

export async function deleteSportsVerificationEvidence(
  ownerId: string,
  path: string,
  internationalUpgradePassportKind?: InternationalUpgradePassportKind,
  correctionEvidenceKind?: SportsVerificationEvidenceKind,
) {
  await requireMutableSportsVerification(
    ownerId,
    internationalUpgradePassportKind,
    correctionEvidenceKind,
  );
  if (!path.startsWith(`${ownerId}/sports-verification/`) || path.includes("..")) {
    throw new Error("Invalid Sports Verification evidence path.");
  }
  if (
    internationalUpgradePassportKind &&
    !path.startsWith(`${ownerId}/sports-verification/${internationalUpgradePassportKind}/`)
  ) {
    throw new Error("Invalid Sports Verification evidence path.");
  }
  const { error } = await supabase.storage.from(STORAGE_BUCKETS.documents).remove([path]);
  if (error) throw new Error(error.message);
}

export async function listSportsDocuments(ownerId: string): Promise<SportsDocument[]> {
  await requireDocumentOwner(ownerId);
  const files = await listSportsDocumentFiles(ownerId);

  return files
    .filter((file) => Boolean(file.id && file.name))
    .map((file) => ({
      path: `${ownerId}/${file.name}`,
      name: file.name,
      mimeType: file.metadata?.mimetype ?? "application/octet-stream",
      size: typeof file.metadata?.size === "number" ? file.metadata.size : null,
      updatedAt: file.updated_at ?? file.created_at ?? null,
    }));
}

async function listSportsDocumentFiles(ownerId: string): Promise<StorageDocument[]> {
  const { data, error } = await supabase.storage
    .from(STORAGE_BUCKETS.documents)
    .list(ownerId, {
      limit: 100,
      sortBy: { column: "created_at", order: "desc" },
    });
  if (error) throw new Error(error.message);
  return (data ?? []) as StorageDocument[];
}

function safeDocumentFileName(name: string) {
  const baseName = name.split(/[\\/]/).at(-1)?.trim() || "certificate";
  return (
    baseName
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 120) || "certificate"
  );
}

export async function uploadSportsDocument(ownerId: string, file: File): Promise<SportsDocument> {
  await requireDocumentOwner(ownerId);
  const allowedTypes = new Set(["application/pdf", "image/jpeg", "image/png"]);
  if (!allowedTypes.has(file.type)) {
    throw new Error("Upload a PDF, JPG, or PNG certificate.");
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error("Certificates must be 15 MB or smaller.");
  }

  const name = safeDocumentFileName(file.name);
  const path = `${ownerId}/${Date.now()}-${name}`;
  const { error } = await supabase.storage.from(STORAGE_BUCKETS.documents).upload(path, file, {
    cacheControl: "3600",
    contentType: file.type,
    upsert: false,
  });
  if (error) throw new Error(error.message);

  return {
    path,
    name,
    mimeType: file.type,
    size: file.size,
    updatedAt: new Date().toISOString(),
  };
}

export async function createSportsDocumentSignedUrl(ownerId: string, path: string) {
  await requireDocumentOwner(ownerId);
  if (!path.startsWith(`${ownerId}/`) || path.includes("..")) {
    throw new Error("Invalid sports document path.");
  }
  const { data, error } = await supabase.storage
    .from(STORAGE_BUCKETS.documents)
    .createSignedUrl(path, 60 * 5);
  if (error || !data?.signedUrl) {
    throw new Error(error?.message ?? "This document is unavailable.");
  }
  return data.signedUrl;
}

export async function deleteSportsDocument(ownerId: string, path: string) {
  await requireDocumentOwner(ownerId);
  if (!path.startsWith(`${ownerId}/`) || path.includes("..")) {
    throw new Error("Invalid sports document path.");
  }
  const { error } = await supabase.storage.from(STORAGE_BUCKETS.documents).remove([path]);
  if (error) throw new Error(error.message);
}

function safeSportsIntroductionFileName(name: string) {
  const baseName = name.split(/[\\/]/).at(-1)?.trim() || "sports-introduction";
  return (
    baseName
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 120) || "sports-introduction"
  );
}

export async function validateSportsIntroductionVideo(file: File) {
  validateVerificationVideoSize(file);
  if (!new Set(["video/mp4", "video/webm", "video/quicktime"]).has(file.type)) {
    throw new Error("Choose an MP4, WebM, or MOV video for your Sports Introduction.");
  }

  const previewUrl = URL.createObjectURL(file);
  try {
    const metadata = await new Promise<{ duration: number; width: number; height: number }>(
      (resolve, reject) => {
        const video = document.createElement("video");
        video.preload = "metadata";
        video.muted = true;
        video.playsInline = true;
        let timeout: number | undefined;
        const cleanup = () => {
          if (timeout !== undefined) window.clearTimeout(timeout);
          video.removeEventListener("loadedmetadata", onMetadata);
          video.removeEventListener("error", onError);
          video.pause();
          video.removeAttribute("src");
          video.load();
        };
        const onMetadata = () => {
          const metadata = {
            duration: video.duration,
            width: video.videoWidth,
            height: video.videoHeight,
          };
          cleanup();
          resolve(metadata);
        };
        const onError = () => {
          cleanup();
          reject(new Error("This video could not be read."));
        };
        const onTimeout = () => {
          cleanup();
          reject(new Error("This video duration could not be read."));
        };
        timeout = window.setTimeout(onTimeout, 15000);
        video.addEventListener("loadedmetadata", onMetadata, { once: true });
        video.addEventListener("error", onError, { once: true });
        video.src = previewUrl;
        video.load();
      },
    );
    if (!Number.isFinite(metadata.duration) || metadata.duration <= 0) {
      throw new Error("This video duration could not be read.");
    }
    if (metadata.duration < 5 || metadata.duration > 50) {
      throw new Error("Video must be between 5 and 50 seconds");
    }
    if (metadata.width <= 0 || metadata.height <= 0 || metadata.height <= metadata.width) {
      throw new Error("Sports Introduction videos must be vertical.");
    }
  } finally {
    URL.revokeObjectURL(previewUrl);
  }
}

export async function uploadSportsIntroduction(
  ownerId: string,
  file: File,
  onProgress?: ProgressFn,
) {
  await requireMutableSportsVerification(ownerId, undefined, "sportsIntroduction");
  await validateSportsIntroductionVideo(file);
  const optimizedFile = await optimizeVerificationIntroductionVideo(file, onProgress);
  if (optimizedFile.size > VERIFICATION_VIDEO_OUTPUT_MAX_BYTES) {
    throw new Error(VERIFICATION_VIDEO_OUTPUT_SIZE_ERROR);
  }
  await validateSportsIntroductionVideo(optimizedFile);
  const extension =
    optimizedFile.type === "video/webm"
      ? "webm"
      : optimizedFile.type === "video/quicktime"
        ? "mov"
        : "mp4";
  const path = `${ownerId}/sports-introduction/${Date.now()}-${safeSportsIntroductionFileName(
    file.name.replace(/\.[^.]+$/, ""),
  )}.${extension}`;
  const result = await uploadWithProgress(
    STORAGE_BUCKETS.reels,
    path,
    optimizedFile,
    optimizedFile.type || "video/mp4",
    onProgress,
    "86400",
  );
  if (result.error) throw new Error(result.error);
  return path;
}

export async function deleteSportsIntroduction(ownerId: string, path: string) {
  await requireMutableSportsVerification(ownerId, undefined, "sportsIntroduction");
  if (!path.startsWith(`${ownerId}/sports-introduction/`) || path.includes("..")) {
    throw new Error("Invalid Sports Introduction path.");
  }
  const [reelResult, legacyResult] = await Promise.all([
    supabase.storage.from(STORAGE_BUCKETS.reels).remove([path]),
    supabase.storage.from(STORAGE_BUCKETS.videos).remove([path]),
  ]);
  if (reelResult.error || legacyResult.error) {
    throw new Error(reelResult.error?.message ?? legacyResult.error?.message);
  }
}

/** Real signed-in profile: row from the database plus the user's own media. */
export function useMyProfile(initialOwnerId?: string | null) {
  const queryClient = useQueryClient();
  const [cachedAtMount] = useState(() =>
    initialOwnerId ? readOwnProfileCache(initialOwnerId) : null,
  );
  const cachedPostsAtMount = (cachedAtMount?.posts ?? []).filter(
    (post) => !isPostDeleted(post.id),
  );
  const [userId, setUserId] = useState<string | null>(
    cachedAtMount?.profile.id ?? null,
  );
  const [profile, setProfile] = useState<MyProfile>(
    cachedAtMount?.profile ?? empty,
  );
  const [avatarSrc, setAvatarSrc] = useState<string | null>(null);
  const [coverSrc, setCoverSrc] = useState<string | null>(null);
  const [posts, setPosts] = useState<DbPost[]>(cachedPostsAtMount);
  const [postCount, setPostCount] = useState<number | null>(
    cachedAtMount?.postCount ??
      (cachedAtMount
        ? countProfileMediaRows(cachedPostsAtMount.filter(isActiveProfileMedia))
        : null),
  );
  const [loading, setLoading] = useState(!cachedAtMount);
  const [mediaLoading, setMediaLoading] = useState(
    !cachedAtMount?.mediaLoaded,
  );
  const profilePostCountQuery = useQuery({
    queryKey: ["profile-post-count", userId],
    enabled: Boolean(userId),
    queryFn: () => fetchProfilePostCount(userId!),
    staleTime: 60_000,
    refetchOnMount: "always",
    retry: false,
  });
  const loadInFlight = useRef<Promise<void> | null>(null);
  const pendingForce = useRef(false);
  const loadRef = useRef<(force?: boolean) => Promise<void>>(() => Promise.resolve());
  const loadedUserId = useRef<string | null>(null);
  const displayedOwnerId = useRef<string | null>(
    cachedAtMount?.profile.id ?? null,
  );
  const mediaLoadedRef = useRef(cachedAtMount?.mediaLoaded === true);
  const loadGeneration = useRef(0);

  const load = useCallback(async (force = false) => {
    if (force) pendingForce.current = true;
    if (loadInFlight.current) return loadInFlight.current;
    const forceThisRequest = pendingForce.current;
    pendingForce.current = false;
    const generation = ++loadGeneration.current;

    const request = (async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const uid = sessionData.session?.user.id ?? null;
      if (generation !== loadGeneration.current) return;
      if (!forceThisRequest && loadedUserId.current !== null && uid === loadedUserId.current) return;

      setUserId(uid);
      if (!uid) {
        const previousOwnerId = loadedUserId.current ?? displayedOwnerId.current;
        if (previousOwnerId) clearOwnProfileCache(previousOwnerId);
        loadedUserId.current = null;
        displayedOwnerId.current = null;
        mediaLoadedRef.current = false;
        setProfile(empty);
        setAvatarSrc(null);
        setCoverSrc(null);
        setPosts([]);
        setPostCount(0);
        setMediaLoading(false);
        setLoading(false);
        return;
      }

      const cached = initialOwnerId ? readOwnProfileCache(uid) : null;
      if (displayedOwnerId.current !== uid && cached) {
        const safeCachedPosts = cached.posts.filter(
          (post) => !isPostDeleted(post.id),
        );
        displayedOwnerId.current = uid;
        mediaLoadedRef.current = cached.mediaLoaded === true;
        setProfile(cached.profile);
        setPosts(safeCachedPosts);
        setPostCount(
          cached.postCount ??
            countProfileMediaRows(
              safeCachedPosts.filter(isActiveProfileMedia),
            ),
        );
        setMediaLoading(!cached.mediaLoaded);
        setAvatarSrc(null);
        setCoverSrc(null);
      }
      const hasVisibleProfile = displayedOwnerId.current === uid;
      setLoading(!hasVisibleProfile);
      if (!hasVisibleProfile) {
        setProfile(empty);
        setPosts([]);
        setPostCount(null);
        setMediaLoading(true);
      }

      // Start the profile and media reads together. A slow profile-row request
      // should not postpone the first media page, and cached data stays visible.
      const mediaRequest = fetchCompleteProfilePosts(uid, true).then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      );
      const profileResponse = await requestOwnProfileRow(uid);
      if (generation !== loadGeneration.current) return;

      const row = profileResponse.row;
      const profileReadFailed = profileResponse.failed;
      const email = sessionData.session?.user.email ?? "";
      const next = profileFromRow(uid, row ?? null, email);

      loadedUserId.current = uid;
      setLoading(false);
      if (!profileReadFailed || !hasVisibleProfile) {
        setProfile(next);
        displayedOwnerId.current = uid;
      }

      if (!profileReadFailed || !hasVisibleProfile) {
        void Promise.all([
          signedIfNeeded(next.avatar_url),
          signedIfNeeded(next.cover_url),
        ]).then(([nextAvatarSrc, nextCoverSrc]) => {
          if (generation !== loadGeneration.current) return;
          setAvatarSrc(nextAvatarSrc);
          setCoverSrc(nextCoverSrc);
        });
      } else if (cached) {
        void Promise.all([
          signedIfNeeded(cached.profile.avatar_url),
          signedIfNeeded(cached.profile.cover_url),
        ]).then(([nextAvatarSrc, nextCoverSrc]) => {
          if (generation !== loadGeneration.current) return;
          setAvatarSrc(nextAvatarSrc);
          setCoverSrc(nextCoverSrc);
        });
      }

      const loadSecondary = async () => {
        try {
          const mediaResult = await mediaRequest;
          if ("error" in mediaResult) throw mediaResult.error;
          const myPosts = mediaResult.result;
          if (generation !== loadGeneration.current) return;

          setPosts(
            myPosts
              .filter((post) => !isPostDeleted(post.id)) as DbPost[],
          );
          setPostCount(countProfileMediaRows(myPosts.filter(isActiveProfileMedia).filter((post) => !isPostDeleted(post.id))));
          mediaLoadedRef.current = true;
        } catch (cause) {
          if (generation === loadGeneration.current) {
            console.error("[profile] own profile media load failed", cause);
            if (!hasVisibleProfile) {
              setPosts([]);
              setPostCount(null);
            }
          }
        } finally {
          if (generation === loadGeneration.current) setMediaLoading(false);
        }
      };

      void loadSecondary();
    })();

    loadInFlight.current = request;
    try {
      await request;
    } finally {
      if (loadInFlight.current === request) loadInFlight.current = null;
      if (loadInFlight.current === null && pendingForce.current) {
        void loadRef.current(true);
      }
    }
  }, []);
  loadRef.current = load;

  useEffect(() => {
    void load();
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") {
        const previousOwnerId = loadedUserId.current ?? displayedOwnerId.current;
        if (event === "SIGNED_OUT" && previousOwnerId) {
          clearOwnProfileCache(previousOwnerId);
        }
        loadGeneration.current += 1;
        loadInFlight.current = null;
        loadedUserId.current = null;
        displayedOwnerId.current = null;
        mediaLoadedRef.current = false;
        setUserId(null);
        setProfile(empty);
        setAvatarSrc(null);
        setCoverSrc(null);
        setPosts([]);
        setPostCount(null);
        setLoading(true);
        setMediaLoading(true);
        void load();
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [load]);

  useEffect(() => {
    if (
      !initialOwnerId ||
      userId !== initialOwnerId ||
      profile.id !== userId ||
      loading ||
      mediaLoading ||
      !mediaLoadedRef.current
    ) {
      return;
    }
    const snapshot: OwnerProfileCacheSnapshot<MyProfile, DbPost> = {
      profile,
      posts: posts.filter((post) => !isPostDeleted(post.id)),
      postCount:
        postCount ??
        countProfileMediaRows(
          posts.filter(
            (post) => !isPostDeleted(post.id) && isActiveProfileMedia(post),
          ),
        ),
      mediaLoaded: true,
    };
    writeOwnProfileCache(userId, snapshot);
  }, [initialOwnerId, loading, mediaLoading, postCount, posts, profile, userId]);

  const refreshPostCount = useCallback(async () => {
    const targetUserId = userId;
    if (!targetUserId) return;
    try {
      const nextPosts = await fetchCompleteProfilePosts(targetUserId, true);
      if (loadedUserId.current === targetUserId) {
        const active = nextPosts.filter((post) => !isPostDeleted(post.id));
        setPosts(active);
        const nextCount = countProfileMediaRows(active.filter(isActiveProfileMedia));
        setPostCount(nextCount);
        queryClient.setQueryData(["profile-post-count", targetUserId], nextCount);
      }
    } catch (cause) {
      console.warn("[profile] exact media count refresh unavailable", cause);
    }
  }, [queryClient, userId]);

  const uploadImage = useCallback(
    async (file: File, kind: "avatar" | "cover", uid: string) => {
      const uploadFile = kind === "avatar"
        ? await optimizeProfileAvatarUpload(file)
        : file;
      const ext = uploadFile.type === "image/webp"
        ? "webp"
        : (uploadFile.name.split(".").pop() || "jpg").toLowerCase();
      const path = `${uid}/${kind}-${Date.now()}.${ext}`;
      const { error } = await supabase.storage
        .from("avatars")
        .upload(path, uploadFile, { contentType: uploadFile.type || "image/jpeg", upsert: true });
      if (error) {
        console.error("Profile image upload failed", error);
        throw new Error(error.message);
      }
      return path;
    },
    [],
  );

  const save = useCallback(
    async (edit: MyProfileEdit) => {
      const { data: sessionData } = await supabase.auth.getSession();
      const uid = sessionData.session?.user.id;
      if (!uid) throw new Error("Sign in to update your profile");

      let avatarPath = profile.avatar_url;
      let coverPath = profile.cover_url;
      if (edit.avatarFile) avatarPath = await uploadImage(edit.avatarFile, "avatar", uid);
      if (edit.coverFile) coverPath = await uploadImage(edit.coverFile, "cover", uid);

      const { error } = await writeCompat(
        (payload) => supabase.from("profiles").upsert(payload as never, { onConflict: "id" }),
        {
          id: uid,
          username: edit.username || null,
          display_name: edit.name || null,
          bio: edit.bio || null,
          country: edit.country?.trim() ?? profile.country,
           category: isSportsIdentityCategory(edit.category) ? edit.category.trim() || null : null,
           normal_categories: normalizeNormalProfileCategories(edit.normalCategories),
          location: edit.location || null,
          website: edit.website || null,
          avatar_url: avatarPath,
          cover_url: coverPath,
          is_verified: edit.isVerified ?? profile.is_verified,
          verification_requested: edit.verificationRequested ?? profile.verification_requested,
        },
      );
      if (error) {
        console.error("Profile update failed", error);
        throw new Error(error.message);
      }
      await load(true);
    },
    [
      profile.avatar_url,
      profile.cover_url,
      profile.country,
      profile.is_verified,
      profile.verification_requested,
      uploadImage,
      load,
    ],
  );

  const visiblePosts = useMemo(() => posts.filter(isActiveProfileMedia), [posts]);
  const grid = useMemo(
    () =>
      visiblePosts.filter(
        (p) =>
          p.kind === "video" ||
          (p.kind !== "reel" && p.media_type?.startsWith("video")),
      ),
    [visiblePosts],
  );
  const reels = useMemo(() => visiblePosts.filter((p) => p.kind === "reel"), [visiblePosts]);
  const archived = useMemo(() => posts.filter((p) => p.archived === true), [posts]);

  return {
    userId,
    profile,
    avatarSrc,
    coverSrc,
    posts: visiblePosts,
    postCount: profilePostCountQuery.data ?? postCount,
    grid,
    reels,
    archived,
    loading,
    mediaLoading,
    save,
    reload: () => load(true),
    refreshPostCount,
    removePost: (postId: string) =>
      setPosts((current) => current.filter((post) => post.id !== postId)),
    patchPost: (next: DbPost) =>
      setPosts((current) => current.map((post) => (post.id === next.id ? { ...post, ...next } : post))),
  };
}

/** Update a post/reel you own (caption, hashtags, location, download flag). */
export async function updateMyPost(
  postId: string,
  patch: {
    title?: string;
    caption?: string;
    location?: string | null;
    allow_download?: boolean;
    hide_like_count?: boolean;
    hide_share_count?: boolean;
    comments_off?: boolean;
    archived?: boolean;
    mentions?: string[];
    tagged_user_ids?: string[];
    category?: string | null;
    sports_tag?: string | null;
    thumbnail_url?: string | null;
  },
) {
  const next: {
    title?: string;
    caption?: string;
    hashtags?: string[];
    location?: string | null;
    allow_download?: boolean;
    hide_like_count?: boolean;
    hide_share_count?: boolean;
    comments_off?: boolean;
    archived?: boolean;
    mentions?: string[];
    tagged_user_ids?: string[];
    category?: string | null;
    sports_tag?: string | null;
    thumbnail_url?: string | null;
  } = {};

  if (patch.title !== undefined) next.title = patch.title.trim();
  if (patch.caption !== undefined) {
    next.caption = patch.caption;
    next.hashtags = Array.from(
      new Set((patch.caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((h) => h.slice(1))),
    );
  }
  if (patch.location !== undefined) next.location = patch.location;
  if (patch.allow_download !== undefined) next.allow_download = patch.allow_download;
  if (patch.hide_like_count !== undefined) next.hide_like_count = patch.hide_like_count;
  if (patch.hide_share_count !== undefined) next.hide_share_count = patch.hide_share_count;
  if (patch.comments_off !== undefined) next.comments_off = patch.comments_off;
  if (patch.archived !== undefined) next.archived = patch.archived;
  if (patch.mentions !== undefined) next.mentions = patch.mentions;
  if (patch.tagged_user_ids !== undefined) next.tagged_user_ids = patch.tagged_user_ids;
  if (patch.category !== undefined) next.category = patch.category;
  if (patch.sports_tag !== undefined) next.sports_tag = patch.sports_tag;
  if (patch.thumbnail_url !== undefined) next.thumbnail_url = patch.thumbnail_url;

  const result = await writeCompat(
    (payload) =>
      supabase
        .from("posts")
        .update(payload as never)
        .eq("id", postId),
    next,
  );
  if (result.error) {
    console.error("Post update failed", result.error);
    throw new Error(result.error.message);
  }
}

export async function updateMyPostDisplayOptions(
  postId: string,
  patch: {
    hide_like_count?: boolean;
    hide_share_count?: boolean;
    comments_off?: boolean;
  },
) {
  const values = Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  );
  if (Object.keys(values).length === 0) return;

  const { data, error } = await supabase
    .from("posts")
    .update(values as never)
    .eq("id", postId)
    .select("id")
    .maybeSingle();

  if (error) {
    console.error("Post display option update failed", error);
    throw new Error(error.message);
  }
  if (!data?.id) {
    throw new Error("These post settings could not be saved. Refresh and try again.");
  }
}

export async function setMyPostPinned(postId: string, pinned: boolean) {
  const body = SetPostPinBody.parse({ pinned });
  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();
  if (sessionError) throw new Error(sessionError.message);
  if (!session?.access_token) throw new Error("Sign in to change this post's pin state.");

  const response = await fetch(
    `/api/posts/${encodeURIComponent(postId)}/pin`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload && typeof payload === "object" && "error" in payload &&
      typeof payload.error === "string"
        ? payload.error
        : "Could not update this post's pin state.";
    throw new Error(message);
  }
  return SetPostPinResponse.parse(payload);
}

export async function uploadPostThumbnail(
  userId: string,
  source: Blob,
  onProgress?: ProgressFn,
) {
  const extension = source.type.includes("png")
    ? "png"
    : source.type.includes("jpeg") || source.type.includes("jpg")
      ? "jpg"
      : "webp";
  const path = `${userId}/post-thumbnails/${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}.${extension}`;
  const result = await uploadWithProgress(
    STORAGE_BUCKETS.videos,
    path,
    source,
    source.type || "image/webp",
    onProgress,
    "31536000, immutable",
  );
  if (result.error || !result.url) throw new Error(result.error ?? "Could not upload the thumbnail.");
  return { path, url: result.url };
}


function storageObjectFromReference(
  reference: string | null | undefined,
  defaultBucket: string,
  ownerId: string,
): { bucket: string; path: string } | null {
  if (!reference || /^(blob:|data:)/i.test(reference)) return null;

  let bucket = defaultBucket;
  let path = reference;
  if (/^https?:\/\//i.test(reference)) {
    let url: URL;
    try {
      url = new URL(reference);
    } catch {
      throw new Error("Couldn't identify this media file in storage");
    }

    let storageOrigin: string;
    try {
      storageOrigin = new URL(
        normalizeSupabaseProjectUrl(
          (import.meta.env?.["VITE_SUPABASE_URL"] as string | undefined) ?? "",
        ),
      ).origin;
    } catch {
      throw new Error("Supabase Storage is not configured correctly");
    }
    if (url.origin !== storageOrigin) return null;

    const markers = ["/storage/v1/object/", "/storage/v1/render/image/"];
    const marker = markers.find((candidate) => url.pathname.includes(candidate));
    const markerIndex = marker ? url.pathname.indexOf(marker) : -1;
    if (!marker || markerIndex < 0) return null;
    const segments = url.pathname.slice(markerIndex + marker.length).split("/");
    if (["sign", "public", "authenticated"].includes(segments[0] ?? "")) {
      segments.shift();
    }
    const urlBucket = decodeURIComponent(segments.shift() ?? "");
    if (urlBucket) bucket = urlBucket;
    path = segments.join("/");
  }

  try {
    path = decodeURIComponent(path.replace(/^\/+/, ""));
  } catch {
    throw new Error("Couldn't decode this media file path");
  }

  const allowedBuckets = new Set<string>([
    STORAGE_BUCKETS.reels,
    STORAGE_BUCKETS.videos,
    STORAGE_BUCKETS.liveReplays,
  ]);
  const firstPathSegment = path.split("/")[0];
  if (allowedBuckets.has(firstPathSegment)) {
    bucket = firstPathSegment;
    path = path.slice(firstPathSegment.length + 1);
  }
  if (!allowedBuckets.has(bucket)) return null;
  if (
    !path.startsWith(`${ownerId}/`) ||
    path.split("/").some((segment) => segment === "." || segment === "..")
  ) {
    throw new Error("This media file isn't in your storage folder");
  }

  return { bucket, path };
}

/** Permanently delete a post/reel you own, plus its stored media files. */
export async function deleteMyPost(post: {
  id: string;
  user_id: string;
  media_url: string;
  thumbnail_url?: string | null;
  kind: string;
}) {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError) throw userError;
  const sessionUserId = userData.user?.id;
  if (!sessionUserId || sessionUserId !== post.user_id) {
    throw new Error("You can only delete your own media");
  }

  const { data: storedPost, error: lookupError } = await supabase
    .from("posts")
    .select("*")
    .eq("id", post.id)
    .eq("user_id", sessionUserId)
    .maybeSingle();
  if (lookupError) throw new Error(lookupError.message);
  if (!storedPost) {
    throw new Error("This media is no longer available or you do not own it");
  }

  const extendedPost = storedPost as typeof storedPost & {
    video_url?: string | null;
    cover_image?: string | null;
    cover_image_url?: string | null;
  };
  const mediaBucket =
    storedPost.kind === "reel" ? STORAGE_BUCKETS.reels : STORAGE_BUCKETS.videos;
  const references: Array<{ reference: string | null | undefined; bucket: string }> = [
    { reference: storedPost.media_url, bucket: mediaBucket },
    { reference: extendedPost.video_url, bucket: mediaBucket },
    { reference: storedPost.thumbnail_url, bucket: STORAGE_BUCKETS.videos },
    { reference: extendedPost.cover_image, bucket: STORAGE_BUCKETS.videos },
    { reference: extendedPost.cover_image_url, bucket: STORAGE_BUCKETS.videos },
  ];
  const objectsByBucket = new Map<string, Set<string>>();
  for (const { reference, bucket } of references) {
    const object = storageObjectFromReference(reference, bucket, sessionUserId);
    if (!object) continue;
    const paths = objectsByBucket.get(object.bucket) ?? new Set<string>();
    paths.add(object.path);
    objectsByBucket.set(object.bucket, paths);
  }

  // Remove the authoritative database row before touching storage. If storage
  // cleanup fails, the broken media row must not remain visible on profiles.
  const { data: deletedRows, error } = await supabase
    .from("posts")
    .delete()
    .eq("id", post.id)
    .eq("user_id", sessionUserId)
    .select("id");
  if (error) {
    console.error("Post deletion failed", error);
    throw new Error(error.message);
  }
  if (!deletedRows?.length) {
    throw new Error("This media is no longer available or you do not own it");
  }

  announcePostDeleted(post.id);

  for (const [bucket, paths] of objectsByBucket) {
    const { error: storageError } = await supabase.storage
      .from(bucket)
      .remove([...paths]);
    if (storageError) {
      console.warn(
        `Post ${post.id} was deleted, but storage cleanup failed for ${bucket}`,
        storageError,
      );
    }
  }

  const renditionFolder = `${sessionUserId}/.quality-renditions/${post.id}`;
  const renditionPaths: string[] = [];
  for (let offset = 0; ; offset += 100) {
    const { data: renditionFiles, error: renditionListError } = await supabase.storage
      .from(STORAGE_BUCKETS.videos)
      .list(renditionFolder, { limit: 100, offset });
    if (renditionListError) {
      console.warn("Could not list cached quality downloads for deletion", renditionListError);
      break;
    }
    const files = renditionFiles ?? [];
    renditionPaths.push(
      ...files
        .filter((file) => file.name && !file.name.includes("/"))
        .map((file) => `${renditionFolder}/${file.name}`),
    );
    if (files.length < 100) break;
  }
  for (let index = 0; index < renditionPaths.length; index += 100) {
    const paths = renditionPaths.slice(index, index + 100);
    if (paths.length) {
      const { error: renditionDeleteError } = await supabase.storage
        .from(STORAGE_BUCKETS.videos)
        .remove(paths);
      if (renditionDeleteError) {
        console.warn("Could not remove cached quality downloads", renditionDeleteError);
      }
    }
  }

}

/** Resolves a stored media reference to something an <img> can render. */

export function useResolvedMedia(urls: string[], bucket = "reels") {
  const [map, setMap] = useState<Record<string, string>>({});
  const key = urls.join("|");

  useEffect(() => {
    let alive = true;
    void Promise.all(
      urls.map(async (u) => [u, await resolveMediaUrl(u, bucket)] as const),
    ).then((pairs) => {
      if (alive) setMap(Object.fromEntries(pairs));
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, bucket]);

  return map;
}
