import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';

import type { AppDatabase } from '../../db/client.js';
import type { SysUser } from '../../db/schema.js';
import type { RoleBrief, SystemUserItem } from '../../lib/system-user.js';
import type { AppEnv } from '../../types.js';

import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  or,
  sql,
} from 'drizzle-orm';
import { Hono } from 'hono';

import { sysRole, sysUser, sysUserRole } from '../../db/schema.js';
import { hashPassword } from '../../lib/password.js';
import { isUniqueViolation } from '../../lib/pg-error.js';
import { getAdminAccess } from '../../lib/rbac.js';
import { readJsonObject } from '../../lib/request.js';
import { fail, ok } from '../../lib/response.js';
import {
  DUPLICATE_USERNAME_MESSAGE,
  firstZodError,
  idSchema,
  isSameIdSet,
  isSuperOperator,
  LAST_SUPER_MESSAGE,
  likeContainsPattern,
  pageOffset,
  revokeSessionsBestEffort,
  ROLE_NOT_FOUND_MESSAGE,
  SELF_DELETE_MESSAGE,
  SELF_DISABLE_MESSAGE,
  shouldRevokeSessions,
  SUPER_ROLE_CODE,
  systemUserCreateSchema,
  systemUserListQuerySchema,
  systemUserUpdateSchema,
  toRoleOption,
  toSystemUserItem,
  uniqueIds,
  USER_NOT_FOUND_MESSAGE,
  USERNAME_IMMUTABLE_MESSAGE,
  wouldRemoveLastActiveSuper,
} from '../../lib/system-user.js';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/permission.js';

type DbTx = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];
type RouteErrorStatus = 400 | 401 | 403 | 404 | 409;

/** 路由内可预期的失败（事务内抛出以回滚，外层转成 fail 响应） */
class HttpFail extends Error {
  readonly status: RouteErrorStatus;

  constructor(status: RouteErrorStatus, message: string) {
    super(message);
    this.name = 'HttpFail';
    this.status = status;
  }
}

const UNAUTHORIZED_MESSAGE = '未登录或登录已过期';
const FORBIDDEN_MESSAGE = '没有访问权限';
const NO_ASSIGN_SUPER = '只有超级管理员可以分配 super 角色';
const NO_MODIFY_SUPER = '只有超级管理员可以修改超级管理员用户';
const NO_DELETE_SUPER = '只有超级管理员可以删除超级管理员用户';

/** 系统用户公开列（绝不查询 passwordHash / tokenVersion） */
const userColumns = {
  id: sysUser.id,
  username: sysUser.username,
  realName: sysUser.realName,
  avatar: sysUser.avatar,
  status: sysUser.status,
  lastLoginAt: sysUser.lastLoginAt,
  createdAt: sysUser.createdAt,
  updatedAt: sysUser.updatedAt,
};

const roleBriefColumns = {
  id: sysRole.id,
  code: sysRole.code,
  name: sysRole.name,
};

/**
 * 锁定 super 角色行，作为系统用户写操作（创建/修改/删除）的全局串行化锁。
 * 所有会改变系统用户或其角色绑定的事务都先取这把 FOR UPDATE 锁，从而串行化
 * 「至少保留一个启用 super」判定与角色分配校验，防止并发请求各自放行导致不变量被破坏。
 * 该锁只由低流量的管理端用户写接口竞争，不影响登录等读路径。
 */
async function lockSuperRole(tx: DbTx): Promise<null | { id: string }> {
  const [row] = await tx
    .select({ id: sysRole.id })
    .from(sysRole)
    .where(eq(sysRole.code, SUPER_ROLE_CODE))
    .for('update');
  return row ?? null;
}

/** 校验并锁住（FOR SHARE）请求分配的角色行，防止校验后被并发删除 */
async function lockRequestedRoles(
  tx: DbTx,
  roleIds: readonly string[],
): Promise<RoleBrief[]> {
  return tx
    .select(roleBriefColumns)
    .from(sysRole)
    .where(inArray(sysRole.id, [...roleIds]))
    .orderBy(asc(sysRole.id))
    .for('share');
}

