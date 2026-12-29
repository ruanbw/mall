// @vitest-environment node

import type { AppEnv } from '../../types.js';

import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import {
  productAttribute,
  productAttributeValue,
  productAttributeValueRel,
  productCategoryAttribute,
  productSkuSpecValue,
} from '../../db/schema.js';
import { attributeRoutes } from './attribute.js';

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

const ATTRIBUTE_ID = '11111111-1111-4111-8111-111111111111';
const VALUE_ID = '22222222-2222-4222-8222-222222222222';

interface DeleteDbOptions {
  attributeExists?: boolean;
  attributeRelRef?: boolean;
  skuSpecRef?: boolean;
  templateRef?: boolean;
  valueExists?: boolean;
}

function createDb(options: DeleteDbOptions) {
  const state = {
    advisoryLockCalled: false,
    deleteCalled: false,
    lockedTables: [] as string[],
  };

  const tx = {
    delete: () => ({
      where: () => {
        state.deleteCalled = true;
        return Promise.resolve();
      },
    }),
    execute: () => {
      state.advisoryLockCalled = true;
      return Promise.resolve();
    },
    select: () => ({
      from: (table: unknown) => {
        const chain = {
          for: (strength: string) => {
            if (strength === 'update') {
              if (table === productAttribute) {
                state.lockedTables.push('product_attribute');
              } else if (table === productAttributeValue) {
                state.lockedTables.push('product_attribute_value');
              }
            }
            if (table === productAttribute) {
              return Promise.resolve(
                options.attributeExists === false ? [] : [{ id: ATTRIBUTE_ID }],
              );
            }
            if (table === productAttributeValue) {
              return Promise.resolve(
                options.valueExists === false ? [] : [{ id: VALUE_ID }],
              );
            }
            return Promise.resolve([]);
          },
          limit: () => {
            if (table === productCategoryAttribute && options.templateRef) {
              return Promise.resolve([
                { categoryId: '33333333-3333-4333-8333-333333333333' },
              ]);
            }
            if (table === productAttributeValueRel && options.attributeRelRef) {
              return Promise.resolve([
                { id: '44444444-4444-4444-8444-444444444444' },
              ]);
            }
            if (table === productSkuSpecValue && options.skuSpecRef) {
              return Promise.resolve([
                { id: '55555555-5555-4555-8555-555555555555' },
              ]);
            }
            return Promise.resolve([]);
          },
          where: () => chain,
        };
        return chain;
      },
    }),
  };

  return {
    db: {
      transaction: async <T>(
        callback: (tx: unknown) => Promise<T>,
      ): Promise<T> => callback(tx),
    },
    state,
  };
}

function createApp(db: unknown) {
  const app = new Hono<AppEnv>();
  app.onError((_error, c) =>
    c.json({ code: 500, data: null, message: '服务器内部错误' }, 500),
  );
  app.use(async (c, next) => {
    c.set('db', db as never);
    c.set('redis', {} as never);
    await next();
  });
  app.route('/attributes', attributeRoutes);
  return app;
}

describe('attribute and preset value deletion locking', () => {
  it('locks the attribute field namespace and row before rejecting a referenced attribute', async () => {
    const { db, state } = createDb({ templateRef: true });
    const response = await createApp(db).request(
      `/attributes/${ATTRIBUTE_ID}`,
      { method: 'DELETE' },
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 409,
      message: '属性仍被类目模板、商品或 SKU 引用，无法删除',
    });
    expect(state.advisoryLockCalled).toBe(true);
    expect(state.lockedTables).toEqual(['product_attribute']);
    expect(state.deleteCalled).toBe(false);
  });

  it('returns 404 when the attribute disappears before acquiring the row lock', async () => {
    const { db, state } = createDb({ attributeExists: false });
    const response = await createApp(db).request(
      `/attributes/${ATTRIBUTE_ID}`,
      { method: 'DELETE' },
    );

    expect(response.status).toBe(404);
    expect(state.advisoryLockCalled).toBe(true);
    expect(state.deleteCalled).toBe(false);
  });

  it('deletes an unreferenced attribute inside the locked transaction', async () => {
    const { db, state } = createDb({});
    const response = await createApp(db).request(
      `/attributes/${ATTRIBUTE_ID}`,
      { method: 'DELETE' },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      code: 0,
      data: { id: ATTRIBUTE_ID },
    });
    expect(state.advisoryLockCalled).toBe(true);
    expect(state.lockedTables).toEqual(['product_attribute']);
    expect(state.deleteCalled).toBe(true);
  });

  it('locks attribute then preset value before rejecting a referenced preset value', async () => {
    const { db, state } = createDb({ skuSpecRef: true });
    const response = await createApp(db).request(
      `/attributes/${ATTRIBUTE_ID}/values/${VALUE_ID}`,
      { method: 'DELETE' },
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 409,
      message: '属性值已被商品或 SKU 使用，无法删除',
    });
    expect(state.lockedTables).toEqual([
      'product_attribute',
      'product_attribute_value',
    ]);
    expect(state.deleteCalled).toBe(false);
  });

  it('deletes an unreferenced preset value after locking parent attribute and value', async () => {
    const { db, state } = createDb({});
    const response = await createApp(db).request(
      `/attributes/${ATTRIBUTE_ID}/values/${VALUE_ID}`,
      { method: 'DELETE' },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      code: 0,
      data: { id: VALUE_ID },
    });
    expect(state.lockedTables).toEqual([
      'product_attribute',
      'product_attribute_value',
    ]);
    expect(state.deleteCalled).toBe(true);
  });
});
