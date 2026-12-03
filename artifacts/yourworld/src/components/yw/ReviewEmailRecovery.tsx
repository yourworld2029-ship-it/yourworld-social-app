import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  getReviewEmailRecovery, openIndianReviewDocument,
  rejectIndianPayoutDocuments, retryReviewNotice, updateDeletionRequestStatus,
} from "@/lib/admin-console.functions";

type Recovery = Awaited<ReturnType<typeof getReviewEmailRecovery>>;

export function ReviewEmailRecovery({ mfaVerified, refreshKey }: {
  mfaVerified: boolean; refreshKey: number;
}) {
  const read = useServerFn(getReviewEmailRecovery);
  const reject = useServerFn(rejectIndianPayoutDocuments);
  const retry = useServerFn(retryReviewNotice);
  const open = useServerFn(openIndianReviewDocument);
  const updateStatus = useServerFn(updateDeletionRequestStatus);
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
        <h4 className="text-xs font-semibold">Deletion-request email updates</h4>
        <p className="text-xs text-zinc-400">Verify account ownership separately before processing. Updating a request status never deletes an account.</p>
        {data?.deletions.map((request) => (
          <article key={request.id} className="rounded-xl border border-white/10 p-3 text-xs">
            <p className="break-all">{request.email} · {request.username || "No username supplied"}</p>
            <p className="mt-1 text-zinc-400">Reference: {request.id} · {request.status}</p>
            <input aria-label="Deletion request status note" maxLength={2000}
              placeholder="Required status explanation for the requester"
              className="mt-2 w-full rounded-lg bg-black/30 px-3 py-2 text-xs"
              value={reasons[request.id] || ""}
              onChange={(event) => setReasons({ ...reasons, [request.id]: event.target.value })} />
            <div className="mt-2 flex flex-wrap gap-2">
              {(["reviewing", "resolved", "declined"] as const).map((status) => (
                <button className={button} key={status} disabled={!!busy || status === request.status}
                  onClick={() => void run(request.id, async () => {
                    const note = reasons[request.id]?.trim() || "";
                    if (note.length < 3) throw new Error("Explain the request status before notifying the requester.");
                    if (!window.confirm(`Save request status "${status}" and email the requester? This does not delete an account.`)) return;
                    const result = await updateStatus({ data: { id: request.id, status, note } });
                    if (!result.saved) throw new Error(result.message);
                    if (result.sent) toast.success("Request status saved and email accepted.");
                    else toast.warning(`Status saved. ${result.message}`);
                    await load();
                  })}>{busy === request.id ? "Please wait…" : status}</button>
              ))}
            </div>
          </article>
        ))}
        <h4 className="text-xs font-semibold">Unsent / uncertain transactional emails</h4>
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