async function loadUserRoles(tx: DbTx, userId: string): Promise<RoleBrief[]> {
  return tx
    .select(roleBriefColumns)
    .from(sysUserRole)
    .innerJoin(sysRole, eq(sysRole.id, sysUserRole.roleId))
    .where(eq(sysUserRole.userId, userId))
    .orderBy(asc(sysRole.code));
}

async function loadSystemUserItem(
  tx: DbTx,
  id: string,
): Promise<null | SystemUserItem> {
  const [row] = await tx
    .select(userColumns)
    .from(sysUser)
    .where(eq(sysUser.id, id))
    .limit(1);
  if (!row) {
    return null;
  }
  const roles = await loadUserRoles(tx, id);
  return toSystemUserItem(row, roles);
}

/** 当前所有「启用状态且绑定 super 角色」的系统用户 id（含目标用户） */
async function loadActiveSuperUserIds(tx: DbTx): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ id: sysUser.id })
    .from(sysUser)
    .innerJoin(sysUserRole, eq(sysUserRole.userId, sysUser.id))
    .innerJoin(sysRole, eq(sysRole.id, sysUserRole.roleId))
    .where(
      and(
        eq(sysUser.status, 1),
        eq(sysRole.status, 1),
        eq(sysRole.code, SUPER_ROLE_CODE),
      ),
    );
  return rows.map((row) => row.id);
}

/**
 * 在拿到 super 角色行锁后重新校验操作者账号状态、tokenVersion 与当前权限，
 * 避免并发禁用、改密、删号或撤销角色/权限后仍按锁前鉴权结果完成写入。
 */
async function verifyOperatorInTx(
  tx: DbTx,
  operator: Pick<SysUser, 'id' | 'tokenVersion'>,
  requiredPermission: string,
): Promise<{ isSuper: boolean }> {
  const [freshOperator] = await tx
    .select({
      id: sysUser.id,
      status: sysUser.status,
      tokenVersion: sysUser.tokenVersion,
    })
    .from(sysUser)
    .where(eq(sysUser.id, operator.id))
    .limit(1);
  if (
    !freshOperator ||
    freshOperator.status !== 1 ||
    freshOperator.tokenVersion !== operator.tokenVersion
  ) {
    throw new HttpFail(401, UNAUTHORIZED_MESSAGE);
  }
  const access = await getAdminAccess(tx, operator.id);
  if (!access.codes.includes(requiredPermission)) {
    throw new HttpFail(403, FORBIDDEN_MESSAGE);
  }
  return { isSuper: isSuperOperator(access.roles) };
}

function handleRouteError(c: Parameters<typeof fail>[0], error: unknown) {
  if (error instanceof HttpFail) {
    return fail(c, error.status, error.message);
  }
  if (isUniqueViolation(error)) {
    return fail(c, 409, DUPLICATE_USERNAME_MESSAGE);
  }
  throw error;
}

/** 系统用户与角色选项接口（挂载在 /api/system，权限 system:user:*） */
const systemUserRoutes = new Hono<AppEnv>();

// ==================== 系统用户 ====================

