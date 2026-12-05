// A price source described as data rather than code, so users can add
// sources from the app. The server runs it with the generic engine in this
// folder.
import { PriceSourceError } from './errors';

export type PriceSourceKind = 'daily-file' | 'per-symbol';

export type PriceSourceLayout = {
  // Inclusive YYYY-MM-DD window this layout applies to, so a source can
  // change its file format over time
  from?: string;
  to?: string;
  // Tokens: {symbol} {secret} {date:FMT} {from:FMT} {to:FMT}, where FMT is
  // a date-fns pattern or "unix", optionally followed by "|upper"
  url: string;
  compression: 'none' | 'zip' | 'gzip';
  format: 'csv' | 'json';
  // json: dot path to the array of row objects, e.g. "data.prices"
  jsonRows?: string;
  csvDelimiter?: string;
  fields: {
    // Template over row fields, e.g. "{TckrSymb}-{SctySrs}"
    symbol?: string;
    date?: string;
    close: string;
    name?: string;
    type?: string;
  };
  // date-fns pattern of the date field, or "unix" / "unix-ms"
  dateFormat?: string;
  // Keep only rows whose field has one of these values
  filter?: Array<{ field: string; in: string[] }>;
};

export type PriceSourceDefinition = {
  version: 1;
  kind: PriceSourceKind;
  currency: string | null;
  exchange?: string;
  // daily-file: don't ask for Saturday and Sunday files
  skipWeekends?: boolean;
  // Values may use {secret}
  headers?: Record<string, string>;
  // Maps the source's type values to quote types, e.g. { GB: 'bond' }
  typeMap?: Record<string, string>;
  layouts: PriceSourceLayout[];
};

const MAX_LAYOUTS = 8;
const MAX_HEADERS = 10;
const MAX_TEXT = 500;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
// Headers the server sets or that could leak the user's session
const FORBIDDEN_HEADERS = new Set([
  'host',
  'cookie',
  'cookie2',
  'content-length',
  'transfer-encoding',
  'connection',
  'x-actual-token',
  'x-actual-file-id',
]);

function fail(message: string): never {
  throw new PriceSourceError('definition', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, label: string, required: true): string;
function text(
  value: unknown,
  label: string,
  required?: false,
): string | undefined;
function text(value: unknown, label: string, required = false) {
  if (value === undefined || value === null || value === '') {
    if (required) {
      fail(`${label} is required`);
    }
    return undefined;
  }
  if (typeof value !== 'string' || value.length > MAX_TEXT) {
    fail(`${label} must be text of at most ${MAX_TEXT} characters`);
  }
  return value;
}

function onlyKeys(value: Record<string, unknown>, keys: string[], at: string) {
  const unknown = Object.keys(value).filter(key => !keys.includes(key));
  if (unknown.length > 0) {
    fail(`Unknown field "${unknown[0]}" in ${at}`);
  }
}

function stringMap(value: unknown, label: string, max: number) {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value) || Object.keys(value).length > max) {
    fail(`${label} must be an object with at most ${max} entries`);
  }
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    result[key] = text(entry, `${label}.${key}`, true);
  }
  return result;
}

function validateUrl(url: string, at: string) {
  let parsed: URL;
  try {
    // Tokens aren't valid in every URL position; check the shape with
    // placeholders filled in
    parsed = new URL(url.replace(/\{[^}]*\}/g, 'x'));
  } catch {
    fail(`${at}.url is not a valid URL`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    fail(`${at}.url must start with http:// or https://`);
  }
  if (/\{[^}]*\}/.test(parsed.hostname) || /\{/.test(url.split('/')[2])) {
    fail(`${at}.url can't use tokens in the host name`);
  }
}

function validateFields(value: unknown, at: string) {
  if (!isRecord(value)) {
    fail(`${at}.fields is required`);
  }
  onlyKeys(value, ['symbol', 'date', 'close', 'name', 'type'], `${at}.fields`);
  return {
    symbol: text(value.symbol, `${at}.fields.symbol`),
    date: text(value.date, `${at}.fields.date`),
    close: text(value.close, `${at}.fields.close`, true),
    name: text(value.name, `${at}.fields.name`),
    type: text(value.type, `${at}.fields.type`),
  };
}

