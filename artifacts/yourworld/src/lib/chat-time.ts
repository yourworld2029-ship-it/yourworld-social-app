export function formatChatRelativeTime(value: string | number, now = Date.now()): string {
  const raw = typeof value === "string" ? value.trim() : value;
  const numeric =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && /^\d{9,13}$/.test(raw)
        ? Number(raw)
        : null;
  const timestamp =
    numeric !== null
      ? numeric < 1_000_000_000_000
        ? numeric * 1000
        : numeric
      : typeof raw === "string"
        ? Date.parse(raw)
        : Number.NaN;
  if (!Number.isFinite(timestamp)) return "";

  const elapsedMs = now - timestamp;
  if (elapsedMs < -60_000) {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(timestamp);
  }
  const elapsedMinutes = Math.floor(elapsedMs / 60_000);
  if (elapsedMinutes < 1) return "Just now";
  if (elapsedMinutes < 60) return `${elapsedMinutes}m ago`;

  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) return `${elapsedHours}h ago`;
  if (elapsedHours < 48) return "Yesterday";

  return `${Math.floor(elapsedHours / 24)}d ago`;
}