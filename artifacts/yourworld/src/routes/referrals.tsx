import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Check, Clock3, Copy, Share2, UsersRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth-store";
import { buildReferralAuthPath } from "@/lib/referral-code";
import { buildPublicAppUrl } from "@/lib/public-app-url";
import { sharePublicContent } from "@/lib/share-public";
import { supabase } from "@/integrations/supabase/client";

type ReferralSummaryRow = {
  referral_code: string;
  verified_count: number | string;
};

type ReferralHistoryEntry = {
  referred_user_id: string;
  username: string | null;
  display_name: string;
  invited_at: string;
  status: "verified" | "pending";
};

export const Route = createFileRoute("/referrals")({
  head: () => ({
    meta: [
      { title: "Invite Friends & Referrals — YourWorld" },
      {
        name: "description",
        content: "Invite friends to YourWorld and track verified referrals.",
      },
    ],
  }),
  component: ReferralsPage,
});

async function loadReferralSummary(): Promise<ReferralSummaryRow> {
  const { data, error } = await supabase.rpc(
    "get_my_referral_summary" as never,
    {} as never,
  );
  if (error) throw new Error(error.message);

  const rows = data as unknown as ReferralSummaryRow[] | null;
  const summary = rows?.[0];
  if (!summary || typeof summary.referral_code !== "string") {
    throw new Error("Your referral link is not available yet.");
  }
  return summary;
}

async function loadReferralHistory(): Promise<ReferralHistoryEntry[]> {
  const { data, error } = await supabase.rpc(
    "get_my_referral_history" as never,
    {} as never,
  );
  if (error) {
    console.error("[referrals] history RPC failed", {
      code: error.code,
      message: error.message,
    });
    const failure = new Error(error.message) as Error & {
      code?: string;
    };
    failure.code = error.code;
    throw failure;
  }
  if (!Array.isArray(data)) {
    throw new Error("Referral history returned an unexpected response.");
  }

  return (data as unknown as Array<Record<string, unknown>>).map((row) => ({
    referred_user_id: String(row.referred_user_id ?? ""),
    username: typeof row.username === "string" ? row.username : null,
    display_name:
      typeof row.display_name === "string" && row.display_name.trim()
        ? row.display_name
        : "YourWorld user",
    invited_at: String(row.invited_at ?? ""),
    status: row.status === "verified" ? "verified" : "pending",
  }));
}

async function copyText(value: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const input = document.createElement("textarea");
  input.value = value;
  input.style.position = "fixed";
  input.style.opacity = "0";
  document.body.append(input);
  input.select();
  const copied = document.execCommand("copy");
  input.remove();
  if (!copied) throw new Error("Clipboard is unavailable.");
}

