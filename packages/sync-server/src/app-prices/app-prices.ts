// Proxies security search and end-of-day prices for budgets. Browsers
// can't call price providers directly (CORS), so the client asks here.
import path from 'path';

import express from 'express';
import type { Request, Response } from 'express';
import rateLimit from 'express-rate-limit';

import { isAdmin } from '#account-db';
import { config } from '#load-config';
import {
  priceSourceSecretName,
  secretsService,
} from '#services/secrets-service';
import * as UserService from '#services/user-service';
import {
  requestLoggerMiddleware,
  validateSessionMiddleware,
} from '#util/middlewares';
import { isValidFileId } from '#util/paths';
import { createSsrfDispatcher } from '#util/ssrf';

import { createCache } from './cache';
import { addCustomSourceRoutes, MAX_DAILY_FILE_DAYS } from './custom-routes';
import type { ResolveSecret } from './custom-routes';
import {
  createDeclarativeProvider,
  createDiskDayCache,
  createFetchFile,
  PriceSourceError,
} from './declarative';
import type { DeclarativeDeps } from './declarative';
import { NSE_DEFINITION } from './nse-definition';
import type {
  PriceHistory,
  PriceProvider,
  SecuritySearchHit,
} from './provider';
import {
  isValidHistoryRequest,
  isValidQuery,
  sendError,
  sendInvalid,
} from './request-validation';
import { createYahooProvider } from './yahoo-provider';

export type BuiltInSource = {
  id: string;
  name: string;
  kind: 'api' | 'daily-file';
  provider: PriceProvider;
  maxHistoryDays: number;
};

export type PricesAppOptions = {
  sources: BuiltInSource[];
  declarative: DeclarativeDeps;
  resolveSecret: ResolveSecret;
};

const SEARCH_CACHE_TTL_MS = 60 * 60 * 1000;
const HISTORY_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_SEARCH_RESULTS = 25;

type TaggedHit = SecuritySearchHit & { provider: string };

// Exact symbol matches first, such as "SGBJUN31I" for "SGBJUN31I-GB"
function isExactMatch(hit: SecuritySearchHit, query: string) {
  const symbol = hit.symbol.toUpperCase();
  return symbol === query || symbol.split(/[-.]/)[0] === query;
}

async function searchSources(
  sources: BuiltInSource[],
  query: string,
  cache: ReturnType<typeof createCache<SecuritySearchHit[]>>,
): Promise<TaggedHit[]> {
  const key = query.toLowerCase();
  const results = await Promise.allSettled(
    sources.map(async source => {
      const cacheKey = `${source.id}:${key}`;
      let hits = cache.get(cacheKey);
      if (!hits) {
        hits = await source.provider.search(query);
        cache.set(cacheKey, hits);
      }
      return hits.map(hit => ({ ...hit, provider: source.id }));
    }),
  );
  const hits = results.flatMap(result =>
    result.status === 'fulfilled' ? result.value : [],
  );
  const failed = results.find(result => result.status === 'rejected');
  if (hits.length === 0 && failed?.status === 'rejected') {
    throw failed.reason;
  }
  const upper = query.toUpperCase();
  return hits
    .map((hit, index) => ({ hit, index, exact: isExactMatch(hit, upper) }))
    .sort((a, b) => Number(b.exact) - Number(a.exact) || a.index - b.index)
    .slice(0, MAX_SEARCH_RESULTS)
    .map(({ hit }) => hit);
}

export function createPricesApp({
  sources,
  declarative,
  resolveSecret,
}: PricesAppOptions) {
  const searchCache = createCache<SecuritySearchHit[]>(SEARCH_CACHE_TTL_MS);
  const historyCache = createCache<PriceHistory>(HISTORY_CACHE_TTL_MS);

  const app = express();
  app.use(requestLoggerMiddleware);
  app.use(express.json({ limit: '64kb' }));
  app.use(validateSessionMiddleware);
  app.use(
    rateLimit({
      windowMs: 60 * 1000,
      max: 120,
      legacyHeaders: false,
      standardHeaders: true,
    }),
  );

  app.post('/sources', (_req: Request, res: Response) => {
    res.send({
      status: 'ok',
      data: sources.map(({ id, name, kind }) => ({ id, name, kind })),
    });
  });

  app.post('/search', async (req: Request, res: Response) => {
    const query = req.body?.query;
    if (!isValidQuery(query)) {
      sendInvalid(res, 'invalid-query');
      return;
    }
    try {
      const hits = await searchSources(sources, query.trim(), searchCache);
      res.send({ status: 'ok', data: hits });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post('/history', async (req: Request, res: Response) => {
    // Clients from before source selection only knew Yahoo
    const providerId = req.body?.provider ?? 'yahoo';
    const source = sources.find(entry => entry.id === providerId);
    if (!source || !isValidHistoryRequest(req.body, source.maxHistoryDays)) {
      sendInvalid(res);
      return;
    }
    const { symbol, from, to } = req.body;
    const key = `${source.id}:${symbol.toUpperCase()}:${from}:${to}`;
    try {
      let history = historyCache.get(key);
      if (!history) {
        history = await source.provider.history(symbol, from, to);
        historyCache.set(key, history);
      }
      res.send({ status: 'ok', data: history });
    } catch (error) {
      sendError(res, error);
    }
  });

  addCustomSourceRoutes(app, declarative, resolveSecret);

  return app;
}

// The definition comes from the request, so whoever may use a key could
// send it anywhere: only those who may set it (the budget's owner or an
// admin) may use it, as with the other per-budget secrets
const resolveBudgetSecret: ResolveSecret = (sourceId, fileId, userId) => {
  const isOwner =
    fileId != null &&
    isValidFileId(fileId) &&
    UserService.canAccessActiveFile(fileId, userId) &&
    (isAdmin(userId) ||
      UserService.checkFilePermission(fileId, userId).granted > 0);
  if (!isOwner || fileId == null) {
    throw new PriceSourceError(
      'definition',
      "Only the budget's owner can use this source's API key",
      403,
    );
  }
  return secretsService.get(priceSourceSecretName(sourceId), fileId) ?? null;
};

function createDefaultApp() {
  const dispatcher = createSsrfDispatcher({});
  const declarative: DeclarativeDeps = {
    fetchFile: createFetchFile(dispatcher),
    cache: createDiskDayCache(
      path.join(config.get('serverFiles'), 'price-cache'),
    ),
  };
  return createPricesApp({
    sources: [
      {
        id: 'yahoo',
        name: 'Yahoo Finance',
        kind: 'api',
        provider: createYahooProvider(dispatcher),
        maxHistoryDays: 366 * 40,
      },
      {
        id: 'nse',
        name: 'NSE India',
        kind: 'daily-file',
        provider: createDeclarativeProvider('nse', NSE_DEFINITION, declarative),
        maxHistoryDays: MAX_DAILY_FILE_DAYS,
      },
    ],
    declarative,
    resolveSecret: resolveBudgetSecret,
  });
}

export const handlers = createDefaultApp();
