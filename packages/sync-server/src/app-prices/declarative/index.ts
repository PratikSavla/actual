// Runs a price source described by a PriceSourceDefinition.
import { format, parseISO, subDays } from 'date-fns';

import type { PriceProvider } from '#app-prices/provider';

import {
  dailyFileHistory,
  dailyFileSearch,
  loadDay,
  tradingDays,
} from './daily-file';
import type { SourceContext } from './daily-file';
import type { DayCache } from './day-cache';
import type { PriceSourceDefinition } from './definition';
import { PriceSourceError } from './errors';
import type { FetchFile } from './fetch-file';
import { perSymbolHistory } from './per-symbol';

export { validateDefinition } from './definition';
export type { PriceSourceDefinition } from './definition';
export { PriceSourceError } from './errors';
export { createDiskDayCache, createMemoryDayCache } from './day-cache';
export { createFetchFile } from './fetch-file';

export type DeclarativeDeps = {
  fetchFile: FetchFile;
  cache: DayCache;
  today?: () => string;
};

type PricePoint = { date: string; close: number };

export type SourceTestResult = {
  count: number;
  first: PricePoint[];
  last: PricePoint[];
};

// A test of a daily-file source only looks at its most recent days, so it
// stays quick
const TEST_DAYS = 10;
const SAMPLE_SIZE = 5;

function localToday() {
  return format(new Date(), 'yyyy-MM-dd');
}

function contextFor(
  definition: PriceSourceDefinition,
  deps: DeclarativeDeps,
  secret: string | null,
): SourceContext {
  return {
    definition,
    secret,
    fetchFile: deps.fetchFile,
    cache: deps.cache,
    today: deps.today ?? localToday,
  };
}

export function createDeclarativeProvider(
  name: string,
  definition: PriceSourceDefinition,
  deps: DeclarativeDeps,
  secret: string | null = null,
): PriceProvider {
  const context = contextFor(definition, deps, secret);
  return {
    name,
    async search(query) {
      return definition.kind === 'daily-file'
        ? dailyFileSearch(context, query)
        : [];
    },
    async history(symbol, from, to) {
      const prices =
        definition.kind === 'daily-file'
          ? await dailyFileHistory(context, symbol, from, to)
          : await perSymbolHistory(context, symbol, from, to);
      return { symbol, currency: definition.currency, prices };
    },
  };
}

async function testDailyFile(
  context: SourceContext,
  symbol: string,
  to: string,
): Promise<PricePoint[]> {
  const from = format(subDays(parseISO(to), TEST_DAYS), 'yyyy-MM-dd');
  const days = tradingDays(context.definition, from, to);
  const loaded = await Promise.all(days.map(day => loadDay(context, day)));
  const found = loaded.filter(data => data !== null);
  if (found.length === 0) {
    throw new PriceSourceError(
      'fetch',
      `No file was found for any day from ${from} to ${to}`,
    );
  }
  const wanted = symbol.toUpperCase();
  const prices = days.flatMap((date, index) => {
    const close = loaded[index]?.closes[wanted];
    return close === undefined ? [] : [{ date, close }];
  });
  if (prices.length === 0) {
    const examples = Object.keys(found[found.length - 1]?.closes ?? {});
    throw new PriceSourceError(
      'empty',
      examples.length === 0
        ? 'The files were read, but no row had both a symbol and a close'
        : `No closes for ${wanted}. Symbols in the files look like: ${examples.slice(0, 5).join(', ')}`,
    );
  }
  return prices;
}

/**
 * Try a definition on one symbol so the user can see what it reads before
 * saving it. Throws a PriceSourceError naming the step that failed.
 */
export async function testSource(
  definition: PriceSourceDefinition,
  request: { symbol: string; from: string; to: string },
  deps: DeclarativeDeps,
  secret: string | null = null,
): Promise<SourceTestResult> {
  const context = contextFor(definition, deps, secret);
  const prices =
    definition.kind === 'daily-file'
      ? await testDailyFile(context, request.symbol, request.to)
      : await perSymbolHistory(
          context,
          request.symbol,
          request.from,
          request.to,
        );
  if (prices.length === 0) {
    throw new PriceSourceError(
      'empty',
      `The response was read, but had no closes for ${request.symbol} between ${request.from} and ${request.to}`,
    );
  }
  return {
    count: prices.length,
    first: prices.slice(0, SAMPLE_SIZE),
    last: prices.slice(-SAMPLE_SIZE),
  };
}
