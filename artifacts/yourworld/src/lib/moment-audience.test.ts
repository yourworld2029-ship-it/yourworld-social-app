import assert from "node:assert/strict";
import test from "node:test";
import { canViewMomentForUser } from "./moment-audience";

const targetedMoment = {
  user_id: "author",
  privacy: "close",
  payload: { recipientUserIds: ["friend-a", "friend-b"] },
};

test("Moment owners can view their own targeted Moment", () => {
  assert.equal(canViewMomentForUser(targetedMoment, "author"), true);
});

test("only a listed recipient can view a targeted Moment", () => {
  assert.equal(canViewMomentForUser(targetedMoment, "friend-a"), true);
  assert.equal(canViewMomentForUser(targetedMoment, "stranger"), false);
});

test("a close Moment without valid recipients stays hidden from others", () => {
  assert.equal(
    canViewMomentForUser(
      { user_id: "author", privacy: "close", payload: { recipientUserIds: [] } },
      "stranger",
    ),
    false,
  );
  assert.equal(
    canViewMomentForUser({ user_id: "author", privacy: "close", payload: null }, "stranger"),
    false,
  );
});

test("public Moments remain visible to non-recipients", () => {
  assert.equal(
    canViewMomentForUser({ user_id: "author", privacy: "everyone", payload: {} }, "stranger"),
    true,
  );
});
