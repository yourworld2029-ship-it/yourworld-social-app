import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const STORAGE_LIST_PAGE_SIZE = 100;
const STORAGE_DELETE_BATCH_SIZE = 100;

async function removeUserStorageFiles(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: buckets, error: bucketsError } = await supabaseAdmin.storage.listBuckets();
  if (bucketsError) {
    throw new Error("Could not check account files. Your account was not deleted; please retry.");
  }

  for (const bucket of buckets ?? []) {
    const folders = [userId];
    const files: string[] = [];

    while (folders.length) {
      const folder = folders.pop()!;
      for (let offset = 0; ; offset += STORAGE_LIST_PAGE_SIZE) {
        const { data: entries, error } = await supabaseAdmin.storage
          .from(bucket.id)
          .list(folder, { limit: STORAGE_LIST_PAGE_SIZE, offset });
        if (error) {
          throw new Error(
            `Could not check account files in ${bucket.name}. Your account was not deleted; please retry.`,
          );
        }

        for (const entry of entries ?? []) {
          const path = `${folder}/${entry.name}`;
          if (entry.id === null) folders.push(path);
          else files.push(path);
        }
        if (!entries || entries.length < STORAGE_LIST_PAGE_SIZE) break;
      }
    }

    for (let index = 0; index < files.length; index += STORAGE_DELETE_BATCH_SIZE) {
      const { error } = await supabaseAdmin.storage
        .from(bucket.id)
        .remove(files.slice(index, index + STORAGE_DELETE_BATCH_SIZE));
      if (error) {
        throw new Error(
          `Could not remove all account files from ${bucket.name}. Your account was not deleted; please retry.`,
        );
      }
    }
  }
}

/**
 * Deletes the authenticated user's account through the transactional
 * SECURITY DEFINER function in Supabase. The bearer token is attached by the
 * auth middleware, so the database function can resolve auth.uid() itself.
 */
export const deleteMyAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    // Supabase Storage bytes must be removed through the Storage API, not by
    // deleting storage.objects rows in SQL. All app uploads are user-folder scoped.
    await removeUserStorageFiles(userId);
    const db = supabase as unknown as {
      rpc: (name: string) => Promise<{ error: { message?: string } | null }>;
    };
    const { error } = await db.rpc("delete_my_account");
    if (error) {
      console.error("[account] deletion failed", {
        userId,
        message: error.message,
      });
      throw new Error(error.message || "Could not delete your account");
    }
    return { deleted: true as const };
  });