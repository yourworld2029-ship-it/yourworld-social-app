export interface ConversationInboxEntry {
  conversationId: string;
  threadId: string;
  peerId: string;
}

export interface ChatPreview {
  lastMessage: string;
  lastMessageAt?: string;
  lastMessageId?: string;
}

export function resolveChatPreview(
  latest: ChatPreview | undefined,
  cached: ChatPreview | undefined,
  serverQuerySucceeded: boolean,
): ChatPreview {
  if (latest) return latest;
  if (serverQuerySucceeded) return { lastMessage: "" };
  return cached ?? { lastMessage: "" };
}

export function latestVisibleChatPreview<T extends { id?: unknown }>(
  rows: T[],
  hiddenMessageIds: ReadonlySet<string>,
): T | null {
  return rows.find(
    (row) => typeof row.id === "string" && !hiddenMessageIds.has(row.id),
  ) ?? null;
}

export function clearChatPreviewForThread<T extends {
  id?: unknown;
  lastMessage?: unknown;
  lastMessageAt?: unknown;
  lastMessageId?: unknown;
}>(threads: T[], threadId: string): T[] {
  return threads.map((thread) =>
    thread.id === threadId
      ? { ...thread, lastMessage: "", lastMessageAt: undefined, lastMessageId: undefined }
      : thread,
  );
}

export function conversationInboxEntries(
  value: unknown,
  ownerId: string,
): ConversationInboxEntry[] {
  if (!Array.isArray(value) || !ownerId) return [];

  const entries = new Map<string, ConversationInboxEntry>();
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (
      typeof row.id !== "string" ||
      typeof row.participant_one_id !== "string" ||
      typeof row.participant_two_id !== "string"
    ) continue;

    const peerId =
      row.participant_one_id === ownerId
        ? row.participant_two_id
        : row.participant_two_id === ownerId
          ? row.participant_one_id
          : null;
    if (!peerId || peerId === ownerId) continue;

    const threadId = `dm_${[ownerId, peerId].sort().join("_")}`;
    entries.set(threadId, { conversationId: row.id, threadId, peerId });
  }
  return Array.from(entries.values());
}
