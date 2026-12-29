// @vitest-environment node

import type { Index, Meilisearch } from 'meilisearch';
import type { Pool } from 'pg';

import type { AppDatabase } from '../../db/client.js';
import type { OutboxCatchupRow } from './sync.js';

import { MeilisearchApiError } from 'meilisearch';
import { describe, expect, it, vi } from 'vitest';

import {
  product,
  productAttribute,
  searchOutbox,
  searchState,
} from '../../db/schema.js';
import { readSearchConfig } from './config.js';
import { buildIndexSettings } from './settings.js';
import {
  catchUpOutboxToIndex,
  OUTBOX_LOCK_ID,
  outboxCatchupSignature,
  OutboxCatchupTracker,
  processOutboxBatch,
  processReindexJobs,
  REINDEX_LOCK_ID,
  replayOutboxCatchup,
  runReindex,
  SEARCH_LOCK_NAMESPACE,
} from './sync.js';

const CONFIG = readSearchConfig({
  MEILI_MASTER_KEY: '0123456789abcdef',
});

interface QueryRecord {
  params: undefined | unknown[];
  text: string;
}

function createFakePool(
  handler: (
    text: string,
    params: undefined | unknown[],
  ) => undefined | { rows?: unknown[] },
) {
  const queries: QueryRecord[] = [];
  let releaseCount = 0;
  const releaseArgs: unknown[] = [];
  const client = {
    query: async (text: string, params?: unknown[]) => {
      queries.push({ params, text });
      const result = handler(text, params) ?? { rows: [] };
      return { rows: result.rows ?? [] };
    },
    release: (...args: unknown[]) => {
      releaseCount += 1;
      releaseArgs.push(args[0]);
    },
  };
  const pool = {
    connect: async () => client,
  };
  return {
    getReleaseArgs: () => releaseArgs,
    getReleaseCount: () => releaseCount,
    pool: pool as unknown as Pool,
    queries,
  };
}

function outboxDeps(pool: Pool) {
  return {
    client: { index: () => ({}) } as unknown as Meilisearch,
    config: CONFIG,
    db: {} as AppDatabase,
    pool,
  } as unknown as Parameters<typeof processOutboxBatch>[0];
}

function reindexDeps(pool: Pool, overrides: Record<string, unknown> = {}) {
  return {
    client: {} as Meilisearch,
    config: { ...CONFIG, ...overrides },
    db: {} as AppDatabase,
    pool,
  } as unknown as Parameters<typeof processReindexJobs>[0];
}

