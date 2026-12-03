import { supabase } from "@/integrations/supabase/client";
import { buildPublicAppUrl } from "./public-app-url";

export type EmailChallenge = { challenge: string; email: string; cooldown?: number };
type EmailSecurityResult = Partial<EmailChallenge> & {
  session?: { access_token: string; refresh_token: string };
  enabled?: boolean;
  error?: string;
};
export async function emailSecurityRequest(body: Record<string, unknown>, authenticated = false): Promise<EmailSecurityResult> {
  const url = typeof window !== "undefined" && window.location.origin !== "https://localhost"
    ? `${window.location.origin}/email-security` : buildPublicAppUrl("/email-security");
  const token = authenticated ? (await supabase.auth.getSession()).data.session?.access_token : null;
  const response = await fetch(url, {
    method: "POST", credentials: "omit",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  let result: EmailSecurityResult;
  try { result = await response.json(); }
  catch { throw new Error("Email security service is unavailable. Please try again later."); }
  if (!response.ok || result.error) throw new Error(result.error || "Could not complete verification.");
  return result;
}
export function rememberEmailChallenge(value: EmailChallenge) {
  // Short-lived challenge is not an auth session. Never store a password or code.
  sessionStorage.setItem("yourworld:email-challenge", JSON.stringify(value));
}
export function readEmailChallenge(): EmailChallenge | null {
  try {
    const value = JSON.parse(sessionStorage.getItem("yourworld:email-challenge") || "null");
    return value && typeof value.email === "string" && /^[a-f0-9]{64}$/.test(value.challenge) ? value : null;
  } catch { return null; }
}
export function clearEmailChallenge() { sessionStorage.removeItem("yourworld:email-challenge"); }
export async function acceptEmailSession(session: EmailSecurityResult["session"]) {
  if (!session) throw new Error("Verification did not create a recovery session");
  const { error } = await supabase.auth.setSession(session);
  if (error) throw new Error("Could not complete sign-in. Please start again.");
}
