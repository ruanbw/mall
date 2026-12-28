import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';

import type { AppEnv } from '../../types.js';

import { and, count, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';

import { clientUser } from '../../db/schema.js';
import { hashPassword } from '../../lib/password.js';
import { isUniqueViolation } from '../../lib/pg-error.js';
import { readJsonObject } from '../../lib/request.js';
import { fail, ok } from '../../lib/response.js';
import {
  clientUserCreateSchema,
  clientUserListQuerySchema,
  clientUserUpdateSchema,
  DUPLICATE_USERNAME_MESSAGE,
  firstZodError,
  idSchema,
  likeContainsPattern,
  pageOffset,
  resolveNickname,
  revokeSessionsBestEffort,
  shouldRevokeSessions,
  toClientUserItem,
  USER_NOT_FOUND_MESSAGE,
  USERNAME_IMMUTABLE_MESSAGE,
} from '../../lib/system-user.js';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/permission.js';

/** 客户端用户公开列（绝不查询 passwordHash / tokenVersion） */
const clientUserColumns = {
  id: clientUser.id,
  username: clientUser.username,
  nickname: clientUser.nickname,
  avatar: clientUser.avatar,
  status: clientUser.status,
  lastLoginAt: clientUser.lastLoginAt,
  createdAt: clientUser.createdAt,
  updatedAt: clientUser.updatedAt,
};

/** 客户端用户管理接口（挂载在 /api/system，权限 system:client-user:*） */
const clientUserRoutes = new Hono<AppEnv>();

clientUserRoutes.get(
  '/client-users',
  requireAuth('admin'),
  requirePermission('system:client-user:list'),
  async (c) => {
    const parsed = clientUserListQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      return fail(c, 400, firstZodError(parsed.error));
    }
    const { keyword, page, pageSize, status } = parsed.data;
    const pattern = keyword ? likeContainsPattern(keyword) : undefined;
    const where = and(
      pattern
        ? or(
            ilike(clientUser.username, pattern),
            ilike(clientUser.nickname, pattern),
          )
        : undefined,
      status === undefined ? undefined : eq(clientUser.status, Number(status)),
    );

    const result = await c.var.db.transaction(async (tx) => {
      const rows = await tx
        .select(clientUserColumns)
        .from(clientUser)
        .where(where)
        .orderBy(desc(clientUser.createdAt), desc(clientUser.id))
        .limit(pageSize)
        .offset(pageOffset(page, pageSize));
      const totalRows = await tx
        .select({ value: count() })
        .from(clientUser)
        .where(where);
      return {
        items: rows.map((row) => toClientUserItem(row)),
        total: totalRows[0]?.value ?? 0,
        page,
        pageSize,
      };
    });

    return ok(c, result);
  },
);

clientUserRoutes.get(
  '/client-users/:id',
  requireAuth('admin'),
  requirePermission('system:client-user:list'),
  async (c) => {
    const idParsed = idSchema.safeParse(c.req.param('id'));
    if (!idParsed.success) {
      return fail(c, 400, firstZodError(idParsed.error));
    }
    const item = await c.var.db.transaction(async (tx) => {
      const [row] = await tx
        .select(clientUserColumns)
        .from(clientUser)
        .where(eq(clientUser.id, idParsed.data))
        .limit(1);
      return row ? toClientUserItem(row) : null;
    });
    if (!item) {
      return fail(c, 404, USER_NOT_FOUND_MESSAGE);
    }
    return ok(c, item);
  },
);

clientUserRoutes.post(
  '/client-users',
  requireAuth('admin'),
  requirePermission('system:client-user:create'),
  async (c) => {
    const body = await readJsonObject(c);
    if (!body) {
      return fail(c, 400, '请求体必须是 JSON 对象');
    }
    const parsed = clientUserCreateSchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, firstZodError(parsed.error));
    }
    const { avatar, nickname, password, status, username } = parsed.data;
    const passwordHash = await hashPassword(password);

    try {
      const created = await c.var.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(clientUser)
          .values({
            username,
            passwordHash,
            nickname: resolveNickname(nickname, username),
            avatar: avatar ?? '',
            status,
          })
          .returning(clientUserColumns);
        if (!row) {
          throw new Error('failed to create client user');
        }
        return toClientUserItem(row);
      });
      return ok(c, created);
    } catch (error) {
      if (isUniqueViolation(error)) {
        return fail(c, 409, DUPLICATE_USERNAME_MESSAGE);
      }
      throw error;
    }
  },
);

