import { useEffect, useState } from "react";
import { Play } from "lucide-react";
import { canUseAndroidAdMobTest } from "@/lib/admob-test";

export function useDebugLocalDemoAdsEnabled() {
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    setEnabled(canUseAndroidAdMobTest());
  }, []);

  return enabled;
}

export function LocalDemoAd({
  placement,
  afterCount,
}: {
  placement: "feed" | "reel" | "chat-banner";
  afterCount?: number;
}) {
  if (placement === "chat-banner") {
    return (
      <aside
        role="note"
        aria-label="Local demo banner ad. No network request or impression."
        data-local-demo-ad="chat-banner"
        className="mb-3 flex min-h-12 items-center gap-3 rounded-xl border border-fuchsia-300/25 bg-gradient-to-r from-fuchsia-950/60 to-violet-950/50 px-3 py-2"
      >
        <span className="shrink-0 rounded-md border border-fuchsia-200/30 px-2 py-1 text-[9px] font-black tracking-[0.16em] text-fuchsia-100">
          DEMO AD
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-semibold text-white">Chat banner placement</span>
          <span className="block text-[10px] text-white/60">Local preview · no ad request</span>
        </span>
        <span className="shrink-0 rounded-full bg-white/10 px-2 py-1 text-[9px] font-bold text-white/70">
          NOT LIVE
        </span>
      </aside>
    );
  }

  if (placement === "reel") {
    return (
      <aside
        role="note"
        aria-label={`Local demo reel ad after ${afterCount ?? 8} Reels. No video or ad request is loaded.`}
        data-local-demo-ad="reel"
        className="absolute inset-0 grid place-items-center overflow-hidden bg-[#09060d]"
      >
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_35%,rgba(217,70,239,0.34),transparent_52%),radial-gradient(ellipse_at_80%_85%,rgba(124,58,237,0.28),transparent_48%)]" />
        <div className="relative z-10 flex max-w-sm flex-col items-center gap-4 px-8 text-center">
          <span className="rounded-full border border-fuchsia-100/25 bg-black/35 px-3 py-1.5 text-[10px] font-black tracking-[0.18em] text-fuchsia-100">
            DEMO VIDEO AD · NOT LIVE
          </span>
          <span className="grid size-16 place-items-center rounded-full border border-white/35 bg-white/10 text-white shadow-xl shadow-fuchsia-500/20">
            <Play size={26} fill="currentColor" className="ml-1" />
          </span>
          <div>
            <h2 className="text-xl font-bold text-white">Reel ad placement preview</h2>
            <p className="mt-2 text-sm leading-6 text-white/65">
              Appears after {afterCount ?? 8} Reels. This local demo has no video, network request, or impression.
            </p>
          </div>
          <span className="rounded-full bg-white/10 px-4 py-2 text-xs font-semibold text-white/75">
            Preview only
          </span>
        </div>
      </aside>
    );
  }

  return (
    <aside
      role="note"
      aria-label={`Local demo video ad after ${afterCount ?? 8} videos. No video or ad request is loaded.`}
      data-local-demo-ad="feed"
      className="overflow-hidden rounded-2xl border border-fuchsia-300/20 bg-[#101014] text-white"
    >
      <div className="relative grid aspect-video place-items-center overflow-hidden bg-[#09060d]">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_35%,rgba(217,70,239,0.3),transparent_52%),radial-gradient(ellipse_at_80%_85%,rgba(124,58,237,0.24),transparent_48%)]" />
        <span className="absolute left-3 top-3 rounded-md border border-white/25 bg-black/50 px-2 py-1 text-[9px] font-black tracking-[0.16em] text-fuchsia-100">
          DEMO VIDEO AD · NOT LIVE
        </span>
        <span className="relative grid size-12 place-items-center rounded-full border border-white/35 bg-white/10 text-white">
          <Play size={21} fill="currentColor" className="ml-1" />
        </span>
        <span className="absolute bottom-3 left-3 right-3 text-center text-xs font-medium text-white/75">
          Local video-ad placement preview · no media loaded
        </span>
      </div>
      <div className="flex items-center justify-between gap-3 px-3 py-2.5">
        <span className="text-xs font-semibold text-white/80">
          Shown after {afterCount ?? 8} feed videos · no ad request
        </span>
        <span className="shrink-0 rounded-full bg-white/10 px-2.5 py-1 text-[9px] font-bold tracking-wide text-white/65">
          PREVIEW
        </span>
      </div>
    </aside>
  );
}
