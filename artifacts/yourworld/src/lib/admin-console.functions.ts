import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { hasAdminConsoleAccess } from "@/lib/admin-access-policy";
import { escapeEmailHtml } from "@/lib/email.server";
import { isUrgentChildSafetyReport } from "@/lib/moderation-policy";
import { cloudflareStreamUidFromUrl } from "@/lib/cloudflare-stream-media";
import { buildPayoutTransferEmail } from "@/lib/payout-transfer-email";
import { deliverReviewEmail, sendReviewEmail } from "@/lib/review-email.server";

type AdminClient = Awaited<ReturnType<typeof getAdminClient>>;
type AdminRpcClient = {
  rpc: (
    functionName: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
};

type AdminProfile = {
  id: string;
  username: string | null;
  display_name: string | null;
  full_name: string | null;
  is_verified: boolean | null;
  verification_requested: boolean | null;
};

function claimsFor(context: { claims: unknown }) {
  return (context.claims ?? {}) as {
    aal?: string;
    amr?: Array<{ method?: string }>;
    email?: string;
  };
}

function assuranceLevel(context: { claims: unknown }) {
  return claimsFor(context).aal ?? "aal1";
}

async function getAdminClient() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

async function requireOwnerAdmin(context: { userId: string; claims: unknown }, stepUp = true) {
  const admin = await getAdminClient();
  const email = claimsFor(context).email;
  const ownerEmail = hasAdminConsoleAccess(email, null);

  if (!ownerEmail) {
    const { data, error } = await admin
        .from("user_roles")
        .select("role")
        .eq("user_id", context.userId)
        .eq("role", "admin")
        .maybeSingle();

    if (error || !hasAdminConsoleAccess(email, data?.role)) {
      throw new Error("Forbidden: owner admin access is required.");
    }
  }
  if (stepUp && assuranceLevel(context) !== "aal2") {
    throw new Error("Admin MFA is required. Complete the two-step verification challenge and try again.");
  }
  return admin;
}

async function writeAudit(
  admin: AdminClient,
  context: { userId: string; claims: unknown },
  targetUserId: string | null,
  action: string,
  reason: string,
  metadata: Record<string, unknown> = {},
) {
  const { error } = await admin.from("admin_action_audit").insert({
    admin_user_id: context.userId,
    target_user_id: targetUserId,
    action,
    reason,
    assurance_level: assuranceLevel(context),
    metadata,
  });
  if (error) throw new Error(error.message);
}

async function profileMap(admin: AdminClient, ids: string[]) {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  if (!uniqueIds.length) return new Map<string, AdminProfile>();
  const { data, error } = await admin
    .from("profiles")
    .select("id,username,display_name,full_name,is_verified,verification_requested")
    .in("id", uniqueIds);
  if (error) throw new Error(error.message);
  return new Map(((data ?? []) as AdminProfile[]).map((profile) => [profile.id, profile]));
}

export type AdminConsoleData = {
  pendingVerificationCount: number | null;
  pendingUserReportsCount: number | null;
  pendingCopyrightReportsCount: number | null;
  loadErrors: {
    overview: string | null;
    userReports: string | null;
    moderationQueue: string | null;
    copyrightReports: string | null;
    other: string | null;
    profileLookup: string | null;
  };
  userReports: Array<{
    id: string;
    reporterId: string;
    reportedUserId: string;
    reporter: AdminProfile | null;
    reportedUser: AdminProfile | null;
    surface: string;
    threadId: string | null;
    messageId: string | null;
    reportedPostId: string | null;
    reportedContentId: string | null;
    contentType: string | null;
    reason: string;
    description: string | null;
    status: string;
    createdAt: string;
    reviewedAt: string | null;
    resolutionReason: string | null;
    isChildSafetyReport: boolean;
  }>;
  pendingModerationPosts: Array<{
    id: string;
    userId: string;
    profile: AdminProfile | null;
    kind: string;
    title: string | null;
    description: string | null;
    reviewNote: string | null;
    createdAt: string;
  }>;
  copyrightReports: Array<{
    id: string;
    reporterId: string;
    reporter: AdminProfile | null;
    reporterFullName: string | null;
    contactEmail: string | null;
    reportedPostId: string | null;
    reportedMomentId: string | null;
    originalWorkLink: string | null;
    infringingContentLink: string | null;
    reason: string | null;
    status: string;
    createdAt: string;
    resolutionReason: string | null;
  }>;
  monetization: Array<{
    userId: string;
    profile: AdminProfile | null;
    status: string | null;
    earningsTotal: number | null;
    pendingPayout: number | null;
    createdAt: string | null;
    payoutHeld: boolean;
  }>;
  restrictions: Array<{
    id: string;
    userId: string;
    profile: AdminProfile | null;
    restrictionType: "suspended" | "blocked";
    reason: string;
    startsAt: string;
    endsAt: string | null;
    createdAt: string;
  }>;
  payoutHolds: Array<{
    id: string;
    userId: string;
    profile: AdminProfile | null;
    reason: string;
    status: string;
    createdAt: string;
  }>;
  audit: Array<{
    id: string;
    adminUserId: string;
    targetUserId: string | null;
    action: string;
    reason: string;
    assuranceLevel: string;
    createdAt: string;
  }>;
};

export type AdminReferralLeaderboardEntry = {
  userId: string;
  username: string;
  displayName: string;
  verifiedReferralCount: number;
};

export const listAdminConsole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    // The configured owner may read the console without another MFA gate.
    // Identity still comes from the authenticated Supabase JWT; all other
    // admin reads and sensitive mutations retain their existing AAL2 checks.
    const ownerRead = hasAdminConsoleAccess(claimsFor(context).email, null);
    const admin = await requireOwnerAdmin(context, !ownerRead);
    const [
      pendingVerification,
      userReportsResult,
      pendingModerationResult,
      copyrightReportsResult,
      pendingUserReportsResult,
      pendingCopyrightReportsResult,
      monetizationResult,
      restrictionsResult,
      payoutHoldsResult,
      auditResult,
    ] = await Promise.all([
      admin
        .from("sports_verification_details")
        .select("user_id", { count: "exact", head: true })
        .eq("review_status", "pending")
        .not("submitted_at", "is", null),
      admin.from("user_reports").select("*").order("created_at", { ascending: false }).limit(100),
      admin
        .from("posts")
        .select("id,user_id,kind,title,caption,review_note,created_at")
        .eq("review_status", "pending_review")
        .order("created_at", { ascending: true })
        .limit(100),
      admin.from("copyright_reports").select("*").order("created_at", { ascending: false }).limit(100),
      admin.from("user_reports").select("id", { count: "exact", head: true }).eq("status", "pending"),
      admin.from("copyright_reports").select("id", { count: "exact", head: true }).eq("status", "pending"),
      admin
        .from("monetization")
        .select("user_id,status,earnings_total,pending_payout,created_at")
        .order("created_at", { ascending: false })
        .limit(100),
      admin
        .from("admin_account_restrictions")
        .select("*")
        .is("lifted_at", null)
        .order("created_at", { ascending: false })
        .limit(100),
      admin
        .from("admin_payout_holds")
        .select("*")
        .eq("status", "held")
        .order("created_at", { ascending: false })
        .limit(100),
      admin.from("admin_action_audit").select("*").order("created_at", { ascending: false }).limit(200),
    ]);

    const userReportRows = (userReportsResult.data ?? []) as Array<Record<string, unknown>>;
    const pendingModerationRows = (pendingModerationResult.data ?? []) as Array<Record<string, unknown>>;
    const copyrightRows = (copyrightReportsResult.data ?? []) as Array<Record<string, unknown>>;
    const monetizationRows = (monetizationResult.data ?? []) as Array<Record<string, unknown>>;
    const restrictionRows = (restrictionsResult.data ?? []) as Array<Record<string, unknown>>;
    const payoutHoldRows = (payoutHoldsResult.data ?? []) as Array<Record<string, unknown>>;
    const ids = [
      ...userReportRows.flatMap((row) => [String(row.reporter_id ?? ""), String(row.reported_user_id ?? "")]),
      ...pendingModerationRows.map((row) => String(row.user_id ?? "")),
      ...copyrightRows.map((row) => String(row.reporter_user_id ?? "")),
      ...monetizationRows.map((row) => String(row.user_id ?? "")),
      ...restrictionRows.map((row) => String(row.user_id ?? "")),
      ...payoutHoldRows.map((row) => String(row.user_id ?? "")),
    ];
    let profiles = new Map<string, AdminProfile>();
    let profileLookupError: string | null = null;
    try {
      profiles = await profileMap(admin, ids);
    } catch (error) {
      profileLookupError = error instanceof Error ? error.message : "Could not load report profiles.";
    }
    const heldUserIds = new Set(payoutHoldRows.map((row) => String(row.user_id)));
    const overviewErrors = [
      pendingVerification.error?.message,
      pendingUserReportsResult.error?.message,
      pendingCopyrightReportsResult.error?.message,
    ].filter(Boolean);
    const otherErrors = [
      monetizationResult.error?.message,
      restrictionsResult.error?.message,
      payoutHoldsResult.error?.message,
      auditResult.error?.message,
    ].filter(Boolean);

    return {
      pendingVerificationCount: pendingVerification.error ? null : pendingVerification.count ?? 0,
      pendingUserReportsCount: pendingUserReportsResult.error
        ? userReportsResult.error
          ? null
          : userReportRows.filter((row) => row.status === "pending").length
        : Math.max(
            pendingUserReportsResult.count ?? 0,
            userReportRows.filter((row) => row.status === "pending").length,
          ),
      pendingCopyrightReportsCount: pendingCopyrightReportsResult.error
        ? copyrightReportsResult.error
          ? null
          : copyrightRows.filter((row) => row.status === "pending").length
        : Math.max(
            pendingCopyrightReportsResult.count ?? 0,
            copyrightRows.filter((row) => row.status === "pending").length,
          ),
      loadErrors: {
        overview: overviewErrors.length ? overviewErrors.join("; ") : null,
        userReports: userReportsResult.error?.message ?? null,
        moderationQueue: pendingModerationResult.error?.message ?? null,
        copyrightReports: copyrightReportsResult.error?.message ?? null,
        other: otherErrors.length ? otherErrors.join("; ") : null,
        profileLookup: profileLookupError,
      },
      userReports: userReportRows.map((row) => ({
        id: String(row.id),
        reporterId: String(row.reporter_id),
        reportedUserId: String(row.reported_user_id),
        reporter: profiles.get(String(row.reporter_id)) ?? null,
        reportedUser: profiles.get(String(row.reported_user_id)) ?? null,
        surface: String(row.surface ?? "unknown"),
        threadId: (row.thread_id as string | null) ?? null,
        messageId: (row.message_id as string | null) ?? null,
        reportedPostId: (row.reported_post_id as string | null) ?? null,
        reportedContentId:
          (row.reported_content_id as string | null) ??
          (row.reported_post_id as string | null) ??
          null,
        contentType: (row.content_type as string | null) ?? null,
        reason: String(row.reason ?? ""),
        description: (row.description as string | null) ?? null,
        status: String(row.status ?? "pending"),
        createdAt: String(row.created_at),
        reviewedAt: (row.reviewed_at as string | null) ?? null,
        resolutionReason: (row.resolution_reason as string | null) ?? null,
        isChildSafetyReport: isUrgentChildSafetyReport(String(row.reason ?? "")),
      })).sort((a, b) =>
        Number(b.isChildSafetyReport && b.status === "pending") -
          Number(a.isChildSafetyReport && a.status === "pending") ||
        Date.parse(b.createdAt) - Date.parse(a.createdAt),
      ),
      pendingModerationPosts: pendingModerationRows.map((row) => ({
        id: String(row.id),
        userId: String(row.user_id),
        profile: profiles.get(String(row.user_id)) ?? null,
        kind: String(row.kind ?? "video"),
        title: (row.title as string | null) ?? null,
        description: (row.caption as string | null) ?? null,
        reviewNote: (row.review_note as string | null) ?? null,
        createdAt: String(row.created_at),
      })),
      copyrightReports: copyrightRows.map((row) => ({
        id: String(row.id),
        reporterId: String(row.reporter_user_id),
        reporter: profiles.get(String(row.reporter_user_id)) ?? null,
        reporterFullName: (row.reporter_full_name as string | null) ?? null,
        contactEmail: (row.contact_email as string | null) ?? null,
        reportedPostId: (row.reported_post_id as string | null) ?? null,
        reportedMomentId: (row.reported_moment_id as string | null) ?? null,
        originalWorkLink: (row.original_work_link as string | null) ?? null,
        infringingContentLink: (row.infringing_content_link as string | null) ?? null,
        reason: (row.reason as string | null) ?? null,
        status: String(row.status ?? "pending"),
        createdAt: String(row.created_at),
        resolutionReason: (row.resolution_reason as string | null) ?? null,
      })),
      monetization: monetizationRows.map((row) => ({
        userId: String(row.user_id),
        profile: profiles.get(String(row.user_id)) ?? null,
        status: (row.status as string | null) ?? null,
        earningsTotal: row.earnings_total == null ? null : Number(row.earnings_total),
        pendingPayout: row.pending_payout == null ? null : Number(row.pending_payout),
        createdAt: (row.created_at as string | null) ?? null,
        payoutHeld: heldUserIds.has(String(row.user_id)),
      })),
      restrictions: restrictionRows.map((row) => ({
        id: String(row.id),
        userId: String(row.user_id),
        profile: profiles.get(String(row.user_id)) ?? null,
        restrictionType: row.restriction_type as "suspended" | "blocked",
        reason: String(row.reason),
        startsAt: String(row.starts_at),
        endsAt: (row.ends_at as string | null) ?? null,
        createdAt: String(row.created_at),
      })),
      payoutHolds: payoutHoldRows.map((row) => ({
        id: String(row.id),
        userId: String(row.user_id),
        profile: profiles.get(String(row.user_id)) ?? null,
        reason: String(row.reason),
        status: String(row.status),
        createdAt: String(row.created_at),
      })),
      audit: ((auditResult.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id),
        adminUserId: String(row.admin_user_id),
        targetUserId: (row.target_user_id as string | null) ?? null,
        action: String(row.action),
        reason: String(row.reason),
        assuranceLevel: String(row.assurance_level),
        createdAt: String(row.created_at),
      })),
    } satisfies AdminConsoleData;
  });