describe('processOutboxBatch reclaim', () => {
  it('counts timed-out processing rows as a failed attempt with backoff and dead status', async () => {
    const fake = createFakePool((text) => {
      if (text.includes('pg_try_advisory_lock')) {
        return { rows: [{ locked: true }] };
      }
      return { rows: [] };
    });

    const processed = await processOutboxBatch(outboxDeps(fake.pool));

    expect(processed).toBe(0);
    expect(fake.getReleaseCount()).toBe(1);
    expect(fake.queries).toHaveLength(4);

    const [lock, reclaim, claim, unlock] = fake.queries;
    expect(lock?.text).toContain('pg_try_advisory_lock');
    expect(lock?.params).toEqual([SEARCH_LOCK_NAMESPACE, OUTBOX_LOCK_ID]);

    const reclaimSql = reclaim?.text.replaceAll(/\s+/g, ' ') ?? '';
    expect(reclaimSql).toContain(
      'SET status = CASE WHEN retry_count + 1 >= $2 THEN 4 ELSE 3 END',
    );
    expect(reclaimSql).toContain('retry_count = retry_count + 1');
    expect(reclaimSql).toContain('locked_at = NULL');
    expect(reclaimSql).toContain('last_error = $3');
    expect(reclaimSql).toContain('next_retry_at = now() +');
    expect(reclaimSql).toMatch(/LEAST\(POWER\(2, retry_count \+ 1\), 300\)/);
    expect(reclaimSql).toContain("interval '1 second'");
    expect(reclaimSql).toContain('WHERE status = 1');
    expect(reclaimSql).toContain('COALESCE(locked_at, created_at)');
    expect(reclaimSql).not.toMatch(/SET status = 0/);
    expect(reclaim?.params).toEqual([
      CONFIG.lockTimeoutMinutes,
      CONFIG.maxRetries,
      `processing timed out after ${CONFIG.lockTimeoutMinutes} minutes`,
    ]);

    expect(claim?.text).toContain('status IN (0, 3)');
    expect(unlock?.text).toContain('pg_advisory_unlock');
    expect(unlock?.params).toEqual([SEARCH_LOCK_NAMESPACE, OUTBOX_LOCK_ID]);
  });

  it('destroys the pooled connection when releasing the outbox lock fails', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const fake = createFakePool((text) => {
      if (text.includes('pg_try_advisory_lock')) {
        return { rows: [{ locked: true }] };
      }
      if (text.includes('pg_advisory_unlock')) {
        throw new Error('unlock failed');
      }
      return { rows: [] };
    });

    const processed = await processOutboxBatch(outboxDeps(fake.pool));

    expect(processed).toBe(0);
    expect(fake.getReleaseArgs()).toEqual([true]);
    consoleError.mockRestore();
  });

  it('returns 0 without touching the outbox when the outbox lock is busy', async () => {
    const fake = createFakePool((text) => {
      if (text.includes('pg_try_advisory_lock')) {
        return { rows: [{ locked: false }] };
      }
      return { rows: [] };
    });

    const processed = await processOutboxBatch(outboxDeps(fake.pool));

    expect(processed).toBe(0);
    expect(fake.queries).toHaveLength(1);
    expect(fake.getReleaseCount()).toBe(1);
  });

  it('skips DB document loading when processing delete outbox events', async () => {
    const deleteDocument = vi.fn(async () => ({ taskUid: 11 }));
    const waitForTask = vi.fn(async (taskUid: number) => ({
      status: 'succeeded',
      taskUid,
    }));
    const fake = createFakePool((text) => {
      if (text.includes('pg_try_advisory_lock')) {
        return { rows: [{ locked: true }] };
      }
      if (text.includes('FOR UPDATE SKIP LOCKED')) {
        return {
          rows: [
            {
              id: 7,
              op: 'delete',
              product_id: '11111111-1111-4111-8111-111111111111',
              retry_count: 0,
            },
          ],
        };
      }
      return { rows: [] };
    });
    const throwingDb = {
      select: () => {
        throw new Error('delete op should not query product tables');
      },
    } as unknown as AppDatabase;

    const processed = await processOutboxBatch({
      client: {
        index: () => ({ deleteDocument }),
        tasks: { waitForTask },
      } as unknown as Meilisearch,
      config: CONFIG,
      db: throwingDb,
      pool: fake.pool,
    });

    expect(processed).toBe(1);
    expect(deleteDocument).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111',
    );
    expect(waitForTask).toHaveBeenCalledWith(11, expect.any(Object));
  });
});

