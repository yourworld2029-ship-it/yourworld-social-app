import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  readAppleRevocationConfig,
  revokeAppleAuthorizationToken,
  type AppleTokenTypeHint,
} from "@/lib/apple-token-revocation.server";
import {
  collectAccountCloudflareStreamAssets,
  deleteAccountCloudflareStreamAssets,
  type CloudflareStreamAssetForDeletion,
  type CloudflareStreamCredentials,
} from "@/lib/account-deletion-media";
import { runAccountDeletionPipeline } from "@/lib/account-deletion-pipeline";

const STORAGE_LIST_PAGE_SIZE = 100;
const STORAGE_DELETE_BATCH_SIZE = 100;
const ACCOUNT_ROW_PAGE_SIZE = 500;

type UserStorageFile = { bucketId: string; bucketName: string; path: string };
type SupabaseAdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;

async function listUserStorageFiles(
  userId: string,
  supabaseAdmin: SupabaseAdminClient,
): Promise<UserStorageFile[]> {
  const { data: buckets, error: bucketsError } = await supabaseAdmin.storage.listBuckets();
  if (bucketsError) throw bucketsError;

  const files: UserStorageFile[] = [];
  for (const bucket of buckets ?? []) {
    const folders = [userId];

    while (folders.length) {
      const folder = folders.pop()!;
      for (let offset = 0; ; offset += STORAGE_LIST_PAGE_SIZE) {
        const { data: entries, error } = await supabaseAdmin.storage
          .from(bucket.id)
          .list(folder, { limit: STORAGE_LIST_PAGE_SIZE, offset });
        if (error) throw error;

        for (const entry of entries ?? []) {
          const path = `${folder}/${entry.name}`;
          if (entry.id === null) folders.push(path);
          else files.push({ bucketId: bucket.id, bucketName: bucket.name, path });
        }
        if (!entries || entries.length < STORAGE_LIST_PAGE_SIZE) break;
      }
    }
  }
  return files;
}

type PaginatedOwnerRowsClient = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: string,
      ) => {
        order: (
          column: string,
          options: { ascending: boolean },
        ) => {
          range: (
            from: number,
            to: number,
          ) => Promise<{
            data: unknown[] | null;
            error: { message: string } | null;
          }>;
        };
      };
    };
  };
};

