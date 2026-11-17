import { supabase } from "@/integrations/supabase/client";
import { uploadLargeStorageObjectWithTus } from "@/lib/storage-upload-tus";
import type { Announcement, AnnouncementMediaType } from "@/lib/announcements.functions";

const ANNOUNCEMENT_MEDIA_BUCKET = "announcement-media";
const RESUMABLE_UPLOAD_THRESHOLD = 6 * 1024 * 1024;
const ANNOUNCEMENT_MEDIA_MAX_BYTES = 500 * 1024 * 1024;
const ANNOUNCEMENT_FIELDS =
  "id,title,message,media_url,media_type,category,starts_at,expires_at,is_active,created_at";

export async function loadPublishedAnnouncements(): Promise<Announcement[]> {
  const now = new Date();
  const nowIso = now.toISOString();
  const { data, error } = await supabase
    .from("announcements")
    .select(ANNOUNCEMENT_FIELDS)
    .eq("is_active", true)
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) throw new Error(error.message);

  return ((data ?? []) as Announcement[]).filter((item) => {
    if (!item.starts_at) return true;
    const startTime = Date.parse(item.starts_at);
    if (!Number.isFinite(startTime)) return false;
    return item.category === "fixture" ? startTime >= now.getTime() : startTime <= now.getTime();
  });
}

export async function uploadAnnouncementMedia(file: File): Promise<{
  url: string;
  mediaType: AnnouncementMediaType;
}> {
  const mediaType: AnnouncementMediaType | null = file.type.startsWith("image/")
    ? "image"
    : file.type.startsWith("video/")
      ? "video"
      : null;
  if (!mediaType) throw new Error("Choose an image or video file.");
  if (file.size <= 0 || file.size > ANNOUNCEMENT_MEDIA_MAX_BYTES) {
    throw new Error("The attachment must be smaller than 500 MB.");
  }

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw new Error(sessionError.message);
  const userId = sessionData.session?.user.id;
  if (!userId) throw new Error("Sign in again before uploading announcement media.");

  const extension = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10);
  const path = `${userId}/${crypto.randomUUID()}${extension ? `.${extension}` : ""}`;

  if (file.size > RESUMABLE_UPLOAD_THRESHOLD) {
    const result = await uploadLargeStorageObjectWithTus({
      bucket: ANNOUNCEMENT_MEDIA_BUCKET,
      path,
      file,
      contentType: file.type,
      cacheControl: "31536000",
    });
    if (result.error) throw new Error(result.error);
  } else {
    const { error } = await supabase.storage.from(ANNOUNCEMENT_MEDIA_BUCKET).upload(path, file, {
      cacheControl: "31536000",
      contentType: file.type,
      upsert: false,
    });
    if (error) throw new Error(error.message);
  }

  const { data: publicUrl } = supabase.storage
    .from(ANNOUNCEMENT_MEDIA_BUCKET)
    .getPublicUrl(path);
  if (!publicUrl.publicUrl) throw new Error("Could not create the public media link.");
  return { url: publicUrl.publicUrl, mediaType };
}
