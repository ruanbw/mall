import type { Redis } from 'ioredis';

import type { ClientUser, SysUser } from '../db/schema.js';
import type { AuthRealm } from './env.js';

import { z } from 'zod';

import { revokeAllUserSessions } from './token-store.js';

/** 用户名：3-32 位字母、数字或下划线（与客户端注册规则一致） */
export const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 64;
export const REAL_NAME_MAX_LENGTH = 64;
export const NICKNAME_MAX_LENGTH = 32;
export const AVATAR_MAX_LENGTH = 512;
export const ROLE_IDS_MAX = 100;
export const KEYWORD_MAX_LENGTH = 64;
export const CLIENT_KEYWORD_MAX_LENGTH = 128;
export const ROLE_CODE_MAX_LENGTH = 64;
/** 页码上限：避免 (page - 1) * pageSize 溢出 bigint / 触发数据库 offset 报错 */
export const PAGE_MAX = 1_000_000;
export const PAGE_SIZE_MAX = 100;
export const DEFAULT_PAGE_SIZE = 20;
export const SUPER_ROLE_CODE = 'super';

export const ROLE_NOT_FOUND_MESSAGE = '包含不存在的角色';
export const DUPLICATE_USERNAME_MESSAGE = '用户名已存在';
export const USER_NOT_FOUND_MESSAGE = '用户不存在';
export const SUPER_ONLY_MESSAGE = '只有超级管理员可以执行该操作';
export const LAST_SUPER_MESSAGE = '至少需要保留一个启用状态的超级管理员';
export const USERNAME_IMMUTABLE_MESSAGE = '用户名不可修改';
export const SELF_DISABLE_MESSAGE = '不能禁用当前登录用户';
export const SELF_DELETE_MESSAGE = '不能删除当前登录用户';

// ==================== zod 校验 schema ====================

const statusSchema = z.union([z.literal(0), z.literal(1)], {
  error: '状态值只能为 0 或 1',
});

export const idSchema = z
  .uuid('ID 格式不合法')
  .transform((value) => value.toLowerCase());

const usernameSchema = z
  .string({ error: '用户名格式不合法' })
  .trim()
  .regex(USERNAME_PATTERN, { error: '用户名需为 3-32 位字母、数字或下划线' });

const passwordSchema = z
  .string({ error: 'password格式不合法' })
  .min(PASSWORD_MIN_LENGTH, { error: 'password长度需为 8-64 位' })
  .max(PASSWORD_MAX_LENGTH, { error: 'password长度需为 8-64 位' });

const realNameSchema = z
  .string({ error: '姓名格式不合法' })
  .trim()
  .max(REAL_NAME_MAX_LENGTH, {
    error: `姓名不能超过 ${REAL_NAME_MAX_LENGTH} 个字符`,
  })
  .nullable();

const nicknameSchema = z
  .string({ error: '昵称格式不合法' })
  .trim()
  .max(NICKNAME_MAX_LENGTH, {
    error: `昵称不能超过 ${NICKNAME_MAX_LENGTH} 个字符`,
  })
  .nullable();

const avatarSchema = z
  .string({ error: '头像格式不合法' })
  .max(AVATAR_MAX_LENGTH, {
    error: `头像不能超过 ${AVATAR_MAX_LENGTH} 个字符`,
  })
  .nullable();

const roleIdsSchema = z
  .array(idSchema, { error: '角色列表格式不合法' })
  .min(1, { error: '至少需要选择一个角色' })
  .max(ROLE_IDS_MAX, { error: `角色数量不能超过 ${ROLE_IDS_MAX} 个` });

const pageSchema = z.coerce
  .number({ error: '分页参数不合法' })
  .int({ error: '分页参数不合法' })
  .min(1, { error: '分页参数不合法' })
  .max(PAGE_MAX, { error: '分页参数超出范围' });

const pageSizeSchema = z.coerce
  .number({ error: '分页参数不合法' })
  .int({ error: '分页参数不合法' })
  .min(1, { error: '分页参数不合法' })
  .max(PAGE_SIZE_MAX, { error: `每页数量不能超过 ${PAGE_SIZE_MAX}` });

const statusQuerySchema = z.enum(['0', '1'], { error: '状态参数不合法' });

