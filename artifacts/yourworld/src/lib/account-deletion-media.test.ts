import assert from "node:assert/strict";
import test from "node:test";
import {
  collectAccountCloudflareStreamAssets,
  deleteAccountCloudflareStreamAssets,
  type CloudflareStreamCredentials,
} from "./account-deletion-media";

const ownerId = "c2c1c2c1-c2c1-42c2-82c2-c2c1c2c1c2c1";
const credentials: CloudflareStreamCredentials = {
  accountId: "account",
  apiToken: "test-token",
};
const streamUid = "stream_12345678";

test("collects only valid stream IDs from owner-scoped rows and deduplicates them", () => {
  const assets = collectAccountCloudflareStreamAssets(
    ownerId,
    [
      {
        cloudflare_stream_uid: streamUid,
        media_url: `https://videodelivery.net/${streamUid}/manifest/video.m3u8`,
        video_url: `videos/${ownerId}/source.mp4`,
      },
    ],
    [
      {
        stream_uid: streamUid,
        source_path: `${ownerId}/live-replays/source.mp4`,
      },
    ],
  );

  assert.deepEqual(assets, [
    {
      streamUid,
      ownerStoragePathVerified: true,
    },
  ]);
});

test("rejects malformed stored IDs rather than silently skipping an asset", () => {
  assert.throws(
    () =>
      collectAccountCloudflareStreamAssets(
        ownerId,
        [{ cloudflare_stream_id: "not a safe stream id" }],
        [],
      ),
    /invalid asset ID/,
  );
});

test("Cloudflare deletion checks account ownership and treats already missing assets as complete", async () => {
  const requests: Array<{ url: string; method: string }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    requests.push({ url, method });
    if (method === "DELETE") {
      return new Response(JSON.stringify({ success: true, result: {} }), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        success: true,
        result: { uid: streamUid, creator: ownerId, meta: {} },
      }),
      { status: 200 },
    );
  };

  await deleteAccountCloudflareStreamAssets(
    ownerId,
    [{ streamUid, ownerStoragePathVerified: false }],
    credentials,
    fetchImpl,
  );
  assert.deepEqual(
    requests.map((request) => request.method),
    ["GET", "DELETE"],
  );

  const missingFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ success: false, errors: [{ code: 10009 }] }), { status: 404 });
  await deleteAccountCloudflareStreamAssets(
    ownerId,
    [{ streamUid, ownerStoragePathVerified: false }],
    credentials,
    missingFetch,
  );
});

test("Cloudflare ownership mismatch blocks deletion", async () => {
  let deleteRequests = 0;
  const fetchImpl: typeof fetch = async (_input, init) => {
    if (init?.method === "DELETE") deleteRequests += 1;
    return new Response(
      JSON.stringify({
        success: true,
        result: { uid: streamUid, creator: "another-user", meta: { ownerid: "another-user" } },
      }),
      { status: 200 },
    );
  };
  await assert.rejects(
    deleteAccountCloudflareStreamAssets(
      ownerId,
      [{ streamUid, ownerStoragePathVerified: false }],
      credentials,
      fetchImpl,
    ),
    /could not verify the account owns/,
  );
  assert.equal(deleteRequests, 0);
});

test("missing Cloudflare credentials fail closed if assets remain", async () => {
  await assert.rejects(
    deleteAccountCloudflareStreamAssets(
      ownerId,
      [{ streamUid, ownerStoragePathVerified: true }],
      null,
    ),
    /credentials are unavailable/,
  );
});