async function listOwnerRows(
  supabaseAdmin: SupabaseAdminClient,
  table: string,
  ownerColumn: string,
  userId: string,
  columns: string,
) {
  const client = supabaseAdmin as unknown as PaginatedOwnerRowsClient;
  const rows: Record<string, unknown>[] = [];
  for (let start = 0; ; start += ACCOUNT_ROW_PAGE_SIZE) {
    const { data, error } = await client
      .from(table)
      .select(columns)
      .eq(ownerColumn, userId)
      .order("id", { ascending: true })
      .range(start, start + ACCOUNT_ROW_PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as Record<string, unknown>[];
    rows.push(...page);
    if (page.length < ACCOUNT_ROW_PAGE_SIZE) return rows;
  }
}

type AccountMediaInventory = {
  storageFiles: UserStorageFile[];
  streamAssets: CloudflareStreamAssetForDeletion[];
};

function readCloudflareStreamCredentials(): CloudflareStreamCredentials | null {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_STREAM_API_TOKEN?.trim();
  return accountId && apiToken ? { accountId, apiToken } : null;
}

async function inventoryUserDeletionMedia(
  userId: string,
  supabaseAdmin: SupabaseAdminClient,
): Promise<AccountMediaInventory> {
  const [storageFiles, posts, liveReplays] = await Promise.all([
    listUserStorageFiles(userId, supabaseAdmin),
    listOwnerRows(
      supabaseAdmin,
      "posts",
      "user_id",
      userId,
      "cloudflare_stream_id,cloudflare_stream_uid,hls_url,media_url,video_url,source_url",
    ),
    listOwnerRows(
      supabaseAdmin,
      "live_replays",
      "broadcaster_id",
      userId,
      "stream_uid,media_url,source_path",
    ),
  ]);
  const streamAssets = collectAccountCloudflareStreamAssets(userId, posts, liveReplays);
  if (streamAssets.length > 0 && !readCloudflareStreamCredentials()) {
    throw new Error("Cloudflare Stream cleanup is not configured.");
  }
  return { storageFiles, streamAssets };
}

async function removeUserStorageFiles(
  files: readonly UserStorageFile[],
  supabaseAdmin: SupabaseAdminClient,
) {
  const filesByBucket = new Map<string, UserStorageFile[]>();
  for (const file of files) {
    const bucketFiles = filesByBucket.get(file.bucketId) ?? [];
    bucketFiles.push(file);
    filesByBucket.set(file.bucketId, bucketFiles);
  }

  try {
    for (const bucketFiles of filesByBucket.values()) {
      for (let index = 0; index < bucketFiles.length; index += STORAGE_DELETE_BATCH_SIZE) {
        const batch = bucketFiles.slice(index, index + STORAGE_DELETE_BATCH_SIZE);
        const { error } = await supabaseAdmin.storage
          .from(batch[0]!.bucketId)
          .remove(batch.map((file) => file.path));
        if (error) {
          throw new Error(`Storage removal failed in ${batch[0]!.bucketName}`, { cause: error });
        }
      }
    }
  } catch (error) {
    console.error("[account] storage cleanup failed", error);
    throw new Error(
      "Account deletion stopped because media cleanup was incomplete. Your database account remains active; some files may already have been removed. Please retry.",
    );
  }
}

async function removeUserCloudflareStreamFiles(
  userId: string,
  assets: readonly CloudflareStreamAssetForDeletion[],
) {
  try {
    await deleteAccountCloudflareStreamAssets(userId, assets, readCloudflareStreamCredentials());
  } catch (error) {
    console.error("[account] Cloudflare Stream cleanup failed", error);
    throw new Error(
      "Account deletion stopped because Cloudflare video cleanup could not be verified or completed. Your account remains active; some media may already have been removed. Please retry.",
    );
  }
}

/**
 * Deletes the authenticated user's account through the transactional
 * SECURITY DEFINER function in Supabase. The bearer token is attached by the
 * auth middleware, so the database function can resolve auth.uid() itself.
 */
export const deleteMyAccount = createServerFn({ method: "POST" })
  .validator(
    z.object({
      appleAuthorizationToken: z.string().min(1).max(8192).optional(),
      appleTokenTypeHint: z.enum(["access_token", "refresh_token"]).optional(),
    }),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || authData.user?.id !== userId) {
      throw new Error(
        "Could not verify your account before deletion. Please sign in again and retry.",
      );
    }
    const hasAppleIdentity =
      authData.user.app_metadata.provider === "apple" ||
      authData.user.identities?.some((identity) => identity.provider === "apple") === true;

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const deletion = await runAccountDeletionPipeline({
      inventory: async () => {
        try {
          return await inventoryUserDeletionMedia(userId, supabaseAdmin);
        } catch (error) {
          console.error("[account] media inventory failed", error);
          throw new Error(
            "Could not verify all account media. Your account was not deleted and no files were removed. Please retry.",
          );
        }
      },
      removeStorage: (files) => removeUserStorageFiles(files, supabaseAdmin),
      removeCloudflare: (assets) => removeUserCloudflareStreamFiles(userId, assets),
      commitDatabaseDeletion: async () => {
        // Keep the existing Apple revocation behavior, but only after all
        // account-owned media has been safely removed.
        const appleAuthorizationRevoked = hasAppleIdentity
          ? await revokeAppleAuthorizationToken(
              data.appleAuthorizationToken,
              (data.appleTokenTypeHint ?? "refresh_token") as AppleTokenTypeHint,
              readAppleRevocationConfig(process.env),
            )
          : false;

        const db = supabase as unknown as {
          rpc: (name: string) => Promise<{ error: { message?: string } | null }>;
        };
        let result: { error: { message?: string } | null };
        try {
          result = await db.rpc("delete_my_account");
        } catch (error) {
          console.error("[account] database deletion failed", error);
          throw new Error(
            "We could not confirm whether account deletion completed. Try signing in to check; if the account is still active, retry deletion. Media may already have been removed.",
          );
        }
        if (result.error) {
          console.error("[account] database deletion transaction failed", result.error);
          throw new Error(
            "The account deletion transaction failed, so your account remains active. Media may already have been removed. Please retry.",
          );
        }
        return {
          deleted: true as const,
          appleManualActionRequired: hasAppleIdentity && !appleAuthorizationRevoked,
        };
      },
    });
    if (authData.user.email && authData.user.email_confirmed_at) {
      try {
        const { sendDurableEmail } = await import("@/lib/review-email.server");
        await sendDurableEmail({
          eventKey: `account-deleted:${userId}`,
          queueOnly: true,
          recipientEmail: authData.user.email,
          subject: "YourWorld account deletion completed",
          text: "Your in-app YourWorld account deletion completed successfully. Any records retained for applicable legal, payment, security or dispute requirements remain subject to our Privacy Policy. This message does not confirm deletion of copies held independently by other people.\n\n— Team YourWorld",
        });
      } catch {
        console.warn("[account] Deletion completed, but its notification could not be queued.");
      }
    }
    return deletion;
  });