export const systemUserListQuerySchema = z.object({
  keyword: z
    .string({ error: '关键词格式不合法' })
    .trim()
    .max(KEYWORD_MAX_LENGTH, {
      error: `关键词不能超过 ${KEYWORD_MAX_LENGTH} 个字符`,
    })
    .optional(),
  status: statusQuerySchema.optional(),
  /** 角色编码（sys_role.code），如 super / admin */
  role: z
    .string({ error: '角色编码格式不合法' })
    .trim()
    .max(ROLE_CODE_MAX_LENGTH, {
      error: `角色编码不能超过 ${ROLE_CODE_MAX_LENGTH} 个字符`,
    })
    .regex(/^[A-Za-z0-9_:-]*$/, { error: '角色编码格式不合法' })
    .optional(),
  page: pageSchema.default(1),
  pageSize: pageSizeSchema.default(DEFAULT_PAGE_SIZE),
});

export const systemUserCreateSchema = z.object({
  username: usernameSchema,
  password: passwordSchema,
  realName: realNameSchema.optional(),
  avatar: avatarSchema.optional(),
  status: statusSchema.default(1),
  roleIds: roleIdsSchema,
});

export const systemUserUpdateSchema = z.object({
  realName: realNameSchema.optional(),
  avatar: avatarSchema.optional(),
  status: statusSchema.optional(),
  roleIds: roleIdsSchema.optional(),
  password: passwordSchema.optional(),
});

export const clientUserListQuerySchema = z.object({
  keyword: z
    .string({ error: '关键词格式不合法' })
    .trim()
    .max(CLIENT_KEYWORD_MAX_LENGTH, {
      error: `关键词不能超过 ${CLIENT_KEYWORD_MAX_LENGTH} 个字符`,
    })
    .optional(),
  status: statusQuerySchema.optional(),
  page: pageSchema.default(1),
  pageSize: pageSizeSchema.default(DEFAULT_PAGE_SIZE),
});

export const clientUserCreateSchema = z.object({
  username: usernameSchema,
  password: passwordSchema,
  nickname: nicknameSchema.optional(),
  avatar: avatarSchema.optional(),
  status: statusSchema.default(1),
});

export const clientUserUpdateSchema = z.object({
  nickname: nicknameSchema.optional(),
  avatar: avatarSchema.optional(),
  status: statusSchema.optional(),
  password: passwordSchema.optional(),
});

/** 取 zod 首个校验错误的可读信息 */
export function firstZodError(error: z.ZodError): string {
  return error.issues[0]?.message ?? '请求参数错误';
}

// ==================== 纯函数工具 ====================

/** 构造 ILIKE 包含匹配模式，转义 %、_ 与反斜杠（避免用户输入被当作通配符） */
export function likeContainsPattern(keyword: string): string {
  const escaped = keyword.replaceAll(/[\\%_]/g, String.raw`\$&`);
  return `%${escaped}%`;
}

/** 角色 ID 去重（保持首次出现顺序） */
export function uniqueIds(ids: readonly string[]): string[] {
  return [...new Set(ids)];
}

/** 判断两个 ID 集合是否相同（忽略顺序与重复） */
export function isSameIdSet(
  a: readonly string[],
  b: readonly string[],
): boolean {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size !== setB.size) {
    return false;
  }
  for (const id of setA) {
    if (!setB.has(id)) {
      return false;
    }
  }
  return true;
}

/**
 * 计算分页偏移量。page / pageSize 已由 schema 限制在安全范围内
 * （page ≤ 1_000_000、pageSize ≤ 100），此处再做防御性校验以防被直接调用时溢出。
 */
export function pageOffset(page: number, pageSize: number): number {
  if (
    !Number.isSafeInteger(page) ||
    !Number.isSafeInteger(pageSize) ||
    page < 1 ||
    pageSize < 1
  ) {
    throw new RangeError('invalid pagination');
  }
  const offset = (page - 1) * pageSize;
  if (!Number.isSafeInteger(offset)) {
    throw new RangeError('pagination offset overflow');
  }
  return offset;
}

/** 操作者是否拥有启用的 super 角色（使用 getAdminAccess 返回的 roles 判断） */
export function isSuperOperator(roleCodes: readonly string[]): boolean {
  return roleCodes.includes(SUPER_ROLE_CODE);
}

