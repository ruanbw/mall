import type { Redis } from 'ioredis';

import type { AuthRealm } from './env.js';

import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { authConfig } from './env.js';

/**
 * Redis 键设计（按 realm 隔离，前缀 mall:auth:{realm}:）：
 * - rt:{sha256(token)}      -> { userId, familyId }，TTL = refresh TTL（每次轮换重新计）
 * - fam:{familyId}          -> SET<sha256(token)>，同一登录会话族（含轮换后的新 token）
 * - userfams:{userId}       -> SET<familyId>，用于「吊销该用户全部会话」
 * - rtused:{sha256(oldToken)} -> familyId，轮换后的旧 token 复用检测标记（TTL = 旧 token 剩余有效期）
 * - fail:{username}         -> 登录失败计数，TTL 15 分钟
 */

const LOGIN_FAIL_WINDOW_SECONDS = 15 * 60;
const MAX_LOGIN_FAILURES = 5;

export interface IssuedRefreshToken {
  expiresIn: number;
  token: string;
}

export interface RotatedRefreshToken {
  expiresIn: number;
  token: string;
  userId: string;
}

function keyPrefix(realm: AuthRealm): string {
  return `mall:auth:${realm}:`;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

interface StoredRefreshToken {
  familyId: string;
  userId: string;
}

function parseStored(raw: string): null | StoredRefreshToken {
  try {
    const parsed = JSON.parse(raw) as Partial<StoredRefreshToken>;
    if (
      typeof parsed.userId === 'string' &&
      typeof parsed.familyId === 'string'
    ) {
      return { familyId: parsed.familyId, userId: parsed.userId };
    }
  } catch {
    // 忽略损坏数据
  }
  return null;
}

async function revokeFamily(
  redis: Redis,
  realm: AuthRealm,
  familyId: string,
): Promise<void> {
  const prefix = keyPrefix(realm);
  const members = await redis.smembers(`${prefix}fam:${familyId}`);
  const keys = members.map((hash) => `${prefix}rt:${hash}`);
  const multi = redis.multi();
  if (keys.length > 0) {
    multi.del(...keys);
  }
  multi.del(`${prefix}fam:${familyId}`);
  await multi.exec();
}

/** 登录成功后签发新的 refresh token（开启一个新的会话族） */
export async function issueRefreshToken(
  redis: Redis,
  realm: AuthRealm,
  userId: string,
): Promise<IssuedRefreshToken> {
  const prefix = keyPrefix(realm);
  const ttl = authConfig[realm].refreshTtl;
  const token = randomBytes(32).toString('base64url');
  const hash = hashToken(token);
  const familyId = randomUUID();

  const multi = redis.multi();
  multi.set(
    `${prefix}rt:${hash}`,
    JSON.stringify({ userId, familyId } satisfies StoredRefreshToken),
    'EX',
    ttl,
  );
  multi.sadd(`${prefix}fam:${familyId}`, hash);
  multi.expire(`${prefix}fam:${familyId}`, ttl);
  multi.sadd(`${prefix}userfams:${userId}`, familyId);
  multi.expire(`${prefix}userfams:${userId}`, ttl);
  await multi.exec();

  return { expiresIn: ttl, token };
}

/**
 * 轮换 refresh token。
 * - 正常：旧 token 作废并留复用标记，签发同族新 token，返回新 token 与 userId。
 * - 旧 token 不存在但命中复用标记（已轮换 token 被重放）：吊销整个会话族，返回 null。
 * - 其它无效情况：返回 null。
 */
export async function rotateRefreshToken(
  redis: Redis,
  realm: AuthRealm,
  oldToken: string,
): Promise<null | RotatedRefreshToken> {
  const prefix = keyPrefix(realm);
  const ttl = authConfig[realm].refreshTtl;
  const oldHash = hashToken(oldToken);
  const oldKey = `${prefix}rt:${oldHash}`;
  const raw = await redis.get(oldKey);

  if (!raw) {
    const reusedFamilyId = await redis.get(`${prefix}rtused:${oldHash}`);
    if (reusedFamilyId) {
      await revokeFamily(redis, realm, reusedFamilyId);
    }
    return null;
  }

  const stored = parseStored(raw);
  if (!stored) {
    await redis.del(oldKey);
    return null;
  }

  const remainingTtl = await redis.ttl(oldKey);
  const usedTtl = remainingTtl > 0 ? remainingTtl : ttl;

  const newToken = randomBytes(32).toString('base64url');
  const newHash = hashToken(newToken);

  const multi = redis.multi();
  multi.del(oldKey);
  multi.set(`${prefix}rtused:${oldHash}`, stored.familyId, 'EX', usedTtl);
  multi.set(
    `${prefix}rt:${newHash}`,
    JSON.stringify({
      userId: stored.userId,
      familyId: stored.familyId,
    } satisfies StoredRefreshToken),
    'EX',
    ttl,
  );
  multi.sadd(`${prefix}fam:${stored.familyId}`, newHash);
  multi.expire(`${prefix}fam:${stored.familyId}`, ttl);
  multi.expire(`${prefix}userfams:${stored.userId}`, ttl);
  await multi.exec();

  return { expiresIn: ttl, token: newToken, userId: stored.userId };
}

/** 登出：吊销 token 所属会话族 */
export async function revokeRefreshToken(
  redis: Redis,
  realm: AuthRealm,
  token: string,
): Promise<void> {
  const prefix = keyPrefix(realm);
  const hash = hashToken(token);
  const raw = await redis.get(`${prefix}rt:${hash}`);
  if (!raw) {
    return;
  }
  const stored = parseStored(raw);
  if (stored) {
    await revokeFamily(redis, realm, stored.familyId);
    return;
  }
  await redis.del(`${prefix}rt:${hash}`);
}

/** 吊销某用户的全部刷新会话（用于禁用账号、修改password等） */
export async function revokeAllUserSessions(
  redis: Redis,
  realm: AuthRealm,
  userId: string,
): Promise<void> {
  const prefix = keyPrefix(realm);
  const familyIds = await redis.smembers(`${prefix}userfams:${userId}`);
  for (const familyId of familyIds) {
    await revokeFamily(redis, realm, familyId);
  }
  await redis.del(`${prefix}userfams:${userId}`);
}

function loginFailKey(realm: AuthRealm, username: string): string {
  return `${keyPrefix(realm)}fail:${username.toLowerCase()}`;
}

export async function isLoginLocked(
  redis: Redis,
  realm: AuthRealm,
  username: string,
): Promise<boolean> {
  const count = Number(await redis.get(loginFailKey(realm, username))) || 0;
  return count >= MAX_LOGIN_FAILURES;
}

export async function recordLoginFailure(
  redis: Redis,
  realm: AuthRealm,
  username: string,
): Promise<void> {
  const key = loginFailKey(realm, username);
  const count = await redis.incr(key);
  if (count === 1) {
    await redis.expire(key, LOGIN_FAIL_WINDOW_SECONDS);
  }
}

export async function clearLoginFailures(
  redis: Redis,
  realm: AuthRealm,
  username: string,
): Promise<void> {
  await redis.del(loginFailKey(realm, username));
}
