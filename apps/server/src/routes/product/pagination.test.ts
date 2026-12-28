// @vitest-environment node

import type { AppEnv } from '../../types.js';

import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import { attributeRoutes } from './attribute.js';
import { brandRoutes } from './brand.js';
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
  app.route('/brands', brandRoutes);
  app.route('/attributes', attributeRoutes);
  app.route('/products', productItemRoutes);
  return app;
}

describe('product list pagination bounds', () => {
  it.each(['/brands', '/attributes', '/products'])(
    'rejects out-of-range page before touching the database on %s',
    async (path) => {
      const response = await createApp().request(`${path}?page=1000001`);

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        code: 400,
        message: '分页参数超出范围',
      });
    },
  );
});
