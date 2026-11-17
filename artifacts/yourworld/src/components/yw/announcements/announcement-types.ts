export type AnnouncementCategory = "announcement" | "fixture" | "app_update";

export type Announcement = {
  id: string;
  title: string;
  message: string;
  media_url: string | null;
  media_type: "image" | "video" | null;
  category: AnnouncementCategory;
  starts_at: string | null;
  expires_at: string | null;
  is_active: boolean;
  created_at: string;
};

export type AnnouncementMedia = {
  url: string;
  mediaType: "image" | "video";
};

export type PublishAnnouncementInput = {
  title: string;
  message: string;
  category: AnnouncementCategory;
  mediaUrl: string | null;
  mediaType: "image" | "video" | null;
  startsAt: string | null;
  expiresAt: string | null;
  isActive: boolean;
};

export function getSafeAnnouncementMediaUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export function announcementCategoryLabel(category: AnnouncementCategory) {
  if (category === "fixture") return "Fixture";
  if (category === "app_update") return "App update";
  return "Announcement";
}

export function formatAnnouncementDate(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}
