import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  isIndiaPayoutCountry,
  payoutRequestPauseMessage,
} from "./payout-math";

const migration = readFileSync(
  new URL("../../drizzle/migrations/0137_pause_non_india_payout_requests.sql", import.meta.url),
  "utf8",
);
const payoutServer = readFileSync(new URL("./payouts.functions.ts", import.meta.url), "utf8");
const tableAcl = readFileSync(
  new URL("../../drizzle/migrations/0009_payout_request_lifecycle.sql", import.meta.url),
  "utf8",
);

test("only a saved India country passes the payout-request hold", () => {
  assert.equal(isIndiaPayoutCountry("India"), true);
  assert.equal(isIndiaPayoutCountry(" IN "), true);
  assert.equal(isIndiaPayoutCountry("Kenya"), false);
  assert.equal(isIndiaPayoutCountry(null), false);
  assert.equal(payoutRequestPauseMessage("India"), null);
  assert.match(payoutRequestPauseMessage("Kenya") ?? "", /temporarily paused/);
  assert.match(payoutRequestPauseMessage(null) ?? "", /could not be confirmed as India/);
});

test("authenticated RPC and direct inserts are blocked at the database boundary", () => {
  assert.match(migration, /BEFORE INSERT ON public\.payout_requests/);
  assert.match(
    migration,
    /lower\(trim\(COALESCE\(v_country, ''\)\)\) NOT IN \('india', 'in'\)/,
  );
  assert.match(migration, /RAISE EXCEPTION[\s\S]*temporarily paused/);
  assert.match(payoutServer, /payoutRequestPauseMessage\(profile\?\.country\)/);
  assert.match(
    payoutServer,
    /payoutRequestPauseMessage\(profile\?\.country\)[\s\S]*submit_payout_request/,
  );

  // Authenticated users can only read the table directly; the security-definer
  // request RPC is guarded by the INSERT trigger above.
  assert.match(tableAcl, /GRANT SELECT ON public\.payout_requests TO authenticated/);
  assert.doesNotMatch(
    tableAcl,
    /GRANT\s+[^;]*\bINSERT\b[^;]*ON\s+(?:TABLE\s+)?public\.payout_requests\s+TO\s+authenticated/i,
  );
});

test("the pause migration leaves existing payout records and earned balances untouched", () => {
  assert.doesNotMatch(migration, /\b(?:UPDATE|DELETE|TRUNCATE)\s+(?:public\.)?(?:payout_requests|creator_earnings)\b/i);
  assert.match(migration, /BEFORE INSERT ON public\.payout_requests/);
});
