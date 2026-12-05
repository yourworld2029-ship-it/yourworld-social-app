const NOTIFICATION_FETCH_RETRY_DELAYS_MS = [1_000, 3_000, 10_000] as const;

export function notificationFetchRetryDelay(attempt: number) {
  if (!Number.isInteger(attempt) || attempt < 0) return null;
  return NOTIFICATION_FETCH_RETRY_DELAYS_MS[attempt] ?? null;
}

export function assertNotificationQuerySucceeded(source: string, error: unknown) {
  if (!error) return;
  const message =
    typeof error === "object" && error && "message" in error
      ? String(error.message)
      : "Unknown query error";
  throw new Error(`Notification data query failed (${source}): ${message}`);
}
