import { createHash, randomBytes, randomInt } from "node:crypto";
import { createClient, type Session } from "@supabase/supabase-js";
import { supabaseAdmin } from "../integrations/supabase/client.server";
import { normalizeSupabaseProjectUrl } from "../integrations/supabase/url";
import { sendTransactionalEmail } from "./email.server";
import { getPublicAppBaseUrl } from "./public-app-url";

export const EMAIL_SECURITY_PATH = "/email-security";
const proofPattern = /YW_EMAIL_2FA_REQUIRED:([0-9a-f-]{36}\.[0-9]{10}\.[0-9a-f]{32}\.[0-9a-f]{64})/;
export const hashSecret = (value: string) => createHash("sha256").update(value).digest("hex");
export const extractEmailProof = (message: string) => proofPattern.exec(message)?.[1] ?? null;
type RpcResult = { error?: string; email?: string; user_id?: string; purpose?: string };
type Identity = { id: string; sessionId: string };

export type EmailSecurityDependencies = {
  password: (email: string, password: string) => Promise<{ session: Session | null; proof: string | null }>;
  identity: (token: string) => Promise<Identity>;
  enabled: (id: string) => Promise<boolean>;
  emailForProof: (proof: string) => Promise<string>;
  rpc: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  issue: (email: string) => Promise<Session>;
  mail: (email: string, code: string) => Promise<void>;
};

function anonymousClient() {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!key || !process.env.SUPABASE_URL) throw new Error("Authentication is unavailable.");
  return createClient(normalizeSupabaseProjectUrl(process.env.SUPABASE_URL), key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => {
      const headers = new Headers(init?.headers);
      if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) headers.delete("Authorization");
      return fetch(input, { ...init, headers });
    } },
  });
}

const dependencies: EmailSecurityDependencies = {
  async password(email, password) {
    const { data, error } = await anonymousClient().auth.signInWithPassword({ email, password });
    const proof = error ? extractEmailProof(error.message) : null;
    if (error && !proof) {
      throw new Error(error.code === "email_not_confirmed" ? "Email not confirmed. Check your confirmation email." :
        error.status === 429 ? "Too many sign-in attempts. Please try again later." : "Invalid login credentials");
    }
    return { session: data.session, proof };
  },
  async identity(token) {
    const { data, error } = await anonymousClient().auth.getClaims(token);
    if (error || !data?.claims?.sub || typeof data.claims.session_id !== "string") throw new Error("Please sign in again.");
    return { id: data.claims.sub, sessionId: data.claims.session_id };
  },
  async enabled(id) {
    const { data, error } = await supabaseAdmin.from("profiles").select("two_factor_enabled").eq("id", id).single();
    if (error) throw new Error("Could not verify your account security settings.");
    return data.two_factor_enabled === true;
  },
  async emailForProof(proof) {
    const { data, error } = await supabaseAdmin.rpc("yw_email_proof_email", { _proof: proof });
    if (error || typeof data !== "string" || !data) throw new Error("Sign-in verification expired. Please sign in again.");
    return data;
  },
  async rpc(name, args) {
    const { data, error } = await supabaseAdmin.rpc(name, args);
    if (error) throw new Error("Email security setup is unavailable. Please contact YourWorld support.");
    return data;
  },
  async issue(email) {
    // generateLink does not send mail. Only the already-verified, one-use
    // challenge can get here; the Auth hook consumes its 30-second permit.
    const { data, error } = await supabaseAdmin.auth.admin.generateLink({ type: "magiclink", email });
    if (error || !data.properties?.hashed_token) throw new Error("Could not finish sign-in. Please start again.");
    const { data: verified, error: verifyError } = await anonymousClient().auth.verifyOtp({
      token_hash: data.properties.hashed_token, type: "magiclink",
    });
    if (verifyError || !verified.session) throw new Error("Could not finish sign-in. Please start again.");
    const { data: claims } = await anonymousClient().auth.getClaims(verified.session.access_token);
    const { data: recorded, error: recordError } = await supabaseAdmin.rpc("yw_email_finish_session", {
      _user: verified.session.user.id, _session: claims?.claims?.session_id,
    });
    if (recordError || recorded !== true) throw new Error("Could not finish sign-in. Please start again.");
    return verified.session;
  },
  async mail(email, code) {
    const result = await sendTransactionalEmail({
      to: email,
      subject: "YourWorld verification code",
      text: `Enter this code in the YourWorld app:\n\n${code}\n\nIt expires in 10 minutes. Do not share it with anyone. If you did not request it, ignore this email.`,
      html: `<div style="font-family:system-ui;padding:24px"><h2>YourWorld verification code</h2><p>Enter this code in the YourWorld app:</p><p style="font-size:32px;font-weight:700;letter-spacing:6px">${code}</p><p>Expires in 10 minutes. Do not share this code. If you did not request it, ignore this email.</p></div>`,
    });
    if (!result.sent) throw new Error("The verification email could not be confirmed as sent. Please wait before trying again.");
  },
};

function result(value: unknown): RpcResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Email verification is unavailable.");
  return value as RpcResult;
}
function required(value: unknown, max = 254) {
  if (typeof value !== "string" || !value || value.length > max) throw new Error("Invalid verification request.");
  return value;
}
function emailAddress(value: unknown) {
  const email = required(value).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
  return email;
}
const credentials = (session: Session) => ({
  access_token: session.access_token, refresh_token: session.refresh_token,
});

