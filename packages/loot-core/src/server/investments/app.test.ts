import { app as accountsApp } from '#server/accounts/app';
import * as db from '#server/db';
import { loadMappings } from '#server/db/mappings';
import { app } from '#server/investments/app';
import { recomputeRevaluations } from '#server/investments/revaluation';
import { runMutator } from '#server/mutators';
import { app as transactionsApp } from '#server/transactions/app';

beforeEach(async () => {
  await global.emptyDatabase()();
  await loadMappings();
});

async function balanceOf(accountId: string) {
  const row = await db.first<{ balance: number }>(
    'SELECT SUM(amount) AS balance FROM v_transactions_internal_alive WHERE account = ? AND is_parent = 0',
    [accountId],
  );
  return row?.balance ?? 0;
}

async function revaluationRows(accountId: string) {
  return db.all<{ id: string; amount: number; date: number }>(
    `SELECT id, amount, date FROM transactions
     WHERE acct = ? AND tombstone = 0 AND investment_action = 'revaluation'
     ORDER BY date`,
    [accountId],
  );
}

async function setUpAccount() {
  const accountId = await accountsApp.handlers['account-create']({
    name: 'Brokerage',
    accountKind: 'investment',
  });
  const securityId = await app.handlers['security-create']({
    symbol: 'acme',
    name: 'Acme Corp',
  });
  await runMutator(async () => {
    await db.insertTransaction({
      account: accountId,
      amount: 500000,
      date: '2026-01-02',
    });
    await db.insertTransaction({
      account: accountId,
      amount: -100000,
      date: '2026-01-05',
      security_id: securityId,
      investment_action: 'buy',
      units: 10,
      unit_price: 100,
    });
  });
  for (const [date, close] of [
    ['2026-01-30', 110],
    ['2026-02-27', 120],
  ] as const) {
    await app.handlers['security-price-set']({ securityId, date, close });
  }
  return { accountId, securityId };
}

describe('investments app', () => {
  it('creates investment accounts off-budget', async () => {
    const accountId = await accountsApp.handlers['account-create']({
      name: 'Brokerage',
      accountKind: 'investment',
    });
    const accounts = await accountsApp.handlers['accounts-get']();
    expect(accounts.find(a => a.id === accountId)).toMatchObject({
      account_kind: 'investment',
      offbudget: 1,
    });
  });

  it('reuses a security with the same symbol', async () => {
    const first = await app.handlers['security-create']({ symbol: 'VTI' });
    const second = await app.handlers['security-create']({ symbol: 'vti ' });
    expect(second).toBe(first);
    expect(await app.handlers['securities-get']()).toHaveLength(1);
  });

  it('keeps the balance at cash plus market value', async () => {
    const { accountId } = await setUpAccount();
    await runMutator(() => recomputeRevaluations(accountId, '2026-02-28'));

    const rows = await revaluationRows(accountId);
    expect(rows.map(r => r.amount)).toEqual([110000, 10000]);
    // $4,000 cash + 10 units at $120
    expect(await balanceOf(accountId)).toBe(400000 + 120000);
  });

  it('ignores app edits and deletes of revaluations', async () => {
    const { accountId } = await setUpAccount();
    await runMutator(() => recomputeRevaluations(accountId, '2026-02-28'));
    const [first] = await revaluationRows(accountId);

    await transactionsApp.handlers['transaction-update']({
      ...(await db.getTransaction(first.id)),
      amount: 0,
    });
    await transactionsApp.handlers['transaction-delete']({ id: first.id });

    expect((await revaluationRows(accountId))[0]).toEqual(first);
  });

  it('writes nothing when recomputed again', async () => {
    const { accountId } = await setUpAccount();
    await runMutator(() => recomputeRevaluations(accountId, '2026-02-28'));
    const changes = await runMutator(() =>
      recomputeRevaluations(accountId, '2026-02-28'),
    );
    expect(changes).toBe(0);
  });

  it('updates revaluations when a price changes', async () => {
    const { accountId, securityId } = await setUpAccount();
    await runMutator(() => recomputeRevaluations(accountId, '2026-02-28'));
    await app.handlers['security-price-set']({
      securityId,
      date: '2026-02-27',
      close: 90,
    });
    await runMutator(() => recomputeRevaluations(accountId, '2026-02-28'));
    expect(await balanceOf(accountId)).toBe(400000 + 90000);
  });

  it('reports holdings with gains', async () => {
    const { accountId } = await setUpAccount();
    const [holdings] = await app.handlers['investments-get-holdings']({
      accountId,
      asOf: '2026-02-28',
    });
    expect(holdings).toMatchObject({
      cash: 400000,
      marketValue: 120000,
      costBasis: 100000,
      unrealizedGain: 20000,
    });
    expect(holdings.holdings[0]).toMatchObject({ symbol: 'ACME', units: 10 });
  });

  it('builds the portfolio history', async () => {
    const { accountId } = await setUpAccount();
    const history = await app.handlers['investments-get-portfolio-history']({
      start: '2026-01-01',
      end: '2026-02-28',
      accountIds: [accountId],
    });
    expect(history.symbols).toEqual(['ACME']);
    expect(history.points.map(p => p.total)).toEqual([
      400000 + 110000,
      400000 + 120000,
    ]);
    expect(history.points[1]).toMatchObject({
      netInvested: 500000,
      gain: 20000,
    });
  });

  it('starts the history at the first money in the account', async () => {
    const { accountId } = await setUpAccount();
    const history = await app.handlers['investments-get-portfolio-history']({
      start: '2025-10-01',
      end: '2026-02-28',
      accountIds: [accountId],
    });
    expect(history.points.map(p => p.date)).toEqual([
      '2026-01-31',
      '2026-02-28',
    ]);
  });

  it('searches local securities without a server', async () => {
    await app.handlers['security-create']({ symbol: 'VTI', name: 'Vanguard' });
    const { results, remoteError } = await app.handlers['securities-search']({
      query: 'vang',
    });
    expect(results.map(r => r.symbol)).toEqual(['VTI']);
    expect(remoteError).toBe('no-server');
  });
});
