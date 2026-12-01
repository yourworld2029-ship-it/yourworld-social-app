import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const migration = readFileSync(
  new URL("../../drizzle/migrations/0139_long_video_comment_count_consistency.sql", import.meta.url),
  "utf8",
);

test("Long Video comment counters are repaired from real comment rows", () => {
  assert.match(migration, /SELECT count\(\*\)::bigint\s+FROM public\.comments AS c\s+WHERE c\.post_id = p\.id/s);
  assert.match(migration, /WHERE p\.kind = 'video'/);
});

test("Long Video comment counters stay current on inserts and deletes", () => {
  assert.match(migration, /CREATE TRIGGER sync_long_video_comments_count\s+AFTER INSERT OR DELETE ON public\.comments/s);
  assert.match(migration, /comments_count = GREATEST\(0, COALESCE\(comments_count, 0\) \+ delta\)/);
});

test("counter repair is limited to Long Videos and preserves other content kinds", () => {
  assert.match(migration, /AND kind = 'video'/);
  assert.match(migration, /WHERE p\.kind = 'video'/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.sync_long_video_comment_count\(\)\s+FROM PUBLIC, anon, authenticated/s);
});