systemUserRoutes.get(
  '/users',
  requireAuth('admin'),
  requirePermission('system:user:list'),
  async (c) => {
    const parsed = systemUserListQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      return fail(c, 400, firstZodError(parsed.error));
    }
    const { keyword, page, pageSize, role, status } = parsed.data;
    const pattern = keyword ? likeContainsPattern(keyword) : undefined;

    const result = await c.var.db.transaction(async (tx) => {
      const where = and(
        pattern
          ? or(
              ilike(sysUser.username, pattern),
              ilike(sysUser.realName, pattern),
            )
          : undefined,
        status === undefined ? undefined : eq(sysUser.status, Number(status)),
        role
          ? exists(
              tx
                .select({ value: sql`1` })
                .from(sysUserRole)
                .innerJoin(sysRole, eq(sysRole.id, sysUserRole.roleId))
                .where(
                  and(
                    eq(sysUserRole.userId, sysUser.id),
                    eq(sysRole.code, role),
                  ),
                ),
            )
          : undefined,
      );

      const rows = await tx
        .select(userColumns)
        .from(sysUser)
        .where(where)
        .orderBy(desc(sysUser.createdAt), desc(sysUser.id))
        .limit(pageSize)
        .offset(pageOffset(page, pageSize));
      const totalRows = await tx
        .select({ value: count() })
        .from(sysUser)
        .where(where);

      const rolesByUser = new Map<string, RoleBrief[]>();
      if (rows.length > 0) {
        const roleRows = await tx
          .select({ userId: sysUserRole.userId, ...roleBriefColumns })
          .from(sysUserRole)
          .innerJoin(sysRole, eq(sysRole.id, sysUserRole.roleId))
          .where(
            inArray(
              sysUserRole.userId,
              rows.map((row) => row.id),
            ),
          )
          .orderBy(asc(sysRole.code));
        for (const roleRow of roleRows) {
          const list = rolesByUser.get(roleRow.userId);
          const brief: RoleBrief = {
            id: roleRow.id,
            code: roleRow.code,
            name: roleRow.name,
          };
          if (list) {
            list.push(brief);
          } else {
            rolesByUser.set(roleRow.userId, [brief]);
          }
        }
      }

      return {
        items: rows.map((row) =>
          toSystemUserItem(row, rolesByUser.get(row.id) ?? []),
        ),
        total: totalRows[0]?.value ?? 0,
        page,
        pageSize,
      };
    });

    return ok(c, result);
  },
);

systemUserRoutes.get(
  '/users/:id',
  requireAuth('admin'),
  requirePermission('system:user:list'),
  async (c) => {
    const idParsed = idSchema.safeParse(c.req.param('id'));
    if (!idParsed.success) {
      return fail(c, 400, firstZodError(idParsed.error));
    }
    const item = await c.var.db.transaction((tx) =>
      loadSystemUserItem(tx, idParsed.data),
    );
    if (!item) {
      return fail(c, 404, USER_NOT_FOUND_MESSAGE);
    }
    return ok(c, item);
  },
);

systemUserRoutes.post(
  '/users',
  requireAuth('admin'),
  requirePermission('system:user:create'),
  async (c) => {
    const body = await readJsonObject(c);
    if (!body) {
      return fail(c, 400, '请求体必须是 JSON 对象');
    }
    const parsed = systemUserCreateSchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, firstZodError(parsed.error));
    }
    const { avatar, password, realName, roleIds, status, username } =
      parsed.data;
    const requestedRoleIds = uniqueIds(roleIds);
    const operator = c.get('adminUser');
    // scrypt 较耗时，放在事务外；事务内只做校验与写入
    const passwordHash = await hashPassword(password);

    try {
      const created = await c.var.db.transaction(async (tx) => {
        await lockSuperRole(tx);
        // 在拿到 super 角色行锁后重新校验操作者状态、会话版本与权限
        const { isSuper: operatorIsSuper } = await verifyOperatorInTx(
          tx,
          operator,
          'system:user:create',
        );
        const roles = await lockRequestedRoles(tx, requestedRoleIds);
        if (roles.length !== requestedRoleIds.length) {
          throw new HttpFail(400, ROLE_NOT_FOUND_MESSAGE);
        }
        if (
          !operatorIsSuper &&
          roles.some((role) => role.code === SUPER_ROLE_CODE)
        ) {
          throw new HttpFail(403, NO_ASSIGN_SUPER);
        }

        const [row] = await tx
          .insert(sysUser)
          .values({
            username,
            passwordHash,
            realName: realName ?? '',
            avatar: avatar ?? '',
            status,
          })
          .returning({ id: sysUser.id });
        if (!row) {
          throw new Error('failed to create system user');
        }
        await tx.insert(sysUserRole).values(
          requestedRoleIds.map((roleId) => ({
            userId: row.id,
            roleId,
          })),
        );
        const item = await loadSystemUserItem(tx, row.id);
        if (!item) {
          throw new Error('failed to reload system user');
        }
        return item;
      });
      return ok(c, created);
    } catch (error) {
      return handleRouteError(c, error);
    }
  },
);

