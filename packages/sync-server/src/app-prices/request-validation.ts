import type { Response } from 'express';

import { PriceSourceError } from './declarative';
import { PriceProviderError } from './provider';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
// Symbols such as BRK-B, ^GSPC, EURUSD=X, BTC-USD, 0700.HK, M&M-EQ
const SYMBOL_PATTERN = /^[A-Za-z0-9^][A-Za-z0-9.^=&\-_]{0,31}$/;
export const MAX_QUERY_LENGTH = 64;

export function isValidDate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    DATE_PATTERN.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}

export function isValidSymbol(value: unknown): value is string {
  return typeof value === 'string' && SYMBOL_PATTERN.test(value);
}

export function isValidQuery(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim() !== '' &&
    value.length <= MAX_QUERY_LENGTH
  );
}

/** A symbol and a from..to range no longer than maxDays. */
export function isValidHistoryRequest(
  body: { symbol?: unknown; from?: unknown; to?: unknown },
  maxDays: number,
): body is { symbol: string; from: string; to: string } {
  const { symbol, from, to } = body;
  return (
    isValidSymbol(symbol) &&
    isValidDate(from) &&
    isValidDate(to) &&
    from <= to &&
    (Date.parse(to) - Date.parse(from)) / 86_400_000 <= maxDays
  );
}

export function sendInvalid(res: Response, reason = 'invalid-request') {
  res.status(400).send({ status: 'error', reason });
}

export function sendError(res: Response, error: unknown) {
  if (error instanceof PriceProviderError) {
    const notFound = error.status === 404;
    const invalid =
      error instanceof PriceSourceError && error.stage === 'definition';
    res.status(notFound ? 404 : invalid ? 400 : 502).send({
      status: 'error',
      reason: notFound
        ? 'not-found'
        : invalid
          ? 'invalid-source'
          : 'provider-error',
      description: error.message,
      ...(error instanceof PriceSourceError && { stage: error.stage }),
    });
    return;
  }
  console.error('Price lookup failed', error);
  res.status(502).send({
    status: 'error',
    reason: 'provider-error',
    description: 'Price provider request failed',
  });
}