const pendingPreviewSchema = z.object({ postId: z.string().uuid() });

export const getPendingModerationPreview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => pendingPreviewSchema.parse(data))
  .handler(async ({ data, context }) => {
    const admin = await requireOwnerAdmin(context);
    const { data: post, error } = await admin
      .from("posts")
      .select("id,kind,media_type,review_status,media_url,video_url,thumbnail_url")
      .eq("id", data.postId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (
      !post ||
      !(
        post.kind === "video" ||
        post.kind === "reel" ||
        (post.kind === "post" && post.media_type?.toLowerCase().startsWith("video"))
      ) ||
      post.review_status !== "pending_review"
    ) {
      throw new Error("This post is no longer waiting for review.");
    }
    let mediaUrl = typeof post.media_url === "string" ? post.media_url : null;
    if (!mediaUrl && typeof post.video_url === "string") {
      const match = post.video_url.match(/^(videos|reels)\/(.+)$/);
      if (match) {
        const { data: signed, error: signError } = await admin.storage
          .from(match[1]!)
          .createSignedUrl(match[2]!, 60);
        if (signError) throw new Error(signError.message);
        mediaUrl = signed.signedUrl;
      }
    }
    if (!mediaUrl) throw new Error("A review preview is not available for this video.");
    return {
      mediaUrl,
      thumbnailUrl: typeof post.thumbnail_url === "string" ? post.thumbnail_url : null,
    };
  });

export const listAdminReferralLeaderboard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminReferralLeaderboardEntry[]> => {
    const admin = await requireOwnerAdmin(context);
    const rpcClient = admin as unknown as AdminRpcClient;
    const { data, error } = await rpcClient.rpc(
      "admin_verified_referral_leaderboard",
      { p_limit: 500 },
    );
    if (error) throw new Error(error.message);
    if (!Array.isArray(data)) {
      throw new Error("Referral leaderboard returned an unexpected response.");
    }

    return data.map((value) => {
      const row = value as Record<string, unknown>;
      return {
        userId: String(row.user_id ?? ""),
        username: typeof row.username === "string" ? row.username : "user",
        displayName:
          typeof row.display_name === "string" && row.display_name.trim()
            ? row.display_name
            : typeof row.username === "string"
              ? row.username
              : "YourWorld user",
        verifiedReferralCount: Number(row.verified_referral_count ?? 0),
      };
    });
  });

