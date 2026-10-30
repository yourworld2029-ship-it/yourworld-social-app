export const NOTIFICATION_SEEN_METADATA_KEY = "yw_notifications_seen_at";

export type NotificationReadState = {
  userId: string;
  seenAt: number;
  readIds: string[];
  pending: boolean;
};

type StorageAccess = Pick<Storage, "getItem" | "setItem">;

function browserStorage(): StorageAccess | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function notificationSeenTimestamp(value: unknown): number {
  const timestamp = typeof value === "number" ? value : Date.parse(String(value ?? ""));
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0;
}

export function readNotificationState(
  userId: string,
  remoteSeenAt: unknown = 0,
  storage = browserStorage(),
): NotificationReadState {
  let cached: Partial<NotificationReadState> = {};
  try {
    cached = JSON.parse(storage?.getItem(`yw:notification-reads:v1:${userId}`) ?? "{}");
  } catch { /* Use the account's server watermark if local storage is unavailable. */ }
  return {
    userId,
    seenAt: Math.max(notificationSeenTimestamp(cached?.seenAt), notificationSeenTimestamp(remoteSeenAt)),
    readIds: Array.isArray(cached?.readIds)
      ? cached.readIds.filter((id): id is string => typeof id === "string")
      : [],
    pending: cached?.pending === true,
  };
}

export function writeNotificationState(state: NotificationReadState, storage = browserStorage()) {
  if (!state.userId) return;
  try {
    storage?.setItem(`yw:notification-reads:v1:${state.userId}`, JSON.stringify(state));
  } catch { /* The live state and Supabase sync remain available. */ }
}

export function markNotificationStateSeen(state: NotificationReadState, openedAt: number) {
  return { ...state, seenAt: Math.max(state.seenAt, openedAt), pending: true };
}

export function notificationIsRead(
  event: { id: string; at: number; serverRead?: boolean },
  state: NotificationReadState,
) {
  return event.serverRead === true ||
    (state.seenAt > 0 && event.at <= state.seenAt) ||
    state.readIds.includes(event.id);
}

export async function syncNotificationReadState(
  state: NotificationReadState,
  transport: {
    getIdentity: () => Promise<{ id: string; seenAt: unknown }>;
    markRowsRead: (userId: string, seenAt: number) => Promise<void>;
    saveSeenAt: (userId: string, seenAt: number) => Promise<void>;
  },
) {
  const identity = await transport.getIdentity();
  if (identity.id !== state.userId) throw new Error("Notification account changed before read sync.");
  const remoteSeenAt = notificationSeenTimestamp(identity.seenAt);
  const seenAt = Math.max(state.seenAt, remoteSeenAt);
  await transport.markRowsRead(state.userId, seenAt);
  if (seenAt > remoteSeenAt) await transport.saveSeenAt(state.userId, seenAt);
  return seenAt;
}
