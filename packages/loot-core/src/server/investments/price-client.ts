// Talks to the sync server's /prices endpoints, which proxy the price
// provider (browsers can't call it directly because of CORS).
import * as asyncStorage from '#platform/server/asyncStorage';
import { post } from '#server/post';
import { getServer } from '#server/server-config';
import type { SecurityQuoteType, SecuritySearchResult } from '#types/models';

export type RemoteSearchResult = Omit<SecuritySearchResult, 'id'> & {
  currency?: string | null;
};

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

async function priceServerRequest<T>(path: string, body: unknown): Promise<T> {
  const serverConfig = getServer();
  const userToken = await asyncStorage.getItem('user-token');
  if (!serverConfig || !userToken) {
    throw new PriceServerUnavailableError();
  }
  // `post` returns the server's untyped `data`; the /prices routes define
  // the shape of T
  return (await post(serverConfig.PRICES_SERVER + path, body, {
    'X-ACTUAL-TOKEN': userToken,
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

export async function searchRemoteSecurities(
  query: string,
): Promise<RemoteSearchResult[]> {
  const results = await priceServerRequest<RemoteSearchResult[]>('/search', {
    query,
  });
  return results.map(result => ({
    ...result,
    quote_type: normalizeQuoteType(result.quote_type),
    provider: 'yahoo',
  }));
}

export async function fetchRemoteHistory(
  symbol: string,
  from: string,
  to: string,
): Promise<RemoteHistory> {
  return priceServerRequest<RemoteHistory>('/history', { symbol, from, to });
}
