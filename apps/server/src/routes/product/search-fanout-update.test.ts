// @vitest-environment node

import type { AppEnv } from '../../types.js';

import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import { attributeRoutes } from './attribute.js';
import { brandRoutes } from './brand.js';
import { categoryRoutes } from './category.js';

vi.mock('../../middleware/auth.js', () => ({
  requireAuth: () => async (_c: unknown, next: () => Promise<void>) => {
    await next();
  },
}));

vi.mock('../../middleware/permission.js', () => ({
  requirePermission: () => async (_c: unknown, next: () => Promise<void>) => {
    await next();
  },
}));

const ID = '11111111-1111-4111-8111-111111111111';

function sqlText(query: unknown): string {
  const record = query as { queryChunks?: unknown[] };
  if (!Array.isArray(record.queryChunks)) {
    return '';
  }
  return record.queryChunks
    .map((chunk) => {
      if (typeof chunk === 'number' || typeof chunk === 'string') {
        return String(chunk);
      }
      const value = (chunk as { value?: unknown }).value;
      return Array.isArray(value) ? value.join('') : '';
    })
    .join(' ');
}

function createMockDb(options: {
  lockedRow: Record<string, unknown>;
  updatedRow: Record<string, unknown>;
}) {
  const state = {
    executeQueries: [] as string[],
    lockedForUpdate: false,
    outerSelects: 0,
  };
  const outerDb = {
    select: () => {
      state.outerSelects += 1;
      const result = state.outerSelects === 1 ? [{ id: ID }] : [];
      const chain = {
        from: () => chain,
        limit: () => Promise.resolve(result),
        where: () => chain,
      };
      return chain;
    },
  };
  const tx = {
    execute: async (query: unknown) => {
      state.executeQueries.push(sqlText(query));
    },
    select: () => {
      const chain = {
        from: () => chain,
        for: (strength: string) => {
          state.lockedForUpdate = strength === 'update';
          return Promise.resolve([options.lockedRow]);
        },
        where: () => chain,
      };
      return chain;
    },
    update: () => ({
      set: () => ({
        where: () => ({
          returning: () => Promise.resolve([options.updatedRow]),
        }),
      }),
    }),
  };
  const db = {
    ...outerDb,
    transaction: async <T>(callback: (tx: unknown) => Promise<T>): Promise<T> =>
      callback(tx),
  };
  return { db, state };
}

function createApp(path: string, routes: typeof brandRoutes, db: unknown) {
  const app = new Hono<AppEnv>();
  app.onError((_error, c) =>
    c.json({ code: 500, data: null, message: '服务器内部错误' }, 500),
  );
  app.use(async (c, next) => {
    c.set('db', db as never);
    c.set('redis', {} as never);
    await next();
  });
  app.route(path, routes);
  return app;
}

