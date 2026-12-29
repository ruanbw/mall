// @vitest-environment node
import type { Redis } from 'ioredis';

import { createHash } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const ORIGINAL_ENV = { ...process.env };

type StoreModule = typeof import('./token-store.js');
let store: StoreModule;

beforeAll(async () => {
  process.env.AUTH_ADMIN_JWT_SECRET = 'admin-unit-test-secret-0123456789abcdef';
  process.env.AUTH_CLIENT_JWT_SECRET =
    'client-unit-test-secret-0123456789abcdef';
  process.env.AUTH_ADMIN_REFRESH_TTL = '120';
  process.env.AUTH_CLIENT_REFRESH_TTL = '240';
  process.env.AUTH_LOGIN_IP_RATE_LIMIT_PER_MIN = '3';
  process.env.AUTH_REGISTER_IP_RATE_LIMIT_PER_MIN = '2';
  delete process.env.ALLOW_INSECURE_DEV_SECRETS;
  process.env.NODE_ENV = 'development';
  store = await import('./token-store.js');
});

afterAll(() => {
  process.env = { ...ORIGINAL_ENV };
});

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

type EvalArgs = [
  script: string,
  numKeys: number,
  ...args: Array<number | string>,
];

/**
 * 极简 Redis eval 替身：只模拟 INCR 语义（不解析 Lua）。
 * 用于验证 JS 侧键构造、窗口参数与阈值判断；真正的 Lua 原子性由 gated 的真实 Redis 测试覆盖。
 */
function createFakeRedis() {
  const counters = new Map<string, number>();
  const evalCalls: EvalArgs[] = [];
  const evalFn = async (...args: EvalArgs) => {
    evalCalls.push(args);
    const key = String(args[2]);
    const next = (counters.get(key) ?? 0) + 1;
    counters.set(key, next);
    return next;
  };
  const del = async (key: string) => (counters.delete(key) ? 1 : 0);
  const redis = {
    del,
    eval: evalFn,
  } as unknown as Pick<Redis, 'del' | 'eval'>;
  return { counters, evalCalls, redis };
}

describe('key derivation', () => {
  it('hashes the raw username without case folding and isolates realms', () => {
    const upper = store.loginAttemptKey('admin', 'Alice');
    const lower = store.loginAttemptKey('admin', 'alice');
    expect(upper).toBe(`mall:auth:admin:fail:${sha256('Alice')}`);
    expect(lower).toBe(`mall:auth:admin:fail:${sha256('alice')}`);
    expect(upper).not.toBe(lower);
    expect(upper).not.toContain('Alice');
    expect(store.loginAttemptKey('client', 'Alice')).toBe(
      `mall:auth:client:fail:${sha256('Alice')}`,
    );
  });

  it('isolates IP rate limit keys by realm, action and hashed IP', () => {
    const adminLogin = store.authIpRateLimitKey(
      'admin',
      'login',
      '203.0.113.9',
    );
    expect(adminLogin).toBe(
      `mall:auth:admin:rl:login:${sha256('203.0.113.9')}`,
    );
    expect(adminLogin).not.toContain('203.0.113.9');
    expect(
      store.authIpRateLimitKey('admin', 'register', '203.0.113.9'),
    ).not.toBe(adminLogin);
    expect(store.authIpRateLimitKey('client', 'login', '203.0.113.9')).not.toBe(
      adminLogin,
    );
    expect(store.authIpRateLimitKey('admin', 'login', '203.0.113.10')).not.toBe(
      adminLogin,
    );
  });
});

