export type ReelPickerLock = { current: boolean };

export async function withReelPickerLock<T>(
  lock: ReelPickerLock,
  operation: () => Promise<T>,
): Promise<{ started: false } | { started: true; value: T }> {
  if (lock.current) return { started: false };
  lock.current = true;
  try {
    return { started: true, value: await operation() };
  } finally {
    lock.current = false;
  }
}
