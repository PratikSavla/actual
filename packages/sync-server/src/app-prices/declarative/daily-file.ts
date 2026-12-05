// Sources that publish one file per trading day with every symbol's close,
// such as an exchange's end-of-day "bhavcopy".
import { createHash } from 'crypto';

import { addDays, format, isWeekend, parseISO, subDays } from 'date-fns';

import type { SecuritySearchHit } from '#app-prices/provider';

import type { DayCache, DayData } from './day-cache';
import { layoutForDate } from './definition';
import type { PriceSourceDefinition, PriceSourceLayout } from './definition';
import type { FetchFile } from './fetch-file';
import { parseClose, parseRows, rowSymbol } from './parse';
import type { Row } from './parse';
import { cellText, renderRowTemplate, renderTemplate } from './template';

export type SourceContext = {
  definition: PriceSourceDefinition;
  fetchFile: FetchFile;
  cache: DayCache;
  secret?: string | null;
  // YYYY-MM-DD; injectable for tests
  today: () => string;
};

const CONCURRENCY = 4;
// A file can appear a day or two late; don't remember it as missing
// until then
const MISSING_GRACE_DAYS = 3;
const SEARCH_LOOKBACK_DAYS = 7;
const SEARCH_LIMIT = 15;

function iso(date: Date) {
  return format(date, 'yyyy-MM-dd');
}

// Files fetched with an API key are only shared by requests with that key
function layoutKey(context: SourceContext, layout: PriceSourceLayout) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        layout,
        headers: context.definition.headers ?? null,
        secret: context.secret ? secretHash(context.secret) : null,
      }),
    )
    .digest('hex')
    .slice(0, 16);
}

export function secretHash(secret: string) {
  return createHash('sha256').update(secret).digest('hex');
}

export function renderHeaders(
  definition: PriceSourceDefinition,
  values: { secret?: string | null; date?: string },
) {
  return Object.fromEntries(
    Object.entries(definition.headers ?? {}).map(([name, template]) => [
      name,
      renderTemplate(template, values, { encode: false }),
    ]),
  );
}

export function toDayData(
  rows: Row[],
  layout: PriceSourceLayout,
  typeMap: Record<string, string> = {},
): DayData {
  const data: DayData = { closes: {}, names: {}, types: {} };
  for (const row of rows) {
    const symbol = rowSymbol(row, layout);
    const close = parseClose(row[layout.fields.close]);
    if (!symbol || close === null) {
      continue;
    }
    data.closes[symbol] = close;
    if (layout.fields.name) {
      data.names[symbol] = renderRowTemplate(layout.fields.name, row);
    }
    if (layout.fields.type) {
      const type = cellText(row[layout.fields.type]);
      data.types[symbol] = typeMap[type] ?? type;
    }
  }
  return data;
}

/** One day's prices, from the cache or downloaded. Null on non-trading days. */
export async function loadDay(
  context: SourceContext,
  date: string,
): Promise<DayData | null> {
  const { definition, cache, secret } = context;
  const layout = layoutForDate(definition, date);
  if (!layout) {
    return null;
  }
  const key = `${layoutKey(context, layout)}/${date}`;
  const cached = await cache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const file = await context.fetchFile(
    renderTemplate(layout.url, { date, secret }, { encode: true }),
    renderHeaders(definition, { date, secret }),
    layout.compression,
  );
  if (file.status === 'not-found') {
    if (date <= iso(subDays(parseISO(context.today()), MISSING_GRACE_DAYS))) {
      await cache.set(key, null);
    }
    return null;
  }
  const data = toDayData(
    parseRows(file.text, layout),
    layout,
    definition.typeMap,
  );
  await cache.set(key, data);
  return data;
}

export function tradingDays(
  definition: PriceSourceDefinition,
  from: string,
  to: string,
): string[] {
  const days: string[] = [];
  for (let day = parseISO(from); iso(day) <= to; day = addDays(day, 1)) {
    if (!definition.skipWeekends || !isWeekend(day)) {
      days.push(iso(day));
    }
  }
  return days;
}

export async function dailyFileHistory(
  context: SourceContext,
  symbol: string,
  from: string,
  to: string,
) {
  const today = context.today();
  const days = tradingDays(context.definition, from, to < today ? to : today);
  const wanted = symbol.toUpperCase();
  const prices: Array<{ date: string; close: number }> = [];
  for (let i = 0; i < days.length; i += CONCURRENCY) {
    const batch = days.slice(i, i + CONCURRENCY);
    const results = await Promise.all(batch.map(day => loadDay(context, day)));
    results.forEach((data, index) => {
      const close = data?.closes[wanted];
      if (close !== undefined) {
        prices.push({ date: batch[index], close });
      }
    });
  }
  return prices;
}

/** The newest day with a file, looking back a week from today. */
export async function latestDay(
  context: SourceContext,
): Promise<{ date: string; data: DayData } | null> {
  const today = parseISO(context.today());
  for (let back = 0; back <= SEARCH_LOOKBACK_DAYS; back++) {
    const date = iso(subDays(today, back));
    if (context.definition.skipWeekends && isWeekend(parseISO(date))) {
      continue;
    }
    const data = await loadDay(context, date);
    if (data && Object.keys(data.closes).length > 0) {
      return { date, data };
    }
  }
  return null;
}

function searchRank(symbol: string, name: string, query: string): number {
  if (symbol === query) return 0;
  if (symbol.startsWith(query)) return 1;
  if (symbol.includes(query)) return 2;
  return name.toUpperCase().includes(query) ? 3 : -1;
}

export async function dailyFileSearch(
  context: SourceContext,
  query: string,
): Promise<SecuritySearchHit[]> {
  const latest = await latestDay(context);
  if (!latest) {
    return [];
  }
  const wanted = query.trim().toUpperCase();
  const { names, types } = latest.data;
  return Object.keys(latest.data.closes)
    .map(symbol => ({
      symbol,
      rank: searchRank(symbol, names[symbol] ?? '', wanted),
    }))
    .filter(hit => hit.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.symbol.localeCompare(b.symbol))
    .slice(0, SEARCH_LIMIT)
    .map(({ symbol }) => ({
      symbol,
      name: names[symbol] || null,
      exchange: context.definition.exchange ?? null,
      quote_type: types[symbol] || null,
      currency: context.definition.currency,
    }));
}
