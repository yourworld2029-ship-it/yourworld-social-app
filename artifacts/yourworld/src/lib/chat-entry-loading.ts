/** Participant identity is encoded in DM URLs; profile loading must not gate it. */
export function immediateChatPeerId(threadId: string, me: string | null): string | null {
  if (!me) return null;
  const pair = /^dm_([0-9a-f-]{36})_([0-9a-f-]{36})$/i.exec(threadId);
  if (pair) {
    if (pair[1] === me) return pair[2]!;
    if (pair[2] === me) return pair[1]!;
    return null;
  }
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(threadId) && threadId !== me
    ? threadId : null;
}

/**
 * Start the first page request alongside mandatory entry cleanup. Its rows
 * are not released to the thread until cleanup has returned its delete list.
 */
export function prefetchChatEntry<T extends { id: string }>(
  read: () => Promise<T[] | null>,
) {
  const result = read().then(
    (rows) => ({ rows } as const),
    (error: unknown) => ({ error } as const),
  );
  return async (deletedIds: ReadonlySet<string>): Promise<T[] | null> => {
    const settled = await result;
    if ("error" in settled) throw settled.error;
    return settled.rows?.filter((row) => !deletedIds.has(row.id)) ?? null;
  };
}

