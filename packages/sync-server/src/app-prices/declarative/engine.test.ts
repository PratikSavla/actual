import { mkdtemp, rm } from 'fs/promises';
import os from 'os';
import path from 'path';

import { strToU8, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { NSE_DEFINITION } from '#app-prices/nse-definition';

import { createDiskDayCache, createMemoryDayCache } from './day-cache';
import { unpack } from './fetch-file';
import type { FetchFile } from './fetch-file';

import {
  createDeclarativeProvider,
  testSource,
  validateDefinition,
} from './index';

const NEW_FORMAT =
  'TradDt,TckrSymb,SctySrs,FinInstrmNm,ClsPric\n' +
  '{date},SGBJUN31I,GB,2.50%GOLDBONDS2031SR-I,{close}\n' +
  '{date},RELIANCE,EQ,RELIANCE INDUSTRIES LTD,2900\n';
const OLD_FORMAT =
  'SYMBOL,SERIES,OPEN,CLOSE,TIMESTAMP,\n' +
  'SGBJUN31I,GB,1,{close},{date},\n' +
  'RELIANCE,EQ,1,2800,{date},\n';

// Fake NSE archive: zipped bhavcopies for the given days, 404 otherwise
function fakeNse(closes: Record<string, number>) {
  const calls: string[] = [];
  const fetchFile = vi.fn<FetchFile>(async (url, _headers, compression) => {
    calls.push(url);
    const isNew = url.includes('BhavCopy_NSE_CM');
    const match = isNew
      ? /_(\d{4})(\d{2})(\d{2})_F_/.exec(url)
      : /cm(\d{2})([A-Z]{3})(\d{4})bhav/.exec(url);
    const date = isNew
      ? `${match?.[1]}-${match?.[2]}-${match?.[3]}`
      : new Date(`${match?.[1]} ${match?.[2]} ${match?.[3]} UTC`)
          .toISOString()
          .slice(0, 10);
    if (closes[date] === undefined) {
      return { status: 'not-found' as const };
    }
    const csv = (isNew ? NEW_FORMAT : OLD_FORMAT)
      .replaceAll('{date}', date)
      .replaceAll('{close}', String(closes[date]));
    const zip = zipSync({ 'bhav.csv': strToU8(csv) });
    return { status: 'ok' as const, text: unpack(zip, compression) };
  });
  return { fetchFile, calls };
}

describe('daily-file sources', () => {
  const closes = {
    '2024-07-04': 7100,
    '2024-07-05': 7110.5,
    '2024-07-08': 7120,
    '2024-07-09': 7130.25,
  };

  it('reads both NSE formats and skips weekends', async () => {
    const { fetchFile, calls } = fakeNse(closes);
    const nse = createDeclarativeProvider('nse', NSE_DEFINITION, {
      fetchFile,
      cache: createMemoryDayCache(),
      today: () => '2026-12-05',
    });
    const history = await nse.history(
      'sgbjun31i-gb',
      '2024-07-04',
      '2024-07-09',
    );
    expect(history.prices).toEqual([
      { date: '2024-07-04', close: 7100 },
      { date: '2024-07-05', close: 7110.5 },
      { date: '2024-07-08', close: 7120 },
      { date: '2024-07-09', close: 7130.25 },
    ]);
    expect(history.currency).toBe('INR');
    // Thursday to Tuesday, without Saturday and Sunday
    expect(calls).toHaveLength(4);
  });

  it('downloads each day once and remembers old holidays', async () => {
    const { fetchFile, calls } = fakeNse({ '2024-07-04': 7100 });
    const cache = createMemoryDayCache();
    const nse = createDeclarativeProvider('nse', NSE_DEFINITION, {
      fetchFile,
      cache,
      today: () => '2024-07-08',
    });
    await nse.history('SGBJUN31I-GB', '2024-07-04', '2024-07-08');
    await nse.history('SGBJUN31I-GB', '2024-07-04', '2024-07-08');
    // 07-04 cached with prices and 07-05 as a holiday; 07-08 is too recent
    // to be sure it's missing, so it's asked for again
    expect(calls).toHaveLength(4);
    expect([...cache.entries.values()].filter(v => v === null)).toHaveLength(1);
  });

  it("doesn't share files fetched with different API keys", async () => {
    const { fetchFile, calls } = fakeNse({ '2024-07-04': 7100 });
    const cache = createMemoryDayCache();
    const deps = { fetchFile, cache, today: () => '2026-01-01' };
    for (const key of ['key-a', 'key-b', 'key-a']) {
      await createDeclarativeProvider('nse', NSE_DEFINITION, deps, key).history(
        'SGBJUN31I-GB',
        '2024-07-04',
        '2024-07-04',
      );
    }
    expect(calls).toHaveLength(2);
  });

  it('searches the newest file by symbol and name', async () => {
    const { fetchFile } = fakeNse(closes);
    const nse = createDeclarativeProvider('nse', NSE_DEFINITION, {
      fetchFile,
      cache: createMemoryDayCache(),
      today: () => '2024-07-10',
    });
    expect(await nse.search('gold')).toEqual([
      {
        symbol: 'SGBJUN31I-GB',
        name: '2.50%GOLDBONDS2031SR-I',
        exchange: 'NSE',
        quote_type: 'bond',
        currency: 'INR',
      },
    ]);
  });

  it('explains a test that finds no closes for the symbol', async () => {
    const { fetchFile } = fakeNse(closes);
    await expect(
      testSource(
        NSE_DEFINITION,
        { symbol: 'NOPE', from: '2024-07-01', to: '2024-07-09' },
        { fetchFile, cache: createMemoryDayCache(), today: () => '2026-01-01' },
      ),
    ).rejects.toMatchObject({
      stage: 'empty',
      message: expect.stringContaining('SGBJUN31I-GB'),
    });
  });
});

describe('per-symbol sources', () => {
  const definition = validateDefinition({
    version: 1,
    kind: 'per-symbol',
    currency: 'USD',
    headers: { Authorization: 'Bearer {secret}' },
    layouts: [
      {
        url: 'https://prices.example.com/v1/{symbol}?start={from:unix}',
        format: 'json',
        jsonRows: 'values',
        fields: { date: 't', close: 'c' },
        dateFormat: 'unix',
      },
    ],
  });

  it('fetches a range with the API key and keeps dates in range', async () => {
    const fetchFile = vi.fn<FetchFile>(async () => ({
      status: 'ok' as const,
      text: JSON.stringify({
        values: [
          { t: 1767571200, c: 10 },
          { t: 1767657600, c: '11.5' },
          { t: 1767744000, c: 12 },
        ],
      }),
    }));
    const source = createDeclarativeProvider(
      'custom',
      definition,
      { fetchFile, cache: createMemoryDayCache() },
      'key-123',
    );
    const history = await source.history('VTI', '2026-01-05', '2026-01-06');
    expect(history.prices).toEqual([
      { date: '2026-01-05', close: 10 },
      { date: '2026-01-06', close: 11.5 },
    ]);
    expect(fetchFile).toHaveBeenCalledWith(
      'https://prices.example.com/v1/VTI?start=1767571200',
      { Authorization: 'Bearer key-123' },
      'none',
    );
  });

  it('maps a missing symbol to not found', async () => {
    const source = createDeclarativeProvider(
      'custom',
      definition,
      {
        fetchFile: async () => ({ status: 'not-found' }),
        cache: createMemoryDayCache(),
      },
      'key',
    );
    await expect(
      source.history('NOPE', '2026-01-01', '2026-01-02'),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('disk day cache', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'price-cache-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('round-trips days and holidays', async () => {
    const cache = createDiskDayCache(dir);
    const day = { closes: { A: 1 }, names: {}, types: {} };
    await cache.set('0123456789abcdef/2024-07-04', day);
    await cache.set('0123456789abcdef/2024-07-06', null);
    expect(await cache.get('0123456789abcdef/2024-07-04')).toEqual(day);
    expect(await cache.get('0123456789abcdef/2024-07-06')).toBeNull();
    expect(await cache.get('0123456789abcdef/2024-07-07')).toBeUndefined();
    await expect(cache.get('../../etc/2024-07-07')).rejects.toThrow('Invalid');
  });
});
