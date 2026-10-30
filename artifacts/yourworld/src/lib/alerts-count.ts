import { useNotifications } from "@/lib/notifications-store";

/** The heart badge and notification list share the same account-scoped read state. */
export function useAlertsCount() {
  const { unread } = useNotifications();
  return { count: unread };
}