describe('processReindexJobs locking', () => {
  it('locks OUTBOX before REINDEX and releases REINDEX before OUTBOX when no job is pending', async () => {
    const fake = createFakePool((text) => {
      if (text.includes('pg_try_advisory_lock')) {
        return { rows: [{ locked: true }] };
      }
      return { rows: [] };
    });

    const processed = await processReindexJobs(
      reindexDeps(fake.pool, { reindexTimeoutMinutes: 15 }),
    );

    expect(processed).toBe(0);
    expect(fake.getReleaseCount()).toBe(1);
    expect(fake.queries.map((query) => query.text.slice(0, 40))).toEqual([
      'SELECT pg_try_advisory_lock($1, $2) AS l',
      'SELECT pg_try_advisory_lock($1, $2) AS l',
      expect.stringContaining('UPDATE search_job'),
      expect.stringContaining('UPDATE search_job'),
      'SELECT pg_advisory_unlock($1, $2)',
      'SELECT pg_advisory_unlock($1, $2)',
    ]);

    const [
      lockOutbox,
      lockReindex,
      reclaim,
      claim,
      unlockReindex,
      unlockOutbox,
    ] = fake.queries;
    expect(lockOutbox?.params).toEqual([SEARCH_LOCK_NAMESPACE, OUTBOX_LOCK_ID]);
    expect(lockReindex?.params).toEqual([
      SEARCH_LOCK_NAMESPACE,
      REINDEX_LOCK_ID,
    ]);

    // 回收超时 running 任务并标记失败。
    expect(reclaim?.text).toMatch(/SET status = 3, finished_at = now\(\)/);
    expect(reclaim?.text).toContain('AND status = 1');
    expect(reclaim?.text).toContain("type = 'reindex'");
    expect(reclaim?.params).toEqual([
      15,
      'reindex job timed out after 15 minutes',
    ]);

    // 只领取 status=0 的 reindex 任务。
    expect(claim?.text).toContain("WHERE type = 'reindex' AND status = 0");
    expect(claim?.text).toContain('FOR UPDATE SKIP LOCKED');

    expect(unlockReindex?.params).toEqual([
      SEARCH_LOCK_NAMESPACE,
      REINDEX_LOCK_ID,
    ]);
    expect(unlockOutbox?.params).toEqual([
      SEARCH_LOCK_NAMESPACE,
      OUTBOX_LOCK_ID,
    ]);
  });

  it('returns 0 without action when the outbox lock is busy', async () => {
    const fake = createFakePool((text) => {
      if (text.includes('pg_try_advisory_lock')) {
        return { rows: [{ locked: false }] };
      }
      return { rows: [] };
    });

    const processed = await processReindexJobs(reindexDeps(fake.pool));

    expect(processed).toBe(0);
    expect(fake.queries).toHaveLength(1);
    expect(fake.queries[0]?.params).toEqual([
      SEARCH_LOCK_NAMESPACE,
      OUTBOX_LOCK_ID,
    ]);
    expect(fake.getReleaseCount()).toBe(1);
  });

  it('releases only the outbox lock when the reindex lock is busy', async () => {
    const fake = createFakePool((text, params) => {
      if (text.includes('pg_try_advisory_lock')) {
        return {
          rows: [{ locked: params?.[1] === OUTBOX_LOCK_ID }],
        };
      }
      return { rows: [] };
    });

    const processed = await processReindexJobs(reindexDeps(fake.pool));

    expect(processed).toBe(0);
    expect(fake.getReleaseCount()).toBe(1);
    expect(fake.queries).toHaveLength(3);
    expect(fake.queries[0]?.params).toEqual([
      SEARCH_LOCK_NAMESPACE,
      OUTBOX_LOCK_ID,
    ]);
    expect(fake.queries[1]?.params).toEqual([
      SEARCH_LOCK_NAMESPACE,
      REINDEX_LOCK_ID,
    ]);
    expect(fake.queries[2]?.text).toContain('pg_advisory_unlock');
    expect(fake.queries[2]?.params).toEqual([
      SEARCH_LOCK_NAMESPACE,
      OUTBOX_LOCK_ID,
    ]);
  });
});

function row(
  id: number,
  overrides: Partial<OutboxCatchupRow> = {},
): OutboxCatchupRow {
  return {
    id,
    op: 'upsert',
    productId: `product-${id}`,
    status: 0,
    version: '2026-01-01T00:00:00.000000',
    ...overrides,
  };
}