systemUserRoutes.put(
  '/users/:id',
  requireAuth('admin'),
  requirePermission('system:user:update'),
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
    const parsed = systemUserUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, firstZodError(parsed.error));
    }
    // username 不可修改：显式拒绝而不是静默忽略，避免调用方误以为已修改
    if (Object.hasOwn(body, 'username')) {
      return fail(c, 400, USERNAME_IMMUTABLE_MESSAGE);
    }
    const { avatar, password, realName, roleIds, status } = parsed.data;
    const requestedRoleIds = roleIds ? uniqueIds(roleIds) : undefined;
    const operator = c.get('adminUser');
    const passwordHash =
      password === undefined ? undefined : await hashPassword(password);
    // 禁用账号或重置 password：递增 tokenVersion 并在提交后吊销全部会话
    const revoke = shouldRevokeSessions({
      passwordProvided: password !== undefined,
      status,
    });

    try {
      const updated = await c.var.db.transaction(async (tx) => {
        await lockSuperRole(tx);
        // 在拿到 super 角色行锁后重新校验操作者状态、会话版本与权限
        const { isSuper: operatorIsSuper } = await verifyOperatorInTx(
          tx,
          operator,
          'system:user:update',
        );
        const [existing] = await tx
          .select({ id: sysUser.id, status: sysUser.status })
          .from(sysUser)
          .where(eq(sysUser.id, id))
          .for('update');
        if (!existing) {
          throw new HttpFail(404, USER_NOT_FOUND_MESSAGE);
        }

        const existingRoles = await loadUserRoles(tx, id);
        const existingRoleIds = existingRoles.map((role) => role.id);
        const hasSuperRole = existingRoles.some(
          (role) => role.code === SUPER_ROLE_CODE,
        );

        // 非 super 操作者不得修改（含重置 password/分配角色）任何 super 用户
        if (!operatorIsSuper && hasSuperRole) {
          throw new HttpFail(403, NO_MODIFY_SUPER);
        }
        // 当前登录用户不能把自己禁用（修改自己 password 允许，会吊销会话）
        if (status === 0 && operator.id === id) {
          throw new HttpFail(400, SELF_DISABLE_MESSAGE);
        }

        let nextRoles: RoleBrief[] | undefined;
        if (requestedRoleIds) {
          nextRoles = await lockRequestedRoles(tx, requestedRoleIds);
          if (nextRoles.length !== requestedRoleIds.length) {
            throw new HttpFail(400, ROLE_NOT_FOUND_MESSAGE);
          }
          // 非 super 操作者不得分配（进而也无法移除）super 角色
          if (
            !operatorIsSuper &&
            nextRoles.some((role) => role.code === SUPER_ROLE_CODE)
          ) {
            throw new HttpFail(403, NO_ASSIGN_SUPER);
          }
        }

        const nextStatus = status ?? existing.status;
        const keepsSuperRole = nextRoles
          ? nextRoles.some((role) => role.code === SUPER_ROLE_CODE)
          : hasSuperRole;
        const removingActiveSuper =
          existing.status === 1 &&
          hasSuperRole &&
          (nextStatus !== 1 || !keepsSuperRole);
        if (removingActiveSuper) {
          const activeSuperUserIds = await loadActiveSuperUserIds(tx);
          if (
            wouldRemoveLastActiveSuper({
              activeSuperUserIds,
              keepsSuperRole,
              nextStatus,
              targetUserId: id,
            })
          ) {
            throw new HttpFail(409, LAST_SUPER_MESSAGE);
          }
        }

        const updates: PgUpdateSetSource<typeof sysUser> = {};
        if (realName !== undefined) {
          updates.realName = realName ?? '';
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
          updates.tokenVersion = sql`${sysUser.tokenVersion} + 1`;
        }
        const rolesChanged =
          requestedRoleIds !== undefined &&
          !isSameIdSet(existingRoleIds, requestedRoleIds);
        if (Object.keys(updates).length > 0 || rolesChanged) {
          updates.updatedAt = new Date();
          await tx.update(sysUser).set(updates).where(eq(sysUser.id, id));
        }
        if (rolesChanged && nextRoles) {
          await tx.delete(sysUserRole).where(eq(sysUserRole.userId, id));
          await tx
            .insert(sysUserRole)
            .values(nextRoles.map((role) => ({ userId: id, roleId: role.id })));
        }

        const item = await loadSystemUserItem(tx, id);
        if (!item) {
          throw new Error('failed to reload system user');
        }
        return item;
      });
      if (revoke) {
        // DB 已提交：tokenVersion 递增已阻断旧 access / refresh；Redis 清理失败只记日志
        await revokeSessionsBestEffort(c.var.redis, 'admin', id);
      }
      return ok(c, updated);
    } catch (error) {
      return handleRouteError(c, error);
    }
  },
);

