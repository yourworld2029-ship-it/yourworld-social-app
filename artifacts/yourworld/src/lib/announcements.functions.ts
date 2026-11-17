import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { hasAdminConsoleAccess } from "@/lib/admin-access-policy";

type AdminClient = Awaited<ReturnType<typeof getAdminClient>>;

export type AnnouncementCategory = "announcement" | "fixture" | "app_update";
export type AnnouncementMediaType = "image" | "video";
export type Announcement = {
  id: string;
  title: string;
  message: string;
  media_url: string | null;
  media_type: AnnouncementMediaType | null;
  category: AnnouncementCategory;
  starts_at: string | null;
  expires_at: string | null;
  is_active: boolean;
  created_at: string;
};

type AnnouncementAdminContext = { userId: string; claims: unknown };

function claimsFor(context: AnnouncementAdminContext) {
  return (context.claims ?? {}) as { aal?: string; email?: string };
}

async function getAdminClient() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

async function requireAnnouncementsAdmin(
  context: AnnouncementAdminContext,
): Promise<AdminClient> {
  const admin = await getAdminClient();
  const email = claimsFor(context).email;
  if (!hasAdminConsoleAccess(email, null)) {
    const { data, error } = await admin
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId)
      .eq("role", "admin")
      .maybeSingle();
    if (error || !hasAdminConsoleAccess(email, data?.role)) {
      throw new Error("Forbidden: admin access is required.");
    }
  }
  if (claimsFor(context).aal !== "aal2") {
    throw new Error("Admin MFA is required. Verify your account and try again.");
  }
  return admin;
}

const announcementRowFields =
  "id,title,message,media_url,media_type,category,starts_at,expires_at,is_active,created_at";

const publishAnnouncementSchema = z.object({
  title: z.string().trim().min(1).max(180),
  message: z.string().trim().min(1).max(12000),
  category: z.enum(["announcement", "fixture", "app_update"]),
  mediaUrl: z.string().url().max(2048).nullable(),
  mediaType: z.enum(["image", "video"]).nullable(),
  startsAt: z.string().datetime({ offset: true }).nullable(),
  expiresAt: z.string().datetime({ offset: true }).nullable(),
  isActive: z.boolean(),
}).refine(
  (value) => (value.mediaUrl === null) === (value.mediaType === null),
  { message: "Choose both an attachment URL and media type, or leave both empty." },
).refine(
  (value) => !value.startsAt || !value.expiresAt || value.expiresAt > value.startsAt,
  { message: "The expiry date must be after the start date." },
);

export const listAdminAnnouncements = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Announcement[]> => {
    const admin = await requireAnnouncementsAdmin(context);
    const { data, error } = await admin
      .from("announcements")
      .select(announcementRowFields)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    return (data ?? []) as Announcement[];
  });

export const publishAnnouncement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => publishAnnouncementSchema.parse(data))
  .handler(async ({ data, context }): Promise<Announcement> => {
    const admin = await requireAnnouncementsAdmin(context);
    if (data.mediaUrl) {
      const configuredUrl = process.env["SUPABASE_URL"];
      if (!configuredUrl) throw new Error("Supabase is not configured.");
      const allowedOrigin = new URL(configuredUrl).origin;
      const mediaUrl = new URL(data.mediaUrl);
      if (
        mediaUrl.origin !== allowedOrigin ||
        !mediaUrl.pathname.startsWith("/storage/v1/object/public/announcement-media/")
      ) {
        throw new Error("The attachment must come from the announcement-media bucket.");
      }
    }

    const { data: row, error } = await admin
      .from("announcements")
      .insert({
        title: data.title,
        message: data.message,
        category: data.category,
        media_url: data.mediaUrl,
        media_type: data.mediaType,
        starts_at: data.startsAt,
        expires_at: data.expiresAt,
        is_active: data.isActive,
        created_by: context.userId,
      })
      .select(announcementRowFields)
      .single();
    if (error) throw new Error(error.message);
    return row as Announcement;
  });

export const deleteAnnouncement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => z.object({ announcementId: z.string().trim().min(1).max(128) }).parse(data))
  .handler(async ({ data, context }): Promise<void> => {
    const admin = await requireAnnouncementsAdmin(context);
    const { data: deleted, error } = await admin
      .from("announcements")
      .delete()
      .eq("id", data.announcementId)
      .select("id")
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!deleted) throw new Error("This announcement was already removed or could not be found.");
  });
