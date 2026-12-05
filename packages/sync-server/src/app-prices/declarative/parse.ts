// Turns a source file's text into rows, and rows into prices.
import { parse as parseCsv } from 'csv-parse/sync';
import { format, isValid, parse as parseDate } from 'date-fns';

import type { PriceSourceLayout } from './definition';
import { PriceSourceError } from './errors';
import { cellText, renderRowTemplate } from './template';

export type Row = Record<string, unknown>;

const MAX_ROWS = 200_000;

function parseCsvRows(text: string, delimiter: string | undefined): Row[] {
  try {
    return parseCsv(text, {
      columns: (header: string[]) => header.map(name => name.trim()),
      delimiter: delimiter ?? ',',
      skip_empty_lines: true,
      relax_column_count: true,
      trim: true,
      to: MAX_ROWS,
    });
  } catch (error) {
    throw new PriceSourceError(
      'parse',
      `Couldn't read the CSV file: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function parseJsonRows(text: string, path: string | undefined): Row[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new PriceSourceError('parse', "The response isn't valid JSON");
  }
  for (const key of path ? path.split('.') : []) {
    value =
      value !== null && typeof value === 'object'
        ? (value as Record<string, unknown>)[key]
        : undefined;
  }
  if (!Array.isArray(value)) {
    throw new PriceSourceError(
      'parse',
      path
        ? `"${path}" isn't a list in the response`
        : 'The response is not a list; set the path to the list of rows',
    );
  }
  return value
    .slice(0, MAX_ROWS)
    .filter(
      (row): row is Row =>
        row !== null && typeof row === 'object' && !Array.isArray(row),
    );
}

/** Rows of a file, after the layout's filters. */
export function parseRows(text: string, layout: PriceSourceLayout): Row[] {
  const rows =
    layout.format === 'csv'
      ? parseCsvRows(text, layout.csvDelimiter)
      : parseJsonRows(text, layout.jsonRows);
  const filters = layout.filter ?? [];
  return rows.filter(row =>
    filters.every(filter => filter.in.includes(cellText(row[filter.field]))),
  );
}

/** A positive price, accepting "1,234.50" style thousands separators. */
export function parseClose(value: unknown): number | null {
  const close =
    typeof value === 'number'
      ? value
      : Number(cellText(value).replace(/,/g, ''));
  return Number.isFinite(close) && close > 0 ? close : null;
}

/** A row's date as YYYY-MM-DD, or null if it can't be read. */
export function parseRowDate(
  value: unknown,
  dateFormat: string | undefined,
): string | null {
  const text = cellText(value);
  if (text === '') {
    return null;
  }
  if (dateFormat === 'unix' || dateFormat === 'unix-ms') {
    const seconds = Number(text) / (dateFormat === 'unix-ms' ? 1000 : 1);
    return Number.isFinite(seconds)
      ? new Date(seconds * 1000).toISOString().slice(0, 10)
      : null;
  }
  if (!dateFormat) {
    return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null;
  }
  const date = parseDate(text, dateFormat, new Date(2000, 0, 1));
  return isValid(date) ? format(date, 'yyyy-MM-dd') : null;
}

export function rowSymbol(row: Row, layout: PriceSourceLayout): string {
  return layout.fields.symbol
    ? renderRowTemplate(layout.fields.symbol, row).toUpperCase()
    : '';
}
