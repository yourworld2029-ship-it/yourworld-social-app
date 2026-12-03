import { escapeEmailHtml, sendTransactionalEmail } from "./email.server";
import type { TransactionalEmailResult } from "./email.server";

async function client() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/** Retrying a saved notice never repeats its review, request or transfer. */
export async function sendDurableEmail(input: {
  eventKey: string;
  userId?: string;
  recipientEmail?: string;
  replyTo?: string;
  subject: string;
  text: string;
  html?: string;
  queueOnly?: boolean;
}): Promise<TransactionalEmailResult> {
  try {
    const db = await client();
    const { data, error } = await db.from("review_email_outbox").upsert({
      event_key: input.eventKey,
      user_id: input.userId ?? null,
      ...(input.recipientEmail ? { recipient_email: input.recipientEmail } : {}),
      ...(input.replyTo ? { reply_to: input.replyTo } : {}),
      subject: input.subject,
      body: input.text,
      html: input.html,
    }, { onConflict: "event_key", ignoreDuplicates: true }).select("id").maybeSingle();
    if (error) {
      const schemaMissing = ["42P01", "42703", "PGRST204", "PGRST205"].includes(error.code || "");
      if (input.queueOnly || !schemaMissing) {
        return { sent: false, reason: "The notification could not be queued. Check the email migrations and server connection." };
      }
      // Preserve the existing immediate delivery path while the manual SQL
      // rollout is pending; never disable working review emails.
      const direct = await sendTransactionalEmail({
        to: input.recipientEmail || await confirmedEmail(input.userId || ""),
        replyTo: input.replyTo, subject: input.subject, text: input.text, html: input.html,
      });
      return direct.sent ? direct : {
        ...direct, reason: `${direct.reason} Recovery queue unavailable; check the email migrations.`,
      };
    }
    if (data) return input.queueOnly
      ? { sent: false, reason: "Notification saved for background delivery." }
      : deliverReviewEmail(data.id);
    const { data: existing, error: lookupError } = await db.from("review_email_outbox")
      .select("id,status").eq("event_key", input.eventKey).single();
    if (lookupError || !existing) return { sent: false, reason: "The saved email could not be loaded." };
    if (existing.status === "sent") return { sent: true };
    if (input.queueOnly) return { sent: false, reason: "Notification saved for background delivery." };
    return deliverReviewEmail(existing.id);
  } catch {
    return { sent: false, reason: "The email notification could not be prepared." };
  }
}

export const sendReviewEmail = sendDurableEmail;

async function confirmedEmail(userId: string) {
  const db = await client();
  const { data, error } = await db.auth.admin.getUserById(userId);
  if (error || !data.user?.email || !data.user.email_confirmed_at) {
    throw new Error("A confirmed account email is required.");
  }
  return data.user.email;
}

export async function deliverReviewEmail(id: string): Promise<TransactionalEmailResult> {
  const db = await client();
  const { data, error } = await db.rpc("claim_review_email", { p_id: id });
  if (error) return { sent: false, reason: "The email queue could not be accessed. Check the email migrations." };
  const row = Array.isArray(data) ? data[0] : null;
  if (!row) return { sent: false, reason: "This notice is sent, processing, waiting for retry, or at its automatic retry limit. Do not repeat the underlying action." };
  let result: TransactionalEmailResult;
  try {
    const email = row.recipient_email || await confirmedEmail(row.user_id || "").catch(() => "");
    if (!email) {
      result = { sent: false, reason: "A confirmed account email is required. Retry after the user verifies an email." };
    } else {
      result = await sendTransactionalEmail({
        to: email,
        replyTo: row.reply_to || undefined,
        subject: row.subject,
        text: row.body,
        html: row.html || `<p>${escapeEmailHtml(row.body).replaceAll("\n", "<br>")}</p>`,
      });
    }
  } catch {
    // Unknown transport outcome: never auto-retry it, since it may have been accepted.
    return { sent: false, reason: "Email outcome is uncertain. Check delivery before retrying; the review remains saved." };
  }
  if (!result.sent && result.deliveryUnknown) {
    await db.from("review_email_outbox").update({
      last_error: result.reason, updated_at: new Date().toISOString(),
    }).eq("id", id).eq("status", "sending");
    return result;
  }
  const { error: saveError } = await db.from("review_email_outbox").update({
    status: result.sent ? "sent" : "failed",
    last_error: result.sent ? null : result.reason,
    updated_at: new Date().toISOString(),
    auto_retry: result.sent || !result.permanentFailure,
    next_attempt_at: new Date(Date.now() + retryDelayMs(Number(row.attempts))).toISOString(),
  }).eq("id", id).eq("status", "sending");
  if (saveError) {
    return { sent: false, reason: "Email delivery status could not be saved. Check delivery before retrying." };
  }
  return result;
}

export function retryDelayMs(attempt: number) {
  return [60_000, 300_000, 900_000, 3_600_000][Math.min(3, Math.max(0, attempt - 1))];
}

let workerStarted = false;
let workerBusy = false;
let lastWorkerWarning = 0;

export async function runEmailWorkerBatch(limit = 3) {
  if (workerBusy) return { ok: true, processed: 0 };
  workerBusy = true;
  try {
    const db = await client();
    const { data, error } = await db.from("review_email_outbox").select("id")
      .in("status", ["pending", "failed"]).eq("auto_retry", true).lt("attempts", 5)
      .lte("next_attempt_at", new Date().toISOString()).order("created_at").limit(limit);
    if (error) throw error;
    for (const row of data ?? []) await deliverReviewEmail(row.id);
    await db.rpc("cleanup_transactional_email_records");
    return { ok: true, processed: data?.length ?? 0 };
  } catch {
    if (Date.now() - lastWorkerWarning > 900_000) {
      console.warn("[email-worker] Queue unavailable; check email migrations and server configuration.");
      lastWorkerWarning = Date.now();
    }
    return { ok: false, processed: 0 };
  } finally { workerBusy = false; }
}

/** Runs only in the published server, never the dev preview or a browser. */
export function ensureEmailWorker() {
  if (workerStarted || process.env.NODE_ENV !== "production") return;
  workerStarted = true;
  setTimeout(() => void runEmailWorkerBatch(), 5_000).unref();
  setInterval(() => void runEmailWorkerBatch(), 60_000).unref();
}