const reviewUserReportSchema = z.object({
  reportId: z.string().uuid(),
  action: z.enum(["resolve", "dismiss", "remove"]),
  reason: z.string().trim().min(1).max(2000),
});

type ModerationStorageReference = { bucket: string; path: string };

function reportedStorageReference(
  reference: unknown,
  allowedBuckets: ReadonlySet<string>,
  ownerId: string,
): ModerationStorageReference | null {
  if (typeof reference !== "string" || !reference) return null;
  for (const bucket of allowedBuckets) {
    if (reference.startsWith(`${bucket}/`)) {
      const path = reference.slice(bucket.length + 1);
      if (!path.includes("..") && path.startsWith(`${ownerId}/`)) {
        return { bucket, path };
      }
    }
  }
  let url: URL;
  try {
    url = new URL(reference);
  } catch {
    return null;
  }
  const match = url.pathname.match(
    /^\/storage\/v1\/object\/(?:sign|public|authenticated)\/([^/]+)\/(.+)$/,
  );
  if (!match) return null;
  let bucket = "";
  let path = "";
  try {
    bucket = decodeURIComponent(match[1]!);
    path = decodeURIComponent(match[2]!);
  } catch {
    return null;
  }
  if (!allowedBuckets.has(bucket) || path.includes("..") || !path.startsWith(`${ownerId}/`)) {
    return null;
  }
  return { bucket, path };
}

async function deleteReportedStorage(
  admin: AdminClient,
  references: Array<{ value: unknown; buckets: ReadonlySet<string>; ownerId: string }>,
) {
  const grouped = new Map<string, Set<string>>();
  for (const item of references) {
    const ref = reportedStorageReference(item.value, item.buckets, item.ownerId);
    if (!ref) continue;
    const paths = grouped.get(ref.bucket) ?? new Set<string>();
    paths.add(ref.path);
    grouped.set(ref.bucket, paths);
  }
  for (const [bucket, paths] of grouped) {
    const { error } = await admin.storage.from(bucket).remove([...paths]);
    if (error && Number((error as { statusCode?: string }).statusCode) !== 404) {
      throw new Error(`The content was hidden, but its stored media could not be removed from ${bucket}.`);
    }
  }
}

async function deleteReportedStreamAsset(streamUid: unknown) {
  if (typeof streamUid !== "string" || !streamUid.trim()) return;
  const accountId = process.env["CLOUDFLARE_ACCOUNT_ID"];
  const token = process.env["CLOUDFLARE_STREAM_API_TOKEN"];
  if (!accountId || !token) {
    throw new Error("The Stream asset is hidden, but its Cloudflare deletion is not configured.");
  }
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/stream/${encodeURIComponent(streamUid)}`,
    { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
  );
  if (!response.ok && response.status !== 404) {
    throw new Error(`The Stream asset is hidden, but Cloudflare returned ${response.status} during deletion.`);
  }
}

async function removeReportedContent(
  admin: AdminClient,
  report: {
    reportedContentId: string | null;
    contentType: string | null;
    messageId: string | null;
  },
) {
  const contentId = report.messageId ?? report.reportedContentId;
  if (!contentId) throw new Error("This report does not identify removable content.");
  const type = String(report.contentType ?? "").toLowerCase();

  if (type === "comment") {
    const { error } = await admin.from("comments").delete().eq("id", contentId);
    if (error) throw new Error(error.message);
    return;
  }
  if (type === "moment") {
    const { data: row, error: readError } = await admin
      .from("moments")
      .select("id,user_id,media_url")
      .eq("id", contentId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (row) {
      const { error: hideError } = await admin
        .from("moments")
        .update({ archived: true })
        .eq("id", contentId);
      if (hideError) throw new Error(hideError.message);
      await deleteReportedStorage(admin, [
        { value: row.media_url, buckets: new Set(["moments"]), ownerId: row.user_id },
      ]);
      const { error } = await admin.from("moments").delete().eq("id", contentId);
      if (error) throw new Error(error.message);
      return;
    }
    const { data: legacy, error: legacyReadError } = await admin
      .from("posts")
      .select("id,user_id,media_url,audio_url")
      .eq("id", contentId)
      .eq("kind", "moment")
      .maybeSingle();
    if (legacyReadError) throw new Error(legacyReadError.message);
    if (!legacy) return;
    const { error: hideError } = await admin
      .from("posts")
      .update({ review_status: "rejected" })
      .eq("id", contentId);
    if (hideError) throw new Error(hideError.message);
    await deleteReportedStorage(admin, [
      { value: legacy.media_url, buckets: new Set(["moments"]), ownerId: legacy.user_id },
      { value: legacy.audio_url, buckets: new Set(["moments"]), ownerId: legacy.user_id },
    ]);
    const { error: deleteError } = await admin.from("posts").delete().eq("id", contentId);
    if (deleteError) throw new Error(deleteError.message);
    return;
  }
  if (["post", "video", "long_video", "reel"].includes(type)) {
    const { data: row, error: readError } = await admin
      .from("posts")
      .select("id,user_id,kind,media_url,thumbnail_url,video_url,cover_image,cover_image_url,cloudflare_stream_uid")
      .eq("id", contentId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!row) return;
    // Hide the post before storage cleanup so a cleanup failure cannot leave it
    // available in public feeds.
    const { error: hideError } = await admin
      .from("posts")
      .update({ review_status: "rejected" })
      .eq("id", contentId);
    if (hideError) throw new Error(hideError.message);
    await deleteReportedStreamAsset(
      row.cloudflare_stream_uid ?? cloudflareStreamUidFromUrl(row.media_url),
    );
    await deleteReportedStorage(admin, [
      { value: row.media_url, buckets: new Set(["videos", "reels"]), ownerId: row.user_id },
      { value: row.video_url, buckets: new Set(["videos", "reels"]), ownerId: row.user_id },
      { value: row.thumbnail_url, buckets: new Set(["videos", "thumbnails"]), ownerId: row.user_id },
      { value: row.cover_image, buckets: new Set(["videos", "thumbnails"]), ownerId: row.user_id },
      { value: row.cover_image_url, buckets: new Set(["videos", "thumbnails"]), ownerId: row.user_id },
    ]);
    const { error } = await admin.from("posts").delete().eq("id", contentId);
    if (error) throw new Error(error.message);
    return;
  }
  if (type === "message") {
    const { data: row, error: readError } = await admin
      .from("messages")
      .select("id,sender_id,media_url,voice_note_url,metadata")
      .eq("id", contentId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!row) return;
    const metadata =
      row.metadata && typeof row.metadata === "object"
        ? row.metadata as Record<string, unknown>
        : {};
    await deleteReportedStorage(admin, [
      { value: row.media_url, buckets: new Set(["messages"]), ownerId: row.sender_id },
      { value: row.voice_note_url, buckets: new Set(["voice_notes"]), ownerId: row.sender_id },
      {
        value: typeof metadata.media_path === "string" && typeof metadata.media_bucket === "string"
          ? `https://invalid.local/storage/v1/object/public/${metadata.media_bucket}/${metadata.media_path}`
          : null,
        buckets: new Set(["messages", "voice_notes"]),
        ownerId: row.sender_id,
      },
    ]);
    const { error } = await admin.from("messages").delete().eq("id", contentId);
    if (error) throw new Error(error.message);
    return;
  }
  throw new Error("This report type requires an account restriction or specialist review.");
}

