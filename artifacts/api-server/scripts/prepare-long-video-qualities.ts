import { prepareStoredLongVideoQualities } from "../src/routes/media";
import { logger } from "../src/lib/logger";

// No keys, signed URLs or original content are written to the job log.
const url = process.env.SUPABASE_URL?.replace(/\/+$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("Active project storage credentials are required.");
const headers = { apikey: key, Authorization: `Bearer ${key}` };
const requestedIds = process.argv.slice(2);
if (requestedIds.some((id) => !/^[a-f0-9-]{36}$/i.test(id))) throw new Error("Invalid post ID.");
const rows: { id: string }[] = requestedIds.map((id) => ({ id }));
for (let offset = 0; requestedIds.length === 0; offset += 100) {
  const response = await fetch(
    `${url}/rest/v1/posts?select=id&kind=eq.video&order=created_at.desc&limit=100&offset=${offset}`,
    { headers, signal: AbortSignal.timeout(20_000) },
  );
  if (!response.ok) throw new Error(`Could not list long videos (${response.status}).`);
  const page = await response.json() as { id: string }[];
  rows.push(...page);
  if (page.length < 100) break;
}
let completed = 0;
let failed = 0;
logger.info({ count: rows.length }, "Starting existing long-video quality preparation");
for (const { id } of rows) {
  try {
    const result = await prepareStoredLongVideoQualities(id, logger);
    completed += 1;
    logger.info({ postId: id, completed, total: rows.length, ...result }, "Long-video quality preparation complete");
  } catch (error) {
    failed += 1;
    // Never log fetch request objects, which can contain service credentials.
    logger.warn({ postId: id, reason: error instanceof Error ? error.message : "Preparation failed" },
      "Long-video quality preparation skipped");
  }
}
logger.info({ completed, failed, total: rows.length }, "Long-video preparation batch finished");
if (failed) process.exitCode = 1;
