import assert from "node:assert/strict";
import test from "node:test";
import { isAppTheme, resolveAppTheme } from "./app-theme";

test("app theme accepts only supported saved values", () => {
  assert.equal(isAppTheme("system"), true);
  assert.equal(isAppTheme("light"), true);
  assert.equal(isAppTheme("dark"), true);
  assert.equal(isAppTheme("midnight"), false);
  assert.equal(isAppTheme(null), false);
});

test("system default follows the device appearance", () => {
  assert.equal(resolveAppTheme("system", true), "dark");
  assert.equal(resolveAppTheme("system", false), "light");
});

test("explicit appearance overrides the device appearance", () => {
  assert.equal(resolveAppTheme("light", true), "light");
  assert.equal(resolveAppTheme("dark", false), "dark");
});
