import type { SeedUserConfig } from '../lib/seed-config.js';

import process from 'node:process';

import { eq } from 'drizzle-orm';

import { hashPassword } from '../lib/password.js';
import { resolveSeedConfig } from '../lib/seed-config.js';
import { closeDb, db } from './client.js';
import {
  clientUser,
  sysPermission,
  sysRole,
  sysRolePermission,
  sysUser,
  sysUserRole,
} from './schema.js';

const PERMISSIONS: Array<{ code: string; name: string }> = [
  { code: 'system:user:list', name: '用户查询' },
  { code: 'system:user:create', name: '用户新增' },
  { code: 'system:user:update', name: '用户修改' },
  { code: 'system:user:delete', name: '用户删除' },
  { code: 'system:role:list', name: '角色查询' },
  { code: 'system:role:create', name: '角色新增' },
  { code: 'system:role:update', name: '角色修改' },
  { code: 'system:role:delete', name: '角色删除' },
  { code: 'system:permission:list', name: '权限查询' },
  { code: 'system:client-user:list', name: '客户端用户查询' },
  { code: 'system:client-user:create', name: '客户端用户新增' },
  { code: 'system:client-user:update', name: '客户端用户修改' },
  { code: 'system:client-user:delete', name: '客户端用户删除' },
  { code: 'product:brand:list', name: '品牌查询' },
  { code: 'product:brand:create', name: '品牌新增' },
  { code: 'product:brand:update', name: '品牌修改' },
  { code: 'product:brand:delete', name: '品牌删除' },
  { code: 'product:category:list', name: '分类查询' },
  { code: 'product:category:create', name: '分类新增' },
  { code: 'product:category:update', name: '分类修改' },
  { code: 'product:category:delete', name: '分类删除' },
  { code: 'product:attribute:list', name: '属性查询' },
  { code: 'product:attribute:create', name: '属性新增' },
  { code: 'product:attribute:update', name: '属性修改' },
  { code: 'product:attribute:delete', name: '属性删除' },
  { code: 'product:product:list', name: '商品查询' },
  { code: 'product:product:create', name: '商品新增' },
  { code: 'product:product:update', name: '商品修改' },
  { code: 'product:product:delete', name: '商品删除' },
  { code: 'product:search:reindex', name: '商品搜索重建' },
  { code: 'storage:upload', name: '图片上传' },
];

const ROLE_NAMES: Record<string, string> = {
  super: '超级管理员',
  admin: '管理员',
};

/** '*' 表示授予全部权限 */
const ROLE_PERMISSION_CODES: Record<string, '*' | string[]> = {
  super: '*',
  admin: [
    'system:user:list',
    'system:role:list',
    'system:permission:list',
    'system:client-user:list',
    'product:brand:list',
    'product:category:list',
    'product:attribute:list',
    'product:product:list',
  ],
};

async function ensurePermissions() {
  for (const permission of PERMISSIONS) {
    await db
      .insert(sysPermission)
      .values(permission)
      .onConflictDoUpdate({
        target: sysPermission.code,
        set: { name: permission.name },
      });
  }
  const rows = await db.select().from(sysPermission);
  return new Map(rows.map((row) => [row.code, row]));
}

async function ensureRoles() {
  for (const [code, name] of Object.entries(ROLE_NAMES)) {
    await db
      .insert(sysRole)
      .values({ code, name })
      .onConflictDoUpdate({ target: sysRole.code, set: { name } });
  }
  const rows = await db.select().from(sysRole);
  return new Map(rows.map((row) => [row.code, row]));
}

async function ensureRolePermissions(
  permissionMap: Awaited<ReturnType<typeof ensurePermissions>>,
  roleMap: Awaited<ReturnType<typeof ensureRoles>>,
) {
  for (const [roleCode, codes] of Object.entries(ROLE_PERMISSION_CODES)) {
    const role = roleMap.get(roleCode);
    if (!role) {
      continue;
    }
    const targetCodes =
      codes === '*' ? PERMISSIONS.map((item) => item.code) : codes;
    for (const code of targetCodes) {
      const permission = permissionMap.get(code);
      if (!permission) {
        continue;
      }
      await db
        .insert(sysRolePermission)
        .values({ roleId: role.id, permissionId: permission.id })
        .onConflictDoNothing();
    }
  }
}

async function ensureAdminUser(superRoleId: string, config: SeedUserConfig) {
  const { password, username } = config;

  const [existing] = await db
    .select({ id: sysUser.id })
    .from(sysUser)
    .where(eq(sysUser.username, username))
    .limit(1);

  let created = false;
  let userId: string;
  if (existing) {
    userId = existing.id;
  } else {
    const [row] = await db
      .insert(sysUser)
      .values({
        username,
        passwordHash: await hashPassword(password),
        realName: '超级管理员',
      })
      .returning({ id: sysUser.id });
    if (!row) {
      throw new Error('failed to create admin user');
    }
    userId = row.id;
    created = true;
  }

  await db
    .insert(sysUserRole)
    .values({ userId, roleId: superRoleId })
    .onConflictDoNothing();

  return { created, username };
}

async function ensureDemoClientUser(config: null | SeedUserConfig) {
  if (!config) {
    return null;
  }
  const { password, username } = config;

  const [existing] = await db
    .select({ id: clientUser.id })
    .from(clientUser)
    .where(eq(clientUser.username, username))
    .limit(1);
  if (existing) {
    return { created: false, username };
  }

  const [row] = await db
    .insert(clientUser)
    .values({
      username,
      passwordHash: await hashPassword(password),
      nickname: username,
    })
    .returning({ id: clientUser.id });
  if (!row) {
    throw new Error('failed to create client user');
  }
  return { created: true, username };
}

async function main() {
  // 先校验种子配置（生产要求显式强口令），失败时在写库前就退出
  const seed = resolveSeedConfig(process.env);

  const permissionMap = await ensurePermissions();
  const roleMap = await ensureRoles();
  await ensureRolePermissions(permissionMap, roleMap);

  const superRole = roleMap.get('super');
  if (!superRole) {
    throw new Error('super role is missing');
  }
  const admin = await ensureAdminUser(superRole.id, seed.admin);
  const client = await ensureDemoClientUser(seed.client);

  console.log(
    `权限 ${PERMISSIONS.length} 条，角色 ${Object.keys(ROLE_NAMES).length} 个`,
  );
  console.log(
    `系统用户 ${admin.username}: ${admin.created ? '已创建' : '已存在（跳过）'}`,
  );
  if (client) {
    console.log(
      `客户端用户 ${client.username}: ${client.created ? '已创建' : '已存在（跳过）'}`,
    );
  }
}

try {
  await main();
} catch (error) {
  // 只打印错误信息，避免把 env 中的口令等敏感值带进日志
  console.error(
    '[seed] failed',
    error instanceof Error ? error.message : error,
  );
  process.exitCode = 1;
} finally {
  await closeDb();
}