describe('outboxCatchupTracker', () => {
  it('re-applies a row when op, status or version changes and skips unchanged rows', () => {
    const tracker = new OutboxCatchupTracker();
    const first = row(1);
    expect(tracker.needsApply(first)).toBe(true);
    tracker.markApplied(first);
    expect(tracker.needsApply({ ...first })).toBe(false);
    expect(tracker.needsApply({ ...first, op: 'delete' })).toBe(true);
    expect(tracker.needsApply({ ...first, status: 3 })).toBe(true);
    expect(tracker.needsApply({ ...first, version: 'v2' })).toBe(true);
    expect(tracker.needsApply(row(2))).toBe(true);
    expect(outboxCatchupSignature(first)).toBe(
      '0|upsert|2026-01-01T00:00:00.000000',
    );
  });
});

describe('replayOutboxCatchup', () => {
  it('pages through rows and stops after a quiet verification pass', async () => {
    const store = [1, 2, 3, 4, 5].map((id) => row(id));
    const cursors: Array<null | number> = [];
    const applied: number[] = [];

    const result = await replayOutboxCatchup({
      applyRow: async (item) => {
        applied.push(item.id);
      },
      fetchPage: async (cursor) => {
        cursors.push(cursor);
        return store
          .filter((item) => cursor === null || item.id > cursor)
          .slice(0, 2);
      },
      pageSize: 2,
    });

    expect(result).toEqual({ applied: 5, passes: 2 });
    expect(applied).toEqual([1, 2, 3, 4, 5]);
    // 第一轮 3 次分页（null,2,4）+ 第三页不足 pageSize 后结束；第二轮验证时 3 次（null,2,4）。
    expect(cursors).toEqual([null, 2, 4, null, 2, 4]);
  });

  it('stops at maxPasses even when rows keep changing (bounded work)', async () => {
    const store = [row(1)];
    let counter = 0;

    const result = await replayOutboxCatchup({
      applyRow: async () => {
        counter += 1;
        store[0] = row(1, { version: `v${counter + 1}` });
      },
      fetchPage: async () => store.map((item) => ({ ...item })),
      maxPasses: 3,
    });

    expect(result).toEqual({ applied: 3, passes: 3 });
  });

  it('does not apply anything when there are no pending or retry rows', async () => {
    let applyCalls = 0;
    const result = await replayOutboxCatchup({
      applyRow: async () => {
        applyCalls += 1;
      },
      fetchPage: async () => [],
    });
    expect(result).toEqual({ applied: 0, passes: 1 });
    expect(applyCalls).toBe(0);
  });
});

function createOutboxDb(rowsRef: { rows: OutboxCatchupRow[] }) {
  let updateCalls = 0;
  const db = {
    execute: () => {
      throw new Error('catch-up must not execute outbox writes');
    },
    insert: () => {
      throw new Error('catch-up must not insert outbox rows');
    },
    select: () => ({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: async () =>
              rowsRef.rows
                .filter((item) => item.status === 0 || item.status === 3)
                .map((item) => ({ ...item })),
          }),
        }),
      }),
    }),
    update: () => {
      updateCalls += 1;
      throw new Error('catch-up must not update outbox rows');
    },
  };
  return {
    db: db as unknown as AppDatabase,
    getUpdateCalls: () => updateCalls,
  };
}

describe('catchUpOutboxToIndex', () => {
  it('applies pending and retry rows without writing outbox and catches in-place API merges', async () => {
    const rowsRef = {
      rows: [
        row(1, { op: 'upsert', status: 0, version: 'v1' }),
        row(2, { op: 'delete', status: 3, version: 'v1' }),
      ],
    };
    const applied: Array<{ id: number; op: string; version: string }> = [];
    const fakeDb = createOutboxDb(rowsRef);

    const result = await catchUpOutboxToIndex(
      fakeDb.db,
      {} as Meilisearch,
      {} as Index,
      {
        applyDocument: async (item) => {
          applied.push({ id: item.id, op: item.op, version: item.version });
          // 模拟追平过程中 API 原地合并了 id=1 的 pending 行（op/created_at 变化）。
          const times = applied.filter((entry) => entry.id === 1).length;
          if (item.id === 1 && times === 1) {
            rowsRef.rows[0] = row(1, {
              op: 'delete',
              status: 0,
              version: 'v2',
            });
          }
        },
      },
    );

    expect(result).toEqual({ applied: 3, passes: 3 });
    expect(applied).toEqual([
      { id: 1, op: 'upsert', version: 'v1' },
      { id: 2, op: 'delete', version: 'v1' },
      { id: 1, op: 'delete', version: 'v2' },
    ]);
    expect(fakeDb.getUpdateCalls()).toBe(0);
  });
});

