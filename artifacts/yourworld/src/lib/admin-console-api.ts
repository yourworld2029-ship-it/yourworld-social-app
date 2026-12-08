import { supabase } from "@/integrations/supabase/client";
import { mediaApiUrl } from "@/lib/media-api-url";

export type AdminConsoleReadOperation =
  | "console"
  | "announcements"
  | "payoutRequests"
  | "internationalPayoutKyc"
  | "sportsVerification"
  | "awardVerification"
  | "referralLeaderboard"
  | "creatorEarningHolds";

type AdminConsoleApiEnvelope = {
  data?: unknown;
  error?: string;
};

export async function readAdminConsoleApi<T>(
  operation: AdminConsoleReadOperation,
): Promise<T> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;

  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    throw new Error("Your session has expired. Sign in again and retry.");
  }

  const response = await fetch(mediaApiUrl("/admin-console-data"), {
    method: "POST",
    credentials: "omit",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ operation }),
  });

  let envelope: AdminConsoleApiEnvelope;
  try {
    envelope = (await response.json()) as AdminConsoleApiEnvelope;
  } catch {
    throw new Error(`Admin Console returned an invalid response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    throw new Error(
      typeof envelope.error === "string"
        ? envelope.error
        : `Admin Console request failed (HTTP ${response.status}).`,
    );
  }
  if (!envelope || !("data" in envelope)) {
    throw new Error("Admin Console returned no data. Refresh and try again.");
  }
  return envelope.data as T;
}