describe('reserveLoginAttempt / clearLoginFailures', () => {
  let fake: ReturnType<typeof createFakeRedis>;

  beforeEach(() => {
    fake = createFakeRedis();
  });

  it('atomically reserves attempts so the 6th check trips before any hashing', async () => {
    const counts: number[] = [];
    for (let index = 0; index < 6; index++) {
      counts.push(
        await store.reserveLoginAttempt(fake.redis, 'admin', 'Alice'),
      );
    }
    expect(counts).toEqual([1, 2, 3, 4, 5, 6]);
    expect(counts.filter((count) => count > store.MAX_LOGIN_FAILURES)).toEqual([
      6,
    ]);
    expect(store.MAX_LOGIN_FAILURES).toBe(5);

    const [script, numKeys, key, windowSeconds] = fake.evalCalls[0];
    expect(script).toContain("redis.call('INCR'");
    expect(script).toContain("redis.call('EXPIRE'");
    expect(numKeys).toBe(1);
    expect(key).toBe(store.loginAttemptKey('admin', 'Alice'));
    expect(windowSeconds).toBe('900');
    expect(fake.evalCalls).toHaveLength(6);
  });

  it('keeps raw-username case variants on separate counters', async () => {
    expect(await store.reserveLoginAttempt(fake.redis, 'admin', 'Alice')).toBe(
      1,
    );
    expect(await store.reserveLoginAttempt(fake.redis, 'admin', 'Alice')).toBe(
      2,
    );
    expect(await store.reserveLoginAttempt(fake.redis, 'admin', 'alice')).toBe(
      1,
    );
    expect(fake.counters.size).toBe(2);
  });

  it('clears the reserved counter after a successful login', async () => {
    for (let index = 0; index < 4; index++) {
      await store.reserveLoginAttempt(fake.redis, 'admin', 'Alice');
    }
    await store.clearLoginFailures(fake.redis, 'admin', 'Alice');
    expect(fake.counters.has(store.loginAttemptKey('admin', 'Alice'))).toBe(
      false,
    );
    expect(await store.reserveLoginAttempt(fake.redis, 'admin', 'Alice')).toBe(
      1,
    );
    // 其它 realm 的计数不受影响
    await store.reserveLoginAttempt(fake.redis, 'client', 'Alice');
    await store.clearLoginFailures(fake.redis, 'admin', 'Alice');
    expect(fake.counters.get(store.loginAttemptKey('client', 'Alice'))).toBe(1);
  });
});

describe('consumeAuthIpRateLimit', () => {
  it('enforces per-action limits from env within a 60 second window', async () => {
    const fake = createFakeRedis();
    const loginResults = [];
    for (let index = 0; index < 4; index++) {
      loginResults.push(
        await store.consumeAuthIpRateLimit(
          fake.redis,
          'admin',
          'login',
          '203.0.113.9',
        ),
      );
    }
    expect(loginResults.map((result) => result.allowed)).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect(loginResults.map((result) => result.count)).toEqual([1, 2, 3, 4]);

    const registerResults = [];
    for (let index = 0; index < 3; index++) {
      registerResults.push(
        await store.consumeAuthIpRateLimit(
          fake.redis,
          'client',
          'register',
          '203.0.113.9',
        ),
      );
    }
    expect(registerResults.map((result) => result.allowed)).toEqual([
      true,
      true,
      false,
    ]);
    expect(registerResults.map((result) => result.count)).toEqual([1, 2, 3]);

    // 60 秒窗口作为 ARGV 传给共享的固定窗口脚本
    expect(fake.evalCalls[0]?.[2]).toBe(
      store.authIpRateLimitKey('admin', 'login', '203.0.113.9'),
    );
    expect(fake.evalCalls[0]?.[3]).toBe('60');
    expect(fake.evalCalls[4]?.[2]).toBe(
      store.authIpRateLimitKey('client', 'register', '203.0.113.9'),
    );
    expect(fake.evalCalls[4]?.[3]).toBe('60');

    // realm 与 IP 互不共享窗口
    const otherRealm = await store.consumeAuthIpRateLimit(
      fake.redis,
      'client',
      'login',
      '203.0.113.9',
    );
    expect(otherRealm.count).toBe(1);
    const otherIp = await store.consumeAuthIpRateLimit(
      fake.redis,
      'admin',
      'login',
      '203.0.113.10',
    );
    expect(otherIp.count).toBe(1);
  });
});

