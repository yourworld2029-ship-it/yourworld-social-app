import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  readAppleRevocationConfig,
  revokeAppleAuthorizationToken,
  type AppleTokenTypeHint,
} from "@/lib/apple-token-revocation.server";

const STORAGE_LIST_PAGE_SIZE = 100;
const STORAGE_DELETE_BATCH_SIZE = 100;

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

async function removeUserStorageFiles(userId: string) {
  let supabaseAdmin: SupabaseAdminClient;
  let files: UserStorageFile[];
  try {
    // Inventory every user-scoped path first. If even one bucket cannot be
    // checked, nothing is removed and the database deletion is not attempted.
    ({ supabaseAdmin } = await import("@/integrations/supabase/client.server"));
    files = await listUserStorageFiles(userId, supabaseAdmin);
  } catch (error) {
    console.error("[account] storage inventory failed", error);
    throw new Error(
      "Could not verify all account media. Your account was not deleted and no files were removed. Please retry.",
    );
  }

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
      throw new Error("Could not verify your account before deletion. Please sign in again and retry.");
    }
    const hasAppleIdentity =
      authData.user.app_metadata.provider === "apple" ||
      authData.user.identities?.some((identity) => identity.provider === "apple") === true;

    // Preflight and remove user-scoped Storage objects through the Storage API.
    // Never delete storage.objects rows directly; the SQL RPC remains the final,
    // atomic database step and is not called if Storage cleanup cannot finish.
    await removeUserStorageFiles(userId);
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
  });