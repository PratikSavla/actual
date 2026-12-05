// Keeps each parsed daily file on disk, so a day is downloaded only once.
import { mkdir, readFile, writeFile } from 'fs/promises';
import path from 'path';
import { gunzipSync, gzipSync } from 'zlib';

// Closing prices by symbol for one trading day; null when there was no file
// (a market holiday)
export type DayData = {
  closes: Record<string, number>;
  names: Record<string, string>;
  types: Record<string, string>;
};

export type DayCache = {
  // undefined when the day isn't cached
  get(key: string): Promise<DayData | null | undefined>;
  set(key: string, value: DayData | null): Promise<void>;
};

const KEY_PATTERN = /^[a-f0-9]{16}\/\d{4}-\d{2}-\d{2}$/;

export function createDiskDayCache(root: string): DayCache {
  function fileFor(key: string) {
    if (!KEY_PATTERN.test(key)) {
      throw new Error(`Invalid price cache key: ${key}`);
    }
    return path.join(root, `${key}.json.gz`);
  }

  return {
    async get(key) {
      const file = fileFor(key);
      let bytes: Buffer;
      try {
        bytes = await readFile(file);
      } catch {
        return undefined;
      }
      try {
        const value = JSON.parse(gunzipSync(bytes).toString('utf8'));
        return value?.missing ? null : (value as DayData);
      } catch (error) {
        console.warn('Ignoring unreadable price cache file', key, error);
        return undefined;
      }
    },
    async set(key, value) {
      const file = fileFor(key);
      await mkdir(path.dirname(file), { recursive: true });
      const json = JSON.stringify(value ?? { missing: true });
      await writeFile(file, gzipSync(json));
    },
  };
}

export function createMemoryDayCache(): DayCache & {
  entries: Map<string, DayData | null>;
} {
  const entries = new Map<string, DayData | null>();
  return {
    entries,
    async get(key) {
      return entries.get(key);
    },
    async set(key, value) {
      entries.set(key, value);
    },
  };
}
