import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { createPricesApp } from './app-prices';
import { createMemoryDayCache } from './declarative';
import { PriceProviderError } from './provider';
import type { PriceProvider } from './provider';
import { parseChartResponse, parseSearchResponse } from './yahoo-provider';

function fakeProvider(overrides: Partial<PriceProvider> = {}): PriceProvider {
  return {
    name: 'fake',
    search: vi.fn().mockResolvedValue([
      {
        symbol: 'AAPL',
        name: 'Apple Inc.',
        exchange: 'NASDAQ',
        quote_type: 'EQUITY',
        currency: null,
      },
    ]),
    history: vi.fn().mockResolvedValue({
      symbol: 'AAPL',
      currency: 'USD',
      prices: [{ date: '2026-01-05', close: 190.5 }],
    }),
    ...overrides,
  };
}

function appWith(provider: PriceProvider, extra: PriceProvider[] = []) {
  return createPricesApp({
    sources: [provider, ...extra].map((entry, index) => ({
      id: index === 0 ? 'yahoo' : entry.name,
      name: entry.name,
      kind: 'api' as const,
      provider: entry,
      maxHistoryDays: 366 * 40,
    })),
    declarative: { fetchFile: vi.fn(), cache: createMemoryDayCache() },
    resolveSecret: () => null,
  });
}

describe('prices app', () => {
  it('requires a session', async () => {
    const app = appWith(fakeProvider());
    const res = await request(app).post('/search').send({ query: 'apple' });
    expect(res.status).toBe(401);
  });

  it('searches and caches results', async () => {
    const provider = fakeProvider();
    const app = appWith(provider);
    for (let i = 0; i < 2; i++) {
      const res = await request(app)
        .post('/search')
        .set('x-actual-token', 'valid-token')
        .send({ query: 'Apple' })
        .expect(200);
      expect(res.body).toEqual({
        status: 'ok',
        data: [expect.objectContaining({ symbol: 'AAPL', provider: 'yahoo' })],
      });
    }
    expect(provider.search).toHaveBeenCalledTimes(1);
  });

  it('rejects an empty query', async () => {
    const app = appWith(fakeProvider());
    const res = await request(app)
      .post('/search')
      .set('x-actual-token', 'valid-token')
      .send({ query: '  ' });
    expect(res.status).toBe(400);
  });

  it('returns price history', async () => {
    const provider = fakeProvider();
    const app = appWith(provider);
    const res = await request(app)
      .post('/history')
      .set('x-actual-token', 'valid-token')
      .send({ symbol: 'AAPL', from: '2026-01-01', to: '2026-01-31' })
      .expect(200);
    expect(res.body.data.prices).toEqual([
      { date: '2026-01-05', close: 190.5 },
    ]);
    expect(provider.history).toHaveBeenCalledWith(
      'AAPL',
      '2026-01-01',
      '2026-01-31',
    );
  });

  it.each([
    { symbol: '../etc', from: '2026-01-01', to: '2026-01-31' },
    { symbol: '..', from: '2026-01-01', to: '2026-01-31' },
    { symbol: 'AAPL', from: '2026-02-01', to: '2026-01-31' },
    { symbol: 'AAPL', from: 'yesterday', to: '2026-01-31' },
  ])('rejects invalid history requests %o', async body => {
    const app = appWith(fakeProvider());
    const res = await request(app)
      .post('/history')
      .set('x-actual-token', 'valid-token')
      .send(body);
    expect(res.status).toBe(400);
  });

  it('maps an unknown symbol to 404', async () => {
    const app = appWith(
      fakeProvider({
        history: vi
          .fn()
          .mockRejectedValue(new PriceProviderError('Symbol not found', 404)),
      }),
    );
    const res = await request(app)
      .post('/history')
      .set('x-actual-token', 'valid-token')
      .send({ symbol: 'NOPE', from: '2026-01-01', to: '2026-01-31' })
      .expect(404);
    expect(res.body.reason).toBe('not-found');
  });
});

