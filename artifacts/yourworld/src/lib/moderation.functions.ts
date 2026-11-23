import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  cloudflareStreamPosterUrl,
  cloudflareStreamUidFromUrl,
} from "@/lib/cloudflare-stream-media";

export type ModerationVerdict = {
  /** "safe" = publish, "review" = route to compliance review, "block" = refuse upload. */
  decision: "safe" | "review" | "block";
  /** Brands / trademarks detected in the frames or metadata. */
  brands: string[];
  /** True when the video looks like an undeclared paid promotion. */
  sponsorship: boolean;
  /** Short, neutral reason for the decision. */
  reason: string;
  /** True when the scan could not run (missing key / API failure). */
  skipped?: boolean;
};

const schema = z.object({
  title: z.string().trim().max(300).default(""),
  description: z.string().trim().max(4000).default(""),
  tags: z.array(z.string().max(60)).max(30).default([]),
  paidPromotion: z.boolean().default(false),
  /** Up to 3 base64 JPEG frames sampled from the video (no data: prefix). */
  frames: z.array(z.string().max(4_000_000)).max(3).default([]),
});
const reviewPostSchema = z.object({ postId: z.string().uuid() });

const MODEL = "gemini-2.5-flash";
const BRAND_PROMO_HINTS = [
  "sponsored by",
  "paid partnership",
  "brand deal",
  "promo code",
  "affiliate link",
  "use my code",
];
const ENDPOINT = (key: string) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`;

const SYSTEM = `You are the automated content-safety and brand-detection reviewer for a social video platform.
Analyse the supplied video frames and metadata and reply with JSON only:
{"decision":"safe|review|block","brands":["..."],"sponsorship":true|false,"reason":"short neutral sentence"}
Rules:
- "block": sexual content, nudity, graphic violence/gore, self-harm, hate, illegal drugs/weapons sales, child endangerment, child sexual abuse or exploitation (CSAE/CSAM), grooming, sexualization or solicitation of a minor, trafficking, or attempts to arrange sexual contact with a child.
- "review": visible third-party brands/logos/trademarks, undeclared paid promotion, gambling, medical/financial claims, unclear but risky content.
- "safe": everything else.
- brands: list only clearly identifiable brand or trademark names.
- When child safety is uncertain, choose "review" or "block", never "safe". Do not request, preserve, or reproduce illegal imagery.
- Never include markdown fences or prose outside the JSON object.`;

function parseVerdict(text: string): ModerationVerdict | null {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const raw = JSON.parse(match[0]) as Partial<ModerationVerdict>;
    if (raw.decision !== "safe" && raw.decision !== "review" && raw.decision !== "block") {
      return null;
    }
    const decision = raw.decision;
    return {
      decision,
      brands: Array.isArray(raw.brands) ? raw.brands.filter((b) => typeof b === "string").slice(0, 12) : [],
      sponsorship: !!raw.sponsorship,
      reason: typeof raw.reason === "string" ? raw.reason.slice(0, 300) : "",
    };
  } catch {
    return null;
  }
}

async function performVideoScan(
  data: z.infer<typeof schema>,
): Promise<ModerationVerdict> {
  data = schema.parse(data);
  const key = process.env["GEMINI_API_KEY"];
  if (!key) {
    return {
      decision: "review",
      brands: [],
      sponsorship: false,
      reason: "Automated safety review is unavailable. This video must stay unpublished until it can be reviewed.",
      skipped: true,
    };
  }
  if (data.frames.length === 0) {
    return {
      decision: "review",
      brands: [],
      sponsorship: false,
      reason: "No video frames were available for safety review.",
      skipped: true,
    };
  }

  const parts: Array<Record<string, unknown>> = [
    {
      text: `${SYSTEM}\n\nMetadata:\ntitle: ${data.title}\ndescription: ${data.description}\ntags: ${data.tags.join(", ")}\ndeclared paid promotion: ${data.paidPromotion ? "yes" : "no"}`,
    },
  ];
  for (const frame of data.frames) {
    parts.push({ inlineData: { mimeType: "image/jpeg", data: frame } });
  }

  try {
    const res = await fetch(ENDPOINT(key), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: { temperature: 0, responseMimeType: "application/json" },
      }),
    });

    if (!res.ok) {
      console.error(`Gemini moderation failed [${res.status}]: ${await res.text()}`);
      // Fail closed: a skipped scan is never a clean verdict.
      return {
        decision: "review",
        brands: [],
        sponsorship: false,
        reason: "Automated scan unavailable.",
        skipped: true,
      };
    }

    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    const verdict = parseVerdict(text);
    if (!verdict) {
      return {
        decision: "review",
        brands: [],
        sponsorship: false,
        reason: "Automated scan inconclusive.",
        skipped: true,
      };
    }
    return verdict;
  } catch (err) {
    console.error("Gemini moderation error", err);
    return {
      decision: "review",
      brands: [],
      sponsorship: false,
      reason: "Automated scan unavailable.",
      skipped: true,
    };
  }
}

async function sampleStoredStreamFrames(
  streamUid: string,
  mediaUrl: string | null,
  durationSeconds: number | null,
) {
  if (!mediaUrl || cloudflareStreamUidFromUrl(mediaUrl) !== streamUid) return [];
  const accountId = process.env["CLOUDFLARE_ACCOUNT_ID"];
  const token = process.env["CLOUDFLARE_STREAM_API_TOKEN"];
  if (!accountId || !token) return [];

  const verifyResponse = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/stream/${encodeURIComponent(streamUid)}`,
    {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(12_000),
    },
  );
  if (!verifyResponse.ok) return [];
  const verifyJson = (await verifyResponse.json()) as {
    success?: boolean;
    result?: { uid?: string; readyToStream?: boolean };
  };
  if (
    verifyJson.success !== true ||
    verifyJson.result?.uid !== streamUid ||
    verifyJson.result.readyToStream !== true
  ) {
    return [];
  }

  const duration = Number.isFinite(durationSeconds) && (durationSeconds ?? 0) > 0
    ? durationSeconds!
    : 60;
  const sampleTimes = [...new Set([
    1,
    Math.max(1, Math.floor(duration * 0.25)),
    Math.max(1, Math.floor(duration * 0.65)),
  ])].filter((time) => time < duration);
  const frames: string[] = [];
  for (const time of sampleTimes) {
    const url = cloudflareStreamPosterUrl(mediaUrl, streamUid, time);
    if (!url) continue;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(12_000) });
      const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
      if (!response.ok || !contentType.startsWith("image/")) continue;
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!bytes.length || bytes.length > 4_000_000) continue;
      frames.push(Buffer.from(bytes).toString("base64"));
    } catch {
      // One unavailable sample is not clean; only successfully read frames
      // are sent, and an empty set produces a skipped review verdict.
    }
  }
  return frames;
}

