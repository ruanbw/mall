import type { AppEnv } from '../types.js';

import { eq } from 'drizzle-orm';
import { Hono } from 'hono';

import { sysUser } from '../db/schema.js';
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
  isLoginLocked,
  issueRefreshToken,
  recordLoginFailure,
  revokeRefreshToken,
  rotateRefreshToken,
} from '../lib/token-store.js';
import { requireAuth } from '../middleware/auth.js';

const BAD_CREDENTIALS = '用户名或password错误';
const UNAUTHORIZED_MESSAGE = '未登录或登录已过期';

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
  if (await isLoginLocked(redis, 'admin', username)) {
    return fail(c, 429, '登录失败次数过多，请稍后再试');
  }

  const [user] = await db
    .select()
    .from(sysUser)
    .where(eq(sysUser.username, username))
    .limit(1);

  if (!user) {
    // 对齐「用户不存在」时的耗时，降低用户名枚举风险
    await hashPassword(password);
    await recordLoginFailure(redis, 'admin', username);
    return fail(c, 403, BAD_CREDENTIALS);
  }

  const passwordOk = await verifyPassword(password, user.passwordHash);
  if (!passwordOk) {
    await recordLoginFailure(redis, 'admin', username);
    return fail(c, 403, BAD_CREDENTIALS);
  }
  if (user.status !== 1) {
    return fail(c, 403, '账号已被禁用');
  }

  await clearLoginFailures(redis, 'admin', username);
  const refresh = await issueRefreshToken(redis, 'admin', user.id);
  setRefreshCookie(c, 'admin', refresh.token);
  const accessToken = await signAccessToken(
    'admin',
    user.id,
    user.tokenVersion,
  );

  const now = new Date();
  await db
    .update(sysUser)
    .set({ lastLoginAt: now, updatedAt: now })
    .where(eq(sysUser.id, user.id));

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
  if (!rotated) {
    clearRefreshCookie(c, 'admin');
    return fail(c, 401, UNAUTHORIZED_MESSAGE);
  }
  const [user] = await c.var.db
    .select()
    .from(sysUser)
    .where(eq(sysUser.id, rotated.userId))
    .limit(1);
  if (!user || user.status !== 1) {
    await revokeRefreshToken(c.var.redis, 'admin', rotated.token);
    clearRefreshCookie(c, 'admin');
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
  if (token) {
    await revokeRefreshToken(c.var.redis, 'admin', token);
  }
  clearRefreshCookie(c, 'admin');
  return ok(c, '');
});

authRoutes.get('/codes', requireAuth('admin'), async (c) => {
  const access = await getAdminAccess(c.var.db, c.get('adminUser').id);
  return ok(c, access.codes);
});

export { authRoutes };
