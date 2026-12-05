// Yahoo Finance's public (unofficial, keyless) search and chart endpoints.
// They cover stocks, ETFs, mutual funds, crypto and currency pairs on most
// exchanges.
import { fetch } from 'undici';
import type { Dispatcher } from 'undici';

import { PriceProviderError } from './provider';
import type {
  PriceHistory,
  PriceProvider,
  SecuritySearchHit,
} from './provider';

const BASE_URL = 'https://query2.finance.yahoo.com';
// Yahoo rate-limits (429) full browser user agents sent without browser
// headers, but answers a bare one
const USER_AGENT = 'Mozilla/5.0';
const SEARCH_RESULT_LIMIT = 15;
const REQUEST_TIMEOUT_MS = 15_000;

type YahooSearchResponse = {
  quotes?: Array<{
    symbol?: string;
    shortname?: string;
    longname?: string;
    exchDisp?: string;
    exchange?: string;
    quoteType?: string;
    isYahooFinance?: boolean;
  }>;
};

type YahooChartResponse = {
  chart?: {
    result?: Array<{
      meta?: { currency?: string; symbol?: string; gmtoffset?: number };
      timestamp?: number[];
      events?: {
        splits?: Record<
          string,
          { date?: number; numerator?: number; denominator?: number }
        >;
      };
      indicators?: {
        quote?: Array<{ close?: Array<number | null> }>;
        adjclose?: Array<{ adjclose?: Array<number | null> }>;
      };
    }> | null;
    error?: { code?: string; description?: string } | null;
  };
};

// Seconds since epoch at 00:00 UTC of a YYYY-MM-DD date
function toEpochSeconds(date: string): number {
  return Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000);
}

// Calendar date of a trading-day timestamp in the exchange's time zone
function toExchangeDate(timestamp: number, gmtOffset: number): string {
  return new Date((timestamp + gmtOffset) * 1000).toISOString().slice(0, 10);
}

export function parseSearchResponse(
  body: YahooSearchResponse,
): SecuritySearchHit[] {
  return (body.quotes ?? [])
    .filter(quote => quote.symbol && quote.isYahooFinance !== false)
    .slice(0, SEARCH_RESULT_LIMIT)
    .map(quote => ({
      symbol: quote.symbol ?? '',
      name: quote.longname ?? quote.shortname ?? null,
      exchange: quote.exchDisp ?? quote.exchange ?? null,
      quote_type: quote.quoteType ?? null,
      currency: null,
    }));
}

export function parseChartResponse(
  symbol: string,
  body: YahooChartResponse,
): PriceHistory {
  const error = body.chart?.error;
  if (error) {
    throw new PriceProviderError(
      error.description || error.code || 'Price lookup failed',
    );
  }
  const result = body.chart?.result?.[0];
  if (!result) {
    throw new PriceProviderError(`No price data for ${symbol}`);
  }
  const timestamps = result.timestamp ?? [];
  const closes = result.indicators?.quote?.[0]?.close ?? [];
  const gmtOffset = result.meta?.gmtoffset ?? 0;
  // Yahoo's closes are adjusted for every split since. Undo that so prices
  // match the units actually held on each day (a split is recorded as its
  // own transaction) and so prices stored earlier stay comparable.
  const splits = Object.values(result.events?.splits ?? {}).flatMap(split =>
    split.date && split.numerator && split.denominator
      ? [{ date: split.date, ratio: split.numerator / split.denominator }]
      : [],
  );
  const splitFactor = (timestamp: number) =>
    splits
      .filter(split => split.date > timestamp)
      .reduce((factor, split) => factor * split.ratio, 1);

  const byDate = new Map<string, number>();
  timestamps.forEach((timestamp, idx) => {
    const close = closes[idx];
    if (close != null && Number.isFinite(close)) {
      // A later point on the same day (e.g. today's live price) wins.
      // Closes are float32 values (345.869995 for 345.87), which carry
      // about 7 significant digits, so anything past that is noise.
      byDate.set(
        toExchangeDate(timestamp, gmtOffset),
        Number((close * splitFactor(timestamp)).toPrecision(7)),
      );
    }
  });

  return {
    symbol: result.meta?.symbol ?? symbol,
    currency: result.meta?.currency ?? null,
    prices: [...byDate.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([date, close]) => ({ date, close })),
  };
}

export function createYahooProvider(dispatcher?: Dispatcher): PriceProvider {
  async function getJson<T>(path: string, params: URLSearchParams): Promise<T> {
    const response = await fetch(`${BASE_URL}${path}?${params.toString()}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ...(dispatcher ? { dispatcher } : {}),
    });
    if (response.status === 404) {
      throw new PriceProviderError('Symbol not found', 404);
    }
    if (!response.ok) {
      throw new PriceProviderError(
        `Price provider responded with ${response.status}`,
        response.status,
      );
    }
    // Yahoo's JSON is untyped; callers parse it defensively
    return (await response.json()) as T;
  }

  return {
    name: 'yahoo',

    async search(query) {
      const body = await getJson<YahooSearchResponse>(
        '/v1/finance/search',
        new URLSearchParams({
          q: query,
          quotesCount: String(SEARCH_RESULT_LIMIT),
          newsCount: '0',
          listsCount: '0',
          enableFuzzyQuery: 'false',
        }),
      );
      return parseSearchResponse(body);
    },

    async history(symbol, from, to) {
      const body = await getJson<YahooChartResponse>(
        `/v8/finance/chart/${encodeURIComponent(symbol)}`,
        new URLSearchParams({
          interval: '1d',
          period1: String(toEpochSeconds(from)),
          // period2 is exclusive; include the whole `to` day
          period2: String(toEpochSeconds(to) + 24 * 60 * 60),
          events: 'div,splits',
          includePrePost: 'false',
        }),
      );
      return parseChartResponse(symbol, body);
    },
  };
}