clientUserRoutes.put(
  '/client-users/:id',
  requireAuth('admin'),
  requirePermission('system:client-user:update'),
  async (c) => {
    const idParsed = idSchema.safeParse(c.req.param('id'));
    if (!idParsed.success) {
      return fail(c, 400, firstZodError(idParsed.error));
    }
    const id = idParsed.data;
    const body = await readJsonObject(c);
    if (!body) {
      return fail(c, 400, '请求体必须是 JSON 对象');
    }
    const parsed = clientUserUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, firstZodError(parsed.error));
    }
    // username 不可修改：显式拒绝而不是静默忽略
    if (Object.hasOwn(body, 'username')) {
      return fail(c, 400, USERNAME_IMMUTABLE_MESSAGE);
    }
    const { avatar, nickname, password, status } = parsed.data;
    const passwordHash =
      password === undefined ? undefined : await hashPassword(password);
    // 禁用账号或重置 password：递增 tokenVersion 并在提交后吊销全部会话
    const revoke = shouldRevokeSessions({
      passwordProvided: password !== undefined,
      status,
    });

    const result = await c.var.db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: clientUser.id,
          status: clientUser.status,
          username: clientUser.username,
        })
        .from(clientUser)
        .where(eq(clientUser.id, id))
        .for('update');
      if (!existing) {
        return null;
      }

      const updates: PgUpdateSetSource<typeof clientUser> = {};
      if (nickname !== undefined) {
        // 昵称留空（'' / null / 纯空白）回落到用户名
        updates.nickname = resolveNickname(nickname, existing.username);
      }
      if (avatar !== undefined) {
        updates.avatar = avatar ?? '';
      }
      if (status !== undefined) {
        updates.status = status;
      }
      if (passwordHash !== undefined) {
        updates.passwordHash = passwordHash;
      }
      if (revoke) {
        updates.tokenVersion = sql`${clientUser.tokenVersion} + 1`;
      }
      if (Object.keys(updates).length > 0) {
        updates.updatedAt = new Date();
        await tx.update(clientUser).set(updates).where(eq(clientUser.id, id));
      }

      const [row] = await tx
        .select(clientUserColumns)
        .from(clientUser)
        .where(eq(clientUser.id, id))
        .limit(1);
      if (!row) {
        throw new Error('failed to reload client user');
      }
      return toClientUserItem(row);
    });

    if (!result) {
      return fail(c, 404, USER_NOT_FOUND_MESSAGE);
    }
    if (revoke) {
      // DB 已提交：tokenVersion 递增已阻断旧 access / refresh；Redis 清理失败只记日志
      await revokeSessionsBestEffort(c.var.redis, 'client', id);
    }
    return ok(c, result);
  },
);

clientUserRoutes.delete(
  '/client-users/:id',
  requireAuth('admin'),
  requirePermission('system:client-user:delete'),
  async (c) => {
    const idParsed = idSchema.safeParse(c.req.param('id'));
    if (!idParsed.success) {
      return fail(c, 400, firstZodError(idParsed.error));
    }
    const id = idParsed.data;

    const deleted = await c.var.db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: clientUser.id })
        .from(clientUser)
        .where(eq(clientUser.id, id))
        .for('update');
      if (!existing) {
        return false;
      }
      await tx.delete(clientUser).where(eq(clientUser.id, id));
      return true;
    });
    if (!deleted) {
      return fail(c, 404, USER_NOT_FOUND_MESSAGE);
    }
    // 删除后清理其全部 refresh 会话（access token 已因用户不存在被拒绝）
    await revokeSessionsBestEffort(c.var.redis, 'client', id);
    return ok(c, { id });
  },
);

export { clientUserRoutes };
