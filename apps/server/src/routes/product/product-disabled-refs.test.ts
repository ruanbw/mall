// @vitest-environment node

import type { AppEnv } from '../../types.js';

import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import { productBrand, productCategory } from '../../db/schema.js';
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

const BRAND_ID = '22222222-2222-4222-8222-222222222222';
const CATEGORY_ID = '33333333-3333-4333-8333-333333333333';

function createApp(options: {
  brandStatus?: number;
  categoryIsLeaf?: boolean;
  categoryStatus?: number;
}) {
  const tx = {
    execute: async () => {},
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          for: async () => {
            if (table === productBrand) {
              return [{ id: BRAND_ID, status: options.brandStatus ?? 1 }];
            }
            if (table === productCategory) {
              return [
                {
                  id: CATEGORY_ID,
                  isLeaf: options.categoryIsLeaf ?? true,
                  status: options.categoryStatus ?? 1,
                },
              ];
            }
            return [];
          },
        }),
      }),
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
  return app;
}

const BASE_BODY = {
  brandId: BRAND_ID,
  categoryId: CATEGORY_ID,
  name: '测试商品',
  spuCode: 'SPU-DISABLED-1',
};

describe('product writes reject disabled catalog references', () => {
  it('rejects a disabled brand on create', async () => {
    const response = await createApp({ brandStatus: 0 }).request('/products', {
      body: JSON.stringify(BASE_BODY),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 400,
      message: '品牌已停用',
    });
  });

  it('rejects a disabled category on create', async () => {
    const response = await createApp({ categoryStatus: 0 }).request(
      '/products',
      {
        body: JSON.stringify(BASE_BODY),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      },
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 400,
      message: '分类已停用',
    });
  });

  it('still rejects a non-leaf category', async () => {
    const response = await createApp({ categoryIsLeaf: false }).request(
      '/products',
      {
        body: JSON.stringify(BASE_BODY),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      },
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 400,
      message: '商品只能挂载叶子分类',
    });
  });
});
