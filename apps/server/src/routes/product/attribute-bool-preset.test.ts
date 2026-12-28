// @vitest-environment node

import type { AppEnv } from '../../types.js';

import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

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

const tx = {
  select: () => ({
    from: () => ({
      where: () => ({
        for: () =>
          Promise.resolve([
            { id: ATTRIBUTE_ID, inputType: 'bool', valueSource: 'preset' },
          ]),
      }),
    }),
  }),
};

const db = {
  transaction: async <T>(callback: (tx: unknown) => Promise<T>): Promise<T> =>
    callback(tx),
};

function createApp() {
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

describe('bool preset value validation', () => {
  it('rejects adding a bool preset value that is not true or false', async () => {
    const response = await createApp().request(
      `/attributes/${ATTRIBUTE_ID}/values`,
      {
        body: JSON.stringify({ valueText: '是' }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      },
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 400,
      message: '布尔属性预设值只能为 true 或 false',
    });
  });
});
