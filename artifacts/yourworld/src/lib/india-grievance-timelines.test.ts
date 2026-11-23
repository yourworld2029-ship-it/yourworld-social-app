import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const policyFiles = [
  "../routes/terms.tsx",
  "../routes/privacy.tsx",
  "../routes/community-guidelines.tsx",
  "../routes/help-center.tsx",
];

function readPolicy(path: string) {
  return readFileSync(new URL(path, import.meta.url), "utf8").replace(/\s+/g, " ");
}

test("public pages distinguish statutory India grievance timelines from general support", () => {
  for (const path of policyFiles) {
    const policy = readPolicy(path);
    const statutoryIndex = policy.search(/formal India grievance|formal grievance in India/i);
    const generalIndex = policy.indexOf("For general support");

    assert.notEqual(statutoryIndex, -1, `${path} must state the formal India grievance timelines`);
    assert.notEqual(generalIndex, -1, `${path} must identify general support separately`);
    assert.match(
      policy.slice(statutoryIndex, generalIndex),
      /24 hours/i,
      `${path} must state 24-hour acknowledgement`,
    );
    assert.match(
      policy.slice(statutoryIndex, generalIndex),
      /7 (calendar )?days/i,
      `${path} must state seven-day resolution`,
    );
    assert.match(
      policy.slice(statutoryIndex, generalIndex),
      /within 36 hours/i,
      `${path} must state the covered 36-hour category`,
    );
    assert.match(
      policy.slice(statutoryIndex, generalIndex),
      /2 hours/i,
      `${path} must state the covered two-hour category`,
    );
    assert.match(
      policy.slice(generalIndex, generalIndex + 450),
      /24–48 hours/i,
      `${path} must retain the general-support acknowledgement target`,
    );
    assert.match(
      policy.slice(generalIndex, generalIndex + 450),
      /15 working days/i,
      `${path} must retain the general-support resolution target`,
    );
    assert.match(
      policy.slice(generalIndex, generalIndex + 450),
      /does not extend or replace a shorter statutory deadline/i,
    );
    assert.match(policy, /S\. Kumar/);
    assert.match(policy, /yourworld2029@gmail\.com/i);
    assert.equal((policy.match(/24–48 hours/g) ?? []).length, 1);
    assert.equal((policy.match(/15 working days/g) ?? []).length, 1);
  }
});

test("Settings offers a dedicated formal India grievance intake route", () => {
  const settings = readFileSync(new URL("../routes/settings.tsx", import.meta.url), "utf8");
  assert.match(settings, /label="India Statutory Grievance"/);
  assert.match(settings, /hint="Formal complaint to S\. Kumar"/);
  assert.match(settings, /yourworld2029@gmail\.com/i);
  assert.match(settings, /encodeURIComponent\("India Statutory Grievance"\)/);
});
