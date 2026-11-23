export type AccountDeletionMediaInventory<StorageFile, StreamAsset> = {
  storageFiles: readonly StorageFile[];
  streamAssets: readonly StreamAsset[];
};

export type AccountDeletionPipelineDependencies<StorageFile, StreamAsset, Result> = {
  inventory: () => Promise<AccountDeletionMediaInventory<StorageFile, StreamAsset>>;
  removeStorage: (files: readonly StorageFile[]) => Promise<void>;
  removeCloudflare: (assets: readonly StreamAsset[]) => Promise<void>;
  commitDatabaseDeletion: () => Promise<Result>;
};

/**
 * Keep the database identity until all external media cleanup has succeeded.
 * If a provider fails partway through, the untouched account records provide
 * the inventory needed to safely retry cleanup.
 */
export async function runAccountDeletionPipeline<StorageFile, StreamAsset, Result>(
  dependencies: AccountDeletionPipelineDependencies<StorageFile, StreamAsset, Result>,
): Promise<Result> {
  const inventory = await dependencies.inventory();
  await dependencies.removeStorage(inventory.storageFiles);
  await dependencies.removeCloudflare(inventory.streamAssets);
  return dependencies.commitDatabaseDeletion();
}
