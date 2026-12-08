import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const route = readFileSync(new URL("../routes/admin-console-data.ts", import.meta.url), "utf8");
const migration = readFileSync(
  new URL("../../drizzle/migrations/0153_admin_referral_leaderboard_role_acl.sql", import.meta.url),
  "utf8",
);

test("creator earning holds use the authenticated structured Admin read route", () => {
  assert.match(route, /creatorEarningHolds:\s*listAdminCreatorEarningHolds/);
});

test("referral leaderboard remains SECURITY DEFINER but only service_role can execute it", () => {
  assert.match(migration, /SECURITY DEFINER/i);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.admin_verified_referral_leaderboard\(integer\)[\s\S]*?FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.admin_verified_referral_leaderboard\(integer\)[\s\S]*?TO service_role/i);
  assert.doesNotMatch(migration, /request\.jwt\.claim\.role/i);
});
