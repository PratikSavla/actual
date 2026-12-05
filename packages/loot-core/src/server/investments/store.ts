// Database access for securities, their daily prices and the investment
// transactions of an account.
import { v4 as uuidv4 } from 'uuid';

import * as db from '#server/db';
import type { DbSecurity, DbSecurityPrice } from '#server/db';
import type { PricePoint } from '#shared/investment-prices';
import type { InvestmentTransaction } from '#shared/investments';
import { normalizeProvider } from '#shared/price-sources';
import type {
  SecurityEntity,
  SecurityPriceEntity,
  SecurityPriceProvider,
} from '#types/models';

import { normalizeQuoteType } from './price-client';

export function securityPriceId(securityId: string, date: string): string {
  return `${securityId}-${date.replace(/-/g, '')}`;
}

function toSecurityEntity(row: DbSecurity): SecurityEntity {
  return {
    id: row.id,
    symbol: row.symbol,
    name: row.name,
    exchange: row.exchange,
    quote_type: normalizeQuoteType(row.quote_type),
    currency: row.currency,
    provider: normalizeProvider(row.provider),
    provider_symbol: row.provider_symbol,
  };
}

export async function getSecurities(): Promise<SecurityEntity[]> {
  const rows = await db.all<DbSecurity>(
    'SELECT * FROM securities WHERE tombstone = 0 ORDER BY symbol COLLATE NOCASE, id',
  );
  return rows.map(toSecurityEntity);
}

export async function getSecurity(
  id: SecurityEntity['id'],
): Promise<SecurityEntity | null> {
  const row = await db.first<DbSecurity>(
    'SELECT * FROM securities WHERE id = ? AND tombstone = 0',
    [id],
  );
  return row ? toSecurityEntity(row) : null;
}

export async function findSecurityBySymbol(
  symbol: string,
  provider: SecurityPriceProvider,
): Promise<SecurityEntity | null> {
  const row = await db.first<DbSecurity>(
    `SELECT * FROM securities
     WHERE tombstone = 0 AND provider = ?
       AND UPPER(COALESCE(provider_symbol, symbol)) = ?`,
    [provider, symbol.toUpperCase()],
  );
  return row ? toSecurityEntity(row) : null;
}

export type NewSecurity = Omit<SecurityEntity, 'id' | 'tombstone'>;

/**
 * Provider-backed securities get an id derived from their symbol, so two
 * devices adding the same ticker offline end up with one security (and one
 * price series) once they sync. Manual securities get a random id.
 */
export function securityId(security: NewSecurity): SecurityEntity['id'] {
  return security.provider === 'manual'
    ? uuidv4()
    : `${security.provider}-${(security.provider_symbol || security.symbol).toUpperCase()}`;
}

export async function insertSecurity(
  security: NewSecurity,
): Promise<SecurityEntity['id']> {
  const id = securityId(security);
  // Writing every field also revives a security deleted earlier
  await db.insert('securities', { id, ...security, tombstone: 0 });
  return id;
}

export async function isSecurityInUse(id: SecurityEntity['id']) {
  const row = await db.first<{ id: string }>(
    'SELECT id FROM transactions WHERE tombstone = 0 AND security_id = ? LIMIT 1',
    [id],
  );
  return row != null;
}

export async function updateSecurity(
  security: Pick<SecurityEntity, 'id'> & Partial<NewSecurity>,
): Promise<void> {
  await db.update('securities', security);
}

export async function deleteSecurity(id: SecurityEntity['id']): Promise<void> {
  await db.delete_('securities', id);
}

export async function getPrices(
  securityIds?: readonly string[],
): Promise<PricePoint[]> {
  const filter = securityIds
    ? `AND security_id IN (${securityIds.map(() => '?').join(', ')})`
    : '';
  const rows = await db.all<DbSecurityPrice>(
    `SELECT security_id, date, close FROM security_prices
     WHERE tombstone = 0 ${filter}`,
    securityIds ? [...securityIds] : [],
  );
  return rows.map(row => ({
    security_id: row.security_id,
    date: db.fromDateRepr(row.date),
    close: row.close,
  }));
}

