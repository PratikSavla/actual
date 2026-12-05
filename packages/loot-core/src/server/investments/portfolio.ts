// Read models for the holdings view and the portfolio reports.
import {
  computeAccountHoldings,
  holdingsValueAt,
} from '#shared/investment-holdings';
import { createPriceIndex } from '#shared/investment-prices';
import type { PriceIndex } from '#shared/investment-prices';
import {
  computePositions,
  isRevaluation,
  sortInvestmentTransactions,
} from '#shared/investments';
import type { InvestmentTransaction, SecurityInfo } from '#shared/investments';
import * as monthUtils from '#shared/months';
import type { AccountHoldings } from '#types/models';

import {
  getAccountInvestmentTransactions,
  getInvestmentAccountIds,
  getPrices,
  getSecurities,
} from './store';

type LoadedAccount = {
  accountId: string;
  transactions: InvestmentTransaction[];
};

async function loadAccounts(accountIds?: readonly string[]): Promise<{
  accounts: LoadedAccount[];
  prices: PriceIndex;
  securities: Map<string, SecurityInfo>;
}> {
  const investmentIds = await getInvestmentAccountIds();
  const ids = accountIds
    ? investmentIds.filter(id => accountIds.includes(id))
    : investmentIds;
  const [accounts, prices, securities] = await Promise.all([
    Promise.all(
      ids.map(async accountId => ({
        accountId,
        transactions: sortInvestmentTransactions(
          (await getAccountInvestmentTransactions(accountId)).filter(
            t => !isRevaluation(t),
          ),
        ),
      })),
    ),
    getPrices(),
    getSecurities(),
  ]);
  return {
    accounts,
    prices: createPriceIndex(prices),
    securities: new Map(securities.map(s => [s.id, s])),
  };
}

export async function getHoldings({
  accountId,
  asOf = monthUtils.currentDay(),
}: {
  accountId?: string;
  asOf?: string;
} = {}): Promise<AccountHoldings[]> {
  const { accounts, prices, securities } = await loadAccounts(
    accountId ? [accountId] : undefined,
  );
  return accounts.map(account =>
    computeAccountHoldings(
      account.accountId,
      account.transactions,
      prices,
      securities,
      asOf,
    ),
  );
}

export type PortfolioInterval = 'Daily' | 'Weekly' | 'Monthly';

export type PortfolioHistoryPoint = {
  date: string;
  cash: number;
  marketValue: number;
  total: number;
  netInvested: number;
  gain: number;
  // Market value per security symbol
  bySecurity: Record<string, number>;
};

export type PortfolioHistory = {
  points: PortfolioHistoryPoint[];
  symbols: string[];
};

function historyDates(
  start: string,
  end: string,
  interval: PortfolioInterval,
): string[] {
  if (interval === 'Monthly') {
    return monthUtils
      .rangeInclusive(
        monthUtils.monthFromDate(start),
        monthUtils.monthFromDate(end),
      )
      .map(month => {
        const monthEnd = monthUtils.lastDayOfMonth(month);
        return monthEnd < end ? monthEnd : end;
      });
  }
  const step = interval === 'Weekly' ? 7 : 1;
  const dates: string[] = [];
  for (let day = start; day < end; day = monthUtils.addDays(day, step)) {
    dates.push(day);
  }
  dates.push(end);
  return dates;
}

function cashFlowsUntil(
  transactions: readonly InvestmentTransaction[],
  date: string,
) {
  let cash = 0;
  let netInvested = 0;
  for (const t of transactions) {
    if (t.date > date) {
      break;
    }
    cash += t.amount;
    // Money moved in or out of the account, as opposed to trades, income
    // and fees inside it
    if (!t.investment_action) {
      netInvested += t.amount;
    }
  }
  return { cash, netInvested };
}

/** Portfolio value over time, for the portfolio value report. */
export async function getPortfolioHistory({
  start,
  end = monthUtils.currentDay(),
  accountIds,
  interval = 'Monthly',
}: {
  start: string;
  end?: string;
  accountIds?: string[];
  interval?: PortfolioInterval;
}): Promise<PortfolioHistory> {
  const { accounts, prices, securities } = await loadAccounts(accountIds);
  const symbols = new Set<string>();

  const points = historyDates(start, end, interval).map(date => {
    const point: PortfolioHistoryPoint = {
      date,
      cash: 0,
      marketValue: 0,
      total: 0,
      netInvested: 0,
      gain: 0,
      bySecurity: {},
    };
    for (const { transactions } of accounts) {
      const flows = cashFlowsUntil(transactions, date);
      point.cash += flows.cash;
      point.netInvested += flows.netInvested;
      for (const [securityId, position] of computePositions(
        transactions,
        date,
      )) {
        const value = holdingsValueAt(
          transactions.filter(t => t.security_id === securityId),
          prices,
          date,
        );
        if (position.units === 0 && value === 0) {
          continue;
        }
        const symbol = securities.get(securityId)?.symbol ?? securityId;
        symbols.add(symbol);
        point.bySecurity[symbol] = (point.bySecurity[symbol] ?? 0) + value;
        point.marketValue += value;
      }
    }
    point.total = point.cash + point.marketValue;
    point.gain = point.total - point.netInvested;
    return point;
  });

  // Drop the empty stretch before the first money or holdings, so a range
  // reaching back past the portfolio's start begins where it does
  const first = points.findIndex(
    point =>
      point.cash !== 0 || point.marketValue !== 0 || point.netInvested !== 0,
  );
  return {
    points: first === -1 ? [] : points.slice(first),
    symbols: [...symbols].sort(),
  };
}
