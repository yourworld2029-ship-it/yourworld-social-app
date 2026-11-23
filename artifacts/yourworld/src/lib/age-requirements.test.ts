import assert from "node:assert/strict";
import test from "node:test";
import { minimumSignupAgeForDeviceSettings } from "./age-requirements";

test("Australian locale or timezone selects the 16+ confirmation", () => {
  assert.equal(
    minimumSignupAgeForDeviceSettings({ locale: "en-AU", timeZone: "Asia/Kolkata" }),
    16,
  );
  assert.equal(
    minimumSignupAgeForDeviceSettings({ locale: "en-US", timeZone: "Australia/Sydney" }),
    16,
  );
  assert.equal(
    minimumSignupAgeForDeviceSettings({
      languages: ["en-GB", "en-AU"],
      timeZone: "Europe/London",
    }),
    16,
  );
});

test("non-Australian device settings keep the 13+ confirmation", () => {
  assert.equal(
    minimumSignupAgeForDeviceSettings({ locale: "en-IN", timeZone: "Asia/Kolkata" }),
    13,
  );
  assert.equal(
    minimumSignupAgeForDeviceSettings({ locale: "en-GB", timeZone: "Europe/London" }),
    13,
  );
});

test("malformed locale and timezone settings safely use the standard minimum", () => {
  assert.equal(
    minimumSignupAgeForDeviceSettings({ locale: "not a locale", timeZone: "unknown" }),
    13,
  );
});
