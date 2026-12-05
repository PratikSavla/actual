// Price sources the user defined, stored (and synced) in the budget. The
// sync server runs them; see price-client.ts.
import { v4 as uuidv4 } from 'uuid';

import { logger } from '#platform/server/log';
import * as db from '#server/db';
import type { DbPriceSource } from '#server/db';
import { customProvider } from '#shared/price-sources';
import type {
  PriceSourceDefinition,
  PriceSourceEntity,
  PriceSourceTestError,
  PriceSourceTestResult,
} from '#types/models';

import { testCustomSource } from './price-client';

const MAX_NAME_LENGTH = 60;

function toEntity(row: DbPriceSource): PriceSourceEntity | null {
  try {
    return {
      id: row.id,
      name: row.name,
      definition: JSON.parse(row.definition) as PriceSourceDefinition,
      enabled: row.enabled === 1,
    };
  } catch (error) {
    logger.warn(
      `Ignoring price source ${row.id} with an unreadable definition`,
      error,
    );
    return null;
  }
}

export async function getPriceSources(): Promise<PriceSourceEntity[]> {
  const rows = await db.all<DbPriceSource>(
    'SELECT * FROM price_sources WHERE tombstone = 0 ORDER BY name COLLATE NOCASE, id',
  );
  return rows.flatMap(row => toEntity(row) ?? []);
}

export async function getPriceSource(
  id: string,
): Promise<PriceSourceEntity | null> {
  const row = await db.first<DbPriceSource>(
    'SELECT * FROM price_sources WHERE id = ? AND tombstone = 0',
    [id],
  );
  return row ? toEntity(row) : null;
}

function checkSource(source: Omit<PriceSourceEntity, 'id'>) {
  const name = source.name.trim();
  if (!name || name.length > MAX_NAME_LENGTH) {
    throw new Error(
      `A price source needs a name of at most ${MAX_NAME_LENGTH} characters`,
    );
  }
  if (
    source.definition?.version !== 1 ||
    !Array.isArray(source.definition.layouts) ||
    source.definition.layouts.length === 0
  ) {
    throw new Error('A price source needs at least one layout');
  }
  return name;
}

/**
 * Create or update a source. New sources may bring their own id so an API
 * key can be stored for them before they are saved.
 */
export async function savePriceSource(
  source: Omit<PriceSourceEntity, 'id'> & { id?: string },
): Promise<string> {
  const name = checkSource(source);
  const id = source.id ?? uuidv4();
  await db.insert('price_sources', {
    id,
    name,
    definition: JSON.stringify(source.definition),
    enabled: source.enabled ? 1 : 0,
    tombstone: 0,
  });
  return id;
}

export async function deletePriceSource({ id }: { id: string }) {
  const used = await db.first<{ count: number }>(
    'SELECT COUNT(*) AS count FROM securities WHERE tombstone = 0 AND provider = ?',
    [customProvider(id)],
  );
  if (used && used.count > 0) {
    throw new Error(
      `This source is used by ${used.count} securities; move them to another source first`,
    );
  }
  await db.delete_('price_sources', id);
}

export async function testPriceSource(request: {
  id: string;
  definition: PriceSourceDefinition;
  symbol: string;
  from: string;
  to: string;
}): Promise<
  | { ok: true; result: PriceSourceTestResult }
  | { ok: false; error: PriceSourceTestError }
> {
  try {
    return await testCustomSource(request);
  } catch (error) {
    return {
      ok: false,
      error: {
        stage: 'server',
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}
