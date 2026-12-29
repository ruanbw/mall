import type { AppEnv } from '../types.js';

import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';

import { sysUser } from '../db/schema.js';
import { getClientIp } from '../lib/client-ip.js';
import {
  clearRefreshCookie,
  getRefreshCookie,
  setRefreshCookie,
} from '../lib/cookies.js';
import { signAccessToken } from '../lib/jwt.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { getAdminAccess } from '../lib/rbac.js';
import { readJsonObject, readString } from '../lib/request.js';
import { fail, ok } from '../lib/response.js';
import {
  clearLoginFailures,
  consumeAuthIpRateLimit,
  issueRefreshToken,
  MAX_LOGIN_FAILURES,
  reserveLoginAttempt,
  revokeRefreshToken,
  rotateRefreshToken,
} from '../lib/token-store.js';
import { requireAuth } from '../middleware/auth.js';

const BAD_CREDENTIALS = '用户名或password错误';
const UNAUTHORIZED_MESSAGE = '未登录或登录已过期';
const LOGIN_LOCKED_MESSAGE = '登录失败次数过多，请稍后再试';
const RATE_LIMITED_MESSAGE = '请求过于频繁，请稍后再试';

/** 系统用户（后台管理员）认证接口，挂载在 /api/auth */
const authRoutes = new Hono<AppEnv>();

authRoutes.post('/login', async (c) => {
  const body = await readJsonObject(c);
  if (!body) {
    return fail(c, 400, '请求体必须是 JSON 对象');
  }
  const username = readString(body, 'username').trim();
  const password = readString(body, 'password');
  if (!username || !password) {
    return fail(c, 400, '用户名和password不能为空');
  }
  if (username.length > 64 || password.length > 128) {
    return fail(c, 400, BAD_CREDENTIALS);
  }

  const { db, redis } = c.var;

  // 按 IP 限流：在 DB 查询与 scrypt 之前消耗一次配额；Redis 异常直接失败（不继续昂贵计算）
  const ipLimit = await consumeAuthIpRateLimit(
    redis,
    'admin',
    'login',
    getClientIp(c),
  );
  if (!ipLimit.allowed) {
    return fail(c, 429, RATE_LIMITED_MESSAGE);
  }

  // 在任何 DB 查询/scrypt 之前原子预占一次尝试（INCR+EXPIRE），第 6 次起返回 429
  const attempt = await reserveLoginAttempt(redis, 'admin', username);
  if (attempt > MAX_LOGIN_FAILURES) {
    return fail(c, 429, LOGIN_LOCKED_MESSAGE);
  }

  const [user] = await db
    .select()
    .from(sysUser)
    .where(eq(sysUser.username, username))
    .limit(1);

  if (!user) {
    // 对齐「用户不存在」时的耗时，降低用户名枚举风险；失败计数已由预占完成
    await hashPassword(password);
    return fail(c, 403, BAD_CREDENTIALS);
  }

  const passwordOk = await verifyPassword(password, user.passwordHash);
  if (!passwordOk) {
    return fail(c, 403, BAD_CREDENTIALS);
  }
  if (user.status !== 1) {
    return fail(c, 403, '账号已被禁用');
  }

  // 条件更新登录时间（校验仍启用且 tokenVersion 未变化），防止并发禁用/改密/删号后仍签发会话，
  // 且先完成写库再清除失败计数与签发令牌。
  const now = new Date();
  const [updated] = await db
    .update(sysUser)
    .set({ lastLoginAt: now, updatedAt: now })
    .where(
      and(
        eq(sysUser.id, user.id),
        eq(sysUser.status, 1),
        eq(sysUser.tokenVersion, user.tokenVersion),
      ),
    )
    .returning({ id: sysUser.id });
  if (!updated) {
    return fail(c, 403, '账号状态已变更，请重新登录');
  }

  await clearLoginFailures(redis, 'admin', username);

  const refresh = await issueRefreshToken(
    redis,
    'admin',
    user.id,
    user.tokenVersion,
  );
  const accessToken = await signAccessToken(
    'admin',
    user.id,
    user.tokenVersion,
  );
  setRefreshCookie(c, 'admin', refresh.token);

  return ok(c, { accessToken });
});

/**
 * 刷新 access token。按 Vben 前端 baseRequestClient 约定，成功时直接返回
 * 新 token 的 JSON 字符串（裸 body），不包 { code, data }。
 */
authRoutes.post('/refresh', async (c) => {
  const token = getRefreshCookie(c, 'admin');
  if (!token) {
    return fail(c, 401, UNAUTHORIZED_MESSAGE);
  }
  const rotated = await rotateRefreshToken(c.var.redis, 'admin', token);
  if (rotated.status === 'reused-grace') {
    // 并发刷新宽限期：另一并发请求刚把旧 token 轮换并下发新 Cookie，
    // 这里只返回 401，不清 Cookie，避免把刚下发的新 Cookie 清掉。
    return fail(c, 401, UNAUTHORIZED_MESSAGE);
  }
  if (rotated.status !== 'ok') {
    // reused（超期重放，会话族已在脚本内吊销）或 invalid：清 Cookie
    clearRefreshCookie(c, 'admin');
    return fail(c, 401, UNAUTHORIZED_MESSAGE);
  }
  const [user] = await c.var.db
    .select()
    .from(sysUser)
    .where(eq(sysUser.id, rotated.userId))
    .limit(1);
  if (
    !user ||
    user.status !== 1 ||
    user.tokenVersion !== rotated.tokenVersion
  ) {
    try {
      await revokeRefreshToken(c.var.redis, 'admin', rotated.token);
    } finally {
      clearRefreshCookie(c, 'admin');
    }
    return fail(c, 401, UNAUTHORIZED_MESSAGE);
  }
  setRefreshCookie(c, 'admin', rotated.token);
  const accessToken = await signAccessToken(
    'admin',
    user.id,
    user.tokenVersion,
  );
  return c.json(accessToken);
});

authRoutes.post('/logout', async (c) => {
  const token = getRefreshCookie(c, 'admin');
  try {
    if (token) {
      // 当前 token 与已轮换的旧 token 都能定位并吊销同一会话族
      await revokeRefreshToken(c.var.redis, 'admin', token);
    }
  } finally {
    // Redis 异常时也清 Cookie，然后让错误继续抛出（由全局 onError 返回 500）
    clearRefreshCookie(c, 'admin');
  }
  return ok(c, '');
});

authRoutes.get('/codes', requireAuth('admin'), async (c) => {
  const access = await getAdminAccess(c.var.db, c.get('adminUser').id);
  return ok(c, access.codes);
});

export { authRoutes };
