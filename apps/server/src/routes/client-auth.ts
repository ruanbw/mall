import type { AppEnv } from '../types.js';

import { eq } from 'drizzle-orm';
import { Hono } from 'hono';

import { clientUser } from '../db/schema.js';
import {
  clearRefreshCookie,
  getRefreshCookie,
  setRefreshCookie,
} from '../lib/cookies.js';
import { signAccessToken } from '../lib/jwt.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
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

const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 64;
const NICKNAME_MAX_LENGTH = 32;
const BAD_CREDENTIALS = '用户名或password错误';
const UNAUTHORIZED_MESSAGE = '未登录或登录已过期';

/** 客户端用户认证接口，挂载在 /api/client/auth */
const clientAuthRoutes = new Hono<AppEnv>();

clientAuthRoutes.post('/register', async (c) => {
  const body = await readJsonObject(c);
  if (!body) {
    return fail(c, 400, '请求体必须是 JSON 对象');
  }
  const username = readString(body, 'username').trim();
  const password = readString(body, 'password');
  const nickname = readString(body, 'nickname').trim();

  if (!USERNAME_PATTERN.test(username)) {
    return fail(c, 400, '用户名需为 3-32 位字母、数字或下划线');
  }
  if (
    password.length < PASSWORD_MIN_LENGTH ||
    password.length > PASSWORD_MAX_LENGTH
  ) {
    return fail(c, 400, 'password长度需为 8-64 位');
  }
  if (nickname.length > NICKNAME_MAX_LENGTH) {
    return fail(c, 400, '昵称不能超过 32 个字符');
  }

  const { db } = c.var;
  const [existing] = await db
    .select({ id: clientUser.id })
    .from(clientUser)
    .where(eq(clientUser.username, username))
    .limit(1);
  if (existing) {
    return fail(c, 409, '用户名已被注册');
  }

  const passwordHash = await hashPassword(password);
  try {
    const [created] = await db
      .insert(clientUser)
      .values({ username, passwordHash, nickname: nickname || username })
      .returning({
        id: clientUser.id,
        nickname: clientUser.nickname,
        username: clientUser.username,
      });
    if (!created) {
      throw new Error('failed to create client user');
    }
    return ok(c, created);
  } catch (error) {
    // 并发注册同一用户名时依赖唯一约束兜底
    if ((error as { code?: string }).code === '23505') {
      return fail(c, 409, '用户名已被注册');
    }
    throw error;
  }
});

clientAuthRoutes.post('/login', async (c) => {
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
  if (await isLoginLocked(redis, 'client', username)) {
    return fail(c, 429, '登录失败次数过多，请稍后再试');
  }

  const [user] = await db
    .select()
    .from(clientUser)
    .where(eq(clientUser.username, username))
    .limit(1);

  if (!user) {
    await hashPassword(password);
    await recordLoginFailure(redis, 'client', username);
    return fail(c, 403, BAD_CREDENTIALS);
  }

  const passwordOk = await verifyPassword(password, user.passwordHash);
  if (!passwordOk) {
    await recordLoginFailure(redis, 'client', username);
    return fail(c, 403, BAD_CREDENTIALS);
  }
  if (user.status !== 1) {
    return fail(c, 403, '账号已被禁用');
  }

  await clearLoginFailures(redis, 'client', username);
  const refresh = await issueRefreshToken(redis, 'client', user.id);
  setRefreshCookie(c, 'client', refresh.token);
  const accessToken = await signAccessToken(
    'client',
    user.id,
    user.tokenVersion,
  );

  const now = new Date();
  await db
    .update(clientUser)
    .set({ lastLoginAt: now, updatedAt: now })
    .where(eq(clientUser.id, user.id));

  return ok(c, { accessToken });
});

clientAuthRoutes.post('/refresh', async (c) => {
  const token = getRefreshCookie(c, 'client');
  if (!token) {
    return fail(c, 401, UNAUTHORIZED_MESSAGE);
  }
  const rotated = await rotateRefreshToken(c.var.redis, 'client', token);
  if (!rotated) {
    clearRefreshCookie(c, 'client');
    return fail(c, 401, UNAUTHORIZED_MESSAGE);
  }
  const [user] = await c.var.db
    .select()
    .from(clientUser)
    .where(eq(clientUser.id, rotated.userId))
    .limit(1);
  if (!user || user.status !== 1) {
    await revokeRefreshToken(c.var.redis, 'client', rotated.token);
    clearRefreshCookie(c, 'client');
    return fail(c, 401, UNAUTHORIZED_MESSAGE);
  }
  setRefreshCookie(c, 'client', rotated.token);
  const accessToken = await signAccessToken(
    'client',
    user.id,
    user.tokenVersion,
  );
  return ok(c, { accessToken });
});

clientAuthRoutes.post('/logout', async (c) => {
  const token = getRefreshCookie(c, 'client');
  if (token) {
    await revokeRefreshToken(c.var.redis, 'client', token);
  }
  clearRefreshCookie(c, 'client');
  return ok(c, '');
});

export { clientAuthRoutes };