function apiError(status: number, code: string, message = 'error') {
  return new MeilisearchApiError(new Response(null, { status }), {
    code,
    link: 'https://docs.meilisearch.com/errors',
    message,
    type: 'invalid_request',
  });
}

interface RunReindexDbOptions {
  outboxRows?: OutboxCatchupRow[];
  productRows?: Array<{ id: string }>;
  stateRows?: Array<{ value: string }>;
}

function createRunReindexDb(options: RunReindexDbOptions = {}) {
  const writes: string[] = [];
  let stateRows = options.stateRows ?? [];
  const db = {
    execute: () => {
      throw new Error('runReindex must not execute raw outbox writes');
    },
    insert: () => ({
      values: (value: { value: string }) => ({
        onConflictDoUpdate: async () => {
          writes.push('search_state');
          stateRows = [{ value: value.value }];
        },
      }),
    }),
    select: () => ({
      from: (table: unknown) => {
        if (table === productAttribute) {
          return { orderBy: async () => [] };
        }
        if (table === searchState) {
          return { where: () => ({ limit: async () => stateRows }) };
        }
        if (table === product) {
          return {
            where: () => ({
              orderBy: () => ({
                limit: async () => options.productRows ?? [],
              }),
            }),
          };
        }
        if (table === searchOutbox) {
          return {
            where: () => ({
              orderBy: () => ({
                limit: async () => options.outboxRows ?? [],
              }),
            }),
          };
        }
        throw new Error('unexpected table in fake reindex db');
      },
    }),
    update: () => {
      writes.push('update');
      throw new Error('runReindex must not update any table');
    },
  };
  return { db: db as unknown as AppDatabase, writes };
}

function createRunReindexClient(options: { failSwap?: boolean } = {}) {
  const calls: string[] = [];
  let uid = 0;
  let swapUid = -1;
  const enqueue = (label: string) => {
    uid += 1;
    calls.push(`${label}#${uid}`);
    return { taskUid: uid };
  };
  const desired = buildIndexSettings([], CONFIG.maxTotalHits);
  const baseIndex = {
    getSettings: async () => desired,
    updateSettings: async () => enqueue('updateSettings:base'),
  };
  const targetIndex = {
    updateSettings: async () => enqueue('updateSettings:target'),
    addDocuments: async () => enqueue('addDocuments'),
  };
  const client = {
    createIndex: async (name: string) => enqueue(`createIndex:${name}`),
    deleteIndex: async (name: string) => enqueue(`deleteIndex:${name}`),
    getIndex: async () => baseIndex,
    index: (name: string) =>
      name === CONFIG.indexName ? baseIndex : targetIndex,
    swapIndexes: async () => {
      const task = enqueue('swapIndexes');
      swapUid = task.taskUid;
      return task;
    },
    tasks: {
      waitForTask: async (taskUid: number) => {
        if (options.failSwap && taskUid === swapUid) {
          return {
            error: { message: 'swap failed' },
            status: 'failed',
            taskUid,
          };
        }
        return { status: 'succeeded', taskUid };
      },
    },
  };
  return { calls, client: client as unknown as Meilisearch };
}

