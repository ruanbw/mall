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

const EXISTING_ATTRIBUTES = [
  { code: 'capacity', inputType: 'number' },
  { code: 'color', inputType: 'enum' },
];

/** 字段名查询直接 await select().from()；按 code 查重则走 where().limit() */
function createSelect(columns: Record<string, unknown>) {
  if ('code' in columns) {
    return {
      from: () => Promise.resolve(EXISTING_ATTRIBUTES),
    };
  }
  const chain = {
    from: () => chain,
    limit: () => Promise.resolve([]),
    where: () => chain,
  };
  return chain;
}

const db = {
  select: createSelect,
  transaction: async <T>(callback: (tx: unknown) => Promise<T>): Promise<T> => {
    const tx = {
      execute: () => Promise.resolve(),
      select: createSelect,
    };
    return callback(tx);
  },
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

describe('attribute search field conflict', () => {
  it('rejects creating an attribute whose search field collides with an existing one', async () => {
    const response = await createApp().request('/attributes', {
      body: JSON.stringify({
        code: 'capacity_min',
        inputType: 'enum',
        name: '容量下限',
        valueSource: 'preset',
      }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 409,
      message:
        '属性「capacity_min」与属性「capacity」的搜索筛选字段冲突，请调整属性编码或输入类型',
    });
  });

  it('rejects creating an attribute whose search field is reserved', async () => {
    const response = await createApp().request('/attributes', {
      body: JSON.stringify({
        code: 'text',
        inputType: 'enum',
        name: '文本',
        valueSource: 'preset',
      }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 409,
      message:
        '属性「text」的搜索筛选字段「attr_text」与系统保留字段冲突，请调整属性编码或输入类型',
    });
  });
});
