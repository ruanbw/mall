// @vitest-environment node

import type { AppEnv } from '../../types.js';

import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import { product, productBrand } from '../../db/schema.js';
import { brandRoutes } from './brand.js';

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

const BRAND_ID = '11111111-1111-4111-8111-111111111111';

function createDb(options: { brandExists?: boolean; productExists?: boolean }) {
  const state = { deleteCalled: false, lockedForUpdate: false };

  function createSelect() {
    return {
      from: (table: unknown) => {
        const chain = {
          for: (strength: string) => {
            if (table === productBrand && strength === 'update') {
              state.lockedForUpdate = true;
            }
            return Promise.resolve(
              table === productBrand && options.brandExists !== false
                ? [{ id: BRAND_ID }]
                : [],
            );
          },
          limit: () =>
            Promise.resolve(
              table === product && options.productExists
                ? [{ id: '22222222-2222-4222-8222-222222222222' }]
                : [],
            ),
          where: () => chain,
        };
        return chain;
      },
    };
  }

  const tx = {
    delete: () => ({
      where: () => {
        state.deleteCalled = true;
        return Promise.resolve();
      },
    }),
    select: createSelect,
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
  app.route('/brands', brandRoutes);
  return app;
}

describe('brand deletion locking', () => {
  it('locks the brand row and rejects deleting a referenced brand', async () => {
    const { db, state } = createDb({ productExists: true });
    const response = await createApp(db).request(`/brands/${BRAND_ID}`, {
      method: 'DELETE',
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 409,
      message: '品牌仍被商品引用，无法删除',
    });
    expect(state.lockedForUpdate).toBe(true);
    expect(state.deleteCalled).toBe(false);
  });

  it('deletes an unreferenced brand after locking it', async () => {
    const { db, state } = createDb({ productExists: false });
    const response = await createApp(db).request(`/brands/${BRAND_ID}`, {
      method: 'DELETE',
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      code: 0,
      data: { id: BRAND_ID },
    });
    expect(state.lockedForUpdate).toBe(true);
    expect(state.deleteCalled).toBe(true);
  });
});
