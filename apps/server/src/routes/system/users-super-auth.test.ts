// @vitest-environment node

import type { AppEnv } from '../../types.js';

import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';

import { sysPermission } from '../../db/schema.js';
import { revokeAllUserSessions } from '../../lib/token-store.js';
import { systemUserRoutes } from './users.js';

vi.mock('../../lib/token-store.js', () => ({
  revokeAllUserSessions: vi.fn(),
}));

const OPERATOR_ID = '99999999-9999-4999-8999-99999999999a';
const OPERATOR_TOKEN_VERSION = 2;

vi.mock('../../middleware/auth.js', () => ({
  requireAuth: () => async (c: any, next: () => Promise<void>) => {
    c.set('adminUser', {
      id: OPERATOR_ID,
      status: 1,
      tokenVersion: OPERATOR_TOKEN_VERSION,
    });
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

interface OperatorScenario {
  codes?: string[];
  freshOperator?: null | { id: string; status: number; tokenVersion: number };
  roles?: string[];
}

function createCreateApp(scenario: OperatorScenario = {}) {
  // 操作者权限必须在事务内读取：外层 db 故意不提供 select
  let selectCalls = 0;
  const freshOperator =
    scenario.freshOperator === undefined
      ? {
          id: OPERATOR_ID,
          status: 1,
          tokenVersion: OPERATOR_TOKEN_VERSION,
        }
      : scenario.freshOperator;
  const roles = scenario.roles ?? ['admin'];
  const codes = scenario.codes ?? ['system:user:create'];

  const tx = {
    select: (selection: TxSelection) => {
      selectCalls += 1;
      const keys = Object.keys(selection).toSorted();
      if (keys.join(',') === 'id,status,tokenVersion') {
        return {
          from: () => ({
            where: () => ({
              limit: () =>
                Promise.resolve(freshOperator ? [freshOperator] : []),
            }),
          }),
        };
      }
      if (keys.length === 1 && keys[0] === 'code') {
        // getAdminAccess：角色查询或 super 权限查询
        return {
          from: (table: unknown) => {
            if (table === sysPermission) {
              return Promise.resolve(codes.map((code) => ({ code })));
            }
            return {
              innerJoin: () => ({
                where: () => Promise.resolve(roles.map((code) => ({ code }))),
              }),
            };
          },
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
    selectDistinct: () => ({
      from: () => ({
        innerJoin: () => ({
          innerJoin: () => ({
            innerJoin: () => ({
              where: () => Promise.resolve(codes.map((code) => ({ code }))),
            }),
          }),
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
  app.route('/system', systemUserRoutes);
  return { app, getSelectCalls: () => selectCalls };
}

describe('system user super privilege check', () => {
  it('resolves operator super access inside the transaction after locking the super role', async () => {
    const { app, getSelectCalls } = createCreateApp({
      codes: ['system:user:create'],
      roles: ['admin'],
    });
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
    expect(getSelectCalls()).toBe(4);
  });

  it('rejects a concurrently disabled or session-invalidated operator inside the write transaction', async () => {
    for (const freshOperator of [
      null,
      { id: OPERATOR_ID, status: 0, tokenVersion: OPERATOR_TOKEN_VERSION },
      { id: OPERATOR_ID, status: 1, tokenVersion: OPERATOR_TOKEN_VERSION + 1 },
    ]) {
      const { app } = createCreateApp({
        codes: ['system:user:create'],
        freshOperator,
        roles: ['super'],
      });
      const response = await app.request('/system/users', {
        body: JSON.stringify({
          password: 'password123',
          roleIds: [SUPER_ROLE_ID],
          username: 'new_super',
        }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      });

      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({
        code: 401,
        message: '未登录或登录已过期',
      });
    }
  });

  it('rejects an operator whose required permission was revoked concurrently', async () => {
    const { app } = createCreateApp({
      codes: ['system:user:list'],
      roles: ['admin'],
    });
    const response = await app.request('/system/users', {
      body: JSON.stringify({
        password: 'password123',
        roleIds: [SUPER_ROLE_ID],
        username: 'new_user',
      }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      code: 403,
      message: '没有访问权限',
    });
  });

  it('normalizes uppercase user ids so self-delete protection and session revocation still apply', async () => {
    const OTHER_USER_ID = '22222222-2222-4222-8222-22222222222b';
    const makeDeleteApp = (targetId: string) => {
      let selectIndex = 0;
      const tx = {
        delete: () => ({
          where: () => Promise.resolve(),
        }),
        select: () => {
          selectIndex += 1;
          if (selectIndex === 1) {
            // lockSuperRole
            const chain: Chain = {
              for: () => Promise.resolve([{ id: SUPER_ROLE_ID }]),
              from: () => chain,
              where: () => chain,
            };
            return chain;
          }
          if (selectIndex === 2) {
            // verifyOperatorInTx: fresh operator status/tokenVersion
            return {
              from: () => ({
                where: () => ({
                  limit: () =>
                    Promise.resolve([
                      {
                        id: OPERATOR_ID,
                        status: 1,
                        tokenVersion: OPERATOR_TOKEN_VERSION,
                      },
                    ]),
                }),
              }),
            };
          }
          if (selectIndex === 3) {
            // getAdminAccess: super 角色
            return {
              from: () => ({
                innerJoin: () => ({
                  where: () => Promise.resolve([{ code: 'super' }]),
                }),
              }),
            };
          }
          if (selectIndex === 4) {
            // getAdminAccess: all permissions for super
            return {
              from: () => Promise.resolve([{ code: 'system:user:delete' }]),
            };
          }
          if (selectIndex === 5) {
            // load target sysUser FOR UPDATE
            const chain: Chain = {
              for: () => Promise.resolve([{ id: targetId, status: 1 }]),
              from: () => chain,
              where: () => chain,
            };
            return chain;
          }
          // loadUserRoles: 普通角色
          return {
            from: () => ({
              innerJoin: () => ({
                where: () => ({
                  orderBy: () =>
                    Promise.resolve([
                      {
                        code: 'admin',
                        id: '33333333-3333-4333-8333-333333333333',
                        name: '管理员',
                      },
                    ]),
                }),
              }),
            }),
          };
        },
      };
      const db = {
        transaction: async <T>(
          callback: (tx: unknown) => Promise<T>,
        ): Promise<T> => callback(tx),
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
      return app;
    };

    const selfDelete = await makeDeleteApp(OPERATOR_ID).request(
      `/system/users/${OPERATOR_ID.toUpperCase()}`,
      { method: 'DELETE' },
    );
    expect(selfDelete.status).toBe(400);
    expect(await selfDelete.json()).toMatchObject({
      code: 400,
      message: '不能删除当前登录用户',
    });

    vi.mocked(revokeAllUserSessions).mockClear();
    const otherDelete = await makeDeleteApp(OTHER_USER_ID).request(
      `/system/users/${OTHER_USER_ID.toUpperCase()}`,
      { method: 'DELETE' },
    );
    expect(otherDelete.status).toBe(200);
    expect(revokeAllUserSessions).toHaveBeenCalledWith(
      expect.anything(),
      'admin',
      OTHER_USER_ID,
    );
  });
});
