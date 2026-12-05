// Talks to the sync server's /prices endpoints, which proxy the price
// providers (browsers can't call them directly because of CORS) and run
// the price sources defined in the budget.
import { addDays, format, parseISO } from 'date-fns';

import * as asyncStorage from '#platform/server/asyncStorage';
import { post } from '#server/post';
import * as prefs from '#server/prefs';
import { getServer } from '#server/server-config';
import {
  customProvider,
  definitionUsesSecret,
  isBuiltInProvider,
} from '#shared/price-sources';
import type {
  BuiltInPriceSource,
  PriceSourceDefinition,
  PriceSourceEntity,
  PriceSourceTestError,
  PriceSourceTestResult,
  SecurityPriceProvider,
  SecurityQuoteType,
  SecuritySearchResult,
} from '#types/models';

export type RemoteSearchResult = Omit<SecuritySearchResult, 'id'>;

export type RemoteHistory = {
  symbol: string;
  currency: string | null;
  prices: Array<{ date: string; close: number }>;
};

export class PriceServerUnavailableError extends Error {
  constructor() {
    super('No sync server is configured to look up prices');
    this.name = 'PriceServerUnavailableError';
  }
}

// The server reads daily files one day at a time and caps a request at 400
// days, so longer ranges are asked for in yearly pieces
const DAILY_FILE_CHUNK_DAYS = 365;

async function priceServerRequest<T>(
  path: string,
  body: unknown,
  { withFileId = false }: { withFileId?: boolean } = {},
): Promise<T> {
  const serverConfig = getServer();
  const userToken = await asyncStorage.getItem('user-token');
  if (!serverConfig || !userToken) {
    throw new PriceServerUnavailableError();
  }
  // A custom source's API key belongs to the budget it is stored for
  const fileId = withFileId ? prefs.getPrefs()?.cloudFileId : null;
  // `post` returns the server's untyped `data`; the /prices routes define
  // the shape of T
  return (await post(serverConfig.PRICES_SERVER + path, body, {
    'X-ACTUAL-TOKEN': userToken,
    ...(fileId ? { 'X-ACTUAL-FILE-ID': fileId } : {}),
  })) as T;
}

export async function isPriceServerAvailable(): Promise<boolean> {
  return (
    getServer() != null && (await asyncStorage.getItem('user-token')) != null
  );
}

const QUOTE_TYPES: readonly SecurityQuoteType[] = [
  'equity',
  'etf',
  'mutualfund',
  'crypto',
  'currency',
  'index',
  'bond',
];

export function normalizeQuoteType(
  value: string | null | undefined,
): SecurityQuoteType {
  const lower = (value ?? '').toLowerCase();
  if (lower === 'cryptocurrency') {
    return 'crypto';
  }
  const match = QUOTE_TYPES.find(type => type === lower);
  return match ?? 'other';
}

type ServerSearchHit = Omit<RemoteSearchResult, 'provider'> & {
  provider?: string;
  currency?: string | null;
};

function toSearchResult(
  hit: ServerSearchHit,
  provider: SecurityPriceProvider,
): RemoteSearchResult {
  return {
    symbol: hit.symbol,
    name: hit.name,
    exchange: hit.exchange,
    quote_type: normalizeQuoteType(hit.quote_type),
    currency: hit.currency ?? null,
    provider,
  };
}

/** Search every source the sync server provides itself. */
export async function searchRemoteSecurities(
  query: string,
): Promise<RemoteSearchResult[]> {
  const hits = await priceServerRequest<ServerSearchHit[]>('/search', {
    query,
  });
  // Servers from before source selection only searched Yahoo
  return hits.map(hit =>
    toSearchResult(
      hit,
      isBuiltInProvider(hit.provider) ? hit.provider : 'yahoo',
    ),
  );
}

export async function searchCustomSource(
  source: PriceSourceEntity,
  query: string,
): Promise<RemoteSearchResult[]> {
  const hits = await priceServerRequest<ServerSearchHit[]>(
    '/custom/search',
    { sourceId: source.id, definition: source.definition, query },
    { withFileId: definitionUsesSecret(source.definition) },
  );
  return hits.map(hit => toSearchResult(hit, customProvider(source.id)));
}

export async function getBuiltInSources(): Promise<BuiltInPriceSource[]> {
  return priceServerRequest<BuiltInPriceSource[]>('/sources', {});
}

export function chunkRange(from: string, to: string, days: number) {
  const chunks: Array<{ from: string; to: string }> = [];
  let start = from;
  while (start <= to) {
    const end = format(addDays(parseISO(start), days - 1), 'yyyy-MM-dd');
    chunks.push({ from: start, to: end < to ? end : to });
    start = format(addDays(parseISO(end), 1), 'yyyy-MM-dd');
  }
  return chunks;
}

function isDailyFile(
  provider: SecurityPriceProvider,
  source: PriceSourceEntity | null,
) {
  return provider === 'nse' || source?.definition.kind === 'daily-file';
}

/**
 * Daily closes of a symbol from its provider. `source` is the price source
 * of a custom provider.
 */
export async function fetchRemoteHistory(
  provider: SecurityPriceProvider,
  symbol: string,
  from: string,
  to: string,
  source: PriceSourceEntity | null = null,
): Promise<RemoteHistory> {
  const ranges = isDailyFile(provider, source)
    ? chunkRange(from, to, DAILY_FILE_CHUNK_DAYS)
    : [{ from, to }];
  const result: RemoteHistory = { symbol, currency: null, prices: [] };
  // In order, so a long backfill builds up the server's cache steadily
  for (const range of ranges) {
    const history = source
      ? await priceServerRequest<RemoteHistory>(
          '/custom/history',
          {
            sourceId: source.id,
            definition: source.definition,
            symbol,
            ...range,
          },
          { withFileId: definitionUsesSecret(source.definition) },
        )
      : await priceServerRequest<RemoteHistory>('/history', {
          provider,
          symbol,
          ...range,
        });
    result.currency = result.currency ?? history.currency;
    result.prices.push(...history.prices);
  }
  return result;
}

export async function testCustomSource(request: {
  id: string;
  definition: PriceSourceDefinition;
  symbol: string;
  from: string;
  to: string;
}): Promise<
  | { ok: true; result: PriceSourceTestResult }
  | { ok: false; error: PriceSourceTestError }
> {
  const { id, ...rest } = request;
  return priceServerRequest(
    '/custom/test',
    { sourceId: id, ...rest },
    {
      withFileId: definitionUsesSecret(request.definition),
    },
  );
}
