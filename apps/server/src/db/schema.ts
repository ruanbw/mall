import {
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
};

/**
 * 系统用户（后台管理员）。
 * status: 1 启用 / 0 禁用；token_version 变化后旧 access token 立即失效。
 */
export const sysUser = pgTable('sys_user', {
  id: uuid('id').primaryKey().defaultRandom(),
  username: varchar('username', { length: 64 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  realName: varchar('real_name', { length: 64 }).notNull().default(''),
  avatar: text('avatar').notNull().default(''),
  status: smallint('status').notNull().default(1),
  tokenVersion: integer('token_version').notNull().default(0),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  ...timestamps,
});

/** 系统角色 */
export const sysRole = pgTable('sys_role', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 64 }).notNull().unique(),
  name: varchar('name', { length: 64 }).notNull(),
  status: smallint('status').notNull().default(1),
  remark: text('remark').notNull().default(''),
  ...timestamps,
});

/** 系统权限（权限码，如 system:user:list） */
export const sysPermission = pgTable('sys_permission', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 128 }).notNull().unique(),
  name: varchar('name', { length: 64 }).notNull(),
  remark: text('remark').notNull().default(''),
  ...timestamps,
});

export const sysUserRole = pgTable(
  'sys_user_role',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => sysUser.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => sysRole.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.roleId] })],
);

export const sysRolePermission = pgTable(
  'sys_role_permission',
  {
    roleId: uuid('role_id')
      .notNull()
      .references(() => sysRole.id, { onDelete: 'cascade' }),
    permissionId: uuid('permission_id')
      .notNull()
      .references(() => sysPermission.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.roleId, table.permissionId] })],
);

/**
 * 客户端用户（C 端）。当前仅支持用户名 + password，手机号/邮箱等后续再加列。
 * status: 1 启用 / 0 禁用；token_version 变化后旧 access token 立即失效。
 */
export const clientUser = pgTable('client_user', {
  id: uuid('id').primaryKey().defaultRandom(),
  username: varchar('username', { length: 64 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  nickname: varchar('nickname', { length: 64 }).notNull().default(''),
  avatar: text('avatar').notNull().default(''),
  status: smallint('status').notNull().default(1),
  tokenVersion: integer('token_version').notNull().default(0),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  ...timestamps,
});

export type SysUser = typeof sysUser.$inferSelect;
export type ClientUser = typeof clientUser.$inferSelect;
