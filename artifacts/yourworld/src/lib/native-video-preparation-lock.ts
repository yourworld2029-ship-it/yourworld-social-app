const PREPARATION_TIMEOUT_MS = 45 * 60 * 1_000;
let preparing = false;

export function isNativeVideoPreparationInProgress() {
  return preparing;
}

export async function withNativeVideoPreparationLock<T>(
  operation: () => Promise<T>,
  cancel: () => Promise<void>,
  timeoutMs = PREPARATION_TIMEOUT_MS,
): Promise<T> {
  if (preparing) throw new Error("Another video is already being prepared.");
  preparing = true;

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      void Promise.resolve().then(cancel).catch(() => undefined);
      reject(new Error("Video preparation timed out. Please select the video again."));
    }, timeoutMs);
  });

  try {
    return await Promise.race([Promise.resolve().then(operation), timeout]);
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    preparing = false;
  }
}
