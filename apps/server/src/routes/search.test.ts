// @vitest-environment node

import type { Redis } from 'ioredis';

import type { AppDatabase } from '../db/client.js';
import type { AppEnv } from '../types.js';

import { createHash } from 'node:crypto';

import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { searchRoutes } from './search.js';

const mocks = vi.hoisted(() => ({
  createMeiliClient: vi.fn(),
}));

vi.mock('../lib/search/client.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../lib/search/client.js')>();
  return { ...actual, createMeiliClient: mocks.createMeiliClient };
});

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

const ATTRIBUTES = [
  { code: 'color', inputType: 'enum' },
  { code: 'material', inputType: 'text' },
];

const ENV_KEYS = [
  'MEILI_MASTER_KEY',
  'MEILI_SEARCH_KEY',
  'MEILI_HOST',
  'NODE_ENV',
  'SEARCH_MAX_TOTAL_HITS',
  'SEARCH_RATE_LIMIT_PER_MIN',
  'TRUST_PROXY_HOPS',
] as const;

describe('gET /api/search/products', () => {
  const originalEnv: Record<string, string | undefined> = {};
  const originalConsoleError = console.error;

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      originalEnv[key] = process.env[key];
      Reflect.deleteProperty(process.env, key);
    }
    process.env.MEILI_SEARCH_KEY = 'readonly-key';
    mocks.createMeiliClient.mockReset();
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (originalEnv[key] === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = originalEnv[key];
      }
    }
    console.error = originalConsoleError;
  });

  function setupSearch(result: Record<string, unknown> = {}) {
    const search = vi.fn(async () => ({
      hits: [{ id: 'p1', name: 'Phone' }],
      estimatedTotalHits: 1,
      processingTimeMs: 2,
      facetDistribution: {
        brand_id: { b1: 1 },
        category_ids: { c1: 1 },
        attr_color: { 红色: 1 },
      },
      ...result,
    }));
    const index = vi.fn(() => ({ search }));
    mocks.createMeiliClient.mockReturnValue({ index });
    return { index, search };
  }

  function createApp(
    options: { evalImpl?: (...args: unknown[]) => unknown } = {},
  ) {
    let dbSelectCalls = 0;
    const evalMock = vi.fn(options.evalImpl ?? (async () => 1));
    const db = {
      select: () => {
        dbSelectCalls += 1;
        return {
          from: () => ({
            where: () => ({
              orderBy: async () => ATTRIBUTES,
            }),
          }),
        };
      },
    };
    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.set('db', db as unknown as AppDatabase);
      c.set('redis', { eval: evalMock } as unknown as Redis);
      await next();
    });
    app.route('/api/search', searchRoutes);
    return {
      app,
      evalMock,
      getDbSelectCalls: () => dbSelectCalls,
    };
  }

  it('searches with only the search key in production and maps filters/facets', async () => {
    process.env.NODE_ENV = 'production';
    const { search } = setupSearch();
    const { app, evalMock, getDbSelectCalls } = createApp();

    const response = await app.request(
      '/api/search/products?q=phone&page=2&pageSize=10&attr_color=red%5C%2Cblue',
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      code: number;
      data: {
        facets: { attributes: Record<string, unknown> };
        items: unknown[];
        page: number;
        total: number;
      };
    };
    expect(body.code).toBe(0);
    expect(body.data.page).toBe(2);
    expect(body.data.total).toBe(1);
    expect(body.data.items).toEqual([{ id: 'p1', name: 'Phone' }]);
    expect(body.data.facets.attributes).toEqual({ color: { 红色: 1 } });
    expect(getDbSelectCalls()).toBe(1);
    expect(search).toHaveBeenCalledWith(
      'phone',
      expect.objectContaining({
        filter: ['attr_color IN ["red,blue"]'],
        limit: 10,
        offset: 10,
      }),
    );
    expect(mocks.createMeiliClient).toHaveBeenCalledWith(
      expect.objectContaining({ masterKey: '', searchKey: 'readonly-key' }),
      'search',
    );
    expect(evalMock).toHaveBeenCalledWith(
      expect.any(String),
      1,
      `mall:search:rl:${sha256('anonymous')}`,
      '60',
    );
  });

  it('returns 503 when production has no search key', async () => {
    process.env.NODE_ENV = 'production';
    process.env.MEILI_MASTER_KEY = '0123456789abcdef';
    delete process.env.MEILI_SEARCH_KEY;
    console.error = vi.fn();
    const { app, getDbSelectCalls } = createApp();

    const response = await app.request('/api/search/products');

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      code: 503,
      data: null,
      message: '搜索服务暂不可用',
    });
    expect(mocks.createMeiliClient).not.toHaveBeenCalled();
    expect(getDbSelectCalls()).toBe(0);
  });

  it('ignores spoofed X-Forwarded-For unless trusted proxy hops are configured', async () => {
    setupSearch();
    const { app, evalMock } = createApp();

    await app.request('/api/search/products', {
      headers: { 'x-forwarded-for': '203.0.113.9' },
    });
    expect(evalMock).toHaveBeenLastCalledWith(
      expect.any(String),
      1,
      `mall:search:rl:${sha256('anonymous')}`,
      '60',
    );

    process.env.TRUST_PROXY_HOPS = '1';
    await app.request('/api/search/products', {
      headers: { 'x-forwarded-for': '203.0.113.9, 198.51.100.20' },
    });
    expect(evalMock).toHaveBeenLastCalledWith(
      expect.any(String),
      1,
      `mall:search:rl:${sha256('198.51.100.20')}`,
      '60',
    );
  });

  it('returns 429 when the IP exceeds the rate limit and skips search', async () => {
    process.env.SEARCH_RATE_LIMIT_PER_MIN = '2';
    const { search } = setupSearch();
    const { app, evalMock, getDbSelectCalls } = createApp({
      evalImpl: async () => 3,
    });

    const response = await app.request('/api/search/products');

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({
      code: 429,
      data: null,
      message: '请求过于频繁，请稍后再试',
    });
    expect(evalMock).toHaveBeenCalledTimes(1);
    expect(getDbSelectCalls()).toBe(0);
    expect(search).not.toHaveBeenCalled();
  });

  it('skips rate limiting and still searches when Redis is unavailable', async () => {
    console.error = vi.fn();
    const { search } = setupSearch();
    const { app } = createApp({
      evalImpl: async () => {
        throw new Error('redis down');
      },
    });

    const response = await app.request('/api/search/products?q=phone');

    expect(response.status).toBe(200);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('rejects pagination windows beyond maxTotalHits with a clear 400', async () => {
    const { search } = setupSearch();
    const { app } = createApp();

    const rejected = await app.request(
      '/api/search/products?page=101&pageSize=100',
    );
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toEqual({
      code: 400,
      data: null,
      message:
        '分页超出最大结果数限制（最多 10000 条），请缩小筛选范围或调整分页',
    });
    expect(search).not.toHaveBeenCalled();

    // 恰好等于上限的最后一页仍可访问。
    const boundary = await app.request(
      '/api/search/products?page=100&pageSize=100',
    );
    expect(boundary.status).toBe(200);
    expect(search).toHaveBeenCalledWith(
      '',
      expect.objectContaining({ limit: 100, offset: 9900 }),
    );
  });

  it('respects SEARCH_MAX_TOTAL_HITS for the pagination check', async () => {
    process.env.SEARCH_MAX_TOTAL_HITS = '50';
    const { search } = setupSearch();
    const { app } = createApp();

    const rejected = await app.request(
      '/api/search/products?page=2&pageSize=30',
    );
    expect(rejected.status).toBe(400);
    expect(((await rejected.json()) as { message: string }).message).toContain(
      '最多 50 条',
    );
    expect(search).not.toHaveBeenCalled();

    const allowed = await app.request(
      '/api/search/products?page=2&pageSize=20',
    );
    expect(allowed.status).toBe(200);
    expect(search).toHaveBeenCalledWith(
      '',
      expect.objectContaining({ limit: 20, offset: 20 }),
    );
  });
});
