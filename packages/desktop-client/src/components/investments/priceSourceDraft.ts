import type {
  PriceSourceDefinition,
  PriceSourceEntity,
  PriceSourceLayout,
} from '@actual-app/core/types/models';
import { v4 as uuidv4 } from 'uuid';

// A source being edited. New sources get their id up front, so an API key
// can be stored for them before they are saved.
export type SourceDraft = {
  id: string;
  isNew: boolean;
  name: string;
  enabled: boolean;
  definition: PriceSourceDefinition;
};

export const STARTER_DEFINITIONS = {
  'per-symbol-csv': {
    version: 1,
    kind: 'per-symbol',
    currency: null,
    layouts: [
      {
        url: 'https://example.com/prices/{symbol}.csv?from={from}&to={to}',
        compression: 'none',
        format: 'csv',
        fields: { date: 'Date', close: 'Close' },
        dateFormat: 'yyyy-MM-dd',
      },
    ],
  },
  'per-symbol-json': {
    version: 1,
    kind: 'per-symbol',
    currency: null,
    headers: { Authorization: 'Bearer {secret}' },
    layouts: [
      {
        url: 'https://example.com/api/prices?symbol={symbol}&start={from}&end={to}',
        compression: 'none',
        format: 'json',
        jsonRows: 'data',
        fields: { date: 'date', close: 'close' },
      },
    ],
  },
  'daily-file': {
    version: 1,
    kind: 'daily-file',
    currency: null,
    skipWeekends: true,
    layouts: [
      {
        url: 'https://example.com/eod/{date:yyyyMMdd}.csv.zip',
        compression: 'zip',
        format: 'csv',
        fields: { symbol: '{Symbol}', close: 'Close', name: 'Name' },
      },
    ],
  },
} satisfies Record<string, PriceSourceDefinition>;

export type StarterKind = keyof typeof STARTER_DEFINITIONS;

export function newDraft(starter: StarterKind = 'per-symbol-csv'): SourceDraft {
  return {
    id: uuidv4(),
    isNew: true,
    name: '',
    enabled: true,
    definition: structuredClone(STARTER_DEFINITIONS[starter]),
  };
}

export function draftFrom(source: PriceSourceEntity): SourceDraft {
  return {
    id: source.id,
    isNew: false,
    name: source.name,
    enabled: source.enabled,
    definition: structuredClone(source.definition),
  };
}

/** Change the first layout, which is what the form edits. */
export function withLayout(
  definition: PriceSourceDefinition,
  change: Partial<PriceSourceLayout>,
): PriceSourceDefinition {
  const [first, ...rest] = definition.layouts;
  return { ...definition, layouts: [{ ...first, ...change }, ...rest] };
}

export function withFields(
  definition: PriceSourceDefinition,
  change: Partial<PriceSourceLayout['fields']>,
): PriceSourceDefinition {
  const fields = { ...definition.layouts[0].fields, ...change };
  return withLayout(definition, { fields });
}

/** Parse definition JSON typed by the user; the server checks it fully. */
export function parseDefinition(
  text: string,
): { definition: PriceSourceDefinition } | { error: string } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    !('layouts' in value) ||
    !Array.isArray(value.layouts) ||
    value.layouts.length === 0
  ) {
    return { error: 'The definition needs a "layouts" list' };
  }
  return { definition: value as PriceSourceDefinition };
}

export function usesSecret(definition: PriceSourceDefinition) {
  return [
    ...definition.layouts.map(layout => layout.url),
    ...Object.values(definition.headers ?? {}),
  ].some(template => template.includes('{secret'));
}