export const reviewUserReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => reviewUserReportSchema.parse(data))
  .handler(async ({ data, context }) => {
    const admin = await requireOwnerAdmin(context);
    const now = new Date().toISOString();
    const status = data.action === "dismiss" ? "dismissed" : "resolved";
    const { data: pendingReport, error: readError } = await admin
      .from("user_reports")
      .select("reported_user_id,reported_content_id,content_type,message_id")
      .eq("id", data.reportId)
      .eq("status", "pending")
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!pendingReport) throw new Error("This moderation report is no longer pending.");
    if (
      data.action === "resolve" &&
      ["video", "long_video", "reel"].includes(String(pendingReport.content_type ?? "").toLowerCase()) &&
      z.string().uuid().safeParse(pendingReport.reported_content_id).success
    ) {
      const rpc = admin as unknown as AdminRpcClient;
      const { error: holdError } = await rpc.rpc("hold_creator_earnings_for_post", {
        p_post_id: pendingReport.reported_content_id,
        p_report_id: data.reportId,
        p_reason: `Confirmed content report: ${data.reason}`,
      });
      if (holdError) throw new Error(holdError.message);
    }
    if (data.action === "remove") {
      await removeReportedContent(admin, {
        reportedContentId: pendingReport.reported_content_id ?? null,
        contentType: pendingReport.content_type ?? null,
        messageId: pendingReport.message_id ?? null,
      });
    }
    const { data: report, error: reportError } = await admin
      .from("user_reports")
      .update({ status, resolution_reason: data.reason, reviewed_at: now, reviewed_by: context.userId })
      .eq("id", data.reportId)
      .eq("status", "pending")
      .select("reported_user_id,reported_content_id")
      .maybeSingle();
    if (reportError) throw new Error(reportError.message);
    if (!report) throw new Error("This moderation report is no longer pending.");
    await writeAudit(admin, context, report.reported_user_id, `user_report_${data.action}`, data.reason, {
      reportId: data.reportId,
      reportedContentId: report.reported_content_id ?? null,
    });
    return { status };
  });

const reviewPendingPostSchema = z.object({
  postId: z.string().uuid(),
  action: z.enum(["approve", "reject"]),
  reason: z.string().trim().min(1).max(2000),
});

export const reviewPendingModerationPost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => reviewPendingPostSchema.parse(data))
  .handler(async ({ data, context }) => {
    const admin = await requireOwnerAdmin(context);
    const { data: post, error: readError } = await admin
      .from("posts")
      .select("id,user_id,kind,review_status")
      .eq("id", data.postId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!post || post.review_status !== "pending_review") {
      throw new Error("This content is no longer waiting for review.");
    }
    const nextStatus = data.action === "approve" ? "approved" : "rejected";
    const { data: updated, error: updateError } = await admin
      .from("posts")
      .update({ review_status: nextStatus, review_note: data.reason })
      .eq("id", data.postId)
      .eq("review_status", "pending_review")
      .select("id")
      .maybeSingle();
    if (updateError) throw new Error(updateError.message);
    if (!updated) throw new Error("This content was already reviewed.");
    await writeAudit(
      admin,
      context,
      post.user_id,
      `content_moderation_${data.action}`,
      data.reason,
      { postId: data.postId, kind: post.kind },
    );
    return { status: nextStatus };
  });

const copyrightReviewSchema = z.object({
  reportId: z.string().uuid(),
  action: z.enum(["takedown", "reject"]),
  reason: z.string().trim().min(1).max(2000),
});

