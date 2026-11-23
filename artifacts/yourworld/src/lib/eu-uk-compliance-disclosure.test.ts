import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const privacyPolicy = readFileSync(new URL("../routes/privacy.tsx", import.meta.url), "utf8");
const checklist = readFileSync(
  new URL("../../docs/eu-uk-compliance-checklist.md", import.meta.url),
  "utf8",
);

test("privacy policy discloses automated video review data and provider", () => {
  assert.match(privacyPolicy, /Google Gemini/);
  assert.match(privacyPolicy, /up to three selected\s+video frames/);
  assert.match(privacyPolicy, /does not include private Chat message contents/);
});

test("privacy policy explains EEA and UK rights request route", () => {
  for (const right of ["access", "correction", "erasure", "restriction", "portability"]) {
    assert.ok(privacyPolicy.includes(right), `Privacy policy should mention ${right}.`);
  }
  assert.match(privacyPolicy, /EU%2FUK%20Privacy%20Rights%20Request/);
  assert.match(privacyPolicy, /Information Commissioner&apos;s Office/);
});

test("owner-provided unknowns remain explicit readiness blockers", () => {
  for (const blocker of [
    "Lawful-basis matrix — unknown",
    "Retention schedule — unknown",
    "EU representative — none appointed; applicability unresolved",
    "DPO — none appointed; applicability unresolved",
    "International transfers — unknown",
    "Provider regions — unknown",
    "Service-size classification — unknown",
    "Children's access assessment — owner could not confirm completion",
    "Children's risk assessment and records — owner could not confirm completion",
  ]) {
    assert.ok(checklist.includes(blocker), `Checklist should preserve the blocker: ${blocker}`);
  }
  assert.match(checklist, /not legal advice or a compliance attestation/i);
});
