export type ChatSendAttempt = {
  error: string | null;
  retryable?: boolean;
};

type QueuedSend = {
  attempts: number;
  running: boolean;
  timer: number | null;
  run: () => Promise<ChatSendAttempt>;
};

const queuedSends = new Map<string, QueuedSend>();
let listenersAttached = false;

export function isRetryableChatSendError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return /failed to fetch|network|offline|timeout|timed out|connection|socket|aborted/i.test(
      String(error ?? ""),
    );
  }

  const candidate = error as { message?: unknown; status?: unknown; code?: unknown };
  const status = Number(candidate.status);
  if ([0, 408, 425, 429, 500, 502, 503, 504].includes(status)) return true;

  const code = String(candidate.code ?? "").toUpperCase();
  if (["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EAI_AGAIN"].includes(code)) {
    return true;
  }

  return /failed to fetch|network|offline|timeout|timed out|connection|socket|aborted|temporarily unavailable/i.test(
    String(candidate.message ?? ""),
  );
}

export function chatSendRetryDelay(attempt: number): number {
  return Math.min(30_000, 750 * 2 ** Math.max(0, Math.floor(attempt)));
}

export function createChatClientMessageId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();

  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function withChatSendTimeout<T>(
  operation: (signal: AbortSignal) => PromiseLike<T>,
  timeoutMs = 12_000,
): Promise<T> {
  const controller = new AbortController();
  let timer: number | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => {
      const error = new Error(`Chat request timed out after ${timeoutMs} ms.`);
      error.name = "TimeoutError";
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });

  try {
    return await Promise.race([Promise.resolve(operation(controller.signal)), timeout]);
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }
}

function finishTask(key: string, task: QueuedSend) {
  if (task.timer !== null && typeof window !== "undefined") {
    window.clearTimeout(task.timer);
  }
  queuedSends.delete(key);
  if (!queuedSends.size) detachQueueListeners();
}

function scheduleTask(key: string, task: QueuedSend, delay: number) {
  if (typeof window === "undefined" || task.running) return;
  if (task.timer !== null) window.clearTimeout(task.timer);
  task.timer = window.setTimeout(() => {
    task.timer = null;
    void runTask(key, task);
  }, delay);
}

async function runTask(key: string, task: QueuedSend) {
  if (queuedSends.get(key) !== task || task.running) return;
  task.running = true;
  try {
    const result = await task.run();
    if (!result.error || !result.retryable) {
      finishTask(key, task);
      return;
    }
  } catch (error) {
    if (!isRetryableChatSendError(error)) {
      finishTask(key, task);
      return;
    }
  } finally {
    task.running = false;
  }

  if (queuedSends.get(key) === task) {
    task.attempts += 1;
    scheduleTask(key, task, chatSendRetryDelay(task.attempts));
  }
}

function flushQueuedSends() {
  for (const [key, task] of queuedSends) {
    if (!task.running) scheduleTask(key, task, 0);
  }
}

function handleVisibilityChange() {
  if (document.visibilityState === "visible") flushQueuedSends();
}

function attachQueueListeners() {
  if (listenersAttached || typeof window === "undefined") return;
  listenersAttached = true;
  window.addEventListener("online", flushQueuedSends);
  document.addEventListener("visibilitychange", handleVisibilityChange);
}

function detachQueueListeners() {
  if (!listenersAttached || typeof window === "undefined") return;
  listenersAttached = false;
  window.removeEventListener("online", flushQueuedSends);
  document.removeEventListener("visibilitychange", handleVisibilityChange);
}

export function enqueueChatSendRetry(
  key: string,
  run: () => Promise<ChatSendAttempt>,
): boolean {
  if (typeof window === "undefined") return false;

  const existing = queuedSends.get(key);
  if (existing) {
    existing.run = run;
    if (!existing.running) scheduleTask(key, existing, chatSendRetryDelay(existing.attempts));
    return true;
  }

  const task: QueuedSend = { attempts: 0, running: false, timer: null, run };
  queuedSends.set(key, task);
  attachQueueListeners();
  scheduleTask(key, task, chatSendRetryDelay(0));
  return true;
}
