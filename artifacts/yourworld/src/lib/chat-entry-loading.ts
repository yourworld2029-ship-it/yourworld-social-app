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

