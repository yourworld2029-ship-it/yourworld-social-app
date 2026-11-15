import { useSyncExternalStore } from "react";
import type { IncomingSharedContent } from "@/lib/android-share-intent";

export type IncomingShareSnapshot = {
  pending: IncomingSharedContent | null;
  selectedThreadIds: string[];
  queue: {
    share: IncomingSharedContent;
    threadIds: string[];
    index: number;
    sentCount: number;
    failedCount: number;
  } | null;
};

const listeners = new Set<() => void>();
let snapshot: IncomingShareSnapshot = {
  pending: null,
  selectedThreadIds: [],
  queue: null,
};

function publish(next: IncomingShareSnapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

export function subscribeIncomingShare(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getIncomingShareSnapshot() {
  return snapshot;
}

export function useIncomingShareSnapshot() {
  return useSyncExternalStore(
    subscribeIncomingShare,
    getIncomingShareSnapshot,
    getIncomingShareSnapshot,
  );
}

export function setIncomingSharedContent(share: IncomingSharedContent) {
  if (!share.id || share.preparing) return false;
  if (snapshot.pending?.id === share.id || snapshot.queue?.share.id === share.id) {
    return false;
  }
  if (snapshot.queue) return false;
  publish({ pending: share, selectedThreadIds: [], queue: null });
  return true;
}

export function startIncomingShareSend(threadIds: string[]) {
  const share = snapshot.pending;
  const uniqueThreadIds = [...new Set(threadIds.filter(Boolean))];
  if (!share || uniqueThreadIds.length === 0) return null;
  publish({
    pending: null,
    selectedThreadIds: [],
    queue: {
      share,
      threadIds: uniqueThreadIds,
      index: 0,
      sentCount: 0,
      failedCount: 0,
    },
  });
  return uniqueThreadIds[0] ?? null;
}

export function getIncomingShareForThread(threadId: string) {
  const queue = snapshot.queue;
  if (!queue || queue.threadIds[queue.index] !== threadId) return null;
  return { share: queue.share, index: queue.index };
}

export function completeIncomingShareForThread(threadId: string, success: boolean) {
  const queue = snapshot.queue;
  if (!queue || queue.threadIds[queue.index] !== threadId) {
    return { nextThreadId: null, done: false, sentCount: 0, failedCount: 0, share: null };
  }

  const sentCount = queue.sentCount + (success ? 1 : 0);
  const failedCount = queue.failedCount + (success ? 0 : 1);
  const nextIndex = queue.index + 1;
  if (nextIndex < queue.threadIds.length) {
    const nextThreadId = queue.threadIds[nextIndex] ?? null;
    publish({
      ...snapshot,
      queue: { ...queue, index: nextIndex, sentCount, failedCount },
    });
    return { nextThreadId, done: false, sentCount, failedCount, share: queue.share };
  }

  publish({ pending: null, selectedThreadIds: [], queue: null });
  return { nextThreadId: null, done: true, sentCount, failedCount, share: queue.share };
}

export function cancelIncomingShare() {
  const share = snapshot.pending ?? snapshot.queue?.share ?? null;
  publish({ pending: null, selectedThreadIds: [], queue: null });
  return share;
}

export function setIncomingShareSelection(threadIds: string[]) {
  if (!snapshot.pending) return;
  publish({
    ...snapshot,
    selectedThreadIds: [...new Set(threadIds.filter(Boolean))],
  });
}
