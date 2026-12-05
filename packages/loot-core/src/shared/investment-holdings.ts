// Valuation of investment positions: account holdings and the monthly
// revaluations that keep an investment account's balance at market value.
import type { AccountHoldings, HoldingSummary } from '#types/models';

import type { PriceIndex } from './investment-prices';
import {
  computePositions,
  isInvestmentAction,
  isRevaluation,
  sortInvestmentTransactions,
  UNIT_EPSILON,
} from './investments';
import type {
  InvestmentTransaction,
  Position,
  SecurityInfo,
} from './investments';
import * as monthUtils from './months';

function positionValue(
  securityId: string,
  position: Position,
  prices: PriceIndex,
  date: string,
): number {
  const price = prices.latest(securityId, date);
  // Without any price yet, value the position at what it cost
  return price
    ? Math.round(position.units * price.close * 100)
    : Math.round(position.costBasis);
}

/** Market value, in cents, of all securities held at `date`. */
export function holdingsValueAt(
  transactions: readonly InvestmentTransaction[],
  prices: PriceIndex,
  date: string,
): number {
  let total = 0;
  for (const [securityId, position] of computePositions(transactions, date)) {
    total += positionValue(securityId, position, prices, date);
  }
  return total;
}

export type RevaluationEntry = {
  // YYYY-MM
  month: string;
  // YYYY-MM-DD
  date: string;
  amount: number;
};

/**
 * One revaluation per month from the first security transaction through
 * `today`. Each books the change in holdings market value since the
 * previous month, so that cash + revaluations equals cash + market value.
 */
export function computeRevaluations(
  transactions: readonly InvestmentTransaction[],
  prices: PriceIndex,
  today: string,
): RevaluationEntry[] {
  const sorted = sortInvestmentTransactions(
    transactions.filter(t => !isRevaluation(t)),
  );
  const first = sorted.find(
    t => t.security_id && isInvestmentAction(t.investment_action),
  );
  if (!first || first.date > today) {
    return [];
  }

  const entries: RevaluationEntry[] = [];
  let booked = 0;
  for (const month of monthUtils.rangeInclusive(
    monthUtils.monthFromDate(first.date),
    monthUtils.monthFromDate(today),
  )) {
    const monthEnd = monthUtils.lastDayOfMonth(month);
    const date = monthEnd < today ? monthEnd : today;
    const value = holdingsValueAt(sorted, prices, date);
    entries.push({ month, date, amount: value - booked });
    booked = value;
  }
  return entries;
}

/** Holdings summary for one account, valued at `asOf`. */
export function computeAccountHoldings(
  accountId: string,
  transactions: readonly InvestmentTransaction[],
  prices: PriceIndex,
  securities: ReadonlyMap<string, SecurityInfo>,
  asOf: string,
): AccountHoldings {
  const sorted = sortInvestmentTransactions(
    transactions.filter(t => !isRevaluation(t) && t.date <= asOf),
  );
  const cash = sorted.reduce((sum, t) => sum + t.amount, 0);

  const holdings: HoldingSummary[] = [];
  for (const [securityId, position] of computePositions(sorted, asOf)) {
    const latest = prices.latest(securityId, asOf);
    const previous = prices.previous(securityId, asOf);
    const marketValue = positionValue(securityId, position, prices, asOf);
    const costBasis = Math.round(position.costBasis);
    const security = securities.get(securityId);
    holdings.push({
      security_id: securityId,
      symbol: security?.symbol ?? '?',
      name: security?.name ?? null,
      units: position.units,
      costBasis,
      averageCost:
        position.units > UNIT_EPSILON
          ? Math.round(position.costBasis / position.units)
          : 0,
      realizedGain: Math.round(position.realizedGain),
      dividends: position.dividends,
      latestPrice: latest?.close ?? null,
      latestPriceDate: latest?.date ?? null,
      previousPrice: previous?.close ?? null,
      marketValue,
      unrealizedGain: marketValue - costBasis,
      dayChange:
        latest && previous
          ? Math.round(position.units * (latest.close - previous.close) * 100)
          : 0,
    });
  }
  holdings.sort((a, b) => b.marketValue - a.marketValue);

  const sum = (pick: (h: HoldingSummary) => number) =>
    holdings.reduce((total, h) => total + pick(h), 0);
  return {
    accountId,
    cash,
    marketValue: sum(h => h.marketValue),
    costBasis: sum(h => h.costBasis),
    unrealizedGain: sum(h => h.unrealizedGain),
    realizedGain: sum(h => h.realizedGain),
    dividends: sum(h => h.dividends),
    dayChange: sum(h => h.dayChange),
    holdings,
  };
}
