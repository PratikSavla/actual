// Sources that answer one request per symbol with a range of daily closes,
// like most price APIs.
import { renderHeaders } from './daily-file';
import type { SourceContext } from './daily-file';
import { layoutForDate } from './definition';
import { PriceSourceError } from './errors';
import { parseClose, parseRowDate, parseRows, rowSymbol } from './parse';
import { renderTemplate } from './template';

export async function perSymbolHistory(
  context: SourceContext,
  symbol: string,
  from: string,
  to: string,
) {
  const { definition, secret } = context;
  const layout = layoutForDate(definition, to) ?? definition.layouts[0];
  const values = { symbol, from, to, secret };
  const file = await context.fetchFile(
    renderTemplate(layout.url, values, { encode: true }),
    renderHeaders(definition, values),
    layout.compression,
  );
  if (file.status === 'not-found') {
    throw new PriceSourceError('fetch', `${symbol} was not found`, 404);
  }
  const wanted = symbol.toUpperCase();
  const byDate = new Map<string, number>();
  for (const row of parseRows(file.text, layout)) {
    // A response may cover several symbols; keep the asked-for one
    if (layout.fields.symbol && rowSymbol(row, layout) !== wanted) {
      continue;
    }
    const date = parseRowDate(row[layout.fields.date ?? ''], layout.dateFormat);
    const close = parseClose(row[layout.fields.close]);
    if (date && close !== null && date >= from && date <= to) {
      byDate.set(date, close);
    }
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, close]) => ({ date, close }));
}
