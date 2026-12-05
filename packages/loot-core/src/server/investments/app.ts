import { logger } from '#platform/server/log';
import { createApp } from '#server/app';
import { mutator } from '#server/mutators';
import { addSyncListener } from '#server/sync';
import { undoable } from '#server/undo';
import type {
  SecurityEntity,
  SecurityPriceEntity,
  SecuritySearchResult,
} from '#types/models';

import { getHoldings, getPortfolioHistory } from './portfolio';
import {
  isPriceServerAvailable,
  PriceServerUnavailableError,
  searchRemoteSecurities,
} from './price-client';
import { updatePrices } from './prices';
import { recomputeAllRevaluations, revaluationService } from './revaluation';
import {
  deletePrice,
  deleteSecurity,
  findSecurityBySymbol,
  getPriceEntities,
  getSecurities,
  insertSecurity,
  isSecurityInUse,
  updateSecurity,
  upsertPrices,
} from './store';
import type { NewSecurity } from './store';

export type InvestmentsHandlers = {
  'securities-get': typeof getSecurities;
  'securities-search': typeof searchSecurities;
  'security-create': typeof createSecurity;
  'security-update': typeof updateSecurityHandler;
  'security-delete': typeof deleteSecurityHandler;
  'security-prices-get': typeof getSecurityPrices;
  'security-price-set': typeof setSecurityPrice;
  'security-price-delete': typeof deleteSecurityPrice;
  'investments-update-prices': typeof updatePricesHandler;
  'investments-get-holdings': typeof getHoldings;
  'investments-get-portfolio-history': typeof getPortfolioHistory;
  'investments-recompute': typeof recomputeAllRevaluations;
  'investments-price-server-available': typeof isPriceServerAvailable;
};

export const app = createApp<InvestmentsHandlers>();
app.method('securities-get', getSecurities);
app.method('securities-search', searchSecurities);
app.method('security-create', mutator(undoable(createSecurity)));
app.method('security-update', mutator(undoable(updateSecurityHandler)));
app.method('security-delete', mutator(undoable(deleteSecurityHandler)));
app.method('security-prices-get', getSecurityPrices);
app.method('security-price-set', mutator(undoable(setSecurityPrice)));
app.method('security-price-delete', mutator(undoable(deleteSecurityPrice)));
// Not a mutator: it holds the mutator lock only while writing, not while
// waiting on the network
app.method('investments-update-prices', updatePricesHandler);
app.method('investments-get-holdings', getHoldings);
app.method('investments-get-portfolio-history', getPortfolioHistory);
app.method('investments-recompute', mutator(recomputeAllRevaluations));
app.method('investments-price-server-available', isPriceServerAvailable);

app.service(revaluationService);
app.service(missingPriceService);

const MAX_SEARCH_RESULTS = 15;

async function searchSecurities({
  query,
  includeRemote = true,
}: {
  query: string;
  includeRemote?: boolean;
}): Promise<{ results: SecuritySearchResult[]; remoteError: string | null }> {
  const term = query.trim().toUpperCase();
  const local = await getSecurities();
  const localMatches: SecuritySearchResult[] = local
    .filter(
      s =>
        term === '' ||
        s.symbol.toUpperCase().includes(term) ||
        (s.name ?? '').toUpperCase().includes(term),
    )
    .map(s => ({
      id: s.id,
      symbol: s.symbol,
      name: s.name,
      exchange: s.exchange,
      quote_type: s.quote_type,
      provider: s.provider,
    }));

  if (!includeRemote || term.length < 1) {
    return { results: localMatches, remoteError: null };
  }

  let remoteError: string | null = null;
  let remote: SecuritySearchResult[] = [];
  try {
    const known = new Set(
      local.map(s => (s.provider_symbol || s.symbol).toUpperCase()),
    );
    remote = (await searchRemoteSecurities(query.trim()))
      .filter(r => !known.has(r.symbol.toUpperCase()))
      .map(r => ({
        symbol: r.symbol,
        name: r.name,
        exchange: r.exchange,
        quote_type: r.quote_type,
        provider: r.provider,
      }));
  } catch (error) {
    remoteError =
      error instanceof PriceServerUnavailableError
        ? 'no-server'
        : error instanceof Error
          ? error.message
          : 'unknown';
    logger.warn('Security search failed', remoteError);
  }

  return {
    results: [...localMatches, ...remote].slice(0, MAX_SEARCH_RESULTS),
    remoteError,
  };
}

async function createSecurity(
  security: Pick<NewSecurity, 'symbol'> & Partial<NewSecurity>,
): Promise<SecurityEntity['id']> {
  const provider = security.provider ?? 'manual';
  const symbol = security.symbol.trim().toUpperCase();
  if (!symbol) {
    throw new Error('A security needs a symbol');
  }
  const existing = await findSecurityBySymbol(symbol, provider);
  if (existing) {
    return existing.id;
  }
  return insertSecurity({
    symbol,
    name: security.name ?? null,
    exchange: security.exchange ?? null,
    quote_type: security.quote_type ?? null,
    currency: security.currency ?? null,
    provider,
    provider_symbol:
      security.provider_symbol ?? (provider === 'yahoo' ? symbol : null),
  });
}

async function updateSecurityHandler(
  security: Pick<SecurityEntity, 'id'> & Partial<NewSecurity>,
): Promise<void> {
  await updateSecurity(security);
}

async function deleteSecurityHandler({
  id,
}: Pick<SecurityEntity, 'id'>): Promise<void> {
  if (await isSecurityInUse(id)) {
    throw new Error('This security is used by transactions');
  }
  await deleteSecurity(id);
}

async function getSecurityPrices({
  id,
}: Pick<SecurityEntity, 'id'>): Promise<SecurityPriceEntity[]> {
  return getPriceEntities(id);
}

async function setSecurityPrice({
  securityId,
  date,
  close,
}: {
  securityId: SecurityEntity['id'];
  date: string;
  close: number;
}): Promise<void> {
  if (!Number.isFinite(close) || close < 0) {
    throw new Error('A price must be a positive number');
  }
  await upsertPrices([{ security_id: securityId, date, close }], 'manual');
}

async function deleteSecurityPrice({
  id,
}: Pick<SecurityPriceEntity, 'id'>): Promise<void> {
  await deletePrice(id);
}

async function updatePricesHandler({
  securityIds,
  force = false,
}: { securityIds?: string[]; force?: boolean } = {}) {
  return updatePrices(securityIds, { force });
}

// When a transaction starts using a security, fetch its price history
// right away instead of waiting for the next scheduled update
const securitiesNeedingPrices = new Set<string>();
let priceFetchTimer: ReturnType<typeof setTimeout> | null = null;

function onSecurityUse(_old: Map<string, unknown>, data: Map<string, unknown>) {
  const rows = data.get('transactions');
  if (!(rows instanceof Map)) {
    return;
  }
  rows.forEach((row: { security_id?: string | null }) => {
    if (row?.security_id) {
      securitiesNeedingPrices.add(row.security_id);
    }
  });
  if (securitiesNeedingPrices.size === 0 || priceFetchTimer) {
    return;
  }
  priceFetchTimer = setTimeout(() => {
    priceFetchTimer = null;
    const ids = [...securitiesNeedingPrices];
    securitiesNeedingPrices.clear();
    updatePrices(ids).catch(error => {
      logger.warn('Price fetch for new securities failed', error);
    });
  }, 1000);
}

function missingPriceService() {
  return addSyncListener(onSecurityUse);
}
