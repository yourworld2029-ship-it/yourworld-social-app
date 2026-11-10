export type ChatMediaTap = {
  messageId: string;
  at: number;
};

export function isChatMediaDoubleTap(
  previous: ChatMediaTap | null,
  messageId: string,
  now: number,
  thresholdMs = 280,
): boolean {
  return previous?.messageId === messageId && now - previous.at >= 0 && now - previous.at <= thresholdMs;
}

export function pinchZoomScale(
  startScale: number,
  startDistance: number,
  currentDistance: number,
): number {
  if (startDistance <= 0 || !Number.isFinite(currentDistance)) return startScale;
  return Math.max(1, Math.min(4, startScale * (currentDistance / startDistance)));
}

export function clampZoomOffset(
  offset: number,
  viewportSize: number,
  contentSize: number,
  scale: number,
): number {
  const maxOffset = Math.max(0, (contentSize * scale - viewportSize) / 2);
  return Math.max(-maxOffset, Math.min(maxOffset, offset));
}

export function nextChatMediaZoomScale(scale: number): number {
  return scale > 1.05 ? 1 : 2;
}