export const reviewCopyrightReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => copyrightReviewSchema.parse(data))
  .handler(async ({ data, context }) => {
    const admin = await requireOwnerAdmin(context);
    const { data: report, error: readError } = await admin
      .from("copyright_reports")
      .select("id,reporter_user_id,reported_post_id,reported_moment_id,status")
      .eq("id", data.reportId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!report || report.status !== "pending") throw new Error("This copyright report is no longer pending.");

    let creatorUserId: string | null = null;
    let creatorEmail: string | null = null;
    const contentLabel = report.reported_moment_id ? "Moment" : "video";

    if (data.action === "takedown") {
      if (report.reported_post_id) {
        const { data: post, error: postError } = await admin
          .from("posts")
          .select("user_id")
          .eq("id", report.reported_post_id)
          .maybeSingle();
        if (postError) throw new Error(postError.message);
        creatorUserId = post?.user_id ?? null;
        const rpc = admin as unknown as AdminRpcClient;
        const { error: holdError } = await rpc.rpc("hold_creator_earnings_for_post", {
          p_post_id: report.reported_post_id,
          p_report_id: report.id,
          p_reason: `Copyright takedown: ${data.reason}`,
        });
        if (holdError) throw new Error(holdError.message);
        const { error } = await admin.from("posts").delete().eq("id", report.reported_post_id);
        if (error) throw new Error(error.message);
      }
      if (report.reported_moment_id) {
        const { data: moment, error: momentError } = await admin
          .from("moments")
          .select("user_id")
          .eq("id", report.reported_moment_id)
          .maybeSingle();
        if (momentError) throw new Error(momentError.message);
        creatorUserId ??= moment?.user_id ?? null;
        const { error } = await admin.from("moments").delete().eq("id", report.reported_moment_id);
        if (error) throw new Error(error.message);
      }
      if (creatorUserId) {
        const { data: creatorAuth, error: creatorAuthError } =
          await admin.auth.admin.getUserById(creatorUserId);
        if (creatorAuthError) {
          console.warn("[copyright-takedown] Could not retrieve creator email.", {
            reportId: report.id,
          });
        } else if (creatorAuth.user?.email && creatorAuth.user.email_confirmed_at) {
          creatorEmail = creatorAuth.user.email;
        }
      }
    }

    const now = new Date().toISOString();
    const { data: resolvedReport, error: updateError } = await admin
      .from("copyright_reports")
      .update({
        status: data.action === "takedown" ? "resolved" : "rejected",
        resolution_reason: data.reason,
        reviewed_by: context.userId,
        reviewed_at: now,
        resolved_at: now,
      })
      .eq("id", data.reportId)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();
    if (updateError) throw new Error(updateError.message);
    if (!resolvedReport) throw new Error("This copyright report was already reviewed.");
    await writeAudit(admin, context, report.reporter_user_id, `copyright_${data.action}`, data.reason, {
      reportId: data.reportId,
      reportedPostId: report.reported_post_id,
      reportedMomentId: report.reported_moment_id,
    });

    let creatorAlertCreated = false;
    let emailSent = false;
    if (data.action === "takedown" && creatorUserId) {
      const alertBody =
        `An admin-reviewed copyright takedown was applied to your ${contentLabel}. ` +
        `The content has been removed. Reason: ${data.reason}`;
      const { error: notificationError } = await admin
        .from("notifications" as never)
        .insert({
          recipient_id: creatorUserId,
          actor_id: null,
          kind: "monetization",
          title: "Copyright takedown applied",
          body: alertBody,
          entity_type: "copyright_report",
          entity_id: report.id,
          metadata: {
            alert_type: "copyright_takedown",
            copyright_report_id: report.id,
            post_id: report.reported_post_id,
            moment_id: report.reported_moment_id,
          },
          read: false,
        } as never);
      if (notificationError) {
        console.error("[copyright-takedown] Creator notification could not be saved.", {
          reportId: report.id,
          code: notificationError.code,
        });
      } else {
        creatorAlertCreated = true;
      }

      if (creatorEmail) {
        const emailText =
          `A copyright takedown was upheld after review for your YourWorld ${contentLabel}. ` +
          `The content has been removed. Reason: ${data.reason}\n\n` +
          "For next steps, review Copyright & DMCA Policy under Help & Support in the app.";
        const emailResult = await sendReviewEmail({
          eventKey: `copyright-takedown:${report.id}`,
          userId: creatorUserId,
          subject: "Copyright warning for your YourWorld content",
          text: emailText,
          html: `<p>A copyright takedown was upheld after review for your YourWorld ${escapeEmailHtml(contentLabel)}.</p><p>The content has been removed.</p><p><strong>Reason:</strong> ${escapeEmailHtml(data.reason)}</p><p>For next steps, review Copyright &amp; DMCA Policy under Help &amp; Support in the app.</p><p>— YourWorld Creator Admin</p>`,
        });
        emailSent = emailResult.sent;
        if (!emailResult.sent) {
          console.warn("[copyright-takedown] Creator warning email was not sent.", {
            reportId: report.id,
          });
        }
      }
    }
    return {
      status: data.action === "takedown" ? "resolved" : "rejected",
      creatorAlertCreated,
      emailSent,
    };
  });

const restrictionSchema = z.object({
  targetUserId: z.string().uuid(),
  action: z.enum(["suspend", "block", "lift_suspension", "lift_block"]),
  reason: z.string().trim().min(1).max(2000),
  durationHours: z.number().int().min(1).max(24 * 365).nullable().optional(),
});

export const updateAccountRestriction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => restrictionSchema.parse(data))
  .handler(async ({ data, context }) => {
    const admin = await requireOwnerAdmin(context);
    if (data.targetUserId === context.userId) throw new Error("An admin cannot restrict their own account.");
    const restrictionType = data.action.includes("suspension") ? "suspended" : "blocked";

    if (data.action.startsWith("lift_")) {
      const { error } = await admin
        .from("admin_account_restrictions")
        .update({ lifted_at: new Date().toISOString(), lifted_by: context.userId })
        .eq("user_id", data.targetUserId)
        .eq("restriction_type", restrictionType)
        .is("lifted_at", null);
      if (error) throw new Error(error.message);
    } else {
      const endsAt = data.durationHours
        ? new Date(Date.now() + data.durationHours * 60 * 60 * 1000).toISOString()
        : null;
      const { error } = await admin.from("admin_account_restrictions").insert({
        user_id: data.targetUserId,
        restriction_type: restrictionType,
        reason: data.reason,
        created_by: context.userId,
        ends_at: endsAt,
      });
      if (error) throw new Error(error.message);
    }

    await writeAudit(admin, context, data.targetUserId, `account_${data.action}`, data.reason, {
      durationHours: data.durationHours ?? null,
    });
    return { action: data.action };
  });

const payoutHoldSchema = z.object({
  targetUserId: z.string().uuid(),
  action: z.enum(["hold", "release"]),
  reason: z.string().trim().min(1).max(2000),
});

export const updatePayoutHold = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => payoutHoldSchema.parse(data))
  .handler(async ({ data, context }) => {
    const admin = await requireOwnerAdmin(context);
    if (data.action === "hold") {
      const { error } = await admin.from("admin_payout_holds").insert({
        user_id: data.targetUserId,
        reason: data.reason,
        created_by: context.userId,
      });
      if (error) throw new Error(error.message);
    } else {
      const { error } = await admin
        .from("admin_payout_holds")
        .update({ status: "released", released_at: new Date().toISOString(), released_by: context.userId })
        .eq("user_id", data.targetUserId)
        .eq("status", "held");
      if (error) throw new Error(error.message);
      const { error: securityCheckError } = await admin
        .from("payout_requests")
        .update({
          security_check_passed: true,
          security_checked_at: new Date().toISOString(),
          security_check_reason: "Admin released the payout hold",
        })
        .eq("user_id", data.targetUserId)
        .eq("security_check_required", true)
        .eq("security_check_passed", false)
        .in("status", ["processing", "approved"]);
      if (securityCheckError) throw new Error(securityCheckError.message);
    }
    await writeAudit(admin, context, data.targetUserId, `payout_${data.action}`, data.reason);
    return { action: data.action };
  });

export type AdminPayoutRequest = {
  id: string;
  userId: string;
  amount: number;
  netAmount: number;
  tdsDeducted: number;
  status: string;
  currency: "INR" | "USD";
  payoutWindowStart: string | null;
  createdAt: string;
  profile: AdminProfile | null;
  payoutProfile: {
    holderName: string | null;
    legalName: string | null;
    bankName: string | null;
    accountNumber: string | null;
    ifsc: string | null;
    upiId: string | null;
    swiftBic: string | null;
    bankCountry: string | null;
    payoutMethod: "bank" | "paypal" | null;
    routingAba: string | null;
    iban: string | null;
    paypalEmail: string | null;
    taxIdentifier: string | null;
  } | null;
};

export type AdminPayoutRequestsResponse = {
  requests: AdminPayoutRequest[];
  error?: string;
};

export type AdminCreatorEarningHold = {
  id: string;
  userId: string;
  amount: number;
  currency: string;
  source: string;
  sourcePostId: string | null;
  reason: string;
  heldAt: string | null;
  disputeUntil: string | null;
  profile: AdminProfile | null;
};

