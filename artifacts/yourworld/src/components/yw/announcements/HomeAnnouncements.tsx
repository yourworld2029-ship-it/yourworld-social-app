import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, CalendarDays, Megaphone, Smartphone } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  announcementCategoryLabel,
  formatAnnouncementDate,
  getSafeAnnouncementMediaUrl,
  type Announcement,
} from "./announcement-types";

export type HomeAnnouncementsProps = {
  loadAnnouncements: () => Promise<Announcement[]>;
};

const categoryIcon = {
  announcement: Megaphone,
  fixture: CalendarDays,
  app_update: Smartphone,
} as const;

const categoryTone = {
  announcement: "border-fuchsia-300/20 bg-fuchsia-300/[0.08] text-fuchsia-100",
  fixture: "border-amber-200/20 bg-amber-200/[0.07] text-amber-100",
  app_update: "border-cyan-200/20 bg-cyan-200/[0.07] text-cyan-100",
} as const;

function AnnouncementCard({ item }: { item: Announcement }) {
  const Icon = categoryIcon[item.category];
  const mediaUrl = getSafeAnnouncementMediaUrl(item.media_url);
  const date = formatAnnouncementDate(item.created_at);

  return (
    <article className="overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.035]">
      {mediaUrl && item.media_type === "image" ? (
        <img
          src={mediaUrl}
          alt=""
          loading="lazy"
          className="max-h-[min(56vh,420px)] w-full bg-black/30 object-contain"
        />
      ) : mediaUrl && item.media_type === "video" ? (
        <video
          src={mediaUrl}
          controls
          playsInline
          preload="metadata"
          className="max-h-[min(56vh,420px)] w-full bg-black object-contain"
        >
          Your browser does not support video playback.
        </video>
      ) : null}
      <div className="p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] ${categoryTone[item.category]}`}
          >
            <Icon className="size-3.5" aria-hidden="true" />
            {announcementCategoryLabel(item.category)}
          </span>
          {date ? <time className="text-[11px] text-zinc-500">{date}</time> : null}
        </div>
        <h3 className="text-base font-semibold leading-snug text-white sm:text-lg">{item.title}</h3>
        <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-zinc-300">
          {item.message}
        </p>
        {item.category === "fixture" && item.starts_at ? (
          <p className="mt-3 inline-flex items-center gap-2 text-xs font-medium text-amber-100/90">
            <CalendarDays className="size-3.5" aria-hidden="true" />
            Starts {formatAnnouncementDate(item.starts_at) ?? "as scheduled"}
          </p>
        ) : null}
      </div>
    </article>
  );
}

export function HomeAnnouncements({ loadAnnouncements }: HomeAnnouncementsProps) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadAnnouncementsRef = useRef(loadAnnouncements);
  const requestInFlightRef = useRef(false);
  loadAnnouncementsRef.current = loadAnnouncements;

  const load = useCallback(async () => {
    if (requestInFlightRef.current) return;
    requestInFlightRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const result = await loadAnnouncementsRef.current();
      if (!Array.isArray(result)) throw new Error("Unexpected announcements response.");
      setItems(result.filter((item) => item.is_active));
    } catch (error) {
      console.error("[HomeAnnouncements] Could not load announcements.", error);
      setError("Announcements are temporarily unavailable.");
    } finally {
      requestInFlightRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [load, open]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label="Open announcements"
          className="relative grid size-10 shrink-0 place-items-center rounded-full text-neutral-200 transition-colors hover:bg-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-300/70"
        >
          <Megaphone className="size-[21px]" strokeWidth={1.8} aria-hidden="true" />
        </button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[min(88dvh,780px)] w-[calc(100%-1rem)] max-w-xl flex-col gap-0 overflow-hidden rounded-2xl border-white/10 bg-[#111114] p-0 text-white shadow-2xl [color-scheme:dark] [&>button:last-of-type]:grid [&>button:last-of-type]:size-10 [&>button:last-of-type]:place-items-center [&>button:last-of-type]:rounded-full [&>button:last-of-type]:border [&>button:last-of-type]:border-white/15 [&>button:last-of-type]:bg-white/10 [&>button:last-of-type]:text-white [&>button:last-of-type]:opacity-100 [&>button:last-of-type]:hover:bg-white/20 [&>button:last-of-type]:focus-visible:outline-none [&>button:last-of-type]:focus-visible:ring-2 [&>button:last-of-type]:focus-visible:ring-fuchsia-300/70 sm:w-[calc(100%-2rem)] sm:rounded-3xl">
        <DialogHeader className="shrink-0 border-b border-white/[0.07] px-5 py-5 pr-12 text-left sm:px-6">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-2xl border border-fuchsia-300/15 bg-fuchsia-300/[0.08] text-fuchsia-100">
              <Megaphone className="size-5" aria-hidden="true" />
            </span>
            <div>
              <DialogTitle className="text-lg font-semibold tracking-tight text-white">From YourWorld</DialogTitle>
              <DialogDescription className="mt-1 text-xs text-zinc-500">
                Announcements, fixtures and app news.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
          {loading && items.length === 0 ? (
            <div role="status" aria-busy="true" className="space-y-3">
              <span className="sr-only">Loading announcements</span>
              {[0, 1].map((row) => (
                <div key={row} className="animate-pulse rounded-2xl border border-white/[0.07] bg-white/[0.025] p-5">
                  <div className="h-4 w-24 rounded-full bg-white/[0.08]" />
                  <div className="mt-4 h-5 w-3/4 rounded bg-white/[0.08]" />
                  <div className="mt-3 h-3 w-full rounded bg-white/[0.06]" />
                  <div className="mt-2 h-3 w-2/3 rounded bg-white/[0.06]" />
                </div>
              ))}
            </div>
          ) : error && items.length === 0 ? (
            <div role="alert" className="rounded-2xl border border-rose-200/15 bg-rose-200/[0.04] px-5 py-8 text-center">
              <span className="mx-auto grid size-11 place-items-center rounded-2xl bg-rose-200/[0.06] text-rose-100">
                <Megaphone className="size-5" aria-hidden="true" />
              </span>
              <p className="mt-3 text-sm font-medium text-rose-100">{error}</p>
              <p className="mt-1 text-xs leading-5 text-zinc-500">Please check back later.</p>
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-5 py-10 text-center">
              <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-white/[0.05] text-zinc-400">
                <BellRing className="size-5" aria-hidden="true" />
              </span>
              <p className="mt-4 text-sm font-medium text-zinc-200">Nothing new right now</p>
              <p className="mt-1 text-xs leading-5 text-zinc-500">Updates from YourWorld will show up here.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {error ? (
                <p role="status" className="rounded-xl border border-amber-200/15 bg-amber-200/[0.04] px-3 py-2 text-xs text-amber-100">
                  Could not refresh announcements. Showing the latest loaded items.
                </p>
              ) : null}
              {items.map((item) => <AnnouncementCard key={item.id} item={item} />)}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default HomeAnnouncements;
