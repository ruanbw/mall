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

function createApp() {
  const app = new Hono<AppEnv>();
  app.onError((_error, c) =>
    c.json({ code: 500, data: null, message: '服务器内部错误' }, 500),
  );
  app.use(async (c, next) => {
    c.set('db', {} as never);
    c.set('redis', {} as never);
    await next();
  });
  app.route('/products', productItemRoutes);
  return app;
}

const BASE_PRODUCT = {
  brandId: 'brand-1',
  categoryId: 'category-1',
  name: '测试商品',
  spuCode: 'SPU-TEST-1',
};

describe('product description length validation', () => {
  it('rejects a description longer than 10000 characters on create', async () => {
    const response = await createApp().request('/products', {
      body: JSON.stringify({
        ...BASE_PRODUCT,
        description: 'a'.repeat(10_001),
      }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 400,
      message: '商品描述不能超过 10000 个字符',
    });
  });

  it('rejects a description longer than 10000 characters on update', async () => {
    const response = await createApp().request(
      '/products/11111111-1111-4111-8111-111111111111',
      {
        body: JSON.stringify({
          ...BASE_PRODUCT,
          description: 'a'.repeat(10_001),
          version: 1,
        }),
        headers: { 'Content-Type': 'application/json' },
        method: 'PUT',
      },
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 400,
      message: '商品描述不能超过 10000 个字符',
    });
  });
});
