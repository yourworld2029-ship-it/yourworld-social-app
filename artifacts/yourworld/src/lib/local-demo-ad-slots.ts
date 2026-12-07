export const LOCAL_DEMO_AD_INTERVAL = 8;
export const LOCAL_MOMENT_DEMO_INTERVAL = 7;

export function isLocalDemoAdBoundary(count: number, interval: number) {
  if (!Number.isInteger(interval) || interval < 1) {
    throw new RangeError("Demo ad interval must be a positive integer.");
  }
  return count > 0 && count % interval === 0;
}

export type LocalDemoAdSlot<T> =
  | {
      kind: "content";
      item: T;
      contentIndex: number;
    }
  | {
      kind: "demo-ad";
      key: string;
      afterCount: number;
    };

export function interleaveLocalDemoAds<T>(
  items: readonly T[],
  interval: number,
  keyForItem: (item: T) => string,
  countsTowardInterval: (item: T) => boolean = () => true,
): LocalDemoAdSlot<T>[] {
  if (!Number.isInteger(interval) || interval < 1) {
    throw new RangeError("Demo ad interval must be a positive integer.");
  }
  const slots: LocalDemoAdSlot<T>[] = [];
  let contentCount = 0;

  items.forEach((item, contentIndex) => {
    slots.push({ kind: "content", item, contentIndex });
    if (!countsTowardInterval(item)) return;

    contentCount += 1;
    if (isLocalDemoAdBoundary(contentCount, interval)) {
      slots.push({
        kind: "demo-ad",
        key: `local-demo-ad-after-${keyForItem(item)}`,
        afterCount: contentCount,
      });
    }
  });

  return slots;
}
