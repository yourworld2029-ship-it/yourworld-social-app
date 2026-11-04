/** Memory-only, short-lived URLs. A session change clears all prior grants. */
export function createPlaybackQualityCache<T>(ttlMs = 120_000, maxEntries = 24) {
  let scope = "";
  const entries = new Map<string, { expires: number; result: Promise<T> }>();
  return {
    get(sessionScope: string, key: string, load: () => Promise<T>) {
      if (scope !== sessionScope) {
        scope = sessionScope;
        entries.clear();
      }
      const cached = entries.get(key);
      if (cached && cached.expires > Date.now()) return cached.result;
      entries.delete(key);
      const entry = { expires: Infinity, result: Promise.resolve().then(load) };
      entries.set(key, entry);
      while (entries.size > maxEntries) entries.delete(entries.keys().next().value!);
      void entry.result.then(() => {
        entry.expires = Date.now() + ttlMs;
      }, () => {
        if (entries.get(key) === entry) entries.delete(key);
      });
      return entry.result;
    },
  };
}
