// Pure investment math shared by the server (revaluations) and the client
// (holdings view, reports). Amounts are integer cents; units and prices are
// floating point numbers.
import type { InvestmentAction } from '#types/models';

export const INVESTMENT_ACTIONS: readonly InvestmentAction[] = [
  'buy',
  'sell',
  'dividend',
  'interest',
  'fee',
  'split',
  'shares_in',
  'shares_out',
];

// Below this many units a position counts as closed (float noise)
export const UNIT_EPSILON = 1e-9;

export type InvestmentTransaction = {
  id: string;
  // YYYY-MM-DD
  date: string;
  amount: number;
  security_id?: string | null;
  investment_action?: InvestmentAction | string | null;
  units?: number | null;
  unit_price?: number | null;
  fee?: number | null;
  sort_order?: number | null;
};

export type SecurityInfo = {
  id: string;
  symbol: string;
  name: string | null;
};

export type Position = {
  units: number;
  costBasis: number;
  realizedGain: number;
  dividends: number;
};

export function isInvestmentAction(
  value: unknown,
): value is Exclude<InvestmentAction, 'revaluation'> {
  return (
    typeof value === 'string' &&
    (INVESTMENT_ACTIONS as readonly string[]).includes(value)
  );
}

export function isRevaluation(transaction: {
  investment_action?: string | null;
}): boolean {
  return transaction.investment_action === 'revaluation';
}

const REVALUATION_ID_PREFIX = 'reval-';

export function revaluationId(accountId: string, month: string): string {
  return `${REVALUATION_ID_PREFIX}${accountId}-${month.replace('-', '')}`;
}

/** Whether an id belongs to a generated revaluation transaction. */
export function isRevaluationId(id: string | null | undefined): boolean {
  return !!id && id.startsWith(REVALUATION_ID_PREFIX);
}

/**
 * The cash effect, in cents, of trading `units` at `unitPrice` with `fee`.
 * Buys spend cash (negative), sells raise it (positive). Other actions have
 * no derived amount and return null.
 */
export function tradeAmount(
  action: string | null | undefined,
  units: number | null | undefined,
  unitPrice: number | null | undefined,
  fee: number | null | undefined,
): number | null {
  if (units == null || unitPrice == null) {
    return null;
  }
  // toPrecision drops float noise such as 1.005 * 100 = 100.49999999999999,
  // so a half cent rounds up as it would on paper
  const gross = Math.round(
    Number((Math.abs(units) * unitPrice * 100).toPrecision(12)),
  );
  const feeCents = Math.abs(fee ?? 0);
  switch (action) {
    case 'buy':
      return -(gross + feeCents);
    case 'sell':
      return gross - feeCents;
    default:
      return null;
  }
}

/**
 * The amount an existing transaction should carry once its action changes
 * to one that is not a trade: unit-only actions move no cash, income is
 * positive and fees negative. Trades are left to `tradeAmount`.
 */
export function amountForAction(
  action: string | null | undefined,
  amount: number,
): number {
  switch (action) {
    case 'split':
    case 'shares_in':
    case 'shares_out':
      return 0;
    case 'dividend':
    case 'interest':
      return Math.abs(amount);
    case 'fee':
      return -Math.abs(amount);
    default:
      return amount;
  }
}

export function sortInvestmentTransactions<T extends InvestmentTransaction>(
  transactions: readonly T[],
): T[] {
  return [...transactions].sort((a, b) => {
    if (a.date !== b.date) {
      return a.date < b.date ? -1 : 1;
    }
    return (a.sort_order ?? 0) - (b.sort_order ?? 0);
  });
}

function emptyPosition(): Position {
  return { units: 0, costBasis: 0, realizedGain: 0, dividends: 0 };
}

/**
 * Take units out of a position at average cost and return the cost removed.
 * Selling more than is held closes the position instead of going short:
 * short positions aren't supported, and negative units would value the
 * account below its cash.
 */
function removeUnits(position: Position, units: number): number {
  const held = Math.max(position.units, 0);
  const removed = Math.min(Math.abs(units), held);
  const removedCost =
    held > UNIT_EPSILON ? (position.costBasis * removed) / held : 0;
  position.units = held - removed;
  position.costBasis -= removedCost;
  if (position.units < UNIT_EPSILON) {
    position.units = 0;
    position.costBasis = 0;
  }
  return removedCost;
}

function applyTransaction(position: Position, t: InvestmentTransaction) {
  const units = Math.abs(t.units ?? 0);
  const gross = Math.round(units * (t.unit_price ?? 0) * 100);
  const fee = Math.abs(t.fee ?? 0);

  switch (t.investment_action) {
    case 'buy':
      position.units += units;
      position.costBasis += t.amount !== 0 ? -t.amount : gross + fee;
      break;
    case 'shares_in':
      position.units += units;
      position.costBasis += gross;
      break;
    case 'sell': {
      const proceeds = t.amount !== 0 ? t.amount : gross - fee;
      position.realizedGain += proceeds - removeUnits(position, units);
      break;
    }
    case 'shares_out':
      removeUnits(position, units);
      break;
    case 'split':
      // Units hold the extra shares received (negative for a reverse split)
      position.units = Math.max(position.units + (t.units ?? 0), 0);
      break;
    case 'dividend':
    case 'interest':
      position.dividends += t.amount;
      break;
    default:
  }
}

/**
 * Positions per security after applying all transactions dated on or
 * before `asOf`. Transactions must be sorted (see
 * `sortInvestmentTransactions`).
 */
export function computePositions(
  transactions: readonly InvestmentTransaction[],
  asOf?: string,
): Map<string, Position> {
  const positions = new Map<string, Position>();
  for (const t of transactions) {
    if (asOf && t.date > asOf) {
      break;
    }
    if (!t.security_id || !isInvestmentAction(t.investment_action)) {
      continue;
    }
    const position = positions.get(t.security_id) ?? emptyPosition();
    applyTransaction(position, t);
    positions.set(t.security_id, position);
  }
  return positions;
}