function validateFilter(value: unknown, at: string) {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.length > 5) {
    fail(`${at}.filter must be a list of at most 5 conditions`);
  }
  return value.map((entry: unknown, index) => {
    if (!isRecord(entry) || !Array.isArray(entry.in)) {
      fail(`${at}.filter[${index}] needs "field" and an "in" list`);
    }
    return {
      field: text(entry.field, `${at}.filter[${index}].field`, true),
      in: entry.in.slice(0, 50).map(item => String(item)),
    };
  });
}

function validateDate(value: unknown, label: string) {
  const date = text(value, label);
  if (date !== undefined && !DATE_PATTERN.test(date)) {
    fail(`${label} must be a YYYY-MM-DD date`);
  }
  return date;
}

function validateLayout(
  value: unknown,
  index: number,
  kind: PriceSourceKind,
): PriceSourceLayout {
  const at = `layouts[${index}]`;
  if (!isRecord(value)) {
    fail(`${at} must be an object`);
  }
  onlyKeys(
    value,
    [
      'from',
      'to',
      'url',
      'compression',
      'format',
      'jsonRows',
      'csvDelimiter',
      'fields',
      'dateFormat',
      'filter',
    ],
    at,
  );
  const url = text(value.url, `${at}.url`, true);
  validateUrl(url, at);
  const compression = value.compression ?? 'none';
  if (
    compression !== 'none' &&
    compression !== 'zip' &&
    compression !== 'gzip'
  ) {
    fail(`${at}.compression must be none, zip or gzip`);
  }
  if (value.format !== 'csv' && value.format !== 'json') {
    fail(`${at}.format must be csv or json`);
  }
  const fields = validateFields(value.fields, at);
  if (kind === 'daily-file' && !fields.symbol) {
    fail(`${at}.fields.symbol is required for a daily file`);
  }
  if (kind === 'per-symbol' && !fields.date) {
    fail(`${at}.fields.date is required for a per-symbol source`);
  }
  const csvDelimiter = text(value.csvDelimiter, `${at}.csvDelimiter`);
  if (csvDelimiter !== undefined && csvDelimiter.length !== 1) {
    fail(`${at}.csvDelimiter must be a single character`);
  }
  return {
    from: validateDate(value.from, `${at}.from`),
    to: validateDate(value.to, `${at}.to`),
    url,
    compression,
    format: value.format,
    jsonRows: text(value.jsonRows, `${at}.jsonRows`),
    csvDelimiter,
    fields,
    dateFormat: text(value.dateFormat, `${at}.dateFormat`),
    filter: validateFilter(value.filter, at),
  };
}

function validateHeaders(value: unknown) {
  const headers = stringMap(value, 'headers', MAX_HEADERS);
  for (const name of Object.keys(headers ?? {})) {
    if (!HEADER_NAME.test(name) || FORBIDDEN_HEADERS.has(name.toLowerCase())) {
      fail(`The "${name}" header can't be set`);
    }
  }
  return headers;
}

/**
 * Check a definition received from a client and return a clean copy, or
 * throw a PriceSourceError explaining the first problem found.
 */
export function validateDefinition(value: unknown): PriceSourceDefinition {
  if (!isRecord(value)) {
    fail('The source definition must be an object');
  }
  onlyKeys(
    value,
    [
      'version',
      'kind',
      'currency',
      'exchange',
      'skipWeekends',
      'headers',
      'typeMap',
      'layouts',
    ],
    'the definition',
  );
  if (value.version !== 1) {
    fail('Only version 1 definitions are supported');
  }
  if (value.kind !== 'daily-file' && value.kind !== 'per-symbol') {
    fail('kind must be daily-file or per-symbol');
  }
  const kind = value.kind;
  if (
    !Array.isArray(value.layouts) ||
    value.layouts.length === 0 ||
    value.layouts.length > MAX_LAYOUTS
  ) {
    fail(`layouts must list between 1 and ${MAX_LAYOUTS} layouts`);
  }
  return {
    version: 1,
    kind,
    currency: text(value.currency, 'currency') ?? null,
    exchange: text(value.exchange, 'exchange'),
    skipWeekends: value.skipWeekends === true,
    headers: validateHeaders(value.headers),
    typeMap: stringMap(value.typeMap, 'typeMap', 50),
    layouts: value.layouts.map((layout: unknown, index) =>
      validateLayout(layout, index, kind),
    ),
  };
}

/** The layout that applies on a date, if any. */
export function layoutForDate(
  definition: PriceSourceDefinition,
  date: string,
): PriceSourceLayout | undefined {
  return definition.layouts.find(
    layout =>
      (!layout.from || layout.from <= date) &&
      (!layout.to || date <= layout.to),
  );
}
