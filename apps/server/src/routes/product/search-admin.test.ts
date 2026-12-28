// @vitest-environment node

import type { Redis } from 'ioredis';

import type { AppDatabase } from '../../db/client.js';
import type { AppEnv } from '../../types.js';

import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { searchJob, searchOutbox } from '../../db/schema.js';
import { searchAdminRoutes } from './search-admin.js';

const mocks = vi.hoisted(() => ({
  createMeiliClient: vi.fn(),
}));

vi.mock('../../lib/search/client.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../lib/search/client.js')>();
  return { ...actual, createMeiliClient: mocks.createMeiliClient };
});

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

const MASTER_KEY = '0123456789abcdef';

const JOBS = [
  {
    createdAt: new Date('2026-01-01T00:00:00Z'),
    error: '',
    finishedAt: null,
    id: 1,
    startedAt: null,
    status: 0,
    type: 'reindex',
  },
];

describe('gET /api/product/search/status', () => {
  const originalEnv = process.env.MEILI_MASTER_KEY;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalConsoleError = console.error;

  beforeEach(() => {
    process.env.MEILI_MASTER_KEY = MASTER_KEY;
    delete process.env.NODE_ENV;
    mocks.createMeiliClient.mockReset();
  });

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.MEILI_MASTER_KEY;
    } else {
      process.env.MEILI_MASTER_KEY = originalEnv;
    }
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
    console.error = originalConsoleError;
  });

  function createApp() {
    const db = {
      select: () => ({
        from: (table: unknown) => {
          if (table === searchOutbox) {
            return {
              groupBy: async () => [
                { status: 0, total: 2 },
                { status: 1, total: 1 },
                { status: 2, total: 3 },
                { status: 3, total: 4 },
                { status: 4, total: 5 },
              ],
            };
          }
          if (table === searchJob) {
            return {
              orderBy: () => ({
                limit: async () => JOBS,
              }),
            };
          }
          throw new Error('unexpected table');
        },
      }),
    };
    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.set('db', db as unknown as AppDatabase);
      c.set('redis', {} as Redis);
      await next();
    });
    app.route('/api/product/search', searchAdminRoutes);
    return app;
  }

  it('fetches index stats with the master key and reports outbox counts', async () => {
    const getStats = vi.fn(async () => ({
      isIndexing: false,
      numberOfDocuments: 42,
    }));
    const index = vi.fn(() => ({ getStats }));
    mocks.createMeiliClient.mockReturnValue({ index });
    const app = createApp();

    const response = await app.request('/api/product/search/status');

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      code: number;
      data: {
        jobs: unknown[];
        meili: {
          available: boolean;
          isIndexing: boolean;
          numberOfDocuments: number;
        };
        outbox: Record<string, number>;
      };
    };
    expect(body.code).toBe(0);
    expect(body.data.meili).toEqual({
      available: true,
      isIndexing: false,
      numberOfDocuments: 42,
    });
    expect(body.data.outbox).toEqual({
      dead: 5,
      done: 3,
      pending: 2,
      processing: 1,
      retry: 4,
    });
    expect(body.data.jobs).toHaveLength(1);
    expect(mocks.createMeiliClient).toHaveBeenCalledWith(
      expect.objectContaining({ masterKey: MASTER_KEY }),
      'master',
    );
    expect(index).toHaveBeenCalledWith('spu_search');
    expect(getStats).toHaveBeenCalledTimes(1);
  });

  it('reports meili unavailable when stats fail', async () => {
    console.error = vi.fn();
    const getStats = vi.fn(async () => {
      throw new Error('unavailable');
    });
    mocks.createMeiliClient.mockReturnValue({
      index: () => ({ getStats }),
    });
    const app = createApp();

    const response = await app.request('/api/product/search/status');

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { meili: { available: boolean } };
    };
    expect(body.data.meili).toEqual({ available: false });
  });
});