export async function runEmailSecurity(
  body: Record<string, unknown>, token: string, ipHash: string, deps: EmailSecurityDependencies = dependencies,
) {
  const op = required(body.op, 20);
  if (op === "proof") {
    const proof = required(body.proof, 256);
    if (extractEmailProof(`YW_EMAIL_2FA_REQUIRED:${proof}`) !== proof) throw new Error("Invalid verification request.");
    // Address is not returned until the signed proof is validated by SQL.
    const email = await deps.emailForProof(proof);
    return begin(email, "signin", ipHash, deps, { _proof: proof });
  }
  if (op === "check-password") {
    const identity = await deps.identity(token);
    const auth = await deps.password(emailAddress(body.email), required(body.password, 1024));
    const passwordUser = auth.session?.user.id ?? auth.proof?.split(".")[0];
    if (passwordUser !== identity.id) throw new Error("Invalid login credentials");
    return { valid: true };
  }
  if (op === "password") {
    const email = emailAddress(body.email);
    const auth = await deps.password(email, required(body.password, 1024));
    if (auth.session && !await deps.enabled(auth.session.user.id)) return { session: credentials(auth.session) };
    if (!auth.session && !auth.proof) throw new Error("Could not verify sign-in.");
    return begin(email, "signin", ipHash, deps, {
      _trusted_user: auth.session?.user.id ?? null, _proof: auth.proof,
    });
  }
  if (op === "recovery") return begin(emailAddress(body.email), "recovery", ipHash, deps);
  if (op === "setup" || op === "disable") {
    const identity = await deps.identity(token);
    if (op === "disable") {
      const disabled = await deps.rpc("yw_email_disable", { _user: identity.id, _session: identity.sessionId });
      if (disabled !== true) throw new Error("Verify your sign-in before changing security settings.");
      return { enabled: false };
    }
    return begin(emailAddress(body.email), "setup", ipHash, deps, { _trusted_user: identity.id, _session: identity.sessionId });
  }
  const challenge = required(body.challenge, 64);
  if (!/^[a-f0-9]{64}$/.test(challenge)) throw new Error("Verification expired. Please start again.");
  const id = hashSecret(challenge);
  if (op === "resend") {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const response = result(await deps.rpc("yw_email_resend", { _id: id, _code_hash: hashSecret(`${challenge}:${code}`) }));
    if (response.error || !response.email) throw new Error(response.error || "Could not resend verification.");
    await deps.mail(response.email, code);
    return { sent: true, cooldown: 60 };
  }
  if (op !== "verify" && op !== "enable") throw new Error("Invalid verification request.");
  const code = required(body.code, 6);
  if (!/^\d{6}$/.test(code)) throw new Error("Enter the 6-digit verification code.");
  const identity = op === "enable" ? await deps.identity(token) : null;
  const response = result(await deps.rpc("yw_email_complete", {
    _id: id, _code_hash: hashSecret(`${challenge}:${code}`),
    _user: identity?.id ?? null, _session: identity?.sessionId ?? null,
  }));
  if (response.error || !response.email) throw new Error(response.error || "That verification code is invalid or expired.");
  if (response.purpose === "setup") return { enabled: true };
  return { session: credentials(await deps.issue(response.email)) };
}

async function begin(
  email: string, purpose: string, ipHash: string, deps: EmailSecurityDependencies,
  trusted: Record<string, unknown> = {},
) {
  const challenge = randomBytes(32).toString("hex");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const response = result(await deps.rpc("yw_email_begin", {
    _email: email, _purpose: purpose, _id: hashSecret(challenge),
    _code_hash: hashSecret(`${challenge}:${code}`), _ip_hash: ipHash, ...trusted,
  }));
  // Recovery must not reveal whether an email is registered/confirmed/banned.
  if (response.error && purpose === "recovery" && !response.error.startsWith("Too many")) {
    return { challenge, email, cooldown: 60 };
  }
  if (response.error || !response.email) throw new Error(response.error || "Could not start verification.");
  await deps.mail(response.email, code);
  return { challenge, email: response.email, cooldown: 60 };
}

export async function handleEmailSecurityRequest(request: Request) {
  const origin = request.headers.get("Origin");
  let allowed = !origin || origin === "https://localhost" || origin === getPublicAppBaseUrl();
  try {
    allowed ||= new URL(origin!).hostname === new URL(request.url).hostname && new URL(origin!).protocol === "https:";
  } catch { /* Invalid origins are never trusted. */ }
  const headers = new Headers({ "Cache-Control": "no-store", "Content-Type": "application/json", Vary: "Origin" });
  if (origin && allowed) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
  }
  if (!allowed) return new Response(null, { status: 403, headers });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return new Response(null, { status: 405, headers });
  try {
    if (!request.headers.get("Content-Type")?.startsWith("application/json")) throw new Error("Invalid verification request.");
    // This endpoint does not use cookies, and never logs bodies, codes, proofs,
    // passwords or tokens. Payload size is bounded even without Content-Length.
    const reader = request.body?.getReader();
    if (!reader) throw new Error("Invalid verification request.");
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 8192) { await reader.cancel(); throw new Error("Invalid verification request."); }
      chunks.push(value);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid verification request.");
    // Only the last proxy-appended address is considered. Shared IP limits are
    // best-effort; per-email and per-challenge limits are enforced independently.
    const ip = request.headers.get("X-Forwarded-For")?.split(",").at(-1)?.trim() || "unknown";
    const token = request.headers.get("Authorization")?.replace(/^Bearer /, "") || "";
    return new Response(JSON.stringify(await runEmailSecurity(body, token, hashSecret(ip))), { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not complete verification.";
    // Do not return unexpected SDK/SQL exception details or credential material.
    const safe = /^(Invalid |Enter |Email |Please |Could not |The verification |Too many |That verification |Verify |Sign-in |Account details)/.test(message);
    return new Response(JSON.stringify({ error: safe ? message : "Could not complete verification. Please try again." }), { status: 400, headers });
  }
}