export const listAdminCreatorEarningHolds = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const admin = await requireOwnerAdmin(context);
    const { data, error } = await admin
      .from("creator_earnings")
      .select(
        "id,user_id,source,creator_amount,currency,source_post_id,moderation_hold_reason,moderation_held_at,moderation_dispute_until",
      )
      .eq("moderation_hold_status", "held")
      .is("payout_id", null)
      .order("moderation_held_at", { ascending: true })
      .limit(200);
    if (error) throw new Error(error.message);

    const rows = (data ?? []) as Array<Record<string, unknown>>;
    const userIds = [...new Set(rows.map((row) => String(row.user_id)))];
    const profileResult = userIds.length
      ? await admin
          .from("profiles")
          .select("id,username,display_name,full_name,is_verified,verification_requested")
          .in("id", userIds)
      : { data: [], error: null };
    if (profileResult.error) throw new Error(profileResult.error.message);
    const profiles = new Map(
      ((profileResult.data ?? []) as AdminProfile[]).map((profile) => [profile.id, profile]),
    );

    return {
      holds: rows.map((row) => {
        const userId = String(row.user_id);
        return {
          id: String(row.id),
          userId,
          amount: Number(row.creator_amount ?? 0),
          currency: String(row.currency ?? "INR"),
          source: String(row.source ?? "creator content"),
          sourcePostId: (row.source_post_id as string | null) ?? null,
          reason: String(row.moderation_hold_reason ?? "Under review"),
          heldAt: (row.moderation_held_at as string | null) ?? null,
          disputeUntil: (row.moderation_dispute_until as string | null) ?? null,
          profile: profiles.get(userId) ?? null,
        } satisfies AdminCreatorEarningHold;
      }),
    };
  });

const releaseCreatorEarningHoldSchema = z.object({
  earningId: z.string().uuid(),
  reason: z.string().trim().min(3).max(2000),
});

export const releaseAdminCreatorEarningHold = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => releaseCreatorEarningHoldSchema.parse(data))
  .handler(async ({ data, context }) => {
    const admin = await requireOwnerAdmin(context);
    const rpc = admin as unknown as AdminRpcClient;
    const { error } = await rpc.rpc("resolve_creator_earning_hold", {
      p_earning_id: data.earningId,
      p_admin_user_id: context.userId,
      p_reason: data.reason,
    });
    if (error) throw new Error(error.message);
    return { status: "released" as const };
  });

export type AdminInternationalPayoutKyc = {
  userId: string;
  country: string;
  legalName: string;
  taxIdentifier: string;
  payoutMethod: "bank" | "paypal";
  routingAba: string | null;
  accountNumber: string | null;
  iban: string | null;
  swiftBic: string | null;
  bankName: string | null;
  paypalEmail: string | null;
  usTaxResidentDeclaration: boolean;
  nonIndianResidentDeclaration: boolean;
  submittedAt: string;
};

export const listAdminPayoutRequests = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminPayoutRequestsResponse> => {
    let admin: AdminClient;
    try {
      admin = await requireOwnerAdmin(context);
    } catch (error) {
      return {
        requests: [],
        error: error instanceof Error ? error.message : "Admin payout access could not be verified.",
      };
    }
    const { data, error } = await admin
      .from("payout_requests")
      .select(
        "id,user_id,amount,net_amount,tds_deducted,status,currency,payout_window_start,created_at",
      )
      .in("status", ["processing", "approved"])
      .order("created_at", { ascending: true })
      .limit(100);
    if (error) return { requests: [], error: error.message };

    const rows = (data ?? []) as Array<Record<string, unknown>>;
    const userIds = [...new Set(rows.map((row) => String(row.user_id ?? "")).filter(Boolean))];
    const usdUserIds = [...new Set(
      rows
        .filter((row) => row.currency === "USD")
        .map((row) => String(row.user_id ?? ""))
        .filter(Boolean),
    )];
    const indiaUserIds = [...new Set(
      rows
        .filter((row) => row.currency !== "USD")
        .map((row) => String(row.user_id ?? ""))
        .filter(Boolean),
    )];
    const rpcClient = context.supabase as unknown as AdminRpcClient;
    let profiles: Map<string, AdminProfile>;
    let payoutResult;
    let indiaPayoutResult: { data: unknown; error: { message: string } | null };
    try {
      [profiles, payoutResult, indiaPayoutResult] = await Promise.all([
        profileMap(admin, userIds),
        userIds.length
          ? admin
              .from("creator_payout_profiles")
              .select(
                "user_id,holder_name,bank_name,ifsc,upi_id,swift_bic,bank_country",
              )
              .in("user_id", userIds)
          : Promise.resolve({ data: [], error: null }),
        indiaUserIds.length
          ? rpcClient.rpc("admin_get_creator_payout_accounts", { p_user_ids: indiaUserIds })
          : Promise.resolve({ data: [], error: null }),
      ]);
    } catch (loadError) {
      return {
        requests: [],
        error: loadError instanceof Error ? loadError.message : "Payout profile details could not be read.",
      };
    }
    if (payoutResult.error) return { requests: [], error: payoutResult.error.message };
    if (indiaPayoutResult.error) {
      return { requests: [], error: indiaPayoutResult.error.message };
    }
    if (indiaUserIds.length) {
      await writeAudit(
        admin,
        context,
        null,
        "view_india_payout_payment_details",
        "Viewed India payout destination details after Admin MFA",
        { userCount: indiaUserIds.length },
      );
    }
    let internationalResult: { data: unknown; error: { message: string } | null };
    try {
      internationalResult = usdUserIds.length
        ? await rpcClient.rpc("admin_get_international_payout_profiles", { p_user_ids: usdUserIds })
        : { data: [], error: null };
    } catch (loadError) {
      return {
        requests: [],
        error: loadError instanceof Error ? loadError.message : "International payout details could not be read.",
      };
    }
    if (internationalResult.error) return { requests: [], error: internationalResult.error.message };

    const internationalProfiles = new Map(
      (Array.isArray(internationalResult.data)
        ? (internationalResult.data as Array<Record<string, unknown>>)
        : []
      ).map((row) => [
        String(row.userId),
        {
          payoutMethod: row.payoutMethod === "paypal" ? "paypal" as const : "bank" as const,
          legalName: row.legalName ? String(row.legalName) : null,
          routingAba: row.routingAba ? String(row.routingAba) : null,
          accountNumber: row.accountNumber ? String(row.accountNumber) : null,
          iban: row.iban ? String(row.iban) : null,
          swiftBic: row.swiftBic ? String(row.swiftBic) : null,
          bankName: row.bankName ? String(row.bankName) : null,
          paypalEmail: row.paypalEmail ? String(row.paypalEmail) : null,
          taxIdentifier: row.taxIdentifier ? String(row.taxIdentifier) : null,
        },
      ]),
    );
    const indiaPayoutAccounts = new Map(
      (Array.isArray(indiaPayoutResult.data)
        ? (indiaPayoutResult.data as Array<Record<string, unknown>>)
        : []
      ).map((row) => [
        String(row.userId),
        row.accountNumber ? String(row.accountNumber) : null,
      ]),
    );
    const payoutProfiles = new Map<string, NonNullable<AdminPayoutRequest["payoutProfile"]>>(
      ((payoutResult.data ?? []) as Array<Record<string, unknown>>).map((row) => [
        String(row.user_id),
        {
          holderName: row.holder_name ? String(row.holder_name) : null,
          legalName: null,
          bankName: row.bank_name ? String(row.bank_name) : null,
          accountNumber: indiaPayoutAccounts.get(String(row.user_id)) ?? null,
          ifsc: row.ifsc ? String(row.ifsc) : null,
          upiId: row.upi_id ? String(row.upi_id) : null,
          swiftBic: row.swift_bic ? String(row.swift_bic) : null,
          bankCountry: row.bank_country ? String(row.bank_country) : null,
          payoutMethod: null,
          routingAba: null,
          iban: null,
          paypalEmail: null,
          taxIdentifier: null,
        } as NonNullable<AdminPayoutRequest["payoutProfile"]>,
      ]),
    );
    for (const [userId, profile] of internationalProfiles) {
      const base = payoutProfiles.get(userId);
      payoutProfiles.set(userId, {
        holderName: base?.holderName ?? null,
        legalName: profile.legalName ?? base?.legalName ?? null,
        bankName: profile.bankName ?? base?.bankName ?? null,
        accountNumber: profile.accountNumber ?? base?.accountNumber ?? null,
        ifsc: base?.ifsc ?? null,
        upiId: base?.upiId ?? null,
        swiftBic: profile.swiftBic ?? base?.swiftBic ?? null,
        bankCountry: base?.bankCountry ?? null,
        payoutMethod: profile.payoutMethod,
        routingAba: profile.routingAba ?? null,
        iban: profile.iban ?? null,
        paypalEmail: profile.paypalEmail ?? null,
        taxIdentifier: profile.taxIdentifier ?? null,
      });
    }
    if (usdUserIds.length) {
      await writeAudit(
        admin,
        context,
        null,
        "view_international_payout_payment_details",
        "Viewed USD payout destination details after Admin MFA",
        { userCount: usdUserIds.length },
      );
    }

    const requests = rows.map((row) => {
        const userId = String(row.user_id);
        return {
          id: String(row.id),
          userId,
          amount: Number(row.amount ?? 0),
          netAmount: Number(row.net_amount ?? 0),
          tdsDeducted: Number(row.tds_deducted ?? 0),
          status: String(row.status ?? ""),
          currency: row.currency === "USD" ? "USD" as const : "INR" as const,
          payoutWindowStart: row.payout_window_start ? String(row.payout_window_start) : null,
          createdAt: String(row.created_at ?? ""),
          profile: profiles.get(userId) ?? null,
          payoutProfile: payoutProfiles.get(userId) ?? null,
        };
      });
    return { requests: Array.isArray(requests) ? requests : [] };
  });

