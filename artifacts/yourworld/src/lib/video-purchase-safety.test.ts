import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";

const workspaceRoot = process.cwd();

function listRuntimeSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return listRuntimeSourceFiles(path);
    if (
      !/\.(?:[cm]?[jt]sx?)$/.test(entry.name) ||
      /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry.name)
    ) {
      return [];
    }
    return [path];
  });
}

test("release runtime has no direct digital-video purchase endpoint or insert path", () => {
  const runtimeFiles = [
    ...listRuntimeSourceFiles(join(workspaceRoot, "src")),
    ...listRuntimeSourceFiles(join(workspaceRoot, "..", "api-server", "src")),
  ];
  const unsafeReferences = runtimeFiles.flatMap((file) => {
    const source = readFileSync(file, "utf8");
    return /settle_video_purchase_on_payment_success|from\(["']video_purchases["']\)\s*\.\s*(?:insert|upsert)/i.test(
      source,
    )
      ? [relative(workspaceRoot, file)]
      : [];
  });
  assert.deepEqual(
    unsafeReferences,
    [],
    "Digital-video settlement and purchase-row creation must not be exposed by app/server runtime code.",
  );
});

test("historical video purchases remain readable while settlement stays service-role-only", () => {
  const channelData = readFileSync(join(workspaceRoot, "src/lib/channel-data.ts"), "utf8");
  assert.match(channelData, /\.from\("video_purchases"\)/);
  assert.doesNotMatch(
    channelData,
    /\.from\("video_purchases"\)\s*\.\s*(?:insert|upsert|update|delete)/,
  );

  for (const migrationPath of [
    "drizzle/migrations/0059_video_purchase_settlement.sql",
    "drizzle/migrations/0060_video_net_platform_cut.sql",
  ]) {
    const migration = readFileSync(join(workspaceRoot, migrationPath), "utf8");
    assert.match(
      migration,
      /REVOKE ALL ON FUNCTION public\.settle_video_purchase_on_payment_success/i,
    );
    assert.match(
      migration,
      /GRANT EXECUTE ON FUNCTION public\.settle_video_purchase_on_payment_success[\s\S]*?TO service_role/i,
    );
    assert.doesNotMatch(
      migration,
      /GRANT EXECUTE ON FUNCTION public\.settle_video_purchase_on_payment_success[\s\S]*?TO (?:anon|authenticated)\b/i,
    );
  }
});
