// Proxies security search and end-of-day prices for budgets. Browsers
// can't call price providers directly (CORS), so the client asks here.
import express from 'express';
import type { Request, Response } from 'express';
import rateLimit from 'express-rate-limit';

import {
  requestLoggerMiddleware,
  validateSessionMiddleware,
} from '#util/middlewares';
import { createSsrfDispatcher } from '#util/ssrf';

import { PriceProviderError } from './provider';
import type {
  PriceHistory,
  PriceProvider,
  SecuritySearchHit,
} from './provider';
import { createYahooProvider } from './yahoo-provider';

const SEARCH_CACHE_TTL_MS = 60 * 60 * 1000;
const HISTORY_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const MAX_QUERY_LENGTH = 64;
const MAX_HISTORY_DAYS = 366 * 40;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
// Symbols such as BRK-B, ^GSPC, EURUSD=X, BTC-USD, 0700.HK
const SYMBOL_PATTERN = /^[A-Za-z0-9^][A-Za-z0-9.^=\-_]{0,31}$/;

type CacheEntry<T> = { expires: number; value: T };

function createCache<T>(ttlMs: number) {
  const entries = new Map<string, CacheEntry<T>>();
  return {
    get(key: string): T | undefined {
      const entry = entries.get(key);
      if (!entry || entry.expires < Date.now()) {
        entries.delete(key);
        return undefined;
      }
      return entry.value;
    },
    set(key: string, value: T) {
      if (entries.size >= MAX_CACHE_ENTRIES) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) {
          entries.delete(oldest);
        }
      }
      entries.set(key, { expires: Date.now() + ttlMs, value });
    },
  };
}

function isValidDate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    DATE_PATTERN.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}

function sendError(res: Response, error: unknown) {
  if (error instanceof PriceProviderError) {
    const notFound = error.status === 404;
    res.status(notFound ? 404 : 502).send({
      status: 'error',
      reason: notFound ? 'not-found' : 'provider-error',
      description: error.message,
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

export function createPricesApp(provider: PriceProvider) {
  const searchCache = createCache<SecuritySearchHit[]>(SEARCH_CACHE_TTL_MS);
  const historyCache = createCache<PriceHistory>(HISTORY_CACHE_TTL_MS);

  const app = express();
  app.use(requestLoggerMiddleware);
  app.use(express.json());
  app.use(validateSessionMiddleware);
  app.use(
    rateLimit({
      windowMs: 60 * 1000,
      max: 120,
      legacyHeaders: false,
      standardHeaders: true,
    }),
  );

  app.post('/search', async (req: Request, res: Response) => {
    const query = req.body?.query;
    if (
      typeof query !== 'string' ||
      query.trim() === '' ||
      query.length > MAX_QUERY_LENGTH
    ) {
      res.status(400).send({ status: 'error', reason: 'invalid-query' });
      return;
    }
    const key = query.trim().toLowerCase();
    try {
      let results = searchCache.get(key);
      if (!results) {
        results = await provider.search(query.trim());
        searchCache.set(key, results);
      }
      res.send({ status: 'ok', data: results });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post('/history', async (req: Request, res: Response) => {
    const { symbol, from, to } = req.body ?? {};
    if (
      typeof symbol !== 'string' ||
      !SYMBOL_PATTERN.test(symbol) ||
      !isValidDate(from) ||
      !isValidDate(to) ||
      from > to ||
      (Date.parse(to) - Date.parse(from)) / 86_400_000 > MAX_HISTORY_DAYS
    ) {
      res.status(400).send({ status: 'error', reason: 'invalid-request' });
      return;
    }
    const key = `${provider.name}:${symbol.toUpperCase()}:${from}:${to}`;
    try {
      let history = historyCache.get(key);
      if (!history) {
        history = await provider.history(symbol, from, to);
        historyCache.set(key, history);
      }
      res.send({ status: 'ok', data: history });
    } catch (error) {
      sendError(res, error);
    }
  });

  return app;
}

export const handlers = createPricesApp(
  createYahooProvider(createSsrfDispatcher({})),
);