describe('runReindex', () => {
  it('creates a temp index with latest settings, swaps, then deletes the old index', async () => {
    const fakeDb = createRunReindexDb();
    const fakeClient = createRunReindexClient();

    await runReindex(
      { client: fakeClient.client, config: CONFIG, db: fakeDb.db },
      7,
    );

    const target = `createIndex:${CONFIG.indexName}_v`;
    expect(fakeClient.calls[0]).toContain(target);
    expect(fakeClient.calls[1]).toMatch(/^updateSettings:target#/);
    expect(fakeClient.calls[2]).toMatch(/^swapIndexes#/);
    const targetName = fakeClient.calls[0]?.split(':')[1]?.split('#')[0];
    expect(targetName).toContain(`${CONFIG.indexName}_v`);
    expect(fakeClient.calls[3]).toBe(
      `deleteIndex:${targetName}#${fakeClient.calls[3]?.split('#')[1]}`,
    );
    expect(
      fakeClient.calls.some((call) => call.startsWith('updateSettings:base')),
    ).toBe(false);
    expect(fakeDb.writes).toEqual(['search_state']);
  });

  it('cleans up the temp index on swap failure and never consumes outbox rows', async () => {
    const fakeDb = createRunReindexDb();
    const fakeClient = createRunReindexClient({ failSwap: true });

    await expect(
      runReindex(
        { client: fakeClient.client, config: CONFIG, db: fakeDb.db },
        8,
      ),
    ).rejects.toThrow('swap failed');

    const targetName = fakeClient.calls
      .find((call) => call.startsWith('createIndex:'))
      ?.split(':')[1]
      ?.split('#')[0];
    expect(targetName).toContain(`${CONFIG.indexName}_v`);
    expect(
      fakeClient.calls.some((call) => call.startsWith('swapIndexes')),
    ).toBe(true);
    expect(
      fakeClient.calls.some((call) =>
        call.startsWith(`deleteIndex:${targetName}`),
      ),
    ).toBe(true);
    // 临时索引被清理，outbox 没有任何 UPDATE/INSERT。
    expect(fakeDb.writes).toEqual(['search_state']);
  });
});

describe('processReindexJobs job failure handling', () => {
  it('marks the claimed job failed, releases locks in reverse order and returns 1', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const fake = createFakePool((text) => {
      if (text.includes('pg_try_advisory_lock')) {
        return { rows: [{ locked: true }] };
      }
      if (text.includes('SET status = 1, started_at = now()')) {
        return { rows: [{ id: 9 }] };
      }
      return { rows: [] };
    });
    let deleteCalls = 0;
    const client = {
      deleteIndex: async () => {
        deleteCalls += 1;
        return { taskUid: 1 };
      },
      getIndex: async () => {
        throw apiError(500, 'internal', 'boom');
      },
      tasks: {
        waitForTask: async (taskUid: number) => ({
          status: 'succeeded',
          taskUid,
        }),
      },
    };
    const db = {
      select: () => ({
        from: () => ({
          orderBy: async () => [],
        }),
      }),
    };

    const processed = await processReindexJobs({
      client: client as unknown as Meilisearch,
      config: CONFIG,
      db: db as unknown as AppDatabase,
      pool: fake.pool,
    });

    expect(processed).toBe(1);
    expect(fake.getReleaseCount()).toBe(1);
    expect(deleteCalls).toBe(1);
    const failureUpdate = fake.queries.find(
      (query, index) =>
        query.text.includes('UPDATE search_job') &&
        query.text.includes('error = $2') &&
        index > 3,
    );
    expect(failureUpdate?.text).toMatch(
      /SET status = 3, finished_at = now\(\)/,
    );
    expect(failureUpdate?.params).toEqual([9, 'boom']);
    const unlocks = fake.queries.filter((query) =>
      query.text.includes('pg_advisory_unlock'),
    );
    expect(unlocks.map((query) => query.params)).toEqual([
      [SEARCH_LOCK_NAMESPACE, REINDEX_LOCK_ID],
      [SEARCH_LOCK_NAMESPACE, OUTBOX_LOCK_ID],
    ]);
    consoleError.mockRestore();
  });
});
