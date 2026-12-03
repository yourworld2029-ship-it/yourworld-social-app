import assert from "node:assert/strict";
import test from "node:test";
import type { Session } from "@supabase/supabase-js";
import {
  runEmailSecurity, hashSecret, extractEmailProof, handleEmailSecurityRequest,
  type EmailSecurityDependencies,
} from "./email-security.server";

const session = { access_token: "test-access", refresh_token: "test-refresh", user: { id: "user-1" } } as Session;
function fixture(overrides: Partial<EmailSecurityDependencies> = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const mails: { email: string; code: string }[] = [];
  const issued: string[] = [];
  const deps: EmailSecurityDependencies = {
    password: async () => ({ session, proof: null }),
    identity: async () => ({ id: "user-1", sessionId: "session-1" }),
    enabled: async () => true,
    emailForProof: async () => "enabled@example.test",
    rpc: async (name, args) => {
      calls.push({ name, args });
      return { email: "enabled@example.test", user_id: "user-1", purpose: "signin" };
    },
    mail: async (email, code) => { mails.push({ email, code }); },
    issue: async (email) => { issued.push(email); return session; },
    ...overrides,
  };
  return { deps, calls, mails, issued };
}
const ip = hashSecret("isolated-test");
test("opted-in password sign-in returns a challenge, never provider tokens", async () => {
  const f = fixture();
  const reply = await runEmailSecurity({ op: "password", email: "enabled@example.test", password: "test-only" }, "", ip, f.deps);
  assert.ok("challenge" in reply);
  assert.equal("session" in reply, false);
  assert.equal(f.mails.length, 1);
  const challenge = (reply as { challenge: string }).challenge;
  assert.match(challenge, /^[a-f0-9]{64}$/);
  assert.match(f.mails[0].code, /^\d{6}$/);
  assert.equal(f.calls[0].args._id, hashSecret(challenge));
  assert.equal(f.calls[0].args._code_hash, hashSecret(`${challenge}:${f.mails[0].code}`));
  assert.equal(f.calls[0].args._trusted_user, "user-1");
  assert.equal(JSON.stringify(f.calls).includes("test-only"), false);
});
test("hook-rejected password session uses only its signed proof", async () => {
  const proof = "provider-signed-proof";
  const f = fixture({ password: async () => ({ session: null, proof }) });
  const reply = await runEmailSecurity({ op: "password", email: "enabled@example.test", password: "test-only" }, "", ip, f.deps);
  assert.ok("challenge" in reply);
  assert.equal(f.calls[0].args._proof, proof);
  assert.equal(f.calls[0].args._trusted_user, null);
});
test("normal accounts keep password sign-in without an OTP", async () => {
  const f = fixture({ enabled: async () => false });
  const reply = await runEmailSecurity({ op: "password", email: "normal@example.test", password: "test-only" }, "", ip, f.deps);
  assert.deepEqual(reply, { session: { access_token: session.access_token, refresh_token: session.refresh_token } });
  assert.equal(f.calls.length, 0);
  assert.equal(f.mails.length, 0);
});
test("a failed password check cannot start email delivery", async () => {
  const f = fixture({ password: async () => { throw new Error("Invalid login credentials"); } });
  await assert.rejects(runEmailSecurity({ op: "password", email: "enabled@example.test", password: "wrong" }, "", ip, f.deps), /Invalid login/);
  assert.equal(f.calls.length, 0);
  assert.equal(f.mails.length, 0);
});
test("security-settings lookup failure fails closed before releasing tokens", async () => {
  const f = fixture({ enabled: async () => { throw new Error("Could not verify account settings"); } });
  await assert.rejects(runEmailSecurity({ op: "password", email: "enabled@example.test", password: "test-only" }, "", ip, f.deps));
  assert.equal(f.issued.length, 0);
});
test("invalid or expired code never issues a session", async () => {
  const f = fixture({ rpc: async () => ({ error: "That verification code is invalid or expired." }) });
  await assert.rejects(runEmailSecurity({ op: "verify", challenge: "a".repeat(64), code: "123456" }, "", ip, f.deps), /invalid or expired/);
  assert.equal(f.issued.length, 0);
});
test("only successful atomic verification reaches provider session issuance", async () => {
  const f = fixture();
  const reply = await runEmailSecurity({ op: "verify", challenge: "a".repeat(64), code: "123456" }, "", ip, f.deps);
  assert.ok("session" in reply);
  assert.deepEqual(f.issued, ["enabled@example.test"]);
  assert.equal(f.calls[0].args._code_hash, hashSecret(`${"a".repeat(64)}:123456`));
});
test("recovery does not disclose an unknown email or send to it", async () => {
  const f = fixture({ rpc: async () => ({ error: "Could not start verification. Check your details and try again." }) });
  const reply = await runEmailSecurity({ op: "recovery", email: "unknown@example.test" }, "", ip, f.deps);
  assert.ok("challenge" in reply);
  assert.equal(f.mails.length, 0);
});
test("resend respects database cooldown rather than relying on the UI", async () => {
  const f = fixture({ rpc: async () => ({ error: "Please wait, or restart verification if your code expired." }) });
  await assert.rejects(runEmailSecurity({ op: "resend", challenge: "a".repeat(64) }, "", ip, f.deps), /Please wait/);
  assert.equal(f.mails.length, 0);
});
test("setup sends authenticated user and session, not caller-supplied identity", async () => {
  const f = fixture();
  await runEmailSecurity({ op: "setup", email: "enabled@example.test", user_id: "attacker" }, "test-token", ip, f.deps);
  assert.equal(f.calls[0].args._trusted_user, "user-1");
  assert.equal(f.calls[0].args._session, "session-1");
});
test("enable completion retains the current verified session", async () => {
  const f = fixture({ rpc: async () => ({ email: "enabled@example.test", purpose: "setup" }) });
  assert.deepEqual(await runEmailSecurity({ op: "enable", challenge: "a".repeat(64), code: "123456" }, "test-token", ip, f.deps), { enabled: true });
  assert.equal(f.issued.length, 0);
});
test("cannot disable 2FA with a backend-rejected session", async () => {
  const f = fixture({ rpc: async () => false });
  await assert.rejects(runEmailSecurity({ op: "disable" }, "test-token", ip, f.deps), /Verify your sign-in/);
});
test("change-password check cannot authenticate as a different account", async () => {
  const f = fixture({ identity: async () => ({ id: "different-user", sessionId: "session-2" }) });
  await assert.rejects(runEmailSecurity({ op: "check-password", email: "enabled@example.test", password: "test-only" }, "test-token", ip, f.deps), /Invalid login/);
  assert.equal(f.mails.length, 0);
});
test("SMTP failure never returns a successful challenge or an auth session", async () => {
  const f = fixture({ mail: async () => { throw new Error("Email was not accepted"); } });
  await assert.rejects(runEmailSecurity({ op: "password", email: "enabled@example.test", password: "test-only" }, "", ip, f.deps));
  assert.equal(f.issued.length, 0);
});
test("proof extraction accepts only the provider's exact signed format", () => {
  const proof = `${"a".repeat(8)}-${"b".repeat(4)}-${"c".repeat(4)}-${"d".repeat(4)}-${"e".repeat(12)}.1796300000.${"f".repeat(32)}.${"1".repeat(64)}`;
  assert.equal(extractEmailProof(`hook rejected: YW_EMAIL_2FA_REQUIRED:${proof}`), proof);
  assert.equal(extractEmailProof("YW_EMAIL_2FA_REQUIRED:untrusted"), null);
});
test("HTTP endpoint rejects cross-site origins and does not cache sensitive responses", async () => {
  const response = await handleEmailSecurityRequest(new Request("https://yourworld.example/email-security", {
    method: "OPTIONS", headers: { Origin: "https://attacker.invalid" },
  }));
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});
test("native endpoint allows only explicit-origin JSON requests", async () => {
  const response = await handleEmailSecurityRequest(new Request("https://yourworld.example/email-security", {
    method: "OPTIONS", headers: { Origin: "https://localhost" },
  }));
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://localhost");
  assert.equal(response.headers.has("Access-Control-Allow-Credentials"), false);
});
