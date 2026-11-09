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

  const messageDate = new Date(timestamp);
  const currentDate = new Date(now);
  const dayNumber = (date: Date) =>
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
  const dayDifference = dayNumber(currentDate) - dayNumber(messageDate);

  if (dayDifference === 0) {
    return new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
    }).format(messageDate);
  }
  if (dayDifference === 1) return "Yesterday";
  if (dayDifference > 1 && dayDifference < 7) {
    return new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(messageDate);
  }

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    ...(messageDate.getFullYear() !== currentDate.getFullYear() ? { year: "numeric" as const } : {}),
  }).format(messageDate);
}