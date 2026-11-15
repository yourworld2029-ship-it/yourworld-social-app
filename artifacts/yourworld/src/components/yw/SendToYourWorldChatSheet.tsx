import { useMemo, useState } from "react";
import { Check, Search, Users, X } from "lucide-react";
import { ProfileAvatar } from "@/components/yw/ProfileAvatar";
import type { IncomingSharedContent } from "@/lib/android-share-intent";

export type ShareChatRecipient = {
  id: string;
  name: string;
  avatarUrl: string | null;
};

type Props = {
  share: IncomingSharedContent;
  recipients: ShareChatRecipient[];
  selectedThreadIds: string[];
  onSelectionChange: (threadIds: string[]) => void;
  onSend: () => void;
  onCancel: () => void;
};

export function SendToYourWorldChatSheet({
  share,
  recipients,
  selectedThreadIds,
  onSelectionChange,
  onSend,
  onCancel,
}: Props) {
  const [query, setQuery] = useState("");
  const matchingRecipients = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    if (!normalized) return recipients;
    return recipients.filter((recipient) =>
      recipient.name.toLocaleLowerCase().includes(normalized),
    );
  }, [query, recipients]);

  const toggleRecipient = (threadId: string) => {
    onSelectionChange(
      selectedThreadIds.includes(threadId)
        ? selectedThreadIds.filter((id) => id !== threadId)
        : [...selectedThreadIds, threadId],
    );
  };

  const mediaSummary =
    share.media.length === 0
      ? "Link or message"
      : `${share.media.length} shared ${share.media.length === 1 ? "file" : "files"}`;

  return (
    <div className="fixed inset-0 z-[120] flex items-end justify-center bg-black/75 backdrop-blur-[2px]">
      <section
        aria-labelledby="send-to-yourworld-chat-title"
        aria-describedby="send-to-yourworld-chat-summary"
        aria-modal="true"
        className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-[28px] border border-white/10 bg-[#14131a] px-4 pb-[max(env(safe-area-inset-bottom),16px)] pt-3 text-white shadow-[0_-16px_60px_rgba(0,0,0,0.4)] sm:mb-4 sm:rounded-[28px]"
        role="dialog"
      >
        <div aria-hidden="true" className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20" />
        <div className="mb-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-pink-300">
              YourWorld Chat
            </p>
            <h2 id="send-to-yourworld-chat-title" className="mt-1 text-xl font-semibold tracking-tight">
              Send to YourWorld Chat
            </h2>
          </div>
          <button
            aria-label="Close share sheet"
            className="rounded-full p-2.5 text-zinc-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#14131a]"
            onClick={onCancel}
            type="button"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div id="send-to-yourworld-chat-summary" className="mb-4 rounded-2xl border border-white/[0.08] bg-white/[0.045] p-3.5">
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
            <Users aria-hidden="true" className="h-4 w-4 text-pink-300" />
            <span>{mediaSummary}</span>
          </div>
          {share.text ? (
            <p className="mt-2 line-clamp-3 break-words text-sm text-white/90">
              {share.text}
            </p>
          ) : null}
          {share.mediaError ? (
            <p className="mt-2 text-xs text-amber-300">{share.mediaError}</p>
          ) : null}
        </div>

        <label className="relative mb-3 block">
          <span className="sr-only">Search chats</span>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            autoComplete="off"
            autoFocus
            className="w-full rounded-xl border border-white/10 bg-white/[0.055] py-3.5 pl-11 pr-3 text-sm text-white outline-none transition-colors placeholder:text-zinc-500 focus:border-pink-300/70 focus:ring-2 focus:ring-pink-300/20"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search chats"
            type="search"
            value={query}
          />
        </label>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {matchingRecipients.length === 0 ? (
            <div className="mx-1 my-3 rounded-2xl border border-dashed border-white/10 bg-white/[0.025] px-4 py-9 text-center">
              <p className="text-sm font-medium text-zinc-200">
                {recipients.length ? "No chats match that search." : "No recent chats yet."}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                {recipients.length ? "Try another name." : "Your recent conversations will appear here."}
              </p>
            </div>
          ) : (
            <ul aria-label="Recent chats" className="space-y-1">
              {matchingRecipients.map((recipient) => {
                const selected = selectedThreadIds.includes(recipient.id);
                return (
                  <li key={recipient.id}>
                    <button
                      aria-label={`${selected ? "Remove" : "Add"} ${recipient.name} ${selected ? "from" : "to"} share recipients`}
                      aria-pressed={selected}
                      className={`flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#14131a] ${
                        selected ? "border-pink-300/20 bg-pink-500/[0.12]" : "border-transparent hover:bg-white/[0.055]"
                      }`}
                      onClick={() => toggleRecipient(recipient.id)}
                      type="button"
                    >
                      <div className="h-11 w-11 shrink-0 overflow-hidden rounded-full bg-zinc-800 ring-1 ring-inset ring-white/10">
                        <ProfileAvatar
                          user={{
                            full_name: recipient.name,
                            username: "",
                            avatar_url: recipient.avatarUrl,
                            profile_pic: recipient.avatarUrl,
                          }}
                        />
                      </div>
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">
                        {recipient.name}
                      </span>
                      <span
                        aria-hidden="true"
                        className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border ${
                          selected
                            ? "border-pink-300 bg-pink-400 text-[#24111c]"
                            : "border-white/20 text-transparent"
                        }`}
                      >
                        <Check className="h-4 w-4" strokeWidth={2.5} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <button
          className="mt-3 w-full rounded-full bg-pink-500 px-5 py-3.5 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(236,72,153,0.18)] transition-colors hover:bg-pink-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-200 focus-visible:ring-offset-2 focus-visible:ring-offset-[#14131a] disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-zinc-500 disabled:shadow-none"
          disabled={selectedThreadIds.length === 0}
          onClick={onSend}
          type="button"
        >
          Send to {selectedThreadIds.length} {selectedThreadIds.length === 1 ? "chat" : "chats"}
        </button>
      </section>
    </div>
  );
}
