import { describe, expect, it } from 'vitest';

import {
  computeAccountHoldings,
  computeRevaluations,
  holdingsValueAt,
} from './investment-holdings';
import { createPriceIndex } from './investment-prices';
import type { PricePoint } from './investment-prices';
import {
  amountForAction,
  computePositions,
  isRevaluationId,
  revaluationId,
  sortInvestmentTransactions,
  tradeAmount,
} from './investments';
import type { InvestmentTransaction } from './investments';

const AAPL = 'aapl';
const BTC = 'btc';

let nextId = 0;
function txn(
  fields: Partial<InvestmentTransaction> & { date: string },
): InvestmentTransaction {
  nextId += 1;
  return { id: `t${nextId}`, amount: 0, ...fields };
}

function buy(date: string, security: string, units: number, price: number) {
  return txn({
    date,
    security_id: security,
    investment_action: 'buy',
    units,
    unit_price: price,
    amount: tradeAmount('buy', units, price, 0) ?? 0,
  });
}

function sell(date: string, security: string, units: number, price: number) {
  return txn({
    date,
    security_id: security,
    investment_action: 'sell',
    units,
    unit_price: price,
    amount: tradeAmount('sell', units, price, 0) ?? 0,
  });
}

const prices: PricePoint[] = [
  { security_id: AAPL, date: '2026-01-05', close: 100 },
  { security_id: AAPL, date: '2026-01-30', close: 110 },
  { security_id: AAPL, date: '2026-02-27', close: 120 },
  { security_id: AAPL, date: '2026-03-02', close: 90 },
  { security_id: BTC, date: '2026-01-05', close: 50000 },
];

describe('tradeAmount', () => {
  it('spends cash on a buy, including the fee', () => {
    expect(tradeAmount('buy', 10, 150.25, 500)).toBe(-(150250 + 500));
  });

  it('raises cash on a sell, net of the fee', () => {
    expect(tradeAmount('sell', 10, 150.25, 500)).toBe(150250 - 500);
  });

  it('treats negative units on a sell as the same quantity', () => {
    expect(tradeAmount('sell', -2, 10, 0)).toBe(2000);
  });

  it('rounds a half cent up despite float noise', () => {
    // 1.005 * 100 is 100.49999999999999 in floating point
    expect(tradeAmount('sell', 1, 1.005, 0)).toBe(101);
  });
});

describe('amountForAction', () => {
  it('moves no cash for unit-only actions', () => {
    expect(amountForAction('split', -100000)).toBe(0);
    expect(amountForAction('shares_in', 5000)).toBe(0);
  });

  it('makes income positive and fees negative', () => {
    expect(amountForAction('dividend', -1500)).toBe(1500);
    expect(amountForAction('fee', 1500)).toBe(-1500);
  });

  it('recognises generated revaluation ids', () => {
    expect(isRevaluationId(revaluationId('acct', '2026-01'))).toBe(true);
    expect(isRevaluationId('a2b1c3')).toBe(false);
  });

  it('has no derived amount for dividends or missing prices', () => {
    expect(tradeAmount('dividend', 1, 1, 0)).toBeNull();
    expect(tradeAmount('buy', 1, null, 0)).toBeNull();
  });
});

describe('computePositions', () => {
  it('uses average cost for sells and books the realized gain', () => {
    const positions = computePositions(
      sortInvestmentTransactions([
        buy('2026-01-05', AAPL, 10, 100),
        buy('2026-01-06', AAPL, 10, 120),
        sell('2026-01-07', AAPL, 5, 130),
      ]),
    );
    const aapl = positions.get(AAPL);
    expect(aapl?.units).toBe(15);
    // Average cost is $110: 15 units remain at $1,650
    expect(aapl?.costBasis).toBe(165000);
    // Sold 5 at $130 that cost $110 each
    expect(aapl?.realizedGain).toBe(10000);
  });

  it('adds split shares without changing the cost basis', () => {
    const positions = computePositions([
      buy('2026-01-05', AAPL, 10, 100),
      txn({
        date: '2026-01-06',
        security_id: AAPL,
        investment_action: 'split',
        units: 30,
      }),
    ]);
    expect(positions.get(AAPL)).toMatchObject({ units: 40, costBasis: 100000 });
  });

  it('closes a position fully, ignoring float noise', () => {
    const positions = computePositions([
      buy('2026-01-05', BTC, 0.1, 50000),
      buy('2026-01-05', BTC, 0.2, 50000),
      sell('2026-01-06', BTC, 0.3, 60000),
    ]);
    expect(positions.get(BTC)).toMatchObject({ units: 0, costBasis: 0 });
  });

  it('closes the position when selling more than is held', () => {
    const positions = computePositions([
      buy('2026-01-05', AAPL, 2, 100),
      sell('2026-01-06', AAPL, 5, 120),
    ]);
    expect(positions.get(AAPL)).toMatchObject({ units: 0, costBasis: 0 });
    // All five units' proceeds against the two units' cost
    expect(positions.get(AAPL)?.realizedGain).toBe(60000 - 20000);
  });

  it('counts dividends against the security', () => {
    const positions = computePositions([
      buy('2026-01-05', AAPL, 1, 100),
      txn({
        date: '2026-01-10',
        security_id: AAPL,
        investment_action: 'dividend',
        amount: 250,
      }),
    ]);
    expect(positions.get(AAPL)?.dividends).toBe(250);
  });

  it('stops at the as-of date', () => {
    const positions = computePositions(
      [buy('2026-01-05', AAPL, 1, 100), buy('2026-02-05', AAPL, 1, 100)],
      '2026-01-31',
    );
    expect(positions.get(AAPL)?.units).toBe(1);
  });
});

