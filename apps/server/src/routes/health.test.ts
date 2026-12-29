// @vitest-environment node
import type { AppEnv } from '../types.js';

import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { healthRoutes } from './health.js';

const mocks = vi.hoisted(() => ({
  checkReady: vi.fn(),
  searchHealth: vi.fn(),
}));

vi.mock('../lib/storage/index.js', () => ({
  getStorage: () => ({ checkReady: mocks.checkReady }),
}));
vi.mock('../lib/search/config.js', () => ({
  readSearchConfig: () => ({}),
}));
vi.mock('../lib/search/client.js', () => ({
  createMeiliClient: () => ({ health: mocks.searchHealth }),
}));

function createApp(
  options: { database?: boolean; redis?: boolean | string } = {},
) {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('db', {
      execute: async () => {
        if (options.database === false) {
          throw new Error('database down');
        }
        return [];
      },
    } as unknown as AppEnv['Variables']['db']);
    c.set('redis', {
      ping: async () => {
        if (options.redis === false) {
          throw new Error('redis down');
        }
        return typeof options.redis === 'string' ? options.redis : 'PONG';
      },
    } as unknown as AppEnv['Variables']['redis']);
    await next();
  });
  app.route('/', healthRoutes);
  return app;
}

describe('gET /ready', () => {
  beforeEach(() => {
    mocks.checkReady.mockReset();
    mocks.searchHealth.mockReset();
    mocks.checkReady.mockResolvedValue(undefined);
    mocks.searchHealth.mockResolvedValue({ status: 'available' });
  });

  it('reports ready when all dependencies including storage checkReady pass', async () => {
    const response = await createApp().request('/ready');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: 'ok',
      checks: {
        database: true,
        redis: true,
        storage: true,
        search: true,
      },
    });
    expect(mocks.checkReady).toHaveBeenCalledTimes(1);
  });

  it('returns 503 when storage readiness probe rejects', async () => {
    mocks.checkReady.mockRejectedValueOnce(new Error('bucket missing'));
    const response = await createApp().request('/ready');
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      status: 'unavailable',
      checks: {
        database: true,
        redis: true,
        storage: false,
        search: true,
      },
    });
  });

  it('keeps database and redis checks working', async () => {
    const response = await createApp({
      database: false,
      redis: false,
    }).request('/ready');
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      status: 'unavailable',
      checks: {
        database: false,
        redis: false,
        storage: true,
        search: true,
      },
    });
  });

  it('returns 503 when Meilisearch health status is not available', async () => {
    mocks.searchHealth.mockResolvedValueOnce({ status: 'unavailable' });
    const response = await createApp().request('/ready');
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      status: 'unavailable',
      checks: {
        database: true,
        redis: true,
        storage: true,
        search: false,
      },
    });
  });

  it('returns 503 when Redis ping does not reply with PONG', async () => {
    const response = await createApp({ redis: 'LOADING' }).request('/ready');
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      status: 'unavailable',
      checks: {
        database: true,
        redis: false,
        storage: true,
        search: true,
      },
    });
  });
});
