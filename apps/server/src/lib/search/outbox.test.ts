// @vitest-environment node

import type { SQL } from 'drizzle-orm';

import type { DbExecutor } from './outbox.js';

import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import {
  enqueueAllProducts,
  enqueueProductsByAttribute,
  enqueueProductsByBrand,
  enqueueProductsByCategory,
  enqueueProductSearchEvent,
} from './outbox.js';

function createCaptureDb(): { db: DbExecutor; queries: SQL[] } {
  const queries: SQL[] = [];
  const db = {
    execute: async (query: SQL) => {
      queries.push(query);
    },
  } as unknown as DbExecutor;
  return { db, queries };
}

const dialect = new PgDialect();

function singleQuery(queries: SQL[]): SQL {
  const [query] = queries;
  if (query === undefined) {
    throw new Error('expected one captured outbox query');
  }
  return query;
}

function compile(queries: SQL[]): { params: unknown[]; sql: string } {
  return dialect.sqlToQuery(singleQuery(queries));
}

const BRAND_ID = '11111111-1111-4111-8111-111111111111';
const CATEGORY_ID = '22222222-2222-4222-8222-222222222222';
const ATTRIBUTE_ID = '33333333-3333-4333-8333-333333333333';
const PRODUCT_ID = '44444444-4444-4444-8444-444444444444';

describe('search outbox SQL helpers', () => {
  it('enqueues a single product event with the requested op and merges op on conflict', async () => {
    const { db, queries } = createCaptureDb();
    await enqueueProductSearchEvent(db, PRODUCT_ID, 'delete');
    expect(queries).toHaveLength(1);
    const { params, sql } = compile(queries);
    expect(sql).toContain('INSERT INTO search_outbox');
    expect(sql).toContain('ON CONFLICT (product_id) WHERE status = 0');
    expect(sql).toContain('op = EXCLUDED.op');
    expect(params).toContain('delete');
  });

  it('keeps op = upsert when brand fan-out merges into an existing pending row', async () => {
    const { db, queries } = createCaptureDb();
    await enqueueProductsByBrand(db, BRAND_ID);
    expect(queries).toHaveLength(1);
    const { sql } = compile(queries);
    expect(sql).toContain("SELECT DISTINCT p.id, 'upsert'");
    expect(sql).toContain('DO UPDATE SET');
    expect(sql).toContain('op = EXCLUDED.op');
  });

  it('keeps op = upsert when category fan-out merges into an existing pending row', async () => {
    const { db, queries } = createCaptureDb();
    await enqueueProductsByCategory(db, [CATEGORY_ID]);
    expect(queries).toHaveLength(1);
    const { sql } = compile(queries);
    expect(sql).toContain("SELECT DISTINCT p.id, 'upsert'");
    expect(sql).toContain('op = EXCLUDED.op');
  });

  it('skips category fan-out when no category ids are provided', async () => {
    const { db, queries } = createCaptureDb();
    await enqueueProductsByCategory(db, []);
    expect(queries).toHaveLength(0);
  });

  it('keeps op = upsert when attribute fan-out merges into an existing pending row', async () => {
    const { db, queries } = createCaptureDb();
    await enqueueProductsByAttribute(db, ATTRIBUTE_ID);
    expect(queries).toHaveLength(1);
    const { sql } = compile(queries);
    expect(sql).toContain("SELECT DISTINCT p.id, 'upsert'");
    expect(sql).toContain('op = EXCLUDED.op');
  });

  it('keeps op = upsert when enqueueing all products merges into pending rows', async () => {
    const { db, queries } = createCaptureDb();
    await enqueueAllProducts(db);
    expect(queries).toHaveLength(1);
    const { sql } = compile(queries);
    expect(sql).toContain("SELECT id, 'upsert' FROM product");
    expect(sql).toContain('op = EXCLUDED.op');
  });
});
