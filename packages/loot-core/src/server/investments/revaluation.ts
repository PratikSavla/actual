// Keeps each investment account's balance at cash + market value by
// maintaining one "revaluation" transaction per month.
import * as connection from '#platform/server/connection';
import { logger } from '#platform/server/log';
import * as db from '#server/db';
import { runMutator } from '#server/mutators';
import { addSyncListener, batchMessages } from '#server/sync';
import { computeRevaluations } from '#shared/investment-holdings';
import { createPriceIndex } from '#shared/investment-prices';
import { isRevaluation, revaluationId } from '#shared/investments';
import * as monthUtils from '#shared/months';

import {
  getAccountInvestmentTransactions,
  getInvestmentAccountIds,
  getPrices,
} from './store';

/**
 * Bring the revaluation rows of one account in line with its holdings and
 * prices. Only rows whose amount or date changed are written, so running it
 * again is a no-op and two devices converge on the same rows.
 */
export async function recomputeRevaluations(
  accountId: string,
  today: string = monthUtils.currentDay(),
): Promise<number> {
  const transactions = await getAccountInvestmentTransactions(accountId);
  const securityIds = [
    ...new Set(
      transactions.flatMap(t => (t.security_id ? [t.security_id] : [])),
    ),
  ];
  const prices = createPriceIndex(
    securityIds.length > 0 ? await getPrices(securityIds) : [],
  );
  const entries = computeRevaluations(transactions, prices, today);

  const existing = new Map(
    transactions.filter(isRevaluation).map(t => [t.id, t]),
  );
  // Rows that were deleted earlier keep their id; writing them again
  // revives them
  const deadIds = new Set(
    (
      await db.all<{ id: string }>(
        `SELECT id FROM transactions
         WHERE acct = ? AND tombstone = 1 AND investment_action = 'revaluation'`,
        [accountId],
      )
    ).map(row => row.id),
  );

  let changes = 0;
  await batchMessages(async () => {
    for (const entry of entries) {
      const id = revaluationId(accountId, entry.month);
      const current = existing.get(id);
      existing.delete(id);

      if (current) {
        if (current.amount !== entry.amount || current.date !== entry.date) {
          await db.updateTransaction({
            id,
            amount: entry.amount,
            date: entry.date,
          });
          changes += 1;
        }
      } else if (entry.amount !== 0) {
        if (deadIds.has(id)) {
          await db.updateTransaction({
            id,
            amount: entry.amount,
            date: entry.date,
            tombstone: false,
          });
        } else {
          await db.insertTransaction({
            id,
            account: accountId,
            amount: entry.amount,
            date: entry.date,
            investment_action: 'revaluation',
            cleared: true,
          });
        }
        changes += 1;
      }
    }

    // Months no longer covered (e.g. every trade was deleted)
    for (const stale of existing.values()) {
      await db.deleteTransaction({ id: stale.id });
      changes += 1;
    }
  });

  return changes;
}

/**
 * Revaluations change without the app asking (after a sync or a price
 * download), so tell it to reload the registers that show them.
 */
export function notifyRevaluationChanges(changes: number) {
  if (changes > 0) {
    connection.send('sync-event', {
      type: 'success',
      tables: ['transactions'],
    });
  }
}

export async function recomputeAllRevaluations(): Promise<number> {
  let changes = 0;
  for (const accountId of await getInvestmentAccountIds()) {
    changes += await recomputeRevaluations(accountId);
  }
  return changes;
}

// Accounts waiting for a recompute after a sync, and whether every
// investment account needs one (a price changed)
const pendingAccounts = new Set<string>();
let pendingAll = false;
let scheduled: ReturnType<typeof setTimeout> | null = null;

function scheduleRecompute() {
  if (scheduled) {
    return;
  }
  scheduled = setTimeout(() => {
    scheduled = null;
    const accountIds = [...pendingAccounts];
    const all = pendingAll;
    pendingAccounts.clear();
    pendingAll = false;

    void runMutator(async () => {
      const investmentAccounts = new Set(await getInvestmentAccountIds());
      const targets = all
        ? [...investmentAccounts]
        : accountIds.filter(id => investmentAccounts.has(id));
      let changes = 0;
      for (const accountId of targets) {
        changes += await recomputeRevaluations(accountId);
      }
      return changes;
    })
      .then(notifyRevaluationChanges)
      .catch(error => {
        logger.error('Failed to recompute investment revaluations', error);
      });
  }, 200);
}

type SyncedRow = {
  id?: string;
  acct?: string;
  investment_action?: string | null;
};

function onApplySync(
  _oldValues: Map<string, unknown>,
  newValues: Map<string, unknown>,
) {
  newValues.forEach((value, table) => {
    if (table === 'security_prices' || table === 'accounts') {
      pendingAll = true;
      scheduleRecompute();
    } else if (table === 'transactions' && value instanceof Map) {
      value.forEach((row: SyncedRow) => {
        if (row?.acct && row.investment_action !== 'revaluation') {
          pendingAccounts.add(row.acct);
          scheduleRecompute();
        }
      });
    }
  });
}

/** Service: recompute revaluations whenever their inputs change. */
export function revaluationService() {
  return addSyncListener(onApplySync);
}
