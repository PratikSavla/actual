// A small in-memory cache with a time to live and a size cap.
type CacheEntry<T> = { expires: number; value: T };

const MAX_CACHE_ENTRIES = 500;

export function createCache<T>(ttlMs: number) {
  const entries = new Map<string, CacheEntry<T>>();
  return {
    get(key: string): T | undefined {
      const entry = entries.get(key);
      if (!entry || entry.expires < Date.now()) {
        entries.delete(key);
        return undefined;
      }
      return entry.value;
    },
    set(key: string, value: T) {
      if (entries.size >= MAX_CACHE_ENTRIES) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) {
          entries.delete(oldest);
        }
      }
      entries.set(key, { expires: Date.now() + ttlMs, value });
    },
  };
}
