import assert from "node:assert/strict";
import test from "node:test";
import type { Session, User } from "@supabase/supabase-js";
import { resolveRouteSessionUser } from "./route-session";

const user = { id: "session-owner" } as User;
const session = (expires_at?: number) => ({ user, expires_at }) as Session;

test("a valid local session renders without waiting for an online user request", async () => {
  let requests = 0;
  const result = await resolveRouteSessionUser({
    getSession: async () => ({ data: { session: session(200) }, error: null }),
    getUser: async () => { requests++; throw new Error("Network offline"); },
  }, 100_000);
  assert.equal(result, user);
  assert.equal(requests, 0);
});

test("signed-out and failed session reads cannot enter a private route", async () => {
  for (const error of [null, new Error("Session unavailable")]) {
    const result = await resolveRouteSessionUser({
      getSession: async () => ({ data: { session: null }, error }),
      getUser: async () => { throw new Error("Should not request a user"); },
    });
    assert.equal(result, null);
  }
});

test("expired or unknown expiry sessions require verification and fail closed", async () => {
  for (const expiry of [99, undefined]) {
    for (const error of [null, new Error("Session revoked")]) {
      let requests = 0;
      const result = await resolveRouteSessionUser({
        getSession: async () => ({ data: { session: session(expiry) }, error: null }),
        getUser: async () => {
          requests++;
          return { data: { user: error ? null : user }, error };
        },
      }, 100_000);
      assert.equal(requests, 1);
      assert.equal(result, error ? null : user);
    }
  }
});
