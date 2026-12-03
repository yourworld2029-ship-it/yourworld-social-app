import { escapeEmailHtml, sendTransactionalEmail } from "./email.server";
import type { TransactionalEmailResult } from "./email.server";

async function client() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/** Durable review-only notices; retrying never repeats a review or a transfer. */
export async function sendReviewEmail(input: {
  eventKey: string;
  userId: string;
  subject: string;
  text: string;
  html: string;
}): Promise<TransactionalEmailResult> {
  try {
    const db = await client();
    const { data, error } = await db.from("review_email_outbox").upsert({
      event_key: input.eventKey,
      user_id: input.userId,
      subject: input.subject,
      body: input.text,
      html: input.html,
    }, { onConflict: "event_key", ignoreDuplicates: true }).select("id").maybeSingle();
    if (error) {
      // Preserve the existing immediate delivery path while the manual SQL
      // rollout is pending; never disable working review emails.
      const direct = await sendTransactionalEmail({
        to: await confirmedEmail(input.userId), subject: input.subject,
        text: input.text, html: input.html,
      });
      return direct.sent ? direct : {
        ...direct, reason: `${direct.reason} Recovery queue unavailable; apply migration 0146.`,
      };
    }
    if (data) return deliverReviewEmail(data.id);
    const { data: existing, error: lookupError } = await db.from("review_email_outbox")
      .select("id,status").eq("event_key", input.eventKey).single();
    if (lookupError || !existing) return { sent: false, reason: "The saved email could not be loaded." };
    if (existing.status === "sent") return { sent: true };
    return deliverReviewEmail(existing.id);
  } catch {
    return { sent: false, reason: "Review saved, but its notification could not be prepared." };
  }
}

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
  if (error) return { sent: false, reason: "The email queue could not be accessed. Check migration 0146." };
  const row = Array.isArray(data) ? data[0] : null;
  if (!row) return { sent: false, reason: "This notice is already sent or being processed. Do not repeat its review." };
  let result: TransactionalEmailResult;
  try {
    const { data: recipient, error: recipientError } = await db.auth.admin.getUserById(row.user_id);
    if (recipientError || !recipient.user?.email || !recipient.user.email_confirmed_at) {
      result = { sent: false, reason: "A confirmed account email is required. Retry after the user verifies an email." };
    } else {
      result = await sendTransactionalEmail({
        to: recipient.user.email,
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
  }).eq("id", id).eq("status", "sending");
  if (saveError) {
    return { sent: false, reason: "Email delivery status could not be saved. Check delivery before retrying." };
  }
  return result;
}
