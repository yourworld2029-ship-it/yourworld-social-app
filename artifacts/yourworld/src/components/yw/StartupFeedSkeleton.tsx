import { useEffect } from "react";
import { notifyNativeStartupReady } from "@/lib/native-startup";

export function StartupFeedSkeleton() {
  useEffect(notifyNativeStartupReady, []);
  return (
    <main className="min-h-[100dvh] bg-black px-4 text-white" role="status"
      aria-label="Loading YourWorld" aria-busy="true" data-testid="startup-feed-skeleton">
      <div className="mx-auto w-full max-w-lg">
        <header className="flex min-h-14 items-center justify-between border-b border-neutral-900 pb-2"
          style={{ paddingTop: "48px" }}>
          <div className="h-7 w-32 animate-pulse rounded bg-neutral-900" />
          <div className="flex gap-3">
            <div className="size-8 animate-pulse rounded-full bg-neutral-900" />
            <div className="size-8 animate-pulse rounded-full bg-neutral-900" />
          </div>
        </header>
        <div className="flex gap-3 overflow-hidden border-b border-neutral-900/60 py-4">
          {[0, 1, 2, 3, 4].map((item) => (
            <div key={item} className="flex shrink-0 flex-col items-center gap-2">
              <div className="size-16 animate-pulse rounded-full bg-neutral-900" />
              <div className="h-2.5 w-12 animate-pulse rounded bg-neutral-900" />
            </div>
          ))}
        </div>
        <section className="space-y-3 py-4">
          <div className="h-[56vh] min-h-64 max-h-[560px] animate-pulse rounded-xl bg-neutral-800" />
          <div className="h-4 w-2/3 animate-pulse rounded bg-neutral-800" />
          <div className="h-3 w-1/3 animate-pulse rounded bg-neutral-800" />
        </section>
      </div>
    </main>
  );
}
