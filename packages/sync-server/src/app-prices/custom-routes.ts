// Routes for price sources the user defined in their budget. The client
// sends the definition with every request, so the server stores nothing per
// source apart from its API key, kept in the secrets store.
import { createHash } from 'crypto';

import type { Express, Request, Response } from 'express';

import { createCache } from './cache';
import {
  createDeclarativeProvider,
  PriceSourceError,
  testSource,
  validateDefinition,
} from './declarative';
import type { DeclarativeDeps, PriceSourceDefinition } from './declarative';
import { secretHash } from './declarative/daily-file';
import type { PriceHistory } from './provider';
import {
  isValidHistoryRequest,
  isValidQuery,
  sendError,
  sendInvalid,
} from './request-validation';

// Reads a source's API key for the budget the request is about; throws
// when the user can't use that budget
export type ResolveSecret = (
  sourceId: string,
  fileId: string | undefined,
  userId: string,
) => string | null;

const SOURCE_ID = /^[A-Za-z0-9-]{1,40}$/;
const HISTORY_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_PER_SYMBOL_DAYS = 366 * 40;
// Daily files are fetched one per day; the client asks in chunks
export const MAX_DAILY_FILE_DAYS = 400;

type ParsedSource = {
  sourceId: string;
  definition: PriceSourceDefinition;
  secret: string | null;
};

function usesSecret(definition: PriceSourceDefinition) {
  return [
    ...definition.layouts.map(layout => layout.url),
    ...Object.values(definition.headers ?? {}),
  ].some(template => template.includes('{secret'));
}

function parseSource(
  req: Request,
  res: Response,
  resolveSecret: ResolveSecret,
): ParsedSource | null {
  const { sourceId } = req.body ?? {};
  if (typeof sourceId !== 'string' || !SOURCE_ID.test(sourceId)) {
    sendInvalid(res);
    return null;
  }
  const definition = validateDefinition(req.body.definition);
  const secret = usesSecret(definition)
    ? resolveSecret(sourceId, req.get('X-Actual-File-Id'), res.locals.user_id)
    : null;
  return { sourceId, definition, secret };
}

function maxDays(definition: PriceSourceDefinition) {
  return definition.kind === 'daily-file'
    ? MAX_DAILY_FILE_DAYS
    : MAX_PER_SYMBOL_DAYS;
}

function definitionHash(definition: PriceSourceDefinition) {
  return createHash('sha256').update(JSON.stringify(definition)).digest('hex');
}

export function addCustomSourceRoutes(
  app: Express,
  deps: DeclarativeDeps,
  resolveSecret: ResolveSecret,
) {
  const historyCache = createCache<PriceHistory>(HISTORY_CACHE_TTL_MS);

  app.post('/custom/search', async (req: Request, res: Response) => {
    try {
      const source = parseSource(req, res, resolveSecret);
      if (!source) {
        return;
      }
      if (!isValidQuery(req.body.query)) {
        sendInvalid(res, 'invalid-query');
        return;
      }
      const provider = createDeclarativeProvider(
        source.sourceId,
        source.definition,
        deps,
        source.secret,
      );
      res.send({ status: 'ok', data: await provider.search(req.body.query) });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post('/custom/history', async (req: Request, res: Response) => {
    try {
      const source = parseSource(req, res, resolveSecret);
      if (!source) {
        return;
      }
      if (!isValidHistoryRequest(req.body, maxDays(source.definition))) {
        sendInvalid(res);
        return;
      }
      const { symbol, from, to } = req.body;
      // Answers fetched with an API key are only shared by requests with it
      const key = [
        definitionHash(source.definition),
        source.secret ? secretHash(source.secret) : '',
        symbol,
        from,
        to,
      ].join(':');
      let history = historyCache.get(key);
      if (!history) {
        history = await createDeclarativeProvider(
          source.sourceId,
          source.definition,
          deps,
          source.secret,
        ).history(symbol, from, to);
        historyCache.set(key, history);
      }
      res.send({ status: 'ok', data: history });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post('/custom/test', async (req: Request, res: Response) => {
    try {
      const source = parseSource(req, res, resolveSecret);
      if (!source) {
        return;
      }
      if (!isValidHistoryRequest(req.body, maxDays(source.definition))) {
        sendInvalid(res);
        return;
      }
      const { symbol, from, to } = req.body;
      const result = await testSource(
        source.definition,
        { symbol, from, to },
        deps,
        source.secret,
      );
      res.send({ status: 'ok', data: { ok: true, result } });
    } catch (error) {
      // A failed test is an answer, not an error: say which step failed
      if (error instanceof PriceSourceError) {
        res.send({
          status: 'ok',
          data: {
            ok: false,
            error: { stage: error.stage, message: error.message },
          },
        });
        return;
      }
      sendError(res, error);
    }
  });
}
