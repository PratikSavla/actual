// Security search for the ticker combobox: securities already in the
// budget, then every price source that can search, then "use this symbol"
// suggestions for sources that can't.
import { logger } from '#platform/server/log';
import { customProvider } from '#shared/price-sources';
import type {
  PriceSourceEntity,
  SecurityEntity,
  SecuritySearchResult,
} from '#types/models';

import {
  PriceServerUnavailableError,
  searchCustomSource,
  searchRemoteSecurities,
} from './price-client';
import type { RemoteSearchResult } from './price-client';
import { getPriceSources } from './price-sources';
import { getSecurities } from './store';

const MAX_SEARCH_RESULTS = 25;
const BUILT_IN_NAMES: Record<string, string> = {
  yahoo: 'Yahoo',
  nse: 'NSE',
};

function localResults(
  securities: SecurityEntity[],
  term: string,
): SecuritySearchResult[] {
  return securities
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
      currency: s.currency,
    }));
}

function errorReason(error: unknown) {
  return error instanceof PriceServerUnavailableError
    ? 'no-server'
    : error instanceof Error
      ? error.message
      : 'unknown';
}

async function remoteResults(query: string, sources: PriceSourceEntity[]) {
  const searchable = sources.filter(
    source => source.enabled && source.definition.kind === 'daily-file',
  );
  const settled = await Promise.allSettled([
    searchRemoteSecurities(query),
    ...searchable.map(source =>
      searchCustomSource(source, query).then(hits =>
        hits.map(hit => ({ ...hit, source_name: source.name })),
      ),
    ),
  ]);
  const results: RemoteSearchResult[] = settled.flatMap(entry =>
    entry.status === 'fulfilled' ? entry.value : [],
  );
  const failure = settled.find(entry => entry.status === 'rejected');
  return {
    results: results.map(hit => ({
      ...hit,
      source_name: hit.source_name ?? BUILT_IN_NAMES[hit.provider],
    })),
    // Only an error if nothing answered
    error:
      results.length === 0 && failure?.status === 'rejected'
        ? errorReason(failure.reason)
        : null,
  };
}

// Sources that fetch one symbol at a time can't search, but can be asked
// for whatever the user typed
function suggestions(
  query: string,
  sources: PriceSourceEntity[],
): SecuritySearchResult[] {
  const symbol = query.trim().toUpperCase();
  if (!/^[A-Z0-9^][A-Z0-9.^=&\-_]{0,31}$/.test(symbol)) {
    return [];
  }
  return sources
    .filter(source => source.enabled && source.definition.kind === 'per-symbol')
    .map(source => ({
      symbol,
      name: null,
      exchange: source.definition.exchange ?? null,
      quote_type: null,
      currency: source.definition.currency,
      provider: customProvider(source.id),
      source_name: source.name,
      is_suggestion: true,
    }));
}

export async function searchSecurities({
  query,
  includeRemote = true,
}: {
  query: string;
  includeRemote?: boolean;
}): Promise<{ results: SecuritySearchResult[]; remoteError: string | null }> {
  const term = query.trim().toUpperCase();
  const [local, sources] = await Promise.all([
    getSecurities(),
    getPriceSources(),
  ]);
  const localMatches = localResults(local, term);
  if (!includeRemote || term.length < 1) {
    return { results: localMatches, remoteError: null };
  }

  const known = new Set(
    local.map(
      s => `${s.provider}:${(s.provider_symbol || s.symbol).toUpperCase()}`,
    ),
  );
  const isNew = (hit: SecuritySearchResult) =>
    !known.has(`${hit.provider}:${hit.symbol.toUpperCase()}`);
  const remote = await remoteResults(query.trim(), sources);
  if (remote.error) {
    logger.warn('Security search failed', remote.error);
  }
  return {
    results: [
      ...localMatches,
      ...remote.results.filter(isNew),
      ...suggestions(query, sources).filter(isNew),
    ].slice(0, MAX_SEARCH_RESULTS),
    remoteError: remote.error,
  };
}