describe('prices app with several sources', () => {
  const nse = fakeProvider({
    name: 'nse',
    search: vi.fn().mockResolvedValue([
      {
        symbol: 'SGBJUN31I-GB',
        name: '2.50%GOLDBONDS2031SR-I',
        exchange: 'NSE',
        quote_type: 'bond',
        currency: 'INR',
      },
    ]),
  });

  it('lists the built-in sources', async () => {
    const res = await request(appWith(fakeProvider(), [nse]))
      .post('/sources')
      .set('x-actual-token', 'valid-token');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      { id: 'yahoo', name: 'fake', kind: 'api' },
      { id: 'nse', name: 'nse', kind: 'api' },
    ]);
  });

  it('merges search results and puts exact symbol matches first', async () => {
    const res = await request(appWith(fakeProvider(), [nse]))
      .post('/search')
      .set('x-actual-token', 'valid-token')
      .send({ query: 'sgbjun31i' });
    expect(res.status).toBe(200);
    expect(
      res.body.data.map((hit: { symbol: string; provider: string }) => [
        hit.symbol,
        hit.provider,
      ]),
    ).toEqual([
      ['SGBJUN31I-GB', 'nse'],
      ['AAPL', 'yahoo'],
    ]);
  });

  it('still answers when one source fails', async () => {
    const broken = fakeProvider({
      search: vi.fn().mockRejectedValue(new PriceProviderError('down')),
    });
    const res = await request(appWith(broken, [nse]))
      .post('/search')
      .set('x-actual-token', 'valid-token')
      .send({ query: 'gold' });
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it('asks the requested source for history', async () => {
    const res = await request(appWith(fakeProvider(), [nse]))
      .post('/history')
      .set('x-actual-token', 'valid-token')
      .send({
        provider: 'nse',
        symbol: 'M&M-EQ',
        from: '2026-01-01',
        to: '2026-01-31',
      });
    expect(res.status).toBe(200);
    expect(nse.history).toHaveBeenCalledWith(
      'M&M-EQ',
      '2026-01-01',
      '2026-01-31',
    );
  });

  it('rejects an unknown source', async () => {
    const res = await request(appWith(fakeProvider()))
      .post('/history')
      .set('x-actual-token', 'valid-token')
      .send({
        provider: 'nope',
        symbol: 'AAPL',
        from: '2026-01-01',
        to: '2026-01-31',
      });
    expect(res.status).toBe(400);
  });
});

describe('yahoo provider parsing', () => {
  it('parses search results and skips non-Yahoo entries', () => {
    expect(
      parseSearchResponse({
        quotes: [
          {
            symbol: 'VTI',
            longname: 'Vanguard Total Stock Market Index Fund ETF',
            exchDisp: 'NYSEArca',
            quoteType: 'ETF',
          },
          { symbol: 'X', isYahooFinance: false },
        ],
      }),
    ).toEqual([
      {
        symbol: 'VTI',
        name: 'Vanguard Total Stock Market Index Fund ETF',
        exchange: 'NYSEArca',
        quote_type: 'ETF',
        currency: null,
      },
    ]);
  });

  it('turns chart timestamps into exchange-local dates', () => {
    // 2026-01-05 14:30 UTC (09:30 in New York) and a null close
    const history = parseChartResponse('AAPL', {
      chart: {
        result: [
          {
            meta: { currency: 'USD', symbol: 'AAPL', gmtoffset: -18000 },
            timestamp: [1767623400, 1767709800],
            indicators: { quote: [{ close: [190.5, null] }] },
          },
        ],
      },
    });
    expect(history).toEqual({
      symbol: 'AAPL',
      currency: 'USD',
      prices: [{ date: '2026-01-05', close: 190.5 }],
    });
  });

  it('drops float32 noise from closes', () => {
    const history = parseChartResponse('AAPL', {
      chart: {
        result: [
          {
            meta: { gmtoffset: 0 },
            timestamp: [1767614400, 1767700800],
            indicators: {
              quote: [{ close: [345.8699951171875, 0.0001234567039] }],
            },
          },
        ],
      },
    });
    expect(history.prices.map(price => price.close)).toEqual([
      345.87, 0.0001234567,
    ]);
  });

  it('undoes split adjustment for days before a split', () => {
    // A 4:1 split on 2026-01-06; Yahoo reports the 01-05 close as 50
    const history = parseChartResponse('X', {
      chart: {
        result: [
          {
            meta: { gmtoffset: 0 },
            timestamp: [1767614400, 1767700800],
            events: {
              splits: {
                '1767700800': {
                  date: 1767700800,
                  numerator: 4,
                  denominator: 1,
                },
              },
            },
            indicators: { quote: [{ close: [50, 51] }] },
          },
        ],
      },
    });
    expect(history.prices).toEqual([
      { date: '2026-01-05', close: 200 },
      { date: '2026-01-06', close: 51 },
    ]);
  });

  it('reports chart errors', () => {
    expect(() =>
      parseChartResponse('NOPE', {
        chart: {
          result: null,
          error: { code: 'Not Found', description: 'No data found' },
        },
      }),
    ).toThrow('No data found');
  });
});

