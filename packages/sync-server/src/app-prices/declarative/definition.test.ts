import { gzipSync } from 'zlib';

import { describe, expect, it } from 'vitest';

import { NSE_DEFINITION } from '#app-prices/nse-definition';

import { layoutForDate, validateDefinition } from './definition';
import { unpack } from './fetch-file';
import { parseClose, parseRowDate, parseRows } from './parse';
import { renderRowTemplate, renderTemplate } from './template';

const perSymbol = {
  version: 1,
  kind: 'per-symbol',
  currency: 'USD',
  layouts: [
    {
      url: 'https://prices.example.com/{symbol}?from={from}&to={to}',
      format: 'csv',
      fields: { date: 'Date', close: 'Close' },
    },
  ],
};

describe('templates', () => {
  it('formats dates, encodes values and changes case', () => {
    expect(
      renderTemplate(
        'https://x.test/{date:yyyy}/{date:MMM|upper}/cm{date:ddMMMyyyy|upper}.zip?s={symbol}&k={secret}',
        { date: '2024-06-03', symbol: 'M&M EQ', secret: 'a/b' },
        { encode: true },
      ),
    ).toBe('https://x.test/2024/JUN/cm03JUN2024.zip?s=M%26M%20EQ&k=a%2Fb');
  });

  it('supports unix timestamps and the default date format', () => {
    expect(
      renderTemplate(
        '{from:unix}-{to}',
        { from: '2026-01-05', to: '2026-01-06' },
        { encode: false },
      ),
    ).toBe('1767571200-2026-01-06');
  });

  it('refuses a template that needs a missing API key', () => {
    expect(() =>
      renderTemplate('https://x.test/?k={secret}', {}, { encode: true }),
    ).toThrow('needs an API key');
  });

  it('builds symbols from row fields', () => {
    expect(
      renderRowTemplate('{TckrSymb}-{SctySrs}', {
        TckrSymb: ' SGBJUN31I ',
        SctySrs: 'GB',
      }),
    ).toBe('SGBJUN31I-GB');
    expect(renderRowTemplate('Symbol', { Symbol: 'VTI' })).toBe('VTI');
  });
});

describe('definition validation', () => {
  it('accepts the built-in NSE definition', () => {
    expect(validateDefinition(NSE_DEFINITION)).toEqual(
      expect.objectContaining({ kind: 'daily-file', currency: 'INR' }),
    );
  });

  it('picks the layout for a date', () => {
    expect(layoutForDate(NSE_DEFINITION, '2024-07-08')?.fields.close).toBe(
      'ClsPric',
    );
    expect(layoutForDate(NSE_DEFINITION, '2024-07-05')?.fields.close).toBe(
      'CLOSE',
    );
  });

  it.each([
    [{ ...perSymbol, extra: true }, 'Unknown field "extra"'],
    [
      { ...perSymbol, layouts: [{ ...perSymbol.layouts[0], url: 'ftp://x' }] },
      'must start with http',
    ],
    [
      {
        ...perSymbol,
        layouts: [{ ...perSymbol.layouts[0], url: 'https://{symbol}.x.test' }],
      },
      "can't use tokens in the host",
    ],
    [{ ...perSymbol, headers: { Cookie: 'a' } }, "header can't be set"],
    [
      {
        ...perSymbol,
        layouts: [{ ...perSymbol.layouts[0], fields: { close: 'Close' } }],
      },
      'fields.date is required',
    ],
    [{ ...perSymbol, version: 2 }, 'version 1'],
  ])('rejects %#', (definition, message) => {
    expect(() => validateDefinition(definition)).toThrow(message);
  });
});

describe('parsing', () => {
  it('reads CSV rows, trims cells and applies filters', () => {
    const layout = validateDefinition(NSE_DEFINITION).layouts[1];
    const rows = parseRows(
      'SYMBOL,SERIES,CLOSE,\nSGBJUN31I,GB,6150.5,\nINFY,EQ,"1,520.10",\n',
      { ...layout, filter: [{ field: 'SERIES', in: ['GB'] }] },
    );
    expect(rows).toEqual([
      { SYMBOL: 'SGBJUN31I', SERIES: 'GB', CLOSE: '6150.5', '': '' },
    ]);
  });

  it('reads JSON rows from a path', () => {
    const rows = parseRows('{"data":{"prices":[{"d":1,"c":2},3]}}', {
      ...validateDefinition(perSymbol).layouts[0],
      format: 'json',
      jsonRows: 'data.prices',
    });
    expect(rows).toEqual([{ d: 1, c: 2 }]);
  });

  it('explains a JSON path that is not a list', () => {
    expect(() =>
      parseRows('{"data":{}}', {
        ...validateDefinition(perSymbol).layouts[0],
        format: 'json',
        jsonRows: 'data',
      }),
    ).toThrow('"data" isn\'t a list');
  });

  it('reads closes and dates in several formats', () => {
    expect(parseClose('1,520.10')).toBe(1520.1);
    expect(parseClose('-')).toBeNull();
    expect(parseClose(0)).toBeNull();
    expect(parseRowDate('03-JUN-2024', 'dd-MMM-yyyy')).toBe('2024-06-03');
    expect(parseRowDate('2024-06-03T00:00:00Z', undefined)).toBe('2024-06-03');
    expect(parseRowDate(1717372800, 'unix')).toBe('2024-06-03');
    expect(parseRowDate('31/02/2024', 'dd/MM/yyyy')).toBeNull();
  });
});

describe('unpacking', () => {
  it('unzips gzip and drops a byte order mark', () => {
    expect(unpack(gzipSync('﻿a,b'), 'gzip')).toBe('a,b');
  });

  it('refuses a file that unpacks to more than 100 MB', () => {
    const bomb = gzipSync(Buffer.alloc(101 * 1024 * 1024));
    expect(() => unpack(bomb, 'gzip')).toThrow("Couldn't unpack");
  });
});