describe('parseRotateResult', () => {
  it('maps every Lua reply variant to a discriminated result', () => {
    expect(
      store.parseRotateResult(
        ['ok', 'user-1', 'fam-1', '3', '120'],
        'new-token',
      ),
    ).toEqual({
      expiresIn: 120,
      status: 'ok',
      token: 'new-token',
      tokenVersion: 3,
      userId: 'user-1',
    });
    expect(
      store.parseRotateResult(
        ['ok', 'user-1', 'fam-1', '0', '120'],
        'new-token',
      ),
    ).toMatchObject({ status: 'ok', tokenVersion: 0 });
    expect(store.parseRotateResult(['reused'], 'new-token')).toEqual({
      status: 'reused',
    });
    expect(store.parseRotateResult(['reused-grace'], 'new-token')).toEqual({
      status: 'reused-grace',
    });
    expect(store.parseRotateResult(['invalid'], 'new-token')).toEqual({
      status: 'invalid',
    });
  });

  it('treats malformed script replies as invalid', () => {
    for (const reply of [
      null,
      undefined,
      'ok',
      [],
      ['unknown'],
      ['ok'],
      ['ok', 'user-1', 'fam-1', 'not-a-number', '120'],
      ['ok', 'user-1', 'fam-1', '-1', '120'],
      ['ok', 'user-1', 'fam-1', '1.5', '120'],
      ['ok', 'user-1', 'fam-1', '3', 'nope'],
      ['ok', '', 'fam-1', '3', '120'],
    ]) {
      expect(store.parseRotateResult(reply, 'new-token')).toEqual({
        status: 'invalid',
      });
    }
  });
});

describe('issueRefreshToken', () => {
  function createMultiRedis(
    exec: () => Promise<[Error | null, unknown][] | null>,
  ) {
    const queued: unknown[][] = [];
    const chain = {
      exec,
      expire: (...args: unknown[]) => {
        queued.push(['expire', ...args]);
        return chain;
      },
      sadd: (...args: unknown[]) => {
        queued.push(['sadd', ...args]);
        return chain;
      },
      set: (...args: unknown[]) => {
        queued.push(['set', ...args]);
        return chain;
      },
    };
    const redis = { multi: () => chain } as unknown as Pick<Redis, 'multi'>;
    return { queued, redis };
  }

  it('queues the session record and indexes in one transaction', async () => {
    const { queued, redis } = createMultiRedis(async () =>
      queued.map(() => [null, 'OK']),
    );

    const issued = await store.issueRefreshToken(redis, 'admin', 'user-1', 3);
    expect(issued.expiresIn).toBe(120);
    expect(issued.token.length).toBeGreaterThanOrEqual(32);

    expect(queued.map(([command]) => command)).toEqual([
      'set',
      'sadd',
      'expire',
      'sadd',
      'expire',
    ]);
    expect(queued[0]?.[1]).toBe(`mall:auth:admin:rt:${sha256(issued.token)}`);
    const record = JSON.parse(String(queued[0]?.[2])) as {
      familyId: string;
      userId: string;
    };
    expect(record.userId).toBe('user-1');
    expect(record.familyId.length).toBeGreaterThan(0);
    expect(queued[0]?.[3]).toBe('EX');
    expect(queued[0]?.[4]).toBe(120);
    expect(queued[1]).toEqual([
      'sadd',
      `mall:auth:admin:fam:${record.familyId}`,
      sha256(issued.token),
    ]);
    expect(queued[3]).toEqual([
      'sadd',
      'mall:auth:admin:userfams:user-1',
      record.familyId,
    ]);
  });

  it('throws when the transaction aborts', async () => {
    const { redis } = createMultiRedis(async () => null);
    await expect(
      store.issueRefreshToken(redis, 'admin', 'user-1', 0),
    ).rejects.toThrow('Failed to issue refresh token');
  });

  it('throws when any queued command fails', async () => {
    const { redis } = createMultiRedis(async () => [
      [null, 'OK'],
      [new Error('WRONGTYPE'), null],
    ]);
    await expect(
      store.issueRefreshToken(redis, 'admin', 'user-1', 0),
    ).rejects.toThrow('WRONGTYPE');
  });
});