export const listAdminInternationalPayoutKyc = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ requests: AdminInternationalPayoutKyc[]; error?: string }> => {
    let admin: AdminClient;
    try {
      admin = await requireOwnerAdmin(context);
    } catch (error) {
      return {
        requests: [],
        error: error instanceof Error ? error.message : "Admin payout access could not be verified.",
      };
    }
    const rpcClient = context.supabase as unknown as AdminRpcClient;
    let result: { data: unknown; error: { message: string } | null };
    try {
      result = await rpcClient.rpc("admin_list_international_payout_kyc");
    } catch (loadError) {
      return {
        requests: [],
        error: loadError instanceof Error ? loadError.message : "International payout KYC could not be read.",
      };
    }
    const { data, error } = result;
    if (error) return { requests: [], error: error.message };
    const requests = Array.isArray(data) ? (data as AdminInternationalPayoutKyc[]) : [];
    if (requests.length > 0) {
      try {
        await writeAudit(
          admin,
          context,
          null,
          "view_international_payout_kyc_queue",
          "Viewed pending international payout KYC after Admin MFA",
          { requestCount: requests.length },
        );
      } catch (auditError) {
        return {
          requests: [],
          error: auditError instanceof Error ? auditError.message : "The KYC access audit could not be saved.",
        };
      }
    }
    return { requests: Array.isArray(requests) ? requests : [] };
  });

export const reviewAdminInternationalPayoutKyc = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) =>
    z.object({
      userId: z.string().uuid(),
      action: z.enum(["verified", "rejected"]),
      reason: z.string().trim().min(3).max(2000),
    }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const admin = await requireOwnerAdmin(context);
    const rpcClient = context.supabase as unknown as AdminRpcClient;
    const { error } = await rpcClient.rpc("admin_review_international_payout_profile", {
      p_user_id: data.userId,
      p_action: data.action,
      p_reason: data.reason,
    });
    if (error) throw new Error(error.message);
    await writeAudit(
      admin,
      context,
      data.userId,
      `international_payout_kyc_${data.action}`,
      data.reason,
      { reviewStatus: data.action },
    );
    let emailSent = false;
    let emailReason = "Creator has no confirmed email address.";
    const { data: applicantAuth, error: applicantAuthError } =
      await admin.auth.admin.getUserById(data.userId);
    if (applicantAuthError && data.action === "verified") {
      console.warn("[payout-kyc] Could not retrieve creator email for the review update.");
    } else if (data.action === "rejected" || (applicantAuth.user?.email && applicantAuth.user.email_confirmed_at)) {
      const approved = data.action === "verified";
      const message = approved
        ? "Your international payout details have been approved. Future eligible payouts remain in USD and follow the monthly payout window."
        : `Your international payout details need changes before they can be approved. Reviewer note: ${data.reason}`;
      const notice = {
        subject: approved
          ? "Your YourWorld payout KYC is approved"
          : "Action needed for your YourWorld payout KYC",
        text: message,
        html: `<p>${escapeEmailHtml(message)}</p><p>Open Monetization &amp; Wallet in YourWorld to review your details.</p><p>— YourWorld Creator Admin</p>`,
      };
      const result = await sendReviewEmail({
        eventKey: `international-kyc:${data.userId}:${crypto.randomUUID()}`,
        userId: data.userId,
        ...notice,
      });
      emailSent = result.sent;
      if (!result.sent) {
        emailReason = result.reason;
        console.warn("[payout-kyc] Creator review email was not sent.");
      }
    }
    return { userId: data.userId, reviewStatus: data.action, emailSent, emailReason };
  });

/** Read-only queue and review notices; never exposes account numbers or PAN. */
export const getReviewEmailRecovery = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    try {
      const admin = await requireOwnerAdmin(context);
      const { data: indian, error: indiaError } = await admin.from("creator_payout_profiles")
        .select("user_id,holder_name,kyc_status,kyc_review_reason,updated_at,bank_passbook_path,pan_card_path")
        .eq("payout_currency", "INR")
        .in("kyc_status", ["pending", "rejected", "verified"])
        .not("bank_passbook_path", "eq", "")
        .order("kyc_status")
        .order("updated_at", { ascending: false }).limit(50);
      const { data: notices, error: emailError } = await admin.from("review_email_outbox")
        .select("id,subject,status,attempts,last_error,created_at")
        .in("status", ["pending", "failed", "sending"])
        .order("created_at", { ascending: false }).limit(50);
      if (indiaError || emailError) {
        return { indian: [], notices: [], deletions: [], error: "Email recovery is unavailable. Check the email migrations, then refresh." };
      }
      const userIds = (indian ?? []).map((row) => row.user_id);
      const { data: countries, error: countryError } = userIds.length
        ? await admin.from("profiles").select("id,country").in("id", userIds)
        : { data: [], error: null };
      if (countryError) return { indian: [], notices: [], deletions: [], error: "Could not verify applicant countries. Refresh to retry." };
      const indiaIds = new Set((countries ?? [])
        .filter((row) => ["india", "in"].includes((row.country ?? "").trim().toLowerCase()))
        .map((row) => row.id));
      const { data: deletions, error: deletionError } = await admin.from("public_deletion_requests")
        .select("id,email,username,status,created_at").in("status", ["received", "reviewing"])
        .order("created_at").limit(50);
      return {
        indian: (indian ?? []).filter((row) => indiaIds.has(row.user_id)),
        notices: notices ?? [], deletions: deletions ?? [],
        error: deletionError ? "Deletion-request tracking is unavailable. Check migration 0147." : "",
      };
    } catch (error) {
      return { indian: [], notices: [], deletions: [], error: error instanceof Error ? error.message : "Could not load review emails." };
    }
  });

