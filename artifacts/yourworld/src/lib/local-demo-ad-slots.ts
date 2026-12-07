export const LOCAL_DEMO_AD_INTERVAL = 8;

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
    if (contentCount % interval === 0) {
      slots.push({
        kind: "demo-ad",
        key: `local-demo-ad-after-${keyForItem(item)}`,
        afterCount: contentCount,
      });
    }
  });

  return slots;
}
