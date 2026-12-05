// A daily price source the user described in the app. The sync server runs
// the definition; keep this in step with its copy in
// packages/sync-server/src/app-prices/declarative/definition.ts, which also
// validates it.

export type PriceSourceKind = 'daily-file' | 'per-symbol';

export type PriceSourceLayout = {
  // Inclusive YYYY-MM-DD window this layout applies to
  from?: string;
  to?: string;
  // Tokens: {symbol} {secret} {date:FMT} {from:FMT} {to:FMT}; FMT is a
  // date-fns pattern or "unix", optionally followed by "|upper"
  url: string;
  compression: 'none' | 'zip' | 'gzip';
  format: 'csv' | 'json';
  jsonRows?: string;
  csvDelimiter?: string;
  fields: {
    symbol?: string;
    date?: string;
    close: string;
    name?: string;
    type?: string;
  };
  dateFormat?: string;
  filter?: Array<{ field: string; in: string[] }>;
};

export type PriceSourceDefinition = {
  version: 1;
  kind: PriceSourceKind;
  currency: string | null;
  exchange?: string;
  skipWeekends?: boolean;
  headers?: Record<string, string>;
  typeMap?: Record<string, string>;
  layouts: PriceSourceLayout[];
};

export type PriceSourceEntity = {
  id: string;
  name: string;
  definition: PriceSourceDefinition;
  enabled: boolean;
  tombstone?: boolean;
};

// A source the sync server provides itself, such as Yahoo or NSE
export type BuiltInPriceSource = {
  id: string;
  name: string;
  kind: 'api' | 'daily-file';
};

export type PriceSourceTestResult = {
  count: number;
  first: Array<{ date: string; close: number }>;
  last: Array<{ date: string; close: number }>;
};

// Where testing a source went wrong
export type PriceSourceTestError = {
  stage: 'definition' | 'fetch' | 'decompress' | 'parse' | 'empty' | 'server';
  message: string;
};
