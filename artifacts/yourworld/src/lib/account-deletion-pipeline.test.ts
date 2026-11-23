import assert from "node:assert/strict";
import test from "node:test";
import { runAccountDeletionPipeline } from "./account-deletion-pipeline";

test("account deletion does not remove anything if media inventory fails", async () => {
  const calls: string[] = [];
  await assert.rejects(
    runAccountDeletionPipeline({
      inventory: async () => {
        calls.push("inventory");
        throw new Error("inventory unavailable");
      },
      removeStorage: async () => {
        calls.push("storage");
      },
      removeCloudflare: async () => {
        calls.push("cloudflare");
      },
      commitDatabaseDeletion: async () => {
        calls.push("database");
      },
    }),
    /inventory unavailable/,
  );
  assert.deepEqual(calls, ["inventory"]);
});

test("storage cleanup failure prevents Cloudflare and database deletion", async () => {
  const calls: string[] = [];
  await assert.rejects(
    runAccountDeletionPipeline({
      inventory: async () => ({ storageFiles: ["file"], streamAssets: ["stream"] }),
      removeStorage: async () => {
        calls.push("storage");
        throw new Error("storage failed");
      },
      removeCloudflare: async () => {
        calls.push("cloudflare");
      },
      commitDatabaseDeletion: async () => {
        calls.push("database");
      },
    }),
    /storage failed/,
  );
  assert.deepEqual(calls, ["storage"]);
});

test("partial Cloudflare cleanup is retryable and database deletion waits for success", async () => {
  const storage = new Set(["file-a", "file-b"]);
  const streams = new Set(["stream-a", "stream-b"]);
  let databaseDeletes = 0;
  let failOnce = true;

  const dependencies = {
    inventory: async () => ({
      storageFiles: [...storage],
      streamAssets: [...streams],
    }),
    removeStorage: async (files: readonly string[]) => {
      for (const file of files) storage.delete(file);
    },
    removeCloudflare: async (assets: readonly string[]) => {
      for (const asset of assets) {
        if (!streams.has(asset)) continue;
        streams.delete(asset);
        if (asset === "stream-b" && failOnce) {
          failOnce = false;
          throw new Error("temporary Cloudflare failure");
        }
      }
    },
    commitDatabaseDeletion: async () => {
      databaseDeletes += 1;
      return "deleted";
    },
  };

  await assert.rejects(runAccountDeletionPipeline(dependencies), /temporary Cloudflare failure/);
  assert.equal(databaseDeletes, 0);
  assert.equal(storage.size, 0);
  assert.deepEqual([...streams], []);

  assert.equal(await runAccountDeletionPipeline(dependencies), "deleted");
  assert.equal(databaseDeletes, 1);
  assert.equal(storage.size, 0);
  assert.equal(streams.size, 0);
});
