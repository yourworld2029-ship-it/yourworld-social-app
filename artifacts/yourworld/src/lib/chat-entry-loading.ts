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

/** Routing metadata only: never cache an allow/unlock/protection decision here. */
export function chatConversationHintKey(threadId: string, ownerId: string | null) {
  return immediateChatPeerId(threadId, ownerId)
    ? `chat-conversation-id:${ownerId}:${threadId}` : null;
}

export function nativeChatBackDestination(pathname: string): "/chat" | "/" | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/chat") return "/";
  return path.startsWith("/chat/") ? "/chat" : null;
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

/** An opening/loading placeholder is not an authoritative history snapshot. */
export function canPersistChatSnapshot(input: {
  phase: "pending" | "transition" | "plain" | "protected";
  cacheOwnerId: string | null;
  viewerId: string | null;
  hydrationComplete: boolean;
  loading: boolean;
  messageCount: number;
}) {
  return (
    (input.phase === "plain" || input.phase === "protected") &&
    input.viewerId !== null &&
    input.cacheOwnerId === input.viewerId &&
    input.hydrationComplete &&
    (!input.loading || input.messageCount > 0)
  );
}