describe('search fan-out on brand/category updates', () => {
  it('enqueues brand products when the locked name differs from the update', async () => {
    const { db, state } = createMockDb({
      lockedRow: { id: ID, name: '最新名称', slug: 'latest' },
      updatedRow: {
        createdAt: new Date(),
        description: '',
        id: ID,
        logoKey: '',
        name: '旧名称',
        slug: 'old',
        sort: 0,
        status: 1,
        updatedAt: new Date(),
      },
    });
    const response = await createApp('/brands', brandRoutes, db).request(
      `/brands/${ID}`,
      {
        body: JSON.stringify({ name: '旧名称' }),
        headers: { 'Content-Type': 'application/json' },
        method: 'PUT',
      },
    );

    expect(response.status).toBe(200);
    expect(state.lockedForUpdate).toBe(true);
    expect(state.executeQueries).toHaveLength(1);
    expect(state.executeQueries[0]).toContain('search_outbox');
    expect(state.executeQueries[0]).toContain('brand_id');
  });

  it('enqueues category products when the locked name differs from the update', async () => {
    const { db, state } = createMockDb({
      lockedRow: { id: ID, name: '最新分类', slug: 'latest' },
      updatedRow: {
        ancestorIds: [ID],
        createdAt: new Date(),
        iconKey: '',
        id: ID,
        isLeaf: true,
        level: 1,
        name: '旧分类',
        parentId: null,
        slug: 'old',
        sort: 0,
        status: 1,
        updatedAt: new Date(),
      },
    });
    const response = await createApp('/categories', categoryRoutes, db).request(
      `/categories/${ID}`,
      {
        body: JSON.stringify({ name: '旧分类' }),
        headers: { 'Content-Type': 'application/json' },
        method: 'PUT',
      },
    );

    expect(response.status).toBe(200);
    expect(state.lockedForUpdate).toBe(true);
    expect(state.executeQueries).toHaveLength(2);
    expect(state.executeQueries[0]).toContain('pg_advisory_xact_lock');
    expect(state.executeQueries[0]).toContain('742002');
    expect(state.executeQueries[1]).toContain('search_outbox');
    expect(state.executeQueries[1]).toContain('category_id');
  });

  it('skips snapshot updates and search fan-out when preset value text and number are unchanged', async () => {
    const VALUE_ID = '22222222-2222-4222-8222-222222222222';
    const makeAttrApp = (nextValueText: string) => {
      const state = {
        executeQueries: [] as string[],
        selectIndex: 0,
        updateCount: 0,
      };
      const tx = {
        execute: async (query: unknown) => {
          state.executeQueries.push(sqlText(query));
        },
        select: () => {
          state.selectIndex += 1;
          if (state.selectIndex === 1) {
            return {
              from: () => ({
                where: () => ({
                  for: () => Promise.resolve([{ id: ID, inputType: 'enum' }]),
                }),
              }),
            };
          }
          if (state.selectIndex === 2) {
            return {
              from: () => ({
                where: () => ({
                  for: () =>
                    Promise.resolve([
                      {
                        id: VALUE_ID,
                        numericValue: null,
                        status: 1,
                        valueText: '红色',
                      },
                    ]),
                }),
              }),
            };
          }
          return {
            from: () => ({
              where: () => ({
                limit: () => Promise.resolve([]),
              }),
            }),
          };
        },
        update: () => {
          state.updateCount += 1;
          return {
            set: () => ({
              where: () => {
                const promise = Promise.resolve([]) as Promise<unknown[]> & {
                  returning: () => Promise<unknown[]>;
                };
                promise.returning = () =>
                  Promise.resolve([
                    {
                      attributeId: ID,
                      id: VALUE_ID,
                      numericValue: null,
                      sort: 5,
                      status: 1,
                      valueText: nextValueText,
                    },
                  ]);
                return promise;
              },
            }),
          };
        },
      };
      const db = {
        transaction: async <T>(
          callback: (tx: unknown) => Promise<T>,
        ): Promise<T> => callback(tx),
      };
      return {
        app: createApp('/attributes', attributeRoutes, db),
        state,
      };
    };

    const sortOnly = makeAttrApp('红色');
    const sortResp = await sortOnly.app.request(
      `/attributes/${ID}/values/${VALUE_ID}`,
      {
        body: JSON.stringify({ sort: 5 }),
        headers: { 'Content-Type': 'application/json' },
        method: 'PUT',
      },
    );
    expect(sortResp.status).toBe(200);
    expect(sortOnly.state.updateCount).toBe(1);
    expect(sortOnly.state.executeQueries).toEqual([]);

    const renamed = makeAttrApp('深红');
    const renameResp = await renamed.app.request(
      `/attributes/${ID}/values/${VALUE_ID}`,
      {
        body: JSON.stringify({ valueText: '深红' }),
        headers: { 'Content-Type': 'application/json' },
        method: 'PUT',
      },
    );
    expect(renameResp.status).toBe(200);
    expect(renamed.state.updateCount).toBe(3);
    expect(renamed.state.executeQueries).toHaveLength(1);
    expect(renamed.state.executeQueries[0]).toContain('search_outbox');
  });
});
