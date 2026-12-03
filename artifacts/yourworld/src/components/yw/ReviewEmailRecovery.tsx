import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  getReviewEmailRecovery, openIndianReviewDocument,
  rejectIndianPayoutDocuments, retryReviewNotice,
} from "@/lib/admin-console.functions";

type Recovery = Awaited<ReturnType<typeof getReviewEmailRecovery>>;

export function ReviewEmailRecovery({ mfaVerified, refreshKey }: {
  mfaVerified: boolean; refreshKey: number;
}) {
  const read = useServerFn(getReviewEmailRecovery);
  const reject = useServerFn(rejectIndianPayoutDocuments);
  const retry = useServerFn(retryReviewNotice);
  const open = useServerFn(openIndianReviewDocument);
  const [data, setData] = useState<Recovery | null>(null);
  const [busy, setBusy] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    if (!mfaVerified) { setData(null); return; }
    setLoading(true);
    setError("");
    try {
      const result = await read();
      setData(result);
      setError(result.error);
    } catch {
      setData(null);
      setError("Could not load review emails. Check your connection and refresh.");
    } finally { setLoading(false); }
  }, [mfaVerified, read]);
  useEffect(() => { void load(); }, [load, refreshKey]);

  const run = async (id: string, action: () => Promise<void>) => {
    setBusy(id);
    try { await action(); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Request failed. Please retry."); }
    finally { setBusy(""); }
  };
  const button = "rounded-lg border border-white/15 px-3 py-2 text-xs disabled:opacity-50";
  if (!mfaVerified) return null;
  return (
    <section className="mb-4 rounded-2xl border border-white/10 p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Bank/PAN corrections &amp; review emails</h3>
        <button className={button} disabled={loading || !!busy} onClick={() => void load()}>
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      {error ? <p role="alert" className="mt-3 text-xs text-amber-200">{error}</p> : null}
      {!error ? <div className="mt-3 space-y-3">
        {data?.indian.map((row) => (
          <article key={row.user_id} className="rounded-xl border border-white/10 p-3">
            <p className="text-sm">{row.holder_name || "Indian payout applicant"}</p>
            <p className="mt-1 text-xs text-zinc-400">Bank/PAN status: {row.kyc_status}</p>
            {row.kyc_review_reason && row.kyc_status === "rejected" ?
              <p className="mt-1 text-xs text-amber-200">{row.kyc_review_reason}</p> : null}
            <div className="mt-2 flex flex-wrap gap-2">
              {(["bank_passbook_path", "pan_card_path"] as const).map((kind) => row[kind] ? (
                <button key={kind} className={button} disabled={!!busy}
                  onClick={() => void run(row.user_id, async () => {
                    const popup = window.open("about:blank", "_blank");
                    if (!popup) throw new Error("Allow this private document to open in a new window.");
                    popup.opener = null;
                    try {
                      const result = await open({ data: { userId: row.user_id, kind } });
                      if (!result.url) throw new Error(result.error);
                      popup.location.replace(result.url);
                    } catch (error) {
                      popup.close();
                      throw error;
                    }
                  })}>
                  {kind === "pan_card_path" ? "View PAN proof" : "View bank proof"}
                </button>
              ) : null)}
            </div>
            {row.kyc_status !== "rejected" ? <div className="mt-2 flex flex-wrap gap-2">
              <input className="min-w-0 flex-1 rounded-lg bg-black/30 px-3 py-2 text-xs"
                aria-label="Bank/PAN correction reason" placeholder="Required correction reason"
                maxLength={2000} value={reasons[row.user_id] || ""}
                onChange={(event) => setReasons({ ...reasons, [row.user_id]: event.target.value })} />
              <button className={button} disabled={!!busy}
                onClick={() => void run(row.user_id, async () => {
                  const reason = reasons[row.user_id]?.trim() || "";
                  if (reason.length < 3) throw new Error("Explain which bank/PAN details need correction.");
                  if (!window.confirm("Reject these bank/PAN details and notify the creator? No transfer will be made.")) return;
                  const result = await reject({ data: { userId: row.user_id, reason, updatedAt: row.updated_at } });
                  if (!result.saved) throw new Error(result.message);
                  if (result.emailSent) toast.success("Bank/PAN correction saved and email accepted by the mail server.");
                  else toast.warning(`Review saved. ${result.message}`);
                  await load();
                })}>{busy === row.user_id ? "Please wait…" : "Request correction & email"}</button>
            </div> : null}
          </article>
        ))}
        <h4 className="text-xs font-semibold">Unsent / uncertain review emails</h4>
        <p className="text-xs text-zinc-400">
          Retry only sends the saved notice; it never repeats a review or payout.
          For processing/uncertain notices, check delivery records first. Mail-server acceptance does not guarantee inbox delivery.
        </p>
        {data?.notices.map((notice) => (
          <article key={notice.id} className="rounded-xl border border-white/10 p-3 text-xs">
            <p>{notice.subject}</p>
            <p className="mt-1 text-zinc-400">{notice.status} · {notice.attempts} attempt(s)</p>
            {notice.last_error ? <p className="mt-1 text-amber-200">{notice.last_error}</p> : null}
            {notice.status !== "sending" ? <button className={`${button} mt-2`} disabled={!!busy}
              onClick={() => void run(notice.id, async () => {
                const result = await retry({ data: { id: notice.id } });
                if (result.sent) toast.success("Email accepted by the mail server.");
                else toast.warning(result.message);
                await load();
              })}>{busy === notice.id ? "Sending…" : "Retry email only"}</button> : null}
          </article>
        ))}
        {data?.notices.length === 0 ? <p className="text-xs text-zinc-400">No unsent review emails.</p> : null}
      </div> : null}
    </section>
  );
}