describe('createPriceIndex', () => {
  const index = createPriceIndex(prices);

  it('finds the latest close on or before a date', () => {
    expect(index.latest(AAPL, '2026-02-01')?.close).toBe(110);
    expect(index.latest(AAPL, '2026-02-27')?.close).toBe(120);
    expect(index.latest(AAPL, '2026-01-01')).toBeNull();
    expect(index.previous(AAPL, '2026-02-27')?.close).toBe(110);
  });
});

describe('holdingsValueAt', () => {
  it('values a position at cost until a price exists', () => {
    const index = createPriceIndex([]);
    expect(
      holdingsValueAt([buy('2026-01-05', AAPL, 3, 10)], index, '2026-01-31'),
    ).toBe(3000);
  });
});

describe('computeRevaluations', () => {
  const index = createPriceIndex(prices);
  const transactions = [
    txn({ date: '2026-01-02', amount: 500000 }),
    buy('2026-01-05', AAPL, 10, 100),
  ];

  it('books the change in market value each month', () => {
    const entries = computeRevaluations(transactions, index, '2026-03-15');
    expect(entries).toEqual([
      { month: '2026-01', date: '2026-01-31', amount: 110000 },
      { month: '2026-02', date: '2026-02-28', amount: 10000 },
      { month: '2026-03', date: '2026-03-15', amount: -30000 },
    ]);
    // Cash plus all revaluations equals cash plus market value
    const cash = transactions.reduce((sum, t) => sum + t.amount, 0);
    const booked = entries.reduce((sum, e) => sum + e.amount, 0);
    expect(cash + booked).toBe(400000 + 10 * 90 * 100);
  });

  it('ignores existing revaluation rows, so recomputing is stable', () => {
    const first = computeRevaluations(transactions, index, '2026-03-15');
    const withRows = [
      ...transactions,
      ...first.map(e =>
        txn({
          date: e.date,
          amount: e.amount,
          investment_action: 'revaluation',
        }),
      ),
    ];
    expect(computeRevaluations(withRows, index, '2026-03-15')).toEqual(first);
  });

  it('returns nothing for an account without securities', () => {
    expect(
      computeRevaluations(
        [txn({ date: '2026-01-01', amount: 100 })],
        index,
        '2026-03-01',
      ),
    ).toEqual([]);
  });
});

describe('computeAccountHoldings', () => {
  it('summarizes cash, value and gains', () => {
    const securities = new Map([
      [AAPL, { id: AAPL, symbol: 'AAPL', name: 'Apple Inc.' }],
    ]);
    const summary = computeAccountHoldings(
      'acct',
      [
        txn({ date: '2026-01-02', amount: 500000 }),
        buy('2026-01-05', AAPL, 10, 100),
        txn({
          date: '2026-01-31',
          amount: 999,
          investment_action: 'revaluation',
        }),
      ],
      createPriceIndex(prices),
      securities,
      '2026-02-27',
    );
    expect(summary).toMatchObject({
      cash: 400000,
      marketValue: 120000,
      costBasis: 100000,
      unrealizedGain: 20000,
      dayChange: 10000,
    });
    expect(summary.holdings[0]).toMatchObject({
      symbol: 'AAPL',
      units: 10,
      averageCost: 10000,
      latestPrice: 120,
      latestPriceDate: '2026-02-27',
    });
  });
});

describe('revaluationId', () => {
  it('is deterministic per account and month', () => {
    expect(revaluationId('abc', '2026-03')).toBe('reval-abc-202603');
  });
});
