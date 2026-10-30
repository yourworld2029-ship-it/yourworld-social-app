export function chatWatermarkPattern(username: string | null | undefined): string {
  const handle = username?.trim().replace(/^@+/, "") || "user";
  const safeHandle = handle.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;",
  })[character]!);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="260" height="150" viewBox="0 0 260 150"><text x="130" y="75" text-anchor="middle" dominant-baseline="middle" transform="rotate(-45 130 75)" fill="rgba(255,255,255,0.055)" font-family="Arial,sans-serif" font-size="15" font-weight="600" letter-spacing="1">@${safeHandle}</text></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