describe('custom price sources', () => {
  const definition = {
    version: 1,
    kind: 'per-symbol',
    currency: 'USD',
    layouts: [
      {
        url: 'https://prices.example.com/{symbol}.csv',
        format: 'csv',
        fields: { date: 'Date', close: 'Close' },
      },
    ],
  };

  function customApp(text: string, secret: string | null = null) {
    const fetchFile = vi.fn(async () => ({ status: 'ok' as const, text }));
    const app = createPricesApp({
      sources: [],
      declarative: { fetchFile, cache: createMemoryDayCache() },
      resolveSecret: () => secret,
    });
    return { app, fetchFile };
  }

  it('tests a source and shows what it read', async () => {
    const { app } = customApp('Date,Close\n2026-01-05,10\n2026-01-06,11\n');
    const res = await request(app)
      .post('/custom/test')
      .set('x-actual-token', 'valid-token')
      .send({
        sourceId: 'abc',
        definition,
        symbol: 'VTI',
        from: '2026-01-01',
        to: '2026-01-31',
      });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      ok: true,
      result: {
        count: 2,
        first: [
          { date: '2026-01-05', close: 10 },
          { date: '2026-01-06', close: 11 },
        ],
        last: [
          { date: '2026-01-05', close: 10 },
          { date: '2026-01-06', close: 11 },
        ],
      },
    });
  });

  it('names the step that failed', async () => {
    const { app } = customApp('not,csv\n');
    const res = await request(app)
      .post('/custom/test')
      .set('x-actual-token', 'valid-token')
      .send({
        sourceId: 'abc',
        definition: { ...definition, kind: 'weekly' },
        symbol: 'VTI',
        from: '2026-01-01',
        to: '2026-01-31',
      });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      ok: false,
      error: expect.objectContaining({ stage: 'definition' }),
    });
  });

  it('serves history and rejects bad definitions', async () => {
    const { app, fetchFile } = customApp('Date,Close\n2026-01-05,10\n');
    const ok = await request(app)
      .post('/custom/history')
      .set('x-actual-token', 'valid-token')
      .send({
        sourceId: 'abc',
        definition,
        symbol: 'VTI',
        from: '2026-01-01',
        to: '2026-01-31',
      });
    expect(ok.status).toBe(200);
    expect(ok.body.data.prices).toEqual([{ date: '2026-01-05', close: 10 }]);
    expect(fetchFile).toHaveBeenCalledWith(
      'https://prices.example.com/VTI.csv',
      {},
      'none',
    );

    const bad = await request(app)
      .post('/custom/history')
      .set('x-actual-token', 'valid-token')
      .send({
        sourceId: 'abc',
        definition: { ...definition, layouts: [] },
        symbol: 'VTI',
        from: '2026-01-01',
        to: '2026-01-31',
      });
    expect(bad.status).toBe(400);
    expect(bad.body.reason).toBe('invalid-source');
  });
});
