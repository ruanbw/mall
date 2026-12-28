// @vitest-environment node

import type { AppEnv } from '../../types.js';

import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import { systemUserRoutes } from './users.js';

vi.mock('../../lib/token-store.js', () => ({
  revokeAllUserSessions: vi.fn(),
}));

vi.mock('../../middleware/auth.js', () => ({
  requireAuth: () => async (c: any, next: () => Promise<void>) => {
    c.set('adminUser', { id: '99999999-9999-4999-8999-999999999999' });
    await next();
  },
}));

vi.mock('../../middleware/permission.js', () => ({
  requirePermission: () => async (_c: unknown, next: () => Promise<void>) => {
    await next();
  },
}));

const SUPER_ROLE_ID = '11111111-1111-4111-8111-111111111111';

type Chain = Record<string, unknown>;

interface TxSelection {
  [key: string]: unknown;
}

function createApp() {
  // 操作者权限必须在事务内读取：外层 db 故意不提供 select
  let selectCalls = 0;
  const tx = {
    select: (selection: TxSelection) => {
      selectCalls += 1;
      const keys = Object.keys(selection).toSorted();
      if (keys.length === 1 && keys[0] === 'code') {
        // getAdminAccess：操作者已不再拥有 super 角色
        return {
          from: () => ({
            innerJoin: () => ({
              where: () => Promise.resolve([]),
            }),
          }),
        };
      }
      if (keys.length === 1 && keys[0] === 'id') {
        // lockSuperRole
        const chain: Chain = {
          for: () => Promise.resolve([{ id: SUPER_ROLE_ID }]),
          from: () => chain,
          where: () => chain,
        };
        return chain;
      }
      // lockRequestedRoles
      const chain: Chain = {
        for: () =>
          Promise.resolve([
            { code: 'super', id: SUPER_ROLE_ID, name: '超级管理员' },
          ]),
        from: () => chain,
        orderBy: () => chain,
        where: () => chain,
      };
      return chain;
    },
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
  app.route('/system', systemUserRoutes);
  return { app, getSelectCalls: () => selectCalls };
}

describe('system user super privilege check', () => {
  it('resolves operator super access inside the transaction after locking the super role', async () => {
    const { app, getSelectCalls } = createApp();
    const response = await app.request('/system/users', {
      body: JSON.stringify({
        password: 'password123',
        roleIds: [SUPER_ROLE_ID],
        username: 'new_super',
      }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      code: 403,
      message: '只有超级管理员可以分配 super 角色',
    });
    expect(getSelectCalls()).toBe(3);
  });
});
