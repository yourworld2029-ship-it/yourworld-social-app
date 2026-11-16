import assert from "node:assert/strict";
import test from "node:test";
import { buildReferralAuthPath, normalizeReferralCode } from "./referral-code";

test("normalizes valid referral codes and rejects malformed input", () => {
  assert.equal(normalizeReferralCode(" ab12cd34ef56 "), "AB12CD34EF56");
  assert.equal(normalizeReferralCode("short"), null);
  assert.equal(normalizeReferralCode("ABCDEFGHIJK!"), null);
  assert.equal(normalizeReferralCode(null), null);
});

test("builds a signup link only for a valid referral code", () => {
  assert.equal(buildReferralAuthPath("ab12cd34ef56"), "/auth?ref=AB12CD34EF56");
  assert.equal(buildReferralAuthPath("not-a-code"), null);
});
