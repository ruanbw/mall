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

const BASE_BODY = {
  brandId: '22222222-2222-4222-8222-222222222222',
  categoryId: '33333333-3333-4333-8333-333333333333',
  name: '测试商品',
  spuCode: 'SPU-SLUG-RETRY',
};

function uniqueViolation(constraint: string): Error {
  return Object.assign(
    new Error('duplicate key value violates unique constraint'),
    {
      code: '23505',
      constraint,
    },
  );
}

function createApp(errorFactory: () => Error) {
  let transactions = 0;
  const db = {
    transaction: async () => {
      transactions += 1;
      throw errorFactory();
    },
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
  return { app, getTransactions: () => transactions };
}

describe('product create slug collision handling', () => {
  it('retries the create transaction when an auto-generated slug collides', async () => {
    const { app, getTransactions } = createApp(() =>
      uniqueViolation('product_slug_unique'),
    );
    const response = await app.request('/products', {
      body: JSON.stringify(BASE_BODY),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 409,
      message: 'Slug 已存在',
    });
    expect(getTransactions()).toBe(3);
  });

  it('does not retry when an explicit slug collides', async () => {
    const { app, getTransactions } = createApp(() =>
      uniqueViolation('product_slug_unique'),
    );
    const response = await app.request('/products', {
      body: JSON.stringify({ ...BASE_BODY, slug: 'explicit-slug' }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });

    expect(response.status).toBe(409);
    expect(getTransactions()).toBe(1);
  });

  it('does not retry non-slug unique violations', async () => {
    const { app, getTransactions } = createApp(() =>
      uniqueViolation('product_spu_code_unique'),
    );
    const response = await app.request('/products', {
      body: JSON.stringify(BASE_BODY),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 409,
      message: 'SPU 编码已存在',
    });
    expect(getTransactions()).toBe(1);
  });
});
