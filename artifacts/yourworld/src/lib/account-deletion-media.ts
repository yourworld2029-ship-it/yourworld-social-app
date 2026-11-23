import { cloudflareStreamUidFromUrl } from "@/lib/cloudflare-stream-media";

const STREAM_UID_PATTERN = /^[a-zA-Z0-9_-]{8,128}$/;
const STORAGE_BUCKET_NAMES = new Set([
  "videos",
  "reels",
  "live-replays",
  "thumbnails",
  "moments",
  "messages",
  "voice_notes",
]);
const CLOUDFLARE_API_BASE = "https://api.cloudflare.com/client/v4/accounts";

export type CloudflareStreamAssetForDeletion = {
  streamUid: string;
  ownerStoragePathVerified: boolean;
};

export type CloudflareStreamCredentials = {
  accountId: string;
  apiToken: string;
};

type StoredPost = Record<string, unknown>;
type StoredLiveReplay = Record<string, unknown>;

function textValue(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function isOwnerStoragePath(value: unknown, ownerId: string) {
  const raw = textValue(value);
  if (!raw) return false;

  let segments: string[];
  if (/^https?:\/\//i.test(raw)) {
    try {
      const pathname = new URL(raw).pathname;
      const allSegments = pathname.split("/").filter(Boolean).map(decodeURIComponent);
      const objectIndex = allSegments.indexOf("object");
      if (
        objectIndex < 0 ||
        !["sign", "public", "authenticated"].includes(allSegments[objectIndex + 1] ?? "")
      ) {
        return false;
      }
      segments = allSegments.slice(objectIndex + 3);
    } catch {
      return false;
    }
  } else {
    try {
      segments = raw.split(/[?#]/, 1)[0]!.split("/").filter(Boolean).map(decodeURIComponent);
    } catch {
      return false;
    }
  }

  if (STORAGE_BUCKET_NAMES.has(segments[0] ?? "")) segments = segments.slice(1);
  return segments[0] === ownerId && segments.length > 1;
}

function addStreamAsset(
  assets: Map<string, CloudflareStreamAssetForDeletion>,
  value: unknown,
  ownerStoragePathVerified: boolean,
) {
  const raw = textValue(value);
  if (!raw) return;
  if (!STREAM_UID_PATTERN.test(raw)) {
    throw new Error("An account-owned Cloudflare Stream record has an invalid asset ID.");
  }
  const current = assets.get(raw);
  assets.set(raw, {
    streamUid: raw,
    ownerStoragePathVerified:
      ownerStoragePathVerified || current?.ownerStoragePathVerified === true,
  });
}

function addStreamUrl(
  assets: Map<string, CloudflareStreamAssetForDeletion>,
  value: unknown,
  ownerStoragePathVerified: boolean,
) {
  const url = textValue(value);
  if (!url) return;
  const streamUid = cloudflareStreamUidFromUrl(url);
  if (streamUid) addStreamAsset(assets, streamUid, ownerStoragePathVerified);
}

/**
 * Extract stream IDs only from rows already selected with an owner filter.
 * Keep an owner-folder source path as a second ownership proof for copied
 * Cloudflare assets whose metadata does not include the original uploader.
 */
export function collectAccountCloudflareStreamAssets(
  ownerId: string,
  posts: readonly StoredPost[],
  liveReplays: readonly StoredLiveReplay[],
): CloudflareStreamAssetForDeletion[] {
  const assets = new Map<string, CloudflareStreamAssetForDeletion>();

  for (const post of posts) {
    const ownerSource = [post.video_url, post.source_url].some((path) =>
      isOwnerStoragePath(path, ownerId),
    );
    addStreamAsset(assets, post.cloudflare_stream_id, ownerSource);
    addStreamAsset(assets, post.cloudflare_stream_uid, ownerSource);
    addStreamUrl(assets, post.hls_url, ownerSource);
    addStreamUrl(assets, post.media_url, ownerSource);
  }

  for (const replay of liveReplays) {
    addStreamAsset(assets, replay.stream_uid, isOwnerStoragePath(replay.source_path, ownerId));
    addStreamUrl(assets, replay.media_url, isOwnerStoragePath(replay.source_path, ownerId));
  }

  return [...assets.values()];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function cloudflareErrorMeansMissing(payload: unknown) {
  const root = asRecord(payload);
  const errors = Array.isArray(root?.errors) ? root.errors : [];
  return errors.some((error) => {
    const code = asRecord(error)?.code;
    return code === 10009 || code === "10009";
  });
}

function cloudflareAssetIsMissing(response: Response, payload: unknown) {
  return response.status === 404 || cloudflareErrorMeansMissing(payload);
}

async function responsePayload(response: Response) {
  return response.json().catch(() => null) as Promise<unknown>;
}

function streamAssetUrl(credentials: CloudflareStreamCredentials, streamUid: string) {
  return `${CLOUDFLARE_API_BASE}/${encodeURIComponent(credentials.accountId)}/stream/${encodeURIComponent(streamUid)}`;
}

/**
 * Verify ownership before deleting each Stream asset. Assets already removed
 * by a previous partial attempt are treated as success so the deletion can be
 * retried safely while the Supabase account row still exists.
 */
export async function deleteAccountCloudflareStreamAssets(
  ownerId: string,
  assets: readonly CloudflareStreamAssetForDeletion[],
  credentials: CloudflareStreamCredentials | null,
  fetchImpl: typeof fetch = fetch,
) {
  if (!assets.length) return;
  if (!credentials) {
    throw new Error("Cloudflare Stream credentials are unavailable.");
  }

  const existingAssets: CloudflareStreamAssetForDeletion[] = [];
  for (const asset of assets) {
    const response = await fetchImpl(streamAssetUrl(credentials, asset.streamUid), {
      headers: { Authorization: `Bearer ${credentials.apiToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    const payload = await responsePayload(response);
    if (cloudflareAssetIsMissing(response, payload)) continue;

    const root = asRecord(payload);
    const result = asRecord(root?.result);
    const metadata = asRecord(result?.meta);
    const metadataOwner = textValue(metadata?.ownerid ?? metadata?.ownerId);
    const creator = textValue(result?.creator);
    if (
      !response.ok ||
      root?.success !== true ||
      result?.uid !== asset.streamUid ||
      (metadataOwner && metadataOwner !== ownerId) ||
      (!metadataOwner && creator !== ownerId && !asset.ownerStoragePathVerified)
    ) {
      throw new Error("Cloudflare Stream could not verify the account owns every asset.");
    }
    existingAssets.push(asset);
  }

  for (const asset of existingAssets) {
    const response = await fetchImpl(streamAssetUrl(credentials, asset.streamUid), {
      method: "DELETE",
      headers: { Authorization: `Bearer ${credentials.apiToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    const payload = response.status === 204 ? null : await responsePayload(response);
    if (cloudflareAssetIsMissing(response, payload)) continue;
    if (!response.ok || (response.status !== 204 && asRecord(payload)?.success !== true)) {
      throw new Error(`Cloudflare Stream did not confirm deletion of asset ${asset.streamUid}.`);
    }
  }
}