systemUserRoutes.delete(
  '/users/:id',
  requireAuth('admin'),
  requirePermission('system:user:delete'),
  async (c) => {
    const idParsed = idSchema.safeParse(c.req.param('id'));
    if (!idParsed.success) {
      return fail(c, 400, firstZodError(idParsed.error));
    }
    const id = idParsed.data;
    const operator = c.get('adminUser');

    try {
      const deleted = await c.var.db.transaction(async (tx) => {
        await lockSuperRole(tx);
        // 在拿到 super 角色行锁后重新校验操作者状态、会话版本与权限
        const { isSuper: operatorIsSuper } = await verifyOperatorInTx(
          tx,
          operator,
          'system:user:delete',
        );
        const [existing] = await tx
          .select({ id: sysUser.id, status: sysUser.status })
          .from(sysUser)
          .where(eq(sysUser.id, id))
          .for('update');
        if (!existing) {
          throw new HttpFail(404, USER_NOT_FOUND_MESSAGE);
        }
        if (operator.id === id) {
          throw new HttpFail(400, SELF_DELETE_MESSAGE);
        }
        const existingRoles = await loadUserRoles(tx, id);
        const hasSuperRole = existingRoles.some(
          (role) => role.code === SUPER_ROLE_CODE,
        );
        if (!operatorIsSuper && hasSuperRole) {
          throw new HttpFail(403, NO_DELETE_SUPER);
        }
        if (existing.status === 1 && hasSuperRole) {
          const activeSuperUserIds = await loadActiveSuperUserIds(tx);
          if (
            wouldRemoveLastActiveSuper({
              activeSuperUserIds,
              keepsSuperRole: false,
              nextStatus: 0,
              targetUserId: id,
            })
          ) {
            throw new HttpFail(409, LAST_SUPER_MESSAGE);
          }
        }
        // sys_user_role 通过外键 ON DELETE CASCADE 一并清理
        await tx.delete(sysUser).where(eq(sysUser.id, id));
        return { id };
      });
      // 删除后清理其全部 refresh 会话（access token 已因用户不存在被拒绝）
      await revokeSessionsBestEffort(c.var.redis, 'admin', id);
      return ok(c, deleted);
    } catch (error) {
      return handleRouteError(c, error);
    }
  },
);

// ==================== 角色选项 ====================

systemUserRoutes.get(
  '/roles/options',
  requireAuth('admin'),
  requirePermission('system:user:list'),
  async (c) => {
    const rows = await c.var.db.transaction((tx) =>
      tx
        .select({
          id: sysRole.id,
          code: sysRole.code,
          name: sysRole.name,
          status: sysRole.status,
        })
        .from(sysRole)
        .orderBy(asc(sysRole.code)),
    );
    return ok(
      c,
      rows.map((row) => toRoleOption(row)),
    );
  },
);

export { systemUserRoutes };
