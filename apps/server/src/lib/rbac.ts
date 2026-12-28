import type { AppDatabase } from '../db/client.js';

import { and, eq } from 'drizzle-orm';

import {
  sysPermission,
  sysRole,
  sysRolePermission,
  sysUserRole,
} from '../db/schema.js';

export interface AdminAccess {
  codes: string[];
  roles: string[];
}

type DbExecutor =
  | AppDatabase
  | Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

const SUPER_ROLE = 'super';

/**
 * 查询系统用户的角色码与权限码。
 * - 拥有启用的 super 角色：返回全部权限码（Vben 前端的 hasAccessByCodes 不支持 * 通配符）；
 * - 其它情况：返回其启用角色关联的权限码去重列表。
 */
export async function getAdminAccess(
  db: DbExecutor,
  userId: string,
): Promise<AdminAccess> {
  const roleRows = await db
    .select({ code: sysRole.code })
    .from(sysUserRole)
    .innerJoin(sysRole, eq(sysRole.id, sysUserRole.roleId))
    .where(and(eq(sysUserRole.userId, userId), eq(sysRole.status, 1)));
  const roles = [...new Set(roleRows.map((row) => row.code))];

  if (roles.includes(SUPER_ROLE)) {
    const allPermissions = await db
      .select({ code: sysPermission.code })
      .from(sysPermission);
    return { codes: allPermissions.map((row) => row.code), roles };
  }

  if (roles.length === 0) {
    return { codes: [], roles };
  }

  const permissionRows = await db
    .selectDistinct({ code: sysPermission.code })
    .from(sysUserRole)
    .innerJoin(sysRole, eq(sysRole.id, sysUserRole.roleId))
    .innerJoin(sysRolePermission, eq(sysRolePermission.roleId, sysRole.id))
    .innerJoin(
      sysPermission,
      eq(sysPermission.id, sysRolePermission.permissionId),
    )
    .where(and(eq(sysUserRole.userId, userId), eq(sysRole.status, 1)));

  return { codes: [...new Set(permissionRows.map((row) => row.code))], roles };
}
