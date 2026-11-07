export interface ConversationInboxEntry {
  conversationId: string;
  threadId: string;
  peerId: string;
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
