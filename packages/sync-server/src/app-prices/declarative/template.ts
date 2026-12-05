// Fills in the tokens of URL, header and symbol templates.
import { format, parseISO } from 'date-fns';

import { PriceSourceError } from './errors';

export type TemplateValues = {
  symbol?: string;
  secret?: string | null;
  // YYYY-MM-DD
  date?: string;
  from?: string;
  to?: string;
};

const TOKEN =
  /\{(symbol|secret|date|from|to)(?::([^}|]+))?(?:\|(upper|lower))?\}/g;

function formatDate(date: string, pattern: string | undefined): string {
  if (pattern === 'unix') {
    return String(Math.floor(Date.parse(`${date}T00:00:00Z`) / 1000));
  }
  if (pattern === 'unix-ms') {
    return String(Date.parse(`${date}T00:00:00Z`));
  }
  return format(parseISO(date), pattern ?? 'yyyy-MM-dd');
}

function tokenValue(
  name: string,
  pattern: string | undefined,
  values: TemplateValues,
): string {
  if (name === 'symbol' || name === 'secret') {
    const value = values[name];
    if (value == null || value === '') {
      throw new PriceSourceError(
        'definition',
        name === 'secret'
          ? 'This source needs an API key, but none is saved'
          : 'This source needs a symbol',
      );
    }
    return value;
  }
  const date = values[name as 'date' | 'from' | 'to'];
  if (!date) {
    throw new PriceSourceError(
      'definition',
      `The {${name}} token can't be used in this kind of source`,
    );
  }
  return formatDate(date, pattern);
}

/**
 * Replace tokens in a template. Values are URL-encoded when `encode` is
 * set, which is what URLs need and headers don't.
 */
export function renderTemplate(
  template: string,
  values: TemplateValues,
  { encode }: { encode: boolean },
): string {
  return template.replace(
    TOKEN,
    (_match, name: string, pattern?: string, transform?: string) => {
      let value = tokenValue(name, pattern, values);
      if (transform === 'upper') {
        value = value.toUpperCase();
      } else if (transform === 'lower') {
        value = value.toLowerCase();
      }
      return encode ? encodeURIComponent(value) : value;
    },
  );
}

export function usesSecret(templates: Array<string | undefined>): boolean {
  return templates.some(template => template?.includes('{secret'));
}

/** Build a value from row fields, e.g. "{TckrSymb}-{SctySrs}". */
export function renderRowTemplate(
  template: string,
  row: Record<string, unknown>,
): string {
  if (!template.includes('{')) {
    return cellText(row[template]);
  }
  return template.replace(/\{([^}]+)\}/g, (_match, field: string) =>
    cellText(row[field]),
  );
}

export function cellText(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  return String(value).trim();
}
