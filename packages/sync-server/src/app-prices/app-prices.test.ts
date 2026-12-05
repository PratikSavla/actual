import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { createPricesApp } from './app-prices';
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

describe('prices app', () => {
  it('requires a session', async () => {
    const app = createPricesApp(fakeProvider());
    const res = await request(app).post('/search').send({ query: 'apple' });
    expect(res.status).toBe(401);
  });

  it('searches and caches results', async () => {
    const provider = fakeProvider();
    const app = createPricesApp(provider);
    for (let i = 0; i < 2; i++) {
      const res = await request(app)
        .post('/search')
        .set('x-actual-token', 'valid-token')
        .send({ query: 'Apple' })
        .expect(200);
      expect(res.body).toEqual({
        status: 'ok',
        data: [expect.objectContaining({ symbol: 'AAPL' })],
      });
    }
    expect(provider.search).toHaveBeenCalledTimes(1);
  });

  it('rejects an empty query', async () => {
    const app = createPricesApp(fakeProvider());
    const res = await request(app)
      .post('/search')
      .set('x-actual-token', 'valid-token')
      .send({ query: '  ' });
    expect(res.status).toBe(400);
  });

  it('returns price history', async () => {
    const provider = fakeProvider();
    const app = createPricesApp(provider);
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
    const app = createPricesApp(fakeProvider());
    const res = await request(app)
      .post('/history')
      .set('x-actual-token', 'valid-token')
      .send(body);
    expect(res.status).toBe(400);
  });

  it('maps an unknown symbol to 404', async () => {
    const app = createPricesApp(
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