function ReferralsPage() {
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const summaryQuery = useQuery({
    queryKey: ["referral-summary", user?.id],
    queryFn: loadReferralSummary,
    enabled: Boolean(user?.id),
    staleTime: 0,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
  const historyQuery = useQuery({
    queryKey: ["referral-history", user?.id],
    queryFn: loadReferralHistory,
    enabled: Boolean(user?.id),
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.status === "error" ? false : 15_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });

  const code = summaryQuery.data?.referral_code ?? "";
  const invitePath = buildReferralAuthPath(code);
  const inviteUrl = invitePath ? buildPublicAppUrl(invitePath) : "";
  const verifiedCount = Number(summaryQuery.data?.verified_count ?? 0);

  const shareInvite = async () => {
    if (!inviteUrl) return;
    try {
      const result = await sharePublicContent({
        title: "Join me on YourWorld",
        text: "Create your YourWorld account using my invite link.",
        url: invitePath!,
        dialogTitle: "Invite friends",
      });
      if (result === "copied") toast.success("Referral link copied.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not share your referral link.");
    }
  };

  const copyInvite = async () => {
    if (!inviteUrl) return;
    try {
      await copyText(inviteUrl);
      toast.success("Referral link copied.");
    } catch {
      toast.error("Could not copy the referral link.");
    }
  };

  return (
    <main
      className="min-h-[100dvh] bg-background px-4 pb-10 text-foreground"
      style={{ paddingTop: "calc(env(safe-area-inset-top, 0px) + 20px)" }}
    >
      <div className="mx-auto max-w-xl">
        <header className="mb-7 flex items-center gap-3">
          <button
            type="button"
            onClick={() => history.back()}
            aria-label="Go back"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-border bg-card"
          >
            <ArrowLeft size={19} />
          </button>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fuchsia-300">
              YourWorld
            </p>
            <h1 className="text-xl font-bold">Invite Friends & Referrals</h1>
          </div>
        </header>

        {authLoading ? (
          <div className="animate-pulse rounded-3xl border border-border bg-card p-6">
            <div className="h-5 w-40 rounded bg-muted" />
            <div className="mt-4 h-12 rounded-xl bg-muted" />
          </div>
        ) : !user ? (
          <section className="rounded-3xl border border-border bg-card p-6 text-center">
            <UsersRound className="mx-auto h-9 w-9 text-fuchsia-300" />
            <h2 className="mt-4 text-lg font-semibold">Sign in to invite friends</h2>
            <Button
              className="mt-5"
              onClick={() =>
                void navigate({
                  to: "/auth",
                  search: { redirect: "/referrals" },
                })
              }
            >
              Sign in
            </Button>
          </section>
        ) : summaryQuery.isLoading ? (
          <div className="animate-pulse rounded-3xl border border-border bg-card p-6">
            <div className="h-5 w-40 rounded bg-muted" />
            <div className="mt-4 h-12 rounded-xl bg-muted" />
          </div>
        ) : summaryQuery.isError ? (
          <section className="rounded-3xl border border-red-400/20 bg-card p-6 text-center">
            <h2 className="font-semibold">Referrals are temporarily unavailable</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {summaryQuery.error.message}
            </p>
            <Button
              variant="secondary"
              className="mt-4"
              onClick={() => void summaryQuery.refetch()}
            >
              Try again
            </Button>
          </section>
        ) : (
          <>
            <section className="rounded-3xl border border-fuchsia-300/15 bg-gradient-to-br from-fuchsia-500/10 via-card to-violet-500/10 p-6">
              <div className="flex items-start gap-4">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-fuchsia-400/10 text-fuchsia-200">
                  <UsersRound size={24} />
                </span>
                <div>
                  <h2 className="text-lg font-bold">Invite your friends</h2>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">
                    Share your link. Referrals count after a friend confirms their email or phone.
                  </p>
                </div>
              </div>

              <div className="mt-6 rounded-2xl border border-border bg-background/60 p-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.15em] text-muted-foreground">
                  Your invite code
                </p>
                <p className="mt-2 break-all font-mono text-xl font-bold tracking-[0.12em]">
                  {code}
                </p>
                <div className="mt-4 flex gap-2">
                  <Button className="flex-1" onClick={() => void shareInvite()}>
                    <Share2 size={16} /> Share invite
                  </Button>
                  <Button
                    variant="secondary"
                    aria-label="Copy referral link"
                    onClick={() => void copyInvite()}
                  >
                    <Copy size={16} /> Copy
                  </Button>
                </div>
              </div>
            </section>

            <section className="mt-4 rounded-3xl border border-border bg-card p-6">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm text-muted-foreground">Verified referrals</p>
                  <p className="mt-1 text-3xl font-bold">{verifiedCount.toLocaleString()}</p>
                </div>
                <span className="grid h-12 w-12 place-items-center rounded-full bg-emerald-400/10 text-emerald-300">
                  <Check size={23} />
                </span>
              </div>
              <p className="mt-3 text-xs leading-5 text-muted-foreground">
                Only new accounts with a confirmed email address or phone number are included.
              </p>
            </section>

            <section className="mt-4 rounded-3xl border border-border bg-card p-6">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold">Referral History</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    People who joined with your invite link
                  </p>
                </div>
                <span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold">
                  {historyQuery.data?.length ?? 0}
                </span>
              </div>

              {historyQuery.isLoading ? (
                <div className="mt-4 space-y-3" role="status" aria-label="Loading referral history">
                  <div className="h-14 animate-pulse rounded-xl bg-muted/60" />
                  <div className="h-14 animate-pulse rounded-xl bg-muted/60" />
                </div>
              ) : historyQuery.isError ? (
                <div className="mt-4 rounded-xl border border-red-400/20 bg-red-400/5 p-4">
                  <p className="text-sm text-muted-foreground">
                    Could not load referral history.
                  </p>
                  {historyQuery.error instanceof Error && (
                    <p className="mt-2 break-words text-xs text-muted-foreground">
                      {(
                        historyQuery.error as Error & {
                          code?: string;
                          status?: number;
                        }
                      ).code
                        ? `Error ${(
                            historyQuery.error as Error & { code?: string }
                          ).code}: `
                        : ""}
                      {historyQuery.error.message}
                    </p>
                  )}
                  <Button
                    variant="secondary"
                    className="mt-3"
                    onClick={() => void historyQuery.refetch()}
                  >
                    Try again
                  </Button>
                </div>
              ) : historyQuery.data?.length ? (
                <ul className="mt-4 divide-y divide-border">
                  {historyQuery.data.map((invite) => {
                    const verified = invite.status === "verified";
                    const invitedDate = new Date(invite.invited_at);
                    return (
                      <li
                        key={invite.referred_user_id}
                        className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold">{invite.display_name}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {invite.username ? `@${invite.username}` : "Invited account"}
                            {Number.isNaN(invitedDate.getTime())
                              ? ""
                              : ` · ${new Intl.DateTimeFormat(undefined, {
                                  month: "short",
                                  day: "numeric",
                                  year: "numeric",
                                }).format(invitedDate)}`}
                          </p>
                        </div>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                            verified
                              ? "bg-emerald-400/10 text-emerald-300"
                              : "bg-amber-400/10 text-amber-200"
                          }`}
                        >
                          {verified ? <Check size={13} /> : <Clock3 size={13} />}
                          {verified ? "Verified" : "Pending"}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-4 rounded-xl bg-muted/40 px-4 py-6 text-center text-sm text-muted-foreground">
                  Your invited friends will appear here.
                </p>
              )}
            </section>

            <Link
              to="/settings"
              className="mt-5 inline-flex min-h-10 items-center text-sm text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="mr-2 h-4 w-4" /> Back to Settings
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
