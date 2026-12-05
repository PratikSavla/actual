import { app as accountsApp } from '#server/accounts/app';
import * as db from '#server/db';
import { loadMappings } from '#server/db/mappings';
import { app } from '#server/investments/app';
import * as priceClient from '#server/investments/price-client';
import { runMutator } from '#server/mutators';
import * as monthUtils from '#shared/months';
import type { PriceSourceDefinition } from '#types/models';

vi.mock('#server/investments/price-client', async importOriginal => ({
  ...(await importOriginal<typeof priceClient>()),
  isPriceServerAvailable: vi.fn(async () => true),
  fetchRemoteHistory: vi.fn(async (_provider: string, symbol: string) => ({
    symbol,
    currency: null,
    prices: [
      { date: monthUtils.subDays(monthUtils.currentDay(), 9), close: 100 },
    ],
  })),
}));

const definition: PriceSourceDefinition = {
  version: 1,
  kind: 'per-symbol',
  currency: 'USD',
  layouts: [
    {
      url: 'https://prices.example.com/{symbol}.csv',
      compression: 'none',
      format: 'csv',
      fields: { date: 'Date', close: 'Close' },
    },
  ],
};

beforeEach(async () => {
  await global.emptyDatabase()();
  await loadMappings();
  vi.mocked(priceClient.fetchRemoteHistory).mockClear();
});

async function buyEach(securityIds: string[]) {
  const accountId = await accountsApp.handlers['account-create']({
    name: 'Brokerage',
    accountKind: 'investment',
  });
  await runMutator(async () => {
    for (const securityId of securityIds) {
      await db.insertTransaction({
        account: accountId,
        amount: -10000,
        // Tests run on a fixed today; trades must come before it
        date: monthUtils.subDays(monthUtils.currentDay(), 10),
        security_id: securityId,
        investment_action: 'buy',
        units: 1,
        unit_price: 100,
      });
    }
  });
}

describe('price sources', () => {
  it('saves, lists and deletes a source', async () => {
    const id = await app.handlers['price-source-save']({
      name: 'My CSV',
      definition,
      enabled: true,
    });
    expect(await app.handlers['price-sources-get']()).toEqual([
      { id, name: 'My CSV', definition, enabled: true },
    ]);
    await app.handlers['price-source-delete']({ id });
    expect(await app.handlers['price-sources-get']()).toEqual([]);
  });

  it("won't delete a source that securities use", async () => {
    const id = await app.handlers['price-source-save']({
      name: 'My CSV',
      definition,
      enabled: true,
    });
    await app.handlers['security-create']({
      symbol: 'vti',
      provider: `custom:${id}`,
    });
    await expect(app.handlers['price-source-delete']({ id })).rejects.toThrow(
      'used by 1 securities',
    );
  });

  it('fetches each security from its own source', async () => {
    const on = await app.handlers['price-source-save']({
      name: 'On',
      definition,
      enabled: true,
    });
    const off = await app.handlers['price-source-save']({
      name: 'Off',
      definition,
      enabled: false,
    });
    const ids = await Promise.all(
      (
        [
          ['AAPL', 'yahoo'],
          ['SGBJUN31I-GB', 'nse'],
          ['VTI', `custom:${on}`],
          ['OLD', `custom:${off}`],
          ['HOME', 'manual'],
        ] as const
      ).map(([symbol, provider]) =>
        app.handlers['security-create']({ symbol, provider }),
      ),
    );
    await buyEach(ids);

    await app.handlers['investments-update-prices']({ force: true });

    const calls = vi
      .mocked(priceClient.fetchRemoteHistory)
      .mock.calls.map(([provider, symbol, , , source]) => [
        provider,
        symbol,
        source?.id ?? null,
      ]);
    expect(calls).toEqual(
      expect.arrayContaining([
        ['yahoo', 'AAPL', null],
        ['nse', 'SGBJUN31I-GB', null],
        [`custom:${on}`, 'VTI', on],
      ]),
    );
    expect(calls).toHaveLength(3);
    const sources = await db.all<{ source: string }>(
      'SELECT DISTINCT source FROM security_prices ORDER BY source',
    );
    expect(sources.map(row => row.source)).toEqual([
      `custom:${on}`,
      'nse',
      'yahoo',
    ]);
  });
});

describe('price client', () => {
  it('splits long ranges into pieces of at most a year', () => {
    expect(priceClient.chunkRange('2024-01-01', '2025-03-01', 365)).toEqual([
      { from: '2024-01-01', to: '2024-12-30' },
      { from: '2024-12-31', to: '2025-03-01' },
    ]);
    expect(priceClient.chunkRange('2026-01-01', '2026-01-01', 365)).toEqual([
      { from: '2026-01-01', to: '2026-01-01' },
    ]);
  });
});
