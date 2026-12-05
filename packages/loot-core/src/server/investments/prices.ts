// Fetches end-of-day prices for every security in use and stores them.
import { logger } from '#platform/server/log';
import { runMutator } from '#server/mutators';
import type { PricePoint } from '#shared/investment-prices';
import * as monthUtils from '#shared/months';
import { customSourceId } from '#shared/price-sources';
import type { PriceSourceEntity, SecurityEntity } from '#types/models';

import { fetchRemoteHistory, isPriceServerAvailable } from './price-client';
import { getPriceSources } from './price-sources';
import {
  notifyRevaluationChanges,
  recomputeAllRevaluations,
} from './revaluation';
import {
  getSecurities,
  getSecurityFirstUse,
  getStoredPriceRange,
  updateSecurity,
  upsertPrices,
} from './store';

// Fetch a few days before the first trade so its day has a price even when
// it falls on a weekend or holiday
const BACKFILL_LEAD_DAYS = 7;
const CONCURRENCY = 4;
// Don't ask the provider about the same security more often than this
const REFETCH_INTERVAL_MS = 10 * 60 * 1000;
const lastAttempt = new Map<string, number>();

export type PriceUpdateResult = {
  updated: number;
  securities: number;
  errors: Array<{ symbol: string; message: string }>;
  serverAvailable: boolean;
};

type FetchedHistory = {
  security: SecurityEntity;
  prices: PricePoint[];
  currency: string | null;
};

async function fetchSecurityHistory(
  security: SecurityEntity,
  firstUse: string,
  today: string,
  source: PriceSourceEntity | null,
): Promise<FetchedHistory | null> {
  const stored = await getStoredPriceRange(security.id);
  const wanted = monthUtils.subDays(firstUse, BACKFILL_LEAD_DAYS);
  // Fetch everything when a trade predates the stored prices (backfill).
  // Otherwise fetch from the last stored day itself: it may hold an
  // intraday quote that the final close should replace.
  const from = stored && stored.first <= firstUse ? stored.last : wanted;
  if (from > today) {
    return null;
  }
  const history = await fetchRemoteHistory(
    security.provider,
    security.provider_symbol || security.symbol,
    from,
    today,
    source,
  );
  return {
    security,
    currency: history.currency,
    prices: history.prices.map(price => ({
      security_id: security.id,
      date: price.date,
      close: price.close,
    })),
  };
}

// Manual securities have none, and a custom source may be gone or turned off
function hasPriceSource(
  security: SecurityEntity,
  source: PriceSourceEntity | null,
): boolean {
  if (security.provider === 'manual') {
    return false;
  }
  return customSourceId(security.provider) === null || source?.enabled === true;
}

/**
 * Bring prices up to date for every provider-backed security that is used
 * in a transaction, then recompute revaluations. Missing days are
 * backfilled, so prices stay complete even if the app wasn't opened daily.
 */
export async function updatePrices(
  securityIds?: readonly string[],
  { force = false }: { force?: boolean } = {},
): Promise<PriceUpdateResult> {
  if (!(await isPriceServerAvailable())) {
    return { updated: 0, securities: 0, errors: [], serverAvailable: false };
  }

  const today = monthUtils.currentDay();
  const [firstUse, securities, customSources] = await Promise.all([
    getSecurityFirstUse(),
    getSecurities(),
    getPriceSources(),
  ]);
  const sourceFor = (security: SecurityEntity) => {
    const sourceId = customSourceId(security.provider);
    return sourceId
      ? (customSources.find(source => source.id === sourceId) ?? null)
      : null;
  };
  const targets = securities.filter(
    security =>
      hasPriceSource(security, sourceFor(security)) &&
      firstUse.has(security.id) &&
      (!securityIds || securityIds.includes(security.id)) &&
      (force ||
        Date.now() - (lastAttempt.get(security.id) ?? 0) > REFETCH_INTERVAL_MS),
  );
  targets.forEach(security => lastAttempt.set(security.id, Date.now()));

  const fetched: FetchedHistory[] = [];
  const errors: PriceUpdateResult['errors'] = [];
  for (let i = 0; i < targets.length; i += CONCURRENCY) {
    const batch = targets.slice(i, i + CONCURRENCY);
    const results = await Promise.allSettled(
      batch.map(security =>
        fetchSecurityHistory(
          security,
          firstUse.get(security.id) ?? today,
          today,
          sourceFor(security),
        ),
      ),
    );
    results.forEach((result, idx) => {
      if (result.status === 'fulfilled') {
        if (result.value) {
          fetched.push(result.value);
        }
      } else {
        const message =
          result.reason instanceof Error
            ? result.reason.message
            : String(result.reason);
        logger.warn(`Price update failed for ${batch[idx].symbol}`, message);
        errors.push({ symbol: batch[idx].symbol, message });
      }
    });
  }

  const { written, changes } = await runMutator(async () => {
    let written = 0;
    for (const { security, prices, currency } of fetched) {
      written += await upsertPrices(prices, security.provider);
      if (currency && !security.currency) {
        await updateSecurity({ id: security.id, currency });
      }
    }
    return { written, changes: await recomputeAllRevaluations() };
  });
  notifyRevaluationChanges(changes);

  return {
    updated: written,
    securities: targets.length,
    errors,
    serverAvailable: true,
  };
}
