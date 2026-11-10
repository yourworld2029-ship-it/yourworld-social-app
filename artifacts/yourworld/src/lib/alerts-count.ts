import { useNotifications } from "@/lib/notifications-store";
import { selectNotificationBadgeCounts } from "@/lib/notification-badge";

/** Notification shortcut counts share the feed's account-scoped read state. */
export function useAlertsCount() {
  const { unreadByKind } = useNotifications();
  return { counts: selectNotificationBadgeCounts(unreadByKind) };
}
