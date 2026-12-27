// @vitest-environment node
/**
 * token-store 的 Lua 原子语义集成测试（真实 Redis）。
 * 默认跳过；设置 AUTH_TEST_REDIS_URL（建议指向独立 DB，如 redis://127.0.0.1:6379/15）
 * 后运行：AUTH_TEST_REDIS_URL=... vitest run apps/server/src/lib/token-store.redis.test.ts
 * 测试只删除自己新建的 mall:auth:* 键，不会 FLUSH 现有数据。
 */
import { createHash } from 'node:crypto';

import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

const ORIGINAL_ENV = { ...process.env };
const TEST_REDIS_URL = process.env.AUTH_TEST_REDIS_URL;

const ADMIN_PREFIX = 'mall:auth:admin:';
const REFRESH_TTL = 120;

type StoreModule = typeof import('./token-store.js');

const describeRedis = TEST_REDIS_URL ? describe : describe.skip;

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

describeRedis('token-store Lua semantics (real Redis)', () => {
  let redis: Redis;
  let store: StoreModule;
  let baseline: Set<string>;

  const rtKey = (token: string, prefix = ADMIN_PREFIX) =>
    `${prefix}rt:${sha256(token)}`;
  const usedKey = (token: string, prefix = ADMIN_PREFIX) =>
    `${prefix}rtused:${sha256(token)}`;
  const famKey = (familyId: string, prefix = ADMIN_PREFIX) =>
    `${prefix}fam:${familyId}`;
  const userFamsKey = (userId: string, prefix = ADMIN_PREFIX) =>
    `${prefix}userfams:${userId}`;

  async function listAuthKeys(): Promise<string[]> {
    const keys: string[] = [];
    let cursor = '0';
    do {
      const [next, batch] = await redis.scan(
        cursor,
        'MATCH',
        'mall:auth:*',
        'COUNT',
        500,
      );
      cursor = next;
      keys.push(...batch);
    } while (cursor !== '0');
    return keys;
  }

  async function cleanupCreatedKeys(): Promise<void> {
    const authKeys = await listAuthKeys();
    const created = authKeys.filter((key) => !baseline.has(key));
    if (created.length > 0) {
      await redis.del(...created);
    }
  }

  async function rtRecord(
    token: string,
  ): Promise<{ familyId: string; tokenVersion: number; userId: string }> {
    const raw = await redis.get(rtKey(token));
    if (!raw) {
      throw new Error('refresh token record missing');
    }
    return JSON.parse(raw) as {
      familyId: string;
      tokenVersion: number;
      userId: string;
    };
  }

  async function usedRecord(
    token: string,
  ): Promise<{ familyId: string; rotatedAt: number }> {
    const raw = await redis.get(usedKey(token));
    if (!raw) {
      throw new Error('rtused record missing');
    }
    return JSON.parse(raw) as { familyId: string; rotatedAt: number };
  }

  beforeAll(async () => {
    process.env.AUTH_ADMIN_JWT_SECRET =
      'redis-test-admin-jwt-secret-0123456789abcdef';
    process.env.AUTH_CLIENT_JWT_SECRET =
      'redis-test-client-jwt-secret-0123456789abcdef';
    process.env.AUTH_ADMIN_REFRESH_TTL = String(REFRESH_TTL);
    process.env.AUTH_CLIENT_REFRESH_TTL = String(REFRESH_TTL);
    process.env.AUTH_LOGIN_IP_RATE_LIMIT_PER_MIN = '3';
    process.env.AUTH_REGISTER_IP_RATE_LIMIT_PER_MIN = '2';
    process.env.NODE_ENV = 'development';
    delete process.env.ALLOW_INSECURE_DEV_SECRETS;

    store = await import('./token-store.js');
    if (!TEST_REDIS_URL) {
      throw new Error('AUTH_TEST_REDIS_URL is required');
    }
    redis = new Redis(TEST_REDIS_URL, {
      connectTimeout: 3000,
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    });
    await redis.connect();
    baseline = new Set(await listAuthKeys());
  });

  afterEach(async () => {
    await cleanupCreatedKeys();
  });

  afterAll(async () => {
    try {
      if (redis && baseline) {
        await cleanupCreatedKeys();
      }
    } finally {
      redis?.disconnect();
      process.env = { ...ORIGINAL_ENV };
    }
  });

  it('issues records with tokenVersion and rotates atomically without growing the family set', async () => {
    const userId = 'user-rotate';
    const issued = await store.issueRefreshToken(redis, 'admin', userId, 4);
    expect(issued.expiresIn).toBe(REFRESH_TTL);
    expect(issued.token.length).toBeGreaterThanOrEqual(32);

    const issuedRecord = await rtRecord(issued.token);
    expect(issuedRecord.userId).toBe(userId);
    expect(issuedRecord.tokenVersion).toBe(4);
    const familyId = issuedRecord.familyId;
    expect(familyId).toBeTruthy();
    expect(await redis.smembers(famKey(familyId))).toEqual([
      sha256(issued.token),
    ]);
    expect(await redis.sismember(userFamsKey(userId), familyId)).toBe(1);
    expect(await redis.ttl(rtKey(issued.token))).toBeGreaterThan(0);

    const rotated = await store.rotateRefreshToken(
      redis,
      'admin',
      issued.token,
    );
    expect(rotated.status).toBe('ok');
    if (rotated.status !== 'ok') {
      throw new Error('expected ok rotation');
    }
    expect(rotated.userId).toBe(userId);
    expect(rotated.tokenVersion).toBe(4);
    expect(rotated.expiresIn).toBe(REFRESH_TTL);
    expect(rotated.token).not.toBe(issued.token);

    // 旧 rt 已删除，rtused 带时间戳与剩余 TTL；新 rt 继承 tokenVersion 与同一 family
    expect(await redis.get(rtKey(issued.token))).toBeNull();
    const used = await usedRecord(issued.token);
    expect(used.familyId).toBe(familyId);
    expect(typeof used.rotatedAt).toBe('number');
    expect(Math.abs(Date.now() - used.rotatedAt)).toBeLessThan(10_000);
    const usedTtl = await redis.ttl(usedKey(issued.token));
    expect(usedTtl).toBeGreaterThan(0);
    expect(usedTtl).toBeLessThanOrEqual(REFRESH_TTL);

    const rotatedRecord = await rtRecord(rotated.token);
    expect(rotatedRecord).toEqual({
      familyId,
      tokenVersion: 4,
      userId,
    });
    expect(await redis.ttl(rtKey(rotated.token))).toBeGreaterThan(0);

    // 旧哈希被 SREM，fam 只保留新 token；fam/userfams TTL 刷新
    expect(await redis.smembers(famKey(familyId))).toEqual([
      sha256(rotated.token),
    ]);
    expect(await redis.ttl(famKey(familyId))).toBeGreaterThan(0);
    expect(await redis.ttl(userFamsKey(userId))).toBeGreaterThan(0);
  });

  it('lets only one concurrent rotation succeed and treats in-grace replays as concurrent use', async () => {
    const userId = 'user-concurrent';
    const issued = await store.issueRefreshToken(redis, 'admin', userId, 1);
    const issuedRecord = await rtRecord(issued.token);
    const familyId = issuedRecord.familyId;

    const results = await Promise.all([
      store.rotateRefreshToken(redis, 'admin', issued.token),
      store.rotateRefreshToken(redis, 'admin', issued.token),
    ]);
    const ok = results.filter((result) => result.status === 'ok');
    const grace = results.filter((result) => result.status === 'reused-grace');
    expect(ok).toHaveLength(1);
    expect(grace).toHaveLength(1);
    const winner = ok[0];
    if (!winner || winner.status !== 'ok') {
      throw new Error('expected exactly one successful rotation');
    }

    // 宽限期内重放：不吊销族、不签发新 token、新 token 仍然有效
    const replay = await store.rotateRefreshToken(redis, 'admin', issued.token);
    expect(replay).toEqual({ status: 'reused-grace' });
    expect(await redis.smembers(famKey(familyId))).toEqual([
      sha256(winner.token),
    ]);
    const winnerRecord = await rtRecord(winner.token);
    expect(winnerRecord.familyId).toBe(familyId);

    // 超过 10 秒宽限期后重放：吊销整族
    const used = await usedRecord(issued.token);
    await redis.set(
      usedKey(issued.token),
      JSON.stringify({ ...used, rotatedAt: used.rotatedAt - 60_000 }),
      'KEEPTTL',
    );
    const expiredReplay = await store.rotateRefreshToken(
      redis,
      'admin',
      issued.token,
    );
    expect(expiredReplay).toEqual({ status: 'reused' });
    expect(await redis.get(rtKey(winner.token))).toBeNull();
    expect(await redis.exists(famKey(familyId))).toBe(0);
    expect(await redis.sismember(userFamsKey(userId), familyId)).toBe(0);
    expect(
      await store.rotateRefreshToken(redis, 'admin', winner.token),
    ).toEqual({ status: 'invalid' });
  });

  it('revokes the whole family when a rotated token is replayed after the grace window', async () => {
    const userId = 'user-replay';
    const issued = await store.issueRefreshToken(redis, 'admin', userId, 0);
    const rotated = await store.rotateRefreshToken(
      redis,
      'admin',
      issued.token,
    );
    if (rotated.status !== 'ok') {
      throw new Error('expected ok rotation');
    }
    const { familyId } = await usedRecord(issued.token);

    await redis.set(
      usedKey(issued.token),
      JSON.stringify({ familyId, rotatedAt: 0 }),
      'KEEPTTL',
    );
    expect(
      await store.rotateRefreshToken(redis, 'admin', issued.token),
    ).toEqual({ status: 'reused' });
    expect(await redis.get(rtKey(rotated.token))).toBeNull();
    expect(await redis.exists(famKey(familyId))).toBe(0);
    expect(await redis.sismember(userFamsKey(userId), familyId)).toBe(0);
  });

  it('revokes the same family for both current and previously rotated tokens', async () => {
    const userId = 'user-logout';

    // 当前 token 登出
    const current = await store.issueRefreshToken(redis, 'admin', userId, 2);
    const currentRecord = await rtRecord(current.token);
    const currentFamily = currentRecord.familyId;
    await store.revokeRefreshToken(redis, 'admin', current.token);
    expect(await redis.get(rtKey(current.token))).toBeNull();
    expect(await redis.exists(famKey(currentFamily))).toBe(0);
    expect(await redis.sismember(userFamsKey(userId), currentFamily)).toBe(0);

    // 已轮换的旧 token 登出：经 rtused 定位并吊销同一族（新 token 一并失效）
    const issued = await store.issueRefreshToken(redis, 'admin', userId, 2);
    const rotated = await store.rotateRefreshToken(
      redis,
      'admin',
      issued.token,
    );
    if (rotated.status !== 'ok') {
      throw new Error('expected ok rotation');
    }
    const rotatedRecord = await rtRecord(rotated.token);
    const familyId = rotatedRecord.familyId;
    await store.revokeRefreshToken(redis, 'admin', issued.token);
    expect(await redis.get(rtKey(rotated.token))).toBeNull();
    expect(await redis.exists(famKey(familyId))).toBe(0);
    expect(await redis.sismember(userFamsKey(userId), familyId)).toBe(0);

    // 未知 token 与重复吊销都是幂等的
    await expect(
      store.revokeRefreshToken(redis, 'admin', 'unknown-token'),
    ).resolves.toBeUndefined();
    await expect(
      store.revokeFamily(redis, 'admin', 'unknown-family'),
    ).resolves.toBeUndefined();
  });

  it('revokeAllUserSessions clears every family of the user only', async () => {
    const userId = 'user-all';
    const otherUser = 'user-other';
    const first = await store.issueRefreshToken(redis, 'admin', userId, 3);
    const firstRecord = await rtRecord(first.token);
    const firstFamily = firstRecord.familyId;
    const second = await store.issueRefreshToken(redis, 'admin', userId, 3);
    const secondRecord = await rtRecord(second.token);
    const secondFamily = secondRecord.familyId;
    const rotatedSecond = await store.rotateRefreshToken(
      redis,
      'admin',
      second.token,
    );
    if (rotatedSecond.status !== 'ok') {
      throw new Error('expected ok rotation');
    }
    const other = await store.issueRefreshToken(redis, 'admin', otherUser, 0);
    const otherRecord = await rtRecord(other.token);
    const otherFamily = otherRecord.familyId;

    await store.revokeAllUserSessions(redis, 'admin', userId);

    expect(await redis.get(rtKey(first.token))).toBeNull();
    expect(await redis.get(rtKey(rotatedSecond.token))).toBeNull();
    expect(await redis.exists(famKey(firstFamily))).toBe(0);
    expect(await redis.exists(famKey(secondFamily))).toBe(0);
    expect(await redis.exists(userFamsKey(userId))).toBe(0);
    // 其他用户会话不受影响
    expect(await redis.get(rtKey(other.token))).not.toBeNull();
    expect(await redis.exists(famKey(otherFamily))).toBe(1);
  });

  it('handles corrupt records, legacy records and absent tokens safely', async () => {
    // 损坏的 rt JSON：删除并返回 invalid
    const corruptToken = 'corrupt-token';
    await redis.set(rtKey(corruptToken), '{not-json', 'EX', 60);
    expect(
      await store.rotateRefreshToken(redis, 'admin', corruptToken),
    ).toEqual({ status: 'invalid' });
    expect(await redis.exists(rtKey(corruptToken))).toBe(0);

    // 未知 token
    expect(
      await store.rotateRefreshToken(redis, 'admin', 'never-issued'),
    ).toEqual({ status: 'invalid' });

    // 旧版 rt 记录（无 tokenVersion）：按 0 处理，旧哈希仍从 fam 移除
    const legacyToken = 'legacy-token';
    const legacyFamily = 'legacy-family';
    await redis.set(
      rtKey(legacyToken),
      JSON.stringify({ familyId: legacyFamily, userId: 'legacy-user' }),
      'EX',
      60,
    );
    await redis.sadd(famKey(legacyFamily), sha256(legacyToken));
    await redis.sadd(userFamsKey('legacy-user'), legacyFamily);
    const legacyRotated = await store.rotateRefreshToken(
      redis,
      'admin',
      legacyToken,
    );
    expect(legacyRotated.status).toBe('ok');
    if (legacyRotated.status !== 'ok') {
      throw new Error('expected legacy rotation to succeed');
    }
    expect(legacyRotated.tokenVersion).toBe(0);
    expect(legacyRotated.userId).toBe('legacy-user');
    expect(await redis.smembers(famKey(legacyFamily))).toEqual([
      sha256(legacyRotated.token),
    ]);
    const legacyRotatedRecord = await rtRecord(legacyRotated.token);
    expect(legacyRotatedRecord.tokenVersion).toBe(0);

    // 旧版 rtused（纯 familyId 字符串，无时间戳）：视为已过宽限期并吊销族
    const current = await store.issueRefreshToken(
      redis,
      'admin',
      'legacy-used-user',
      0,
    );
    const currentRecord = await rtRecord(current.token);
    const currentFamily = currentRecord.familyId;
    const oldToken = 'old-token-with-legacy-marker';
    await redis.set(usedKey(oldToken), currentFamily, 'EX', 60);
    expect(await store.rotateRefreshToken(redis, 'admin', oldToken)).toEqual({
      status: 'reused',
    });
    expect(await redis.get(rtKey(current.token))).toBeNull();
    expect(await redis.exists(famKey(currentFamily))).toBe(0);

    // 损坏的 rtused：清理标记并返回 invalid
    const brokenUsedToken = 'broken-used-token';
    await redis.set(usedKey(brokenUsedToken), '{broken', 'EX', 60);
    expect(
      await store.rotateRefreshToken(redis, 'admin', brokenUsedToken),
    ).toEqual({ status: 'invalid' });
    expect(await redis.exists(usedKey(brokenUsedToken))).toBe(0);
  });

  it('reserves login attempts atomically with a 900 second window keyed by raw username hash', async () => {
    const counts: number[] = [];
    for (let index = 0; index < 6; index++) {
      counts.push(await store.reserveLoginAttempt(redis, 'admin', 'Alice'));
    }
    expect(counts).toEqual([1, 2, 3, 4, 5, 6]);

    const key = store.loginAttemptKey('admin', 'Alice');
    expect(key).toBe(`${ADMIN_PREFIX}fail:${sha256('Alice')}`);
    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThan(850);
    expect(ttl).toBeLessThanOrEqual(900);

    // 大小写不同是独立计数，不做共享/归一化
    expect(await store.reserveLoginAttempt(redis, 'admin', 'alice')).toBe(1);
    expect(store.loginAttemptKey('admin', 'alice')).not.toBe(key);

    await store.clearLoginFailures(redis, 'admin', 'Alice');
    expect(await redis.exists(key)).toBe(0);
    expect(await store.reserveLoginAttempt(redis, 'admin', 'Alice')).toBe(1);
    // 另一个大小写/ realm 的计数未被清除
    expect(await redis.get(store.loginAttemptKey('admin', 'alice'))).toBe('1');
  });

  it('enforces IP rate limits per action and realm with a 60 second window', async () => {
    const ip = '203.0.113.9';
    const loginResults = [];
    for (let index = 0; index < 4; index++) {
      loginResults.push(
        await store.consumeAuthIpRateLimit(redis, 'admin', 'login', ip),
      );
    }
    expect(loginResults.map((result) => result.allowed)).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect(loginResults.map((result) => result.count)).toEqual([1, 2, 3, 4]);
    const loginTtl = await redis.ttl(
      store.authIpRateLimitKey('admin', 'login', ip),
    );
    expect(loginTtl).toBeGreaterThan(0);
    expect(loginTtl).toBeLessThanOrEqual(60);

    const registerResults = [];
    for (let index = 0; index < 3; index++) {
      registerResults.push(
        await store.consumeAuthIpRateLimit(redis, 'client', 'register', ip),
      );
    }
    expect(registerResults.map((result) => result.allowed)).toEqual([
      true,
      true,
      false,
    ]);
    expect(registerResults.map((result) => result.count)).toEqual([1, 2, 3]);

    // 其它 realm / action / IP 各自独立
    const clientLogin = await store.consumeAuthIpRateLimit(
      redis,
      'client',
      'login',
      ip,
    );
    expect(clientLogin.count).toBe(1);
    const otherIpLogin = await store.consumeAuthIpRateLimit(
      redis,
      'admin',
      'login',
      '203.0.113.10',
    );
    expect(otherIpLogin.count).toBe(1);
    // 仅 admin login 的窗口已满，admin register 仍可用
    const adminRegister = await store.consumeAuthIpRateLimit(
      redis,
      'admin',
      'register',
      ip,
    );
    expect(adminRegister.allowed).toBe(true);
  });
});
