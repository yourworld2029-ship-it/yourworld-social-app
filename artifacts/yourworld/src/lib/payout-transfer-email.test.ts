import assert from "node:assert/strict";
import test from "node:test";
import { buildPayoutTransferEmail } from "./payout-transfer-email";

test("manual payout uses the net transfer amount without claiming bank credit", () => {
  const email = buildPayoutTransferEmail({
    netAmount: 6930, currency: "INR", reference: " BANK-123 ",
  });
  assert.match(email.subject, /payout sent/);
  assert.match(email.text, /6,930\.00/);
  assert.match(email.text, /Transaction reference: BANK-123/);
  assert.match(email.text, /may take some time/);
  assert.match(email.text, /Keep creating/);
  assert.doesNotMatch(email.text, /has been credited|successfully credited|tax|TDS|PDF|platform share|Form 16A/i);
});

test("USD payout keeps its recorded currency", () => {
  const email = buildPayoutTransferEmail({ netAmount: 100.25, currency: "USD", reference: "USD-123" });
  assert.match(email.text, /\$100\.25/);
  assert.doesNotMatch(email.text, /₹/);
});

test("unverified or invalid payout details cannot produce a notification", () => {
  for (const netAmount of [0, -1, NaN, Infinity]) {
    assert.throws(() => buildPayoutTransferEmail({ netAmount, currency: "INR", reference: "REF" }));
  }
  assert.throws(() => buildPayoutTransferEmail({ netAmount: 10, currency: "EUR", reference: "REF" }));
  assert.throws(() => buildPayoutTransferEmail({ netAmount: 10, currency: "INR", reference: " " }));
});
