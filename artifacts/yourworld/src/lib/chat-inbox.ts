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

export function countUnreadMessagesByPeer(
  rows: unknown,
  ownerId: string,
): Map<string, number> {
  const counts = new Map<string, number>();
  if (!Array.isArray(rows) || !ownerId) return counts;

  for (const value of rows) {
    if (!value || typeof value !== "object") continue;
    const row = value as Record<string, unknown>;
    const senderId = row.sender_id;
    if (
      row.receiver_id !== ownerId ||
      row.is_read !== false ||
      typeof senderId !== "string" ||
      !senderId ||
      senderId === ownerId
    ) continue;
    counts.set(senderId, (counts.get(senderId) ?? 0) + 1);
  }
  return counts;
}

export function sortChatThreadsByActivity<T extends { lastMessageAt?: string }>(
  threads: T[],
): T[] {
  return [...threads].sort((a, b) => {
    const aTime = Date.parse(a.lastMessageAt ?? "");
    const bTime = Date.parse(b.lastMessageAt ?? "");
    return (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0);
  });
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

export function latestVisibleChatPairPreview<
  T extends { id?: unknown; sender_id?: unknown; receiver_id?: unknown; is_deleted?: unknown },
>(
  rows: T[],
  pair: readonly [string, string],
  hiddenMessageIds: ReadonlySet<string>,
): T | null {
  return rows.find((row) => {
    if (typeof row.id !== "string" || hiddenMessageIds.has(row.id) || row.is_deleted === true) {
      return false;
    }
    return (
      (row.sender_id === pair[0] && row.receiver_id === pair[1]) ||
      (row.sender_id === pair[1] && row.receiver_id === pair[0])
    );
  }) ?? null;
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
