// @vitest-environment node

import type { AppEnv } from '../../types.js';

import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import {
  product,
  productBrand,
  productCategory,
  productSku,
} from '../../db/schema.js';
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
const BRAND_ID = '22222222-2222-4222-8222-222222222222';
const CATEGORY_ID = '33333333-3333-4333-8333-333333333333';

function createStatusApp(options: {
  brandStatus?: number;
  categoryIsLeaf?: boolean;
  categoryStatus?: number;
  skuCount?: number;
}) {
  const state = {
    brandLocked: false,
    categoryLocked: false,
    executeCount: 0,
    updateCalled: false,
  };

  const tx = {
    execute: async () => {
      state.executeCount += 1;
    },
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          let rows: unknown[] = [];
          if (table === product) {
            rows = [
              {
                brandId: BRAND_ID,
                categoryId: CATEGORY_ID,
                id: PRODUCT_ID,
                version: 1,
              },
            ];
          } else if (table === productBrand) {
            rows = [{ id: BRAND_ID, status: options.brandStatus ?? 1 }];
          } else if (table === productCategory) {
            rows = [
              {
                id: CATEGORY_ID,
                isLeaf: options.categoryIsLeaf ?? true,
                status: options.categoryStatus ?? 1,
              },
            ];
          } else if (table === productSku) {
            rows = [{ total: options.skuCount ?? 1 }];
          }
          const promise = Promise.resolve(rows) as Promise<unknown[]> & {
            for: (strength: string) => Promise<unknown[]>;
          };
          promise.for = async (strength: string) => {
            if (table === productBrand && strength === 'share') {
              state.brandLocked = true;
            }
            if (table === productCategory && strength === 'share') {
              state.categoryLocked = true;
            }
            return rows;
          };
          return promise;
        },
      }),
    }),
    update: () => ({
      set: (values: { status?: number }) => ({
        where: () => ({
          returning: async () => {
            state.updateCalled = true;
            return [{ status: values.status ?? 0, version: 2 }];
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
  return { app, state };
}

describe('product status mutation rejects disabled catalog references', () => {
  it('rejects putting a product on sale when its brand is disabled', async () => {
    const { app, state } = createStatusApp({ brandStatus: 0 });
    const response = await app.request(`/products/${PRODUCT_ID}/status`, {
      body: JSON.stringify({ status: 1, version: 1 }),
      headers: { 'Content-Type': 'application/json' },
      method: 'PATCH',
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 400,
      message: '品牌已停用',
    });
    expect(state.updateCalled).toBe(false);
  });

  it('rejects putting a product on sale when its category is disabled', async () => {
    const { app, state } = createStatusApp({ categoryStatus: 0 });
    const response = await app.request(`/products/${PRODUCT_ID}/status`, {
      body: JSON.stringify({ status: 1, version: 1 }),
      headers: { 'Content-Type': 'application/json' },
      method: 'PATCH',
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 400,
      message: '分类已停用',
    });
    expect(state.updateCalled).toBe(false);
  });

  it('rejects putting a product on sale when its category is no longer a leaf', async () => {
    const { app, state } = createStatusApp({ categoryIsLeaf: false });
    const response = await app.request(`/products/${PRODUCT_ID}/status`, {
      body: JSON.stringify({ status: 1, version: 1 }),
      headers: { 'Content-Type': 'application/json' },
      method: 'PATCH',
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 400,
      message: '商品只能挂载叶子分类',
    });
    expect(state.updateCalled).toBe(false);
  });

  it('allows putting a product on sale when brand and category are enabled', async () => {
    const { app, state } = createStatusApp({ skuCount: 1 });
    const response = await app.request(`/products/${PRODUCT_ID}/status`, {
      body: JSON.stringify({ status: 1, version: 1 }),
      headers: { 'Content-Type': 'application/json' },
      method: 'PATCH',
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      code: 0,
      data: { id: PRODUCT_ID, status: 1, version: 2 },
    });
    expect(state.brandLocked).toBe(true);
    expect(state.categoryLocked).toBe(true);
    expect(state.updateCalled).toBe(true);
    expect(state.executeCount).toBe(3);
  });

  it('still allows taking a product off sale when its brand is disabled', async () => {
    const { app, state } = createStatusApp({ brandStatus: 0 });
    const response = await app.request(`/products/${PRODUCT_ID}/status`, {
      body: JSON.stringify({ status: 2, version: 1 }),
      headers: { 'Content-Type': 'application/json' },
      method: 'PATCH',
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      code: 0,
      data: { id: PRODUCT_ID, status: 2, version: 2 },
    });
    expect(state.brandLocked).toBe(false);
    expect(state.updateCalled).toBe(true);
  });
});
