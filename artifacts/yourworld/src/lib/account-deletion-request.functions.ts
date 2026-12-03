import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getRequest } from "@tanstack/react-start/server";
import { createHmac } from "node:crypto";

const requestSchema = z.object({
  email: z.string().trim().email().max(254),
  username: z.string().trim().max(80).default(""),
  website: z.string().max(200).default(""),
});

export const submitPublicAccountDeletionRequest = createServerFn({ method: "POST" })
  .validator((data: unknown) => requestSchema.parse(data))
  .handler(async ({ data }) => {
    // Hidden honeypot field; bots are acknowledged without sending email.
    if (data.website.trim()) return { sent: true as const };

    try {
      const secret = process.env.SESSION_SECRET;
      if (!secret) throw new Error("Request protection is unavailable");
      const request = getRequest();
      // Use the proxy-appended end, never an arbitrary client-supplied prefix.
      const ip = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim()
        || request.headers.get("x-real-ip") || "unknown";
      const ipHash = createHmac("sha256", secret).update(ip).digest("hex");
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: saved, error } = await supabaseAdmin.rpc("receive_public_deletion_request", {
        p_email: data.email.trim().toLowerCase(),
        p_username: data.username.trim(),
        p_ip_hash: ipHash,
      });
      if (error) {
        return {
          sent: false as const,
          message: error.message.includes("Please wait")
            ? "Please wait before submitting another request, or email support directly."
            : "We couldn't save your request. Please email Yourworld2029@gmail.com directly.",
        };
      }
      // Request and both notices were committed together. Delivery failure must
      // not ask the user to submit the same deletion request again.
      return { sent: true as const, reference: String(saved.id) };
    } catch {
      return {
        sent: false as const,
        message: "We couldn't send your request right now. Please email Yourworld2029@gmail.com directly.",
      };
    }
  });
