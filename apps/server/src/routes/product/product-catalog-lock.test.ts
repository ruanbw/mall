// @vitest-environment node

import type { AppEnv } from '../../types.js';

import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import { productItemRoutes } from './product.js';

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

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';

function createSqlText(query: unknown): string {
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

function createApp() {
  const events: string[] = [];
  const tx = {
    execute: async (query: unknown) => {
      events.push(`execute:${createSqlText(query)}`);
    },
    select: () => ({
      from: () => {
        events.push('select');
        throw new Error('stop after lock acquisition');
      },
    }),
  };
  const db = {
    transaction: async <T>(callback: (tx: unknown) => Promise<T>): Promise<T> =>
      callback(tx),
  };
  const app = new Hono<AppEnv>();
  app.onError((_error, c) =>
    c.json({ code: 500, data: null, message: '服务器内部错误' }, 500),
  );
  app.use(async (c, next) => {
    c.set('db', db as never);
    c.set('redis', {} as never);
    await next();
  });
  app.route('/products', productItemRoutes);
  return { app, events };
}

const BASE_BODY = {
  brandId: '22222222-2222-4222-8222-222222222222',
  categoryId: '33333333-3333-4333-8333-333333333333',
  name: '测试商品',
  spuCode: 'SPU-LOCK-1',
};

describe('product writes serialize with catalog definition writes', () => {
  it('takes shared attribute and category locks before reading on create', async () => {
    const { app, events } = createApp();
    const response = await app.request('/products', {
      body: JSON.stringify(BASE_BODY),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });

    expect(response.status).toBe(500);
    expect(events).toHaveLength(3);
    expect(events[0]).toContain('pg_advisory_xact_lock_shared');
    expect(events[0]).toContain('742003');
    expect(events[1]).toContain('pg_advisory_xact_lock_shared');
    expect(events[1]).toContain('742002');
    expect(events[2]).toBe('select');
  });

  it('takes shared attribute and category locks before locking the product on update', async () => {
    const { app, events } = createApp();
    const response = await app.request(`/products/${PRODUCT_ID}`, {
      body: JSON.stringify({ ...BASE_BODY, version: 1 }),
      headers: { 'Content-Type': 'application/json' },
      method: 'PUT',
    });

    expect(response.status).toBe(500);
    expect(events).toHaveLength(3);
    expect(events[0]).toContain('pg_advisory_xact_lock_shared');
    expect(events[0]).toContain('742003');
    expect(events[1]).toContain('pg_advisory_xact_lock_shared');
    expect(events[1]).toContain('742002');
    expect(events[2]).toBe('select');
  });
});
