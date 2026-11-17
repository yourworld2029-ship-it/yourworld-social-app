import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { CalendarClock, Check, ImagePlus, Megaphone, RefreshCw, Trash2, Upload, Video, X } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  announcementCategoryLabel,
  formatAnnouncementDate,
  getSafeAnnouncementMediaUrl,
  type Announcement,
  type AnnouncementCategory,
  type AnnouncementMedia,
  type PublishAnnouncementInput,
} from "./announcement-types";

export type AdminAnnouncementsManagerProps = {
  loadAnnouncements: () => Promise<Announcement[]>;
  uploadMedia: (file: File) => Promise<AnnouncementMedia>;
  publishAnnouncement: (input: PublishAnnouncementInput) => Promise<void>;
  deleteAnnouncement: (announcementId: string) => Promise<void>;
};

const fieldClass =
  "mt-1.5 min-h-11 w-full rounded-xl border border-white/10 bg-black/25 px-3.5 py-2.5 text-sm text-zinc-100 outline-none transition placeholder:text-zinc-600 focus:border-fuchsia-200/40 focus:ring-2 focus:ring-fuchsia-200/10";

const categories: AnnouncementCategory[] = ["announcement", "fixture", "app_update"];

function toIsoOrNull(value: string) {
  return value ? new Date(value).toISOString() : null;
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function AdminAnnouncementsManager({
  loadAnnouncements,
  uploadMedia,
  publishAnnouncement,
  deleteAnnouncement,
}: AdminAnnouncementsManagerProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadAnnouncementsRef = useRef(loadAnnouncements);
  const loadInFlightRef = useRef(false);
  loadAnnouncementsRef.current = loadAnnouncements;
  const [items, setItems] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [category, setCategory] = useState<AnnouncementCategory>("announcement");
  const [media, setMedia] = useState<AnnouncementMedia | null>(null);
  const [startsAt, setStartsAt] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    if (loadInFlightRef.current) return;
    loadInFlightRef.current = true;
    setLoading(true);
    setLoadError(null);
    try {
      const result = await loadAnnouncementsRef.current();
      if (!Array.isArray(result)) throw new Error("Unexpected announcements response.");
      setItems(result);
    } catch (error) {
      console.error("[AdminAnnouncementsManager] Could not load announcements.", error);
      setLoadError(getErrorMessage(error, "The announcement list is temporarily unavailable."));
    } finally {
      loadInFlightRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setFeedback(null);
    if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) {
      setFeedback({ kind: "error", text: "Choose an image or video file." });
      return;
    }
    setUploading(true);
    try {
      const uploaded = await uploadMedia(file);
      if (!getSafeAnnouncementMediaUrl(uploaded.url)) {
        throw new Error("The uploaded media URL is not a valid HTTP or HTTPS URL.");
      }
      setMedia(uploaded);
      setFeedback({ kind: "success", text: "Media uploaded and ready to publish." });
    } catch (error) {
      setFeedback({ kind: "error", text: getErrorMessage(error, "Media upload failed. Try again.") });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handlePublish = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFeedback(null);
    if (startsAt && expiresAt && new Date(expiresAt).getTime() <= new Date(startsAt).getTime()) {
      setFeedback({ kind: "error", text: "Expiry must be later than the start time." });
      return;
    }
    const input: PublishAnnouncementInput = {
      title: title.trim(),
      message: message.trim(),
      category,
      mediaUrl: media?.url ?? null,
      mediaType: media?.mediaType ?? null,
      startsAt: toIsoOrNull(startsAt),
      expiresAt: toIsoOrNull(expiresAt),
      isActive,
    };
    setPublishing(true);
    try {
      await publishAnnouncement(input);
      setFeedback({ kind: "success", text: "Announcement published." });
      setTitle("");
      setMessage("");
      setCategory("announcement");
      setMedia(null);
      setStartsAt("");
      setExpiresAt("");
      setIsActive(true);
      await load();
    } catch (error) {
      setFeedback({ kind: "error", text: getErrorMessage(error, "Could not publish announcement. Try again.") });
    } finally {
      setPublishing(false);
    }
  };

  const handleDelete = async (item: Announcement) => {
    if (deletingId || !window.confirm(`Permanently delete "${item.title}"? This cannot be undone.`)) return;
    const previousItems = items;
    setFeedback(null);
    setDeletingId(item.id);
    setItems((current) => current.filter((entry) => entry.id !== item.id));
    try {
      await deleteAnnouncement(item.id);
      setFeedback({ kind: "success", text: "Announcement deleted." });
    } catch (error) {
      setItems(previousItems);
      setFeedback({ kind: "error", text: getErrorMessage(error, "Could not delete this announcement.") });
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="space-y-5 text-white">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fuchsia-200/70">YourWorld / communications</p>
          <h2 className="mt-1 text-xl font-bold tracking-tight sm:text-2xl">Announcements & fixtures</h2>
          <p className="mt-1 text-sm text-zinc-500">Publish a note that appears in the home feed announcement panel.</p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 text-xs font-semibold text-zinc-300 transition hover:bg-white/[0.07] disabled:opacity-50"
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          Refresh list
        </button>
      </header>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(320px,0.9fr)]">
        <form onSubmit={(event) => void handlePublish(event)} className="rounded-2xl border border-white/[0.09] bg-[#141418] p-4 sm:p-5">
          <div className="mb-5 flex items-center gap-3 border-b border-white/[0.07] pb-4">
            <span className="grid size-10 place-items-center rounded-xl border border-fuchsia-200/15 bg-fuchsia-200/[0.06] text-fuchsia-100">
              <Megaphone className="size-5" aria-hidden="true" />
            </span>
            <div>
              <h3 className="text-sm font-semibold">Create a post</h3>
              <p className="mt-0.5 text-xs text-zinc-500">A clear title helps people scan updates quickly.</p>
            </div>
          </div>

          <div className="space-y-4">
            <label className="block text-xs font-semibold text-zinc-300">
              Title
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={120}
                required
                placeholder="A short, specific headline"
                className={fieldClass}
              />
            </label>
            <label className="block text-xs font-semibold text-zinc-300">
              Message
              <textarea
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                maxLength={4000}
                required
                rows={5}
                placeholder="Share the details people need to know."
                className={`${fieldClass} min-h-32 resize-y leading-6`}
              />
              <span className="mt-1 block text-right text-[10px] font-normal text-zinc-600">{message.length}/4000</span>
            </label>
            <label className="block text-xs font-semibold text-zinc-300">
              Category
              <Select value={category} onValueChange={(value) => setCategory(value as AnnouncementCategory)}>
                <SelectTrigger className={`${fieldClass} mt-1.5`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="z-[200] border-white/10 bg-[#17171c] text-white shadow-xl">
                  {categories.map((value) => (
                    <SelectItem
                      key={value}
                      value={value}
                      className="cursor-pointer text-white focus:bg-fuchsia-300/15 focus:text-white"
                    >
                      {announcementCategoryLabel(value)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>

            <div>
              <span className="text-xs font-semibold text-zinc-300">Media</span>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*"
                className="sr-only"
                aria-label="Choose image or video media"
                onChange={(event) => void handleFile(event.target.files?.[0])}
              />
              {media ? (
                <div className="mt-2 flex items-center gap-3 rounded-xl border border-white/[0.08] bg-black/20 p-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-white/[0.06] text-zinc-300">
                    {media.mediaType === "video" ? <Video className="size-4" /> : <ImagePlus className="size-4" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-zinc-200">{media.mediaType === "video" ? "Video attached" : "Image attached"}</p>
                    <p className="truncate text-[10px] text-zinc-500">{media.url}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setMedia(null); setFeedback(null); }}
                    aria-label="Remove attached media"
                    className="grid size-9 shrink-0 place-items-center rounded-lg text-zinc-400 transition hover:bg-white/[0.07] hover:text-white"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  className="mt-2 flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/15 bg-black/15 px-4 text-xs font-medium text-zinc-400 transition hover:border-fuchsia-200/30 hover:bg-fuchsia-200/[0.03] hover:text-zinc-200 disabled:opacity-50"
                >
                  {uploading ? <RefreshCw className="size-4 animate-spin" /> : <Upload className="size-4" />}
                  {uploading ? "Uploading media…" : "Choose an image or video"}
                </button>
              )}
              {uploading && media ? <p role="status" className="mt-2 text-xs text-zinc-500">Uploading replacement media…</p> : null}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-zinc-300">
                Starts at
                <input type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} className={fieldClass} />
              </label>
              <label className="block text-xs font-semibold text-zinc-300">
                Expires at
                <input type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} className={fieldClass} />
              </label>
            </div>
            <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-white/[0.07] bg-black/15 px-3.5 py-3">
              <span>
                <span className="block text-xs font-semibold text-zinc-200">Active immediately</span>
                <span className="mt-0.5 block text-[11px] text-zinc-500">Inactive posts stay hidden until enabled elsewhere.</span>
              </span>
              <input
                type="checkbox"
                checked={isActive}
                onChange={(event) => setIsActive(event.target.checked)}
                className="size-4 accent-fuchsia-300"
              />
            </label>

            {feedback ? (
              <p
                role={feedback.kind === "error" ? "alert" : "status"}
                className={`rounded-xl border px-3.5 py-3 text-xs ${
                  feedback.kind === "success"
                    ? "border-emerald-200/15 bg-emerald-200/[0.05] text-emerald-100"
                    : "border-rose-200/15 bg-rose-200/[0.05] text-rose-100"
                }`}
              >
                {feedback.text}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={publishing || uploading || !title.trim() || !message.trim()}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-fuchsia-300 px-4 text-sm font-bold text-[#1b0e1d] transition hover:bg-fuchsia-200 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {publishing ? <RefreshCw className="size-4 animate-spin" /> : <Check className="size-4" />}
              {publishing ? "Publishing…" : "Publish announcement"}
            </button>
          </div>
        </form>

        <section className="min-w-0 rounded-2xl border border-white/[0.09] bg-[#141418]">
          <div className="flex items-center justify-between gap-3 border-b border-white/[0.07] px-4 py-4 sm:px-5">
            <div>
              <h3 className="text-sm font-semibold">Recent posts</h3>
              <p className="mt-1 text-xs text-zinc-500">Latest announcements and fixtures</p>
            </div>
            <span className="rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[10px] font-semibold tabular-nums text-zinc-400">
              {items.length}
            </span>
          </div>
          {loading && items.length === 0 ? (
            <div role="status" aria-busy="true" className="space-y-3 p-4">
              <span className="sr-only">Loading announcements</span>
              {[0, 1, 2].map((row) => (
                <div key={row} className="animate-pulse rounded-xl border border-white/[0.06] p-3">
                  <div className="h-3 w-20 rounded bg-white/[0.08]" />
                  <div className="mt-3 h-4 w-3/4 rounded bg-white/[0.07]" />
                  <div className="mt-2 h-3 w-full rounded bg-white/[0.05]" />
                </div>
              ))}
            </div>
          ) : loadError && items.length === 0 ? (
            <div className="p-5">
              <p role="alert" className="text-sm text-rose-100">{loadError}</p>
              <p className="mt-2 text-xs leading-5 text-zinc-500">Use Refresh list above to try again later.</p>
            </div>
          ) : items.length === 0 ? (
            <div className="px-5 py-10 text-center">
              <span className="mx-auto grid size-11 place-items-center rounded-xl bg-white/[0.04] text-zinc-500"><Megaphone className="size-5" /></span>
              <p className="mt-3 text-sm font-medium text-zinc-300">No posts yet</p>
              <p className="mt-1 text-xs text-zinc-500">Your published posts will appear here.</p>
            </div>
          ) : (
            <div className="max-h-[720px] divide-y divide-white/[0.06] overflow-y-auto">
              {loadError ? <p role="status" className="px-4 py-2 text-xs text-amber-100">{loadError}</p> : null}
              {items.map((item) => {
                const safeUrl = getSafeAnnouncementMediaUrl(item.media_url);
                const date = formatAnnouncementDate(item.created_at);
                return (
                  <article key={item.id} className="flex gap-3 px-4 py-4 sm:px-5">
                    <span className={`mt-0.5 size-2 shrink-0 rounded-full ${item.is_active ? "bg-emerald-300" : "bg-zinc-600"}`} aria-label={item.is_active ? "Active" : "Inactive"} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full border border-white/[0.08] bg-white/[0.035] px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.1em] text-zinc-400">
                          {announcementCategoryLabel(item.category)}
                        </span>
                        {date ? <time className="text-[10px] text-zinc-600">{date}</time> : null}
                      </div>
                      <h4 className="mt-2 truncate text-sm font-semibold text-zinc-100">{item.title}</h4>
                      <p className="mt-1 line-clamp-2 whitespace-pre-wrap break-words text-xs leading-5 text-zinc-500">{item.message}</p>
                      {safeUrl && item.media_type === "image" ? (
                        <img src={safeUrl} alt="" loading="lazy" className="mt-3 max-h-40 w-full rounded-lg bg-black/30 object-contain" />
                      ) : safeUrl && item.media_type === "video" ? (
                        <video src={safeUrl} controls playsInline preload="metadata" className="mt-3 max-h-40 w-full rounded-lg bg-black object-contain">
                          Your browser does not support video playback.
                        </video>
                      ) : null}
                      {(item.starts_at || item.expires_at) ? (
                        <p className="mt-2 inline-flex items-center gap-1.5 text-[10px] text-zinc-500">
                          <CalendarClock className="size-3" aria-hidden="true" />
                          {item.starts_at ? `Starts ${formatAnnouncementDate(item.starts_at) ?? "—"}` : "No start time"}
                          {item.expires_at ? ` · Ends ${formatAnnouncementDate(item.expires_at) ?? "—"}` : ""}
                        </p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDelete(item)}
                      disabled={deletingId !== null}
                      aria-label={`Delete announcement: ${item.title}`}
                      title="Delete announcement"
                      className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center gap-2 self-start rounded-xl border border-rose-200/15 bg-rose-200/[0.06] px-2.5 text-xs font-semibold text-rose-100 transition hover:border-rose-200/30 hover:bg-rose-200/[0.12] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-200/60 disabled:cursor-wait disabled:opacity-50 sm:min-w-0"
                    >
                      {deletingId === item.id ? <RefreshCw className="size-4 animate-spin" aria-hidden="true" /> : <Trash2 className="size-4" aria-hidden="true" />}
                      <span className="hidden sm:inline">Delete</span>
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </section>
  );
}

export default AdminAnnouncementsManager;