export async function getPriceEntities(
  securityId: SecurityEntity['id'],
): Promise<SecurityPriceEntity[]> {
  const rows = await db.all<DbSecurityPrice>(
    `SELECT * FROM security_prices
     WHERE tombstone = 0 AND security_id = ? ORDER BY date`,
    [securityId],
  );
  return rows.map(row => ({
    id: row.id,
    security_id: row.security_id,
    date: db.fromDateRepr(row.date),
    close: row.close,
    source: normalizeProvider(row.source),
  }));
}

export async function getStoredPriceRange(
  securityId: SecurityEntity['id'],
): Promise<{ first: string; last: string } | null> {
  const row = await db.first<{ first: number | null; last: number | null }>(
    `SELECT MIN(date) AS first, MAX(date) AS last FROM security_prices
     WHERE tombstone = 0 AND security_id = ?`,
    [securityId],
  );
  return row?.first && row.last
    ? { first: db.fromDateRepr(row.first), last: db.fromDateRepr(row.last) }
    : null;
}

/**
 * Write closes, skipping ones already stored with the same value. Ids are
 * deterministic per security and day, so two devices fetching the same day
 * converge on one row.
 */
export async function upsertPrices(
  prices: readonly PricePoint[],
  source: SecurityPriceProvider,
): Promise<number> {
  if (prices.length === 0) {
    return 0;
  }
  const securityIds = [...new Set(prices.map(p => p.security_id))];
  const existing = new Map(
    (
      await db.all<Pick<DbSecurityPrice, 'id' | 'close' | 'source'>>(
        `SELECT id, close, source FROM security_prices
         WHERE tombstone = 0
           AND security_id IN (${securityIds.map(() => '?').join(', ')})`,
        securityIds,
      )
    ).map(row => [row.id, row]),
  );
  let written = 0;
  for (const price of prices) {
    const id = securityPriceId(price.security_id, price.date);
    const current = existing.get(id);
    if (
      current &&
      (current.close === price.close ||
        // A price the user typed in wins over the provider's
        (current.source === 'manual' && source !== 'manual'))
    ) {
      continue;
    }
    await db.insert('security_prices', {
      id,
      security_id: price.security_id,
      date: db.toDateRepr(price.date),
      close: price.close,
      source,
      tombstone: 0,
    });
    written += 1;
  }
  return written;
}

export async function deletePrice(id: SecurityPriceEntity['id']) {
  await db.delete_('security_prices', id);
}

export async function getInvestmentAccountIds(): Promise<string[]> {
  const rows = await db.all<{ id: string }>(
    `SELECT id FROM accounts
     WHERE tombstone = 0 AND account_kind = 'investment'`,
  );
  return rows.map(row => row.id);
}

type DbInvestmentRow = {
  id: string;
  date: number;
  amount: number;
  security_id: string | null;
  investment_action: string | null;
  units: number | null;
  unit_price: number | null;
  fee: number | null;
  sort_order: number | null;
};

/** All live, non-parent transactions of an account, revaluations included. */
export async function getAccountInvestmentTransactions(
  accountId: string,
): Promise<InvestmentTransaction[]> {
  const rows = await db.all<DbInvestmentRow>(
    `SELECT id, date, amount, security_id, investment_action, units,
            unit_price, fee, sort_order
     FROM transactions
     WHERE acct = ? AND tombstone = 0 AND isParent = 0`,
    [accountId],
  );
  return rows.map(row => ({ ...row, date: db.fromDateRepr(row.date) }));
}

/** First transaction date of each security across all accounts. */
export async function getSecurityFirstUse(): Promise<Map<string, string>> {
  const rows = await db.all<{ security_id: string; date: number }>(
    `SELECT security_id, MIN(date) AS date FROM transactions
     WHERE tombstone = 0 AND security_id IS NOT NULL
     GROUP BY security_id`,
  );
  return new Map(rows.map(row => [row.security_id, db.fromDateRepr(row.date)]));
}
