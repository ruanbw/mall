import type { AppEnv } from '../types.js';

import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';

import { clientUser } from '../db/schema.js';
import { getClientIp } from '../lib/client-ip.js';
import {
  clearRefreshCookie,
  getRefreshCookie,
  setRefreshCookie,
} from '../lib/cookies.js';
import { signAccessToken } from '../lib/jwt.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { isUniqueViolation } from '../lib/pg-error.js';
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

const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 64;
const NICKNAME_MAX_LENGTH = 32;
const BAD_CREDENTIALS = '用户名或password错误';
const UNAUTHORIZED_MESSAGE = '未登录或登录已过期';
const LOGIN_LOCKED_MESSAGE = '登录失败次数过多，请稍后再试';
const RATE_LIMITED_MESSAGE = '请求过于频繁，请稍后再试';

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

  const { db, redis } = c.var;

  // 按 IP 限流：在 DB 查询与 scrypt 之前消耗一次配额；Redis 异常直接失败
  const ipLimit = await consumeAuthIpRateLimit(
    redis,
    'client',
    'register',
    getClientIp(c),
  );
  if (!ipLimit.allowed) {
    return fail(c, 429, RATE_LIMITED_MESSAGE);
  }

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
    // 并发注册同一用户名时依赖唯一约束兜底；Drizzle 会把 PG 错误包在 cause 中
    if (isUniqueViolation(error)) {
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

  // 按 IP 限流：在 DB 查询与 scrypt 之前消耗一次配额
  const ipLimit = await consumeAuthIpRateLimit(
    redis,
    'client',
    'login',
    getClientIp(c),
  );
  if (!ipLimit.allowed) {
    return fail(c, 429, RATE_LIMITED_MESSAGE);
  }

  // 在任何 DB 查询/scrypt 之前原子预占一次尝试（INCR+EXPIRE），第 6 次起返回 429
  const attempt = await reserveLoginAttempt(redis, 'client', username);
  if (attempt > MAX_LOGIN_FAILURES) {
    return fail(c, 429, LOGIN_LOCKED_MESSAGE);
  }

  const [user] = await db
    .select()
    .from(clientUser)
    .where(eq(clientUser.username, username))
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
    .update(clientUser)
    .set({ lastLoginAt: now, updatedAt: now })
    .where(
      and(
        eq(clientUser.id, user.id),
        eq(clientUser.status, 1),
        eq(clientUser.tokenVersion, user.tokenVersion),
      ),
    )
    .returning({ id: clientUser.id });
  if (!updated) {
    return fail(c, 403, '账号状态已变更，请重新登录');
  }

  await clearLoginFailures(redis, 'client', username);

  const refresh = await issueRefreshToken(
    redis,
    'client',
    user.id,
    user.tokenVersion,
  );
  const accessToken = await signAccessToken(
    'client',
    user.id,
    user.tokenVersion,
  );
  setRefreshCookie(c, 'client', refresh.token);

  return ok(c, { accessToken });
});

clientAuthRoutes.post('/refresh', async (c) => {
  const token = getRefreshCookie(c, 'client');
  if (!token) {
    return fail(c, 401, UNAUTHORIZED_MESSAGE);
  }
  const rotated = await rotateRefreshToken(c.var.redis, 'client', token);
  if (rotated.status === 'reused-grace') {
    // 并发刷新宽限期：不清 Cookie，避免覆盖另一并发请求刚下发的新 Cookie
    return fail(c, 401, UNAUTHORIZED_MESSAGE);
  }
  if (rotated.status !== 'ok') {
    clearRefreshCookie(c, 'client');
    return fail(c, 401, UNAUTHORIZED_MESSAGE);
  }
  const [user] = await c.var.db
    .select()
    .from(clientUser)
    .where(eq(clientUser.id, rotated.userId))
    .limit(1);
  if (
    !user ||
    user.status !== 1 ||
    user.tokenVersion !== rotated.tokenVersion
  ) {
    try {
      await revokeRefreshToken(c.var.redis, 'client', rotated.token);
    } finally {
      clearRefreshCookie(c, 'client');
    }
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
  try {
    if (token) {
      // 当前 token 与已轮换的旧 token 都能定位并吊销同一会话族
      await revokeRefreshToken(c.var.redis, 'client', token);
    }
  } finally {
    // Redis 异常时也清 Cookie，然后让错误继续抛出（由全局 onError 返回 500）
    clearRefreshCookie(c, 'client');
  }
  return ok(c, '');
});

export { clientAuthRoutes };