describe('script invocation wiring', () => {
  it('rotateRefreshToken passes both old-token keys, hashes, TTL and grace window', async () => {
    const calls: EvalArgs[] = [];
    const redis = {
      eval: async (...args: EvalArgs) => {
        calls.push(args);
        return ['ok', 'user-9', 'fam-9', '2', '120'];
      },
    } as unknown as Pick<Redis, 'eval'>;

    const result = await store.rotateRefreshToken(redis, 'admin', 'old-token');
    if (result.status !== 'ok') {
      throw new Error(`expected ok rotation, got ${result.status}`);
    }
    expect(result.userId).toBe('user-9');
    expect(result.tokenVersion).toBe(2);
    expect(result.expiresIn).toBe(120);
    expect(result.token).not.toBe('old-token');
    expect(result.token.length).toBeGreaterThanOrEqual(32);

    const [
      script,
      numKeys,
      oldRtKey,
      oldUsedKey,
      prefix,
      oldHash,
      newHash,
      ttl,
      grace,
    ] = calls[0];
    expect(script).toContain('reused-grace');
    expect(script).toContain("redis.call('PTTL', oldKey)");
    expect(script).toContain("'PX', remainingMs");
    expect(numKeys).toBe(2);
    expect(oldRtKey).toBe(`mall:auth:admin:rt:${sha256('old-token')}`);
    expect(oldUsedKey).toBe(`mall:auth:admin:rtused:${sha256('old-token')}`);
    expect(prefix).toBe('mall:auth:admin:');
    expect(oldHash).toBe(sha256('old-token'));
    expect(String(newHash)).toMatch(/^[a-f0-9]{64}$/);
    expect(ttl).toBe('120');
    expect(grace).toBe(String(store.REFRESH_REUSE_GRACE_MS));
    expect(store.REFRESH_REUSE_GRACE_MS).toBe(10_000);
  });

  it('propagates reused-grace without throwing and uses the client realm prefix', async () => {
    const redis = {
      eval: async () => ['reused-grace'],
    } as unknown as Pick<Redis, 'eval'>;
    await expect(
      store.rotateRefreshToken(redis, 'client', 'old-token'),
    ).resolves.toEqual({ status: 'reused-grace' });
  });

  it('revokeRefreshToken looks up both rt and rtused for the same token', async () => {
    const calls: EvalArgs[] = [];
    const redis = {
      eval: async (...args: EvalArgs) => {
        calls.push(args);
        return 0;
      },
    } as unknown as Pick<Redis, 'eval'>;
    await store.revokeRefreshToken(redis, 'admin', 'old-token');
    const [, numKeys, rtKey, usedKey, prefix] = calls[0];
    expect(numKeys).toBe(2);
    expect(rtKey).toBe(`mall:auth:admin:rt:${sha256('old-token')}`);
    expect(usedKey).toBe(`mall:auth:admin:rtused:${sha256('old-token')}`);
    expect(prefix).toBe('mall:auth:admin:');
  });

  it('revokeAllUserSessions and revokeFamily address the expected keys', async () => {
    const calls: EvalArgs[] = [];
    const redis = {
      eval: async (...args: EvalArgs) => {
        calls.push(args);
        return 0;
      },
    } as unknown as Pick<Redis, 'eval'>;
    await store.revokeAllUserSessions(redis, 'client', 'user-7');
    await store.revokeFamily(redis, 'admin', 'fam-7');

    expect(calls[0]?.[1]).toBe(1);
    expect(calls[0]?.[2]).toBe('mall:auth:client:userfams:user-7');
    expect(calls[0]?.[3]).toBe('mall:auth:client:');
    expect(calls[0]?.[4]).toBe('user-7');

    expect(calls[1]?.[1]).toBe(1);
    expect(calls[1]?.[2]).toBe('mall:auth:admin:fam:fam-7');
    expect(calls[1]?.[3]).toBe('mall:auth:admin:');
    expect(calls[1]?.[4]).toBe('fam-7');
  });
});