export const rejectIndianPayoutDocuments = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => z.object({
    userId: z.string().uuid(),
    reason: z.string().trim().min(3).max(2000),
    updatedAt: z.string().datetime({ offset: true }),
  }).parse(data))
  .handler(async ({ data, context }) => {
    try {
      const admin = await requireOwnerAdmin(context);
      const { data: noticeId, error } = await admin.rpc("reject_indian_payout_documents", {
        p_user_id: data.userId,
        p_admin_id: context.userId,
        p_reason: data.reason,
        p_expected_updated_at: data.updatedAt,
      });
      if (error) return { saved: false, emailSent: false, message: error.message };
      // Decision, audit and queue entry are already committed atomically.
      // Never report the decision as failed just because SMTP failed.
      try {
        const result = await deliverReviewEmail(String(noticeId));
        return { saved: true, emailSent: result.sent, message: result.sent ? "" : result.reason };
      } catch {
        return { saved: true, emailSent: false, message: "Review saved; its email is in the recovery queue." };
      }
    } catch (error) {
      return { saved: false, emailSent: false, message: error instanceof Error ? error.message : "Could not save the review." };
    }
  });

export const retryReviewNotice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const admin = await requireOwnerAdmin(context);
    try {
      await writeAudit(admin, context, null, "retry_transactional_email", "Admin explicitly retried a saved email", { noticeId: data.id });
      const { error } = await admin.from("review_email_outbox").update({
        attempts: 0, next_attempt_at: new Date().toISOString(),
      }).eq("id", data.id).in("status", ["pending", "failed"]);
      if (error) return { sent: false, message: "Could not reset the saved email retry. Check the email migrations." };
      const result = await deliverReviewEmail(data.id);
      return { sent: result.sent, message: result.sent ? "" : result.reason };
    } catch {
      return { sent: false, message: "The email could not be retried. Refresh to check its status." };
    }
  });

export const updateDeletionRequestStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => z.object({
    id: z.string().uuid(), status: z.enum(["reviewing", "resolved", "declined"]),
    note: z.string().trim().min(3).max(2000),
  }).parse(data))
  .handler(async ({ data, context }) => {
    const admin = await requireOwnerAdmin(context);
    const { data: id, error } = await admin.rpc("review_public_deletion_request", {
      p_id: data.id, p_admin_id: context.userId, p_status: data.status, p_note: data.note,
    });
    if (error) return { saved: false, sent: false, message: error.message };
    try {
      const result = await deliverReviewEmail(String(id));
      return { saved: true, sent: result.sent, message: result.sent ? "" : result.reason };
    } catch {
      return { saved: true, sent: false, message: "Status saved. Its email remains in the queue." };
    }
  });

export const openIndianReviewDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => z.object({
    userId: z.string().uuid(), kind: z.enum(["bank_passbook_path", "pan_card_path"]),
  }).parse(data))
  .handler(async ({ data, context }) => {
    const admin = await requireOwnerAdmin(context);
    const { data: row, error } = await admin.from("creator_payout_profiles")
      .select("bank_passbook_path,pan_card_path").eq("user_id", data.userId).single();
    const path = row?.[data.kind];
    if (error || !path || !path.startsWith(`${data.userId}/`) || path.includes("..")) {
      return { url: "", error: "An owner-scoped private document was not found." };
    }
    await writeAudit(admin, context, data.userId, "view_india_payout_document", "Bank/PAN review", { kind: data.kind });
    const { data: signed, error: signError } = await admin.storage.from("documents").createSignedUrl(path, 60);
    return { url: signed?.signedUrl ?? "", error: signError ? "Could not open the private document." : "" };
  });

const resolvePayoutSchema = z
  .object({
    requestId: z.string().uuid(),
    action: z.enum(["completed", "failed"]),
    reason: z.string().trim().min(1).max(2000),
    paymentReference: z.string().trim().max(200).optional().default(""),
  })
  .superRefine((value, context) => {
    if (value.action === "completed" && !value.paymentReference) {
      context.addIssue({
        code: "custom",
        path: ["paymentReference"],
        message: "Enter the external transfer reference before marking this payout paid.",
      });
    }
  });

export const resolveAdminPayoutRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => resolvePayoutSchema.parse(data))
  .handler(async ({ data, context }) => {
    const admin = await requireOwnerAdmin(context);
    const db = context.supabase as unknown as {
      rpc: (
        functionName: string,
        args: Record<string, string>,
      ) => Promise<{ data: unknown; error: { message: string } | null }>;
    };
    const { error } = await db.rpc("admin_resolve_payout_request", {
      p_request_id: data.requestId,
      p_action: data.action,
      p_reason: data.reason,
      p_payment_reference: data.paymentReference,
    });
    if (error) throw new Error(error.message);
    // The RPC locks pending requests and rejects repeat completion. Notify only
    // after it succeeds; SMTP failure must never reverse a recorded transfer.
    let emailSent = false;
    let emailReason = "";
    if (data.action === "completed" || data.action === "failed") {
      try {
        const { data: payout, error: payoutError } = await admin
          .from("payout_requests")
          .select("user_id, net_amount, currency, status, admin_payment_reference")
          .eq("id", data.requestId)
          .single();
        if (payoutError || !payout || payout.status !== data.action) {
          throw new Error("The saved payout details could not be verified.");
        }
        const { data: recipient, error: recipientError } =
          await admin.auth.admin.getUserById(payout.user_id);
        if (recipientError || !recipient.user?.email || !recipient.user.email_confirmed_at) {
          throw new Error("The creator has no available confirmed email address.");
        }
        const message = data.action === "completed" ? buildPayoutTransferEmail({
          netAmount: Number(payout.net_amount),
          currency: payout.currency,
          reference: payout.admin_payment_reference ?? "",
        }) : {
          subject: "Action needed for your YourWorld payout",
          text: `Your payout request was marked unsuccessful. Reviewer note: ${data.reason}\n\nOpen Monetization & Wallet to check its status and any details requiring correction. This notice does not confirm a bank credit. Contact Yourworld2029@gmail.com if you need help.\n\n— Team YourWorld`,
        };
        const result = await sendReviewEmail({
          eventKey: `payout-status:${data.requestId}:${data.action}`,
          userId: payout.user_id,
          ...message,
        });
        emailSent = result.sent;
        if (!result.sent) emailReason = result.reason;
      } catch {
        emailReason = "The creator notification could not be prepared or sent.";
      }
      if (!emailSent) {
        console.warn("[payout-email] Payout decision recorded, but notification was not sent.");
      }
    }
    return { ok: true, action: data.action, emailSent, emailReason };
  });