/**
 * The only client path that can publish a long video after its initial
 * pending_review insert. The server checks ownership and writes the status
 * with the service role; a missing/failed scan remains hidden for moderators.
 */
export const reviewUploadedPublicVideoPost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => reviewPostSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { data: postData, error: readError } = await context.supabase
      .from("posts" as never)
      .select("*" as never)
      .eq("id" as never, data.postId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    const post = postData as unknown as {
      id: string;
      user_id: string;
      kind: string;
      media_type: string | null;
      review_status: string;
      media_url: string | null;
      cloudflare_stream_uid: string | null;
      duration_seconds: number | null;
      title: string | null;
      caption: string | null;
      description: string | null;
      hashtags: unknown;
      paid_promotion: boolean | null;
    } | null;
    if (
      !post ||
      post.user_id !== context.userId ||
      !(
        post.kind === "video" ||
        post.kind === "reel" ||
        (post.kind === "post" && post.media_type?.toLowerCase().startsWith("video"))
      ) ||
      post.review_status !== "pending_review"
    ) {
      throw new Error("This video is not available for safety review.");
    }

    const streamUid =
      typeof post.cloudflare_stream_uid === "string"
        ? post.cloudflare_stream_uid
        : cloudflareStreamUidFromUrl(post.media_url);
    const frames = streamUid
      ? await sampleStoredStreamFrames(
          streamUid,
          post.media_url,
          post.duration_seconds,
        )
      : [];
    const scanInput = {
      title: post.title ?? "",
      description: post.description ?? post.caption ?? "",
      tags: Array.isArray(post.hashtags)
        ? post.hashtags.filter((tag): tag is string => typeof tag === "string")
        : [],
      paidPromotion: post.paid_promotion === true,
      routineReviewRequired:
        post.paid_promotion === true ||
        BRAND_PROMO_HINTS.some((hint) =>
          `${post.title ?? ""} ${post.description ?? post.caption ?? ""} ${
            Array.isArray(post.hashtags) ? post.hashtags.join(" ") : ""
          }`.toLowerCase().includes(hint),
        ),
      frames,
    };
    const verdict = await performVideoScan(scanInput);
    const needsRoutineReview =
      scanInput.routineReviewRequired || verdict.sponsorship || verdict.brands.length > 0;
    const status =
      verdict.decision === "safe" &&
      !verdict.skipped &&
      !needsRoutineReview
        ? "approved"
        : "pending_review";
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error: updateError } = await supabaseAdmin
      .from("posts")
      .update({
        review_status: status,
        review_note: status === "approved"
          ? null
          : verdict.decision === "block"
            ? `Automated safety flag; human review required. ${verdict.reason}`.slice(0, 1000)
            : verdict.reason || (scanInput.routineReviewRequired
              ? "Waiting for routine compliance review."
              : "Waiting for safety review."),
      })
      .eq("id", data.postId)
      .eq("user_id", context.userId)
      .eq("review_status", "pending_review");
    if (updateError) throw new Error(updateError.message);
    return { ...verdict, status };
  });
