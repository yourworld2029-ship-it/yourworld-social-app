import { ArrowLeft } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { ChatViewport } from "./ChatViewport";

/** Public chrome only: never pass messages, drafts, or private settings here. */
export function ChatOpeningShell({
  name = "Chat",
  onBack,
}: {
  name?: string;
  onBack: () => void;
}) {
  return (
    <ChatViewport>
    <div
      className="fixed inset-0 z-50 flex h-[100dvh] max-h-[100dvh] w-screen flex-col overflow-hidden bg-black font-sans text-white"
      data-testid="chat-opening-shell"
      data-chat-fixed-surface
      aria-busy="true"
    >
      <div className="chat-header sticky top-0 z-50 flex min-w-0 shrink-0 items-center gap-2 border-b border-zinc-800/80 bg-zinc-950 px-3 pb-3 pt-[max(env(safe-area-inset-top,0px),24px)]">
        <button
          onClick={onBack}
          aria-label="Back to Chat"
          className="grid h-9 w-8 shrink-0 place-items-center rounded-full text-zinc-300 hover:text-white"
        >
          <ArrowLeft size={22} />
        </button>
        <span className="min-w-0 truncate text-sm font-bold leading-tight text-white">{name}</span>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden bg-zinc-950/50 p-4">
        <div className="space-y-4 py-3" role="status" aria-label="Loading messages">
          <div className="ml-auto h-10 w-2/3 animate-pulse rounded-2xl bg-zinc-800/80" />
          <div className="h-12 w-3/4 animate-pulse rounded-2xl bg-zinc-800/80" />
          <div className="ml-auto h-9 w-1/2 animate-pulse rounded-2xl bg-zinc-800/80" />
        </div>
      </div>
    </div>
    </ChatViewport>
  );
}

export function ChatOpeningPending() {
  const navigate = useNavigate();
  return <ChatOpeningShell onBack={() => void navigate({ to: "/chat", replace: true })} />;
}