/**
 * 判断本次变更是否会移除最后一个「启用状态的 super 用户」。
 * - activeSuperUserIds：变更前所有 status=1 且绑定了 super 角色的用户 id（含目标用户）；
 * - keepsSuperRole：变更后目标用户是否仍绑定 super 角色；
 * - nextStatus：变更后目标用户的状态。
 * 仅当目标用户当前是启用 super，且变更后不再是启用 super，且不存在其他启用 super 时返回 true。
 */
export function wouldRemoveLastActiveSuper(input: {
  activeSuperUserIds: readonly string[];
  keepsSuperRole: boolean;
  nextStatus: number;
  targetUserId: string;
}): boolean {
  const { activeSuperUserIds, keepsSuperRole, nextStatus, targetUserId } =
    input;
  const target = targetUserId.toLowerCase();
  const normalizedActive = activeSuperUserIds.map((id) => id.toLowerCase());
  if (!normalizedActive.includes(target)) {
    return false;
  }
  if (nextStatus === 1 && keepsSuperRole) {
    return false;
  }
  return !normalizedActive.some((id) => id !== target);
}

/** 昵称为空白时回落到用户名 */
export function resolveNickname(
  nickname: null | string | undefined,
  username: string,
): string {
  const trimmed = (nickname ?? '').trim();
  return trimmed || username;
}

/**
 * 本次更新是否需要让该用户已有的会话立即失效。
 * 禁用账号（status=0，即使是重复禁用也幂等处理）或重置 password 都需递增 tokenVersion。
 */
export function shouldRevokeSessions(input: {
  passwordProvided: boolean;
  status?: number;
}): boolean {
  return input.passwordProvided || input.status === 0;
}

/**
 * 在 DB 事务提交后尽力吊销该用户全部 refresh 会话。
 * 此时 tokenVersion 已递增（或用户已删除），旧 access token 已因版本不匹配/用户不存在被拒绝，
 * 旧 refresh 也会因版本不匹配被拒绝；Redis 失败只记录日志，不回滚已提交的 DB，也不向调用方误报失败。
 */
export async function revokeSessionsBestEffort(
  redis: Pick<Redis, 'eval'>,
  realm: AuthRealm,
  userId: string,
): Promise<void> {
  try {
    await revokeAllUserSessions(redis, realm, userId);
  } catch (error) {
    console.error(
      `[system] failed to revoke ${realm} sessions for user ${userId}`,
      error instanceof Error ? error.message : error,
    );
  }
}

// ==================== 响应映射（显式挑选字段，绝不返回 passwordHash / tokenVersion） ====================

export interface RoleOption {
  code: string;
  id: string;
  name: string;
  status: number;
}

export interface RoleBrief {
  code: string;
  id: string;
  name: string;
}

export interface SystemUserItem {
  avatar: string;
  createdAt: Date;
  id: string;
  lastLoginAt: Date | null;
  realName: string;
  roles: RoleBrief[];
  status: number;
  updatedAt: Date;
  username: string;
}

export interface ClientUserItem {
  avatar: string;
  createdAt: Date;
  id: string;
  lastLoginAt: Date | null;
  nickname: string;
  status: number;
  updatedAt: Date;
  username: string;
}

export function toRoleOption(role: RoleOption): RoleOption {
  return {
    id: role.id,
    code: role.code,
    name: role.name,
    status: role.status,
  };
}

export function toSystemUserItem(
  row: Pick<
    SysUser,
    | 'avatar'
    | 'createdAt'
    | 'id'
    | 'lastLoginAt'
    | 'realName'
    | 'status'
    | 'updatedAt'
    | 'username'
  >,
  roles: readonly RoleBrief[],
): SystemUserItem {
  return {
    id: row.id,
    username: row.username,
    realName: row.realName,
    avatar: row.avatar,
    status: row.status,
    roles: roles.map((role) => ({
      id: role.id,
      code: role.code,
      name: role.name,
    })),
    lastLoginAt: row.lastLoginAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toClientUserItem(
  row: Pick<
    ClientUser,
    | 'avatar'
    | 'createdAt'
    | 'id'
    | 'lastLoginAt'
    | 'nickname'
    | 'status'
    | 'updatedAt'
    | 'username'
  >,
): ClientUserItem {
  return {
    id: row.id,
    username: row.username,
    nickname: row.nickname,
    avatar: row.avatar,
    status: row.status,
    lastLoginAt: row.lastLoginAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
