import assert from "node:assert/strict";
import test from "node:test";
import { emailConfirmationRedirect, emailConfirmationResponse } from "./email-confirmation";
import { consumeEmailSignup, rememberEmailSignup } from "./pending-email-signup";
import { retryDelayMs } from "./review-email.server";
import { buildMonetizationApprovalEmail } from "./monetization-approval-email";
import { handleEmailWorkerRequest } from "./email-worker-endpoint.server";

test("email confirmation uses public HTTPS, not Android localhost, and removes URL secrets", async () => {
  assert.match(emailConfirmationRedirect(), /^https:\/\/[^/]+\/email-confirmed$/);
  assert.doesNotMatch(emailConfirmationRedirect(), /localhost|replit\.dev/);
  const response = emailConfirmationResponse();
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.match(await response.text(), /history\.replaceState/);
});

test("pending email signup cannot attach another account's referral and is consumed once", (t) => {
  const stored = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      setItem: (key: string, value: string) => stored.set(key, value),
      getItem: (key: string) => stored.get(key) ?? null,
      removeItem: (key: string) => stored.delete(key),
    },
    configurable: true,
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  rememberEmailSignup("user-a", "INVITE", "/wallet");
  assert.equal(consumeEmailSignup("user-b"), null);
  assert.equal(consumeEmailSignup("user-a")?.referralCode, "INVITE");
  assert.equal(consumeEmailSignup("user-a"), null);
  rememberEmailSignup("user-a", "INVITE", "/");
  const raw = JSON.parse([...stored.values()][0]);
  stored.set([...stored.keys()][0], JSON.stringify({ ...raw, expiresAt: 0 }));
  assert.equal(consumeEmailSignup("user-a"), null);
});

test("retry spacing is bounded and earnings email does not claim live ads", () => {
  assert.deepEqual([1, 2, 3, 4, 99].map(retryDelayMs), [60_000, 300_000, 900_000, 3_600_000, 3_600_000]);
  const email = buildMonetizationApprovalEmail("INR");
  assert.match(email.text, /test-only/i);
  assert.doesNotMatch(email.text + email.html, /Automated ad revenue is active|Your active earning streams/i);
});

test("worker rejects missing authentication and non-POST without touching the database", async () => {
  assert.equal((await handleEmailWorkerRequest(new Request("https://example.invalid/internal/email-worker"))).status, 405);
  assert.equal((await handleEmailWorkerRequest(new Request("https://example.invalid/internal/email-worker", { method: "POST" }))).status, 401);
});
