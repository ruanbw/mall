// @vitest-environment node
import type { AppEnv } from '../types.js';

import { Hono } from 'hono';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const mocks = vi.hoisted(() => ({
  MAX_LOGIN_FAILURES: 5,
  clearLoginFailures: vi.fn(),
  consumeAuthIpRateLimit: vi.fn(),
  issueRefreshToken: vi.fn(),
  reserveLoginAttempt: vi.fn(),
  revokeRefreshToken: vi.fn(),
  rotateRefreshToken: vi.fn(),
}));

vi.mock('../lib/token-store.js', () => mocks);

const passwordMocks = vi.hoisted(() => ({
  hashPassword: vi.fn<(password: string) => Promise<string>>(),
}));

vi.mock('../lib/password.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/password.js')>();
  passwordMocks.hashPassword.mockImplementation(actual.hashPassword);
  return {
    ...actual,
    hashPassword: passwordMocks.hashPassword,
  };
});

const ORIGINAL_ENV = { ...process.env };
const ADMIN_SECRET = 'admin-unit-test-secret-0123456789abcdef';
const CLIENT_SECRET = 'client-unit-test-secret-0123456789abcdef';
const TEST_PASSWORD = 'test-password-12345';

type AuthRoutesModule = typeof import('./auth.js');
type ClientAuthRoutesModule = typeof import('./client-auth.js');

let authRoutes: AuthRoutesModule['authRoutes'];
let clientAuthRoutes: ClientAuthRoutesModule['clientAuthRoutes'];
let hashPassword: (password: string) => Promise<string>;
let passwordHash = '';
let order: string[] = [];
let fakeRedis: Record<string, never>;

beforeAll(async () => {
  process.env.AUTH_ADMIN_JWT_SECRET = ADMIN_SECRET;
  process.env.AUTH_CLIENT_JWT_SECRET = CLIENT_SECRET;
  process.env.AUTH_ADMIN_ACCESS_TTL = '900';
  process.env.AUTH_CLIENT_ACCESS_TTL = '1800';
  process.env.AUTH_ADMIN_REFRESH_TTL = '1209600';
  process.env.AUTH_CLIENT_REFRESH_TTL = '2592000';
  process.env.NODE_ENV = 'development';
  delete process.env.AUTH_COOKIE_SECURE;
  delete process.env.ALLOW_INSECURE_DEV_SECRETS;

  ({ authRoutes } = await import('./auth.js'));
  ({ clientAuthRoutes } = await import('./client-auth.js'));
  ({ hashPassword } = await import('../lib/password.js'));
  passwordHash = await hashPassword(TEST_PASSWORD);
  fakeRedis = {};
});

beforeEach(() => {
  vi.clearAllMocks();
  order = [];
  mocks.consumeAuthIpRateLimit.mockImplementation(async () => {
    order.push('ip');
    return { allowed: true, count: 1 };
  });
  mocks.reserveLoginAttempt.mockImplementation(async () => {
    order.push('reserve');
    return 1;
  });
  mocks.clearLoginFailures.mockImplementation(async () => {
    order.push('clear');
  });
  mocks.issueRefreshToken.mockImplementation(async () => {
    order.push('issue');
    return { expiresIn: 120, token: 'fresh-refresh-token' };
  });
  mocks.revokeRefreshToken.mockImplementation(async () => {
    order.push('revoke');
  });
  mocks.rotateRefreshToken.mockImplementation(async () => {
    order.push('rotate');
    return { status: 'invalid' };
  });
});

afterAll(() => {
  process.env = { ...ORIGINAL_ENV };
});

const DB_UNAVAILABLE = new Error('db must not be reached');

/** 一旦 DB 被访问就抛错的替身：验证限流在 DB/scrypt 之前生效 */
function throwingDb(calls: string[]) {
  return {
    select() {
      calls.push('db');
      throw DB_UNAVAILABLE;
    },
    update() {
      calls.push('db');
      throw DB_UNAVAILABLE;
    },
  };
}

/** 返回固定查询结果、记录 update 的替身 */
function resultDb(
  calls: string[],
  rows: unknown[],
  options: {
    onUpdate?: () => void;
    updateError?: Error;
    updateReturning?: unknown[];
  } = {},
) {
  const selectChain = {
    from: () => selectChain,
    limit: async () => {
      calls.push('db.select');
      return rows;
    },
    where: () => selectChain,
  };
  const updateChain = {
    returning: async () => {
      calls.push('db.update');
      options.onUpdate?.();
      if (options.updateError) {
        throw options.updateError;
      }
      if (options.updateReturning !== undefined) {
        return options.updateReturning;
      }
      return rows.map((row) => ({ id: (row as { id?: string }).id }));
    },
    set: () => updateChain,
    where: () => updateChain,
  };
  return {
    select: () => selectChain,
    update: () => updateChain,
  };
}

function createApp(db: unknown) {
  const app = new Hono<AppEnv>();
  app.onError((_error, c) =>
    c.json({ code: 500, data: null, message: '服务器内部错误' }, 500),
  );
  app.use(async (c, next) => {
    c.set('db', db as never);
    c.set('redis', fakeRedis as never);
    await next();
  });
  app.route('/api/auth', authRoutes);
  app.route('/api/client/auth', clientAuthRoutes);
  return app;
}

function postJson(
  app: Hono<AppEnv>,
  path: string,
  body: unknown,
  cookie?: string,
) {
  return app.request(path, {
    body: JSON.stringify(body),
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    method: 'POST',
  });
}

function expectClearedCookie(response: Response, name: string) {
  const setCookie = response.headers.get('set-cookie') ?? '';
  expect(setCookie).toContain(`${name}=;`);
  expect(setCookie).toMatch(/Max-Age=0/i);
}

function expectIssuedCookie(
  response: Response,
  name: string,
  value: string,
  path: string,
) {
  const setCookie = response.headers.get('set-cookie') ?? '';
  expect(setCookie).toContain(`${name}=${value}`);
  expect(setCookie).toContain(`Path=${path}`);
  expect(setCookie).toMatch(/HttpOnly/i);
  expect(setCookie).not.toMatch(/Secure/);
}

describe('admin login hardening', () => {
  it('rejects the 6th reserved attempt with 429 before touching DB or scrypt', async () => {
    mocks.reserveLoginAttempt.mockImplementation(async () => {
      order.push('reserve');
      return 6;
    });
    const calls: string[] = [];
    const app = createApp(throwingDb(calls));

    const response = await postJson(app, '/api/auth/login', {
      password: 'whatever-password',
      username: 'admin',
    });

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({
      code: 429,
      data: null,
      message: '登录失败次数过多，请稍后再试',
    });
    expect(order).toEqual(['ip', 'reserve']);
    expect(calls).toEqual([]);
    expect(mocks.reserveLoginAttempt).toHaveBeenCalledWith(
      fakeRedis,
      'admin',
      'admin',
    );
    expect(mocks.reserveLoginAttempt).toHaveBeenCalledTimes(1);
  });

  it('lets reserved attempts 1..5 proceed to DB and reserves before the DB query', async () => {
    mocks.reserveLoginAttempt.mockImplementation(async () => {
      order.push('reserve');
      return 5;
    });
    const calls: string[] = [];
    const app = createApp(throwingDb(calls));

    const response = await postJson(app, '/api/auth/login', {
      password: 'whatever-password',
      username: 'admin',
    });

    expect(response.status).toBe(500);
    expect(order).toEqual(['ip', 'reserve']);
    expect(calls).toEqual(['db']);
    expect(mocks.clearLoginFailures).not.toHaveBeenCalled();
  });

  it('applies the per-IP login limit before reserving username attempts', async () => {
    mocks.consumeAuthIpRateLimit.mockImplementation(async () => {
      order.push('ip');
      return { allowed: false, count: 61 };
    });
    const calls: string[] = [];
    const app = createApp(throwingDb(calls));

    const response = await postJson(app, '/api/auth/login', {
      password: 'whatever-password',
      username: 'admin',
    });

    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ code: 429, data: null });
    expect(mocks.consumeAuthIpRateLimit).toHaveBeenCalledWith(
      fakeRedis,
      'admin',
      'login',
      'anonymous',
    );
    expect(mocks.reserveLoginAttempt).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('validates the body before consuming IP quota or reserving attempts', async () => {
    const app = createApp(throwingDb([]));
    const response = await postJson(app, '/api/auth/login', {
      password: '',
      username: 'admin',
    });
    expect(response.status).toBe(400);
    expect(mocks.consumeAuthIpRateLimit).not.toHaveBeenCalled();
    expect(mocks.reserveLoginAttempt).not.toHaveBeenCalled();
  });

  it('fails closed with 500 before DB when the IP limiter Redis call errors', async () => {
    mocks.consumeAuthIpRateLimit.mockRejectedValue(
      new Error('redis unavailable'),
    );
    const calls: string[] = [];
    const app = createApp(throwingDb(calls));

    const response = await postJson(app, '/api/auth/login', {
      password: 'whatever-password',
      username: 'admin',
    });

    expect(response.status).toBe(500);
    expect(mocks.reserveLoginAttempt).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('fails closed with 500 before DB when reserving the login attempt errors', async () => {
    mocks.reserveLoginAttempt.mockRejectedValue(new Error('redis unavailable'));
    const calls: string[] = [];
    const app = createApp(throwingDb(calls));

    const response = await postJson(app, '/api/auth/login', {
      password: 'whatever-password',
      username: 'admin',
    });

    expect(response.status).toBe(500);
    expect(calls).toEqual([]);
  });

  it('clears failures, stores the user token version and sets the refresh cookie on success', async () => {
    const calls: string[] = [];
    mocks.issueRefreshToken.mockImplementation(async () => {
      order.push('issue');
      return { expiresIn: 120, token: 'fresh-admin-refresh' };
    });
    const db = resultDb(calls, [
      {
        id: 'admin-1',
        passwordHash,
        status: 1,
        tokenVersion: 7,
        username: 'admin',
      },
    ]);
    const app = createApp(db);

    const response = await postJson(app, '/api/auth/login', {
      password: TEST_PASSWORD,
      username: 'admin',
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      code: 0,
      data: { accessToken: expect.any(String) },
      message: 'ok',
    });
    expect(order).toEqual(['ip', 'reserve', 'clear', 'issue']);
    expect(mocks.issueRefreshToken).toHaveBeenCalledWith(
      fakeRedis,
      'admin',
      'admin-1',
      7,
    );
    expect(mocks.clearLoginFailures).toHaveBeenCalledWith(
      fakeRedis,
      'admin',
      'admin',
    );
    expect(calls).toEqual(['db.select', 'db.update']);
    expectIssuedCookie(
      response,
      'mall_admin_rt',
      'fresh-admin-refresh',
      '/api/auth',
    );
  });

  it('does not issue a session or cookie when updating lastLoginAt fails', async () => {
    const calls: string[] = [];
    const db = resultDb(
      calls,
      [
        {
          id: 'admin-1',
          passwordHash,
          status: 1,
          tokenVersion: 7,
          username: 'admin',
        },
      ],
      { updateError: new Error('db write failed') },
    );
    const app = createApp(db);

    const response = await postJson(app, '/api/auth/login', {
      password: TEST_PASSWORD,
      username: 'admin',
    });

    expect(response.status).toBe(500);
    expect(mocks.clearLoginFailures).not.toHaveBeenCalled();
    expect(mocks.issueRefreshToken).not.toHaveBeenCalled();
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('rejects login without issuing a session when user state changed concurrently before lastLoginAt update', async () => {
    const calls: string[] = [];
    const db = resultDb(
      calls,
      [
        {
          id: 'admin-1',
          passwordHash,
          status: 1,
          tokenVersion: 7,
          username: 'admin',
        },
      ],
      { updateReturning: [] },
    );
    const app = createApp(db);

    const response = await postJson(app, '/api/auth/login', {
      password: TEST_PASSWORD,
      username: 'admin',
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      code: 403,
      message: '账号状态已变更，请重新登录',
    });
    expect(mocks.clearLoginFailures).not.toHaveBeenCalled();
    expect(mocks.issueRefreshToken).not.toHaveBeenCalled();
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('does not record another failure increment after a bad password (attempt already reserved)', async () => {
    const calls: string[] = [];
    const db = resultDb(calls, [
      {
        id: 'admin-1',
        passwordHash,
        status: 1,
        tokenVersion: 0,
        username: 'admin',
      },
    ]);
    const app = createApp(db);

    const response = await postJson(app, '/api/auth/login', {
      password: 'wrong-password',
      username: 'admin',
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 403, data: null });
    expect(mocks.reserveLoginAttempt).toHaveBeenCalledTimes(1);
    expect(mocks.issueRefreshToken).not.toHaveBeenCalled();
    expect(mocks.clearLoginFailures).not.toHaveBeenCalled();
    expect(calls).toEqual(['db.select']);
    const setCookie = response.headers.get('set-cookie') ?? '';
    expect(setCookie).toBe('');
  });
});

describe('admin refresh rotation handling', () => {
  it('returns 401 without clearing the refresh cookie for a concurrent reusable grace hit', async () => {
    mocks.rotateRefreshToken.mockImplementation(async () => {
      order.push('rotate');
      return { status: 'reused-grace' };
    });
    const calls: string[] = [];
    const app = createApp(throwingDb(calls));

    const response = await postJson(
      app,
      '/api/auth/refresh',
      {},
      'mall_admin_rt=old-admin-token',
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 401, data: null });
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(calls).toEqual([]);
    expect(mocks.revokeRefreshToken).not.toHaveBeenCalled();
  });

  it.each([{ status: 'reused' }, { status: 'invalid' }])(
    'clears the refresh cookie on $status without touching DB',
    async (rotated) => {
      mocks.rotateRefreshToken.mockResolvedValue(rotated);
      const calls: string[] = [];
      const app = createApp(throwingDb(calls));

      const response = await postJson(
        app,
        '/api/auth/refresh',
        {},
        'mall_admin_rt=old-admin-token',
      );

      expect(response.status).toBe(401);
      expect(calls).toEqual([]);
      expectClearedCookie(response, 'mall_admin_rt');
    },
  );

  it('returns 401 and clears the cookie when there is no refresh cookie', async () => {
    const app = createApp(throwingDb([]));
    const response = await postJson(app, '/api/auth/refresh', {});
    expect(response.status).toBe(401);
    expect(mocks.rotateRefreshToken).not.toHaveBeenCalled();
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('revokes the family and clears the cookie when tokenVersion no longer matches', async () => {
    mocks.rotateRefreshToken.mockResolvedValue({
      expiresIn: 1_209_600,
      status: 'ok',
      token: 'rotated-admin-token',
      tokenVersion: 2,
      userId: 'admin-1',
    });
    const calls: string[] = [];
    const db = resultDb(calls, [
      { id: 'admin-1', status: 1, tokenVersion: 3, username: 'admin' },
    ]);
    const app = createApp(db);

    const response = await postJson(
      app,
      '/api/auth/refresh',
      {},
      'mall_admin_rt=old-admin-token',
    );

    expect(response.status).toBe(401);
    expect(mocks.revokeRefreshToken).toHaveBeenCalledWith(
      fakeRedis,
      'admin',
      'rotated-admin-token',
    );
    expectClearedCookie(response, 'mall_admin_rt');
    expect(calls).toEqual(['db.select']);
  });

  it('revokes the family and clears the cookie when the user is disabled or missing', async () => {
    mocks.rotateRefreshToken.mockResolvedValue({
      expiresIn: 1_209_600,
      status: 'ok',
      token: 'rotated-admin-token',
      tokenVersion: 2,
      userId: 'admin-1',
    });
    for (const rows of [[], [{ id: 'admin-1', status: 0, tokenVersion: 2 }]]) {
      mocks.revokeRefreshToken.mockClear();
      const calls: string[] = [];
      const app = createApp(resultDb(calls, rows));
      const response = await postJson(
        app,
        '/api/auth/refresh',
        {},
        'mall_admin_rt=old-admin-token',
      );
      expect(response.status).toBe(401);
      expect(mocks.revokeRefreshToken).toHaveBeenCalledWith(
        fakeRedis,
        'admin',
        'rotated-admin-token',
      );
      expectClearedCookie(response, 'mall_admin_rt');
    }
  });

  it('returns the raw access token string and rotates the cookie on success', async () => {
    mocks.rotateRefreshToken.mockResolvedValue({
      expiresIn: 1_209_600,
      status: 'ok',
      token: 'rotated-admin-token',
      tokenVersion: 2,
      userId: 'admin-1',
    });
    const calls: string[] = [];
    const db = resultDb(calls, [
      { id: 'admin-1', status: 1, tokenVersion: 2, username: 'admin' },
    ]);
    const app = createApp(db);

    const response = await postJson(
      app,
      '/api/auth/refresh',
      {},
      'mall_admin_rt=old-admin-token',
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(typeof body).toBe('string');
    expect(body.split('.')).toHaveLength(3);
    expect(mocks.revokeRefreshToken).not.toHaveBeenCalled();
    expectIssuedCookie(
      response,
      'mall_admin_rt',
      'rotated-admin-token',
      '/api/auth',
    );
  });
});

describe('admin logout', () => {
  it('revokes the family and clears the cookie', async () => {
    const app = createApp(throwingDb([]));
    const response = await postJson(
      app,
      '/api/auth/logout',
      {},
      'mall_admin_rt=old-admin-token',
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ code: 0, data: '' });
    expect(mocks.revokeRefreshToken).toHaveBeenCalledWith(
      fakeRedis,
      'admin',
      'old-admin-token',
    );
    expectClearedCookie(response, 'mall_admin_rt');
  });

  it('still clears the cookie in finally when Redis revocation fails', async () => {
    mocks.revokeRefreshToken.mockImplementation(async () => {
      order.push('revoke');
      throw new Error('redis unavailable');
    });
    const app = createApp(throwingDb([]));
    const response = await postJson(
      app,
      '/api/auth/logout',
      {},
      'mall_admin_rt=old-admin-token',
    );
    expect(response.status).toBe(500);
    expect(order).toEqual(['revoke']);
    expectClearedCookie(response, 'mall_admin_rt');
  });

  it('clears the cookie without calling Redis when no cookie is present', async () => {
    const app = createApp(throwingDb([]));
    const response = await postJson(app, '/api/auth/logout', {});
    expect(response.status).toBe(200);
    expect(mocks.revokeRefreshToken).not.toHaveBeenCalled();
    expectClearedCookie(response, 'mall_admin_rt');
  });
});

describe('client register IP limiting', () => {
  const validBody = {
    nickname: 'Alice',
    password: TEST_PASSWORD,
    username: 'alice',
  };

  it('returns 429 before DB or scrypt when the IP register quota is exhausted', async () => {
    mocks.consumeAuthIpRateLimit.mockImplementation(async () => {
      order.push('ip');
      return { allowed: false, count: 11 };
    });
    const calls: string[] = [];
    const app = createApp(throwingDb(calls));

    const response = await postJson(
      app,
      '/api/client/auth/register',
      validBody,
    );

    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ code: 429, data: null });
    expect(mocks.consumeAuthIpRateLimit).toHaveBeenCalledWith(
      fakeRedis,
      'client',
      'register',
      'anonymous',
    );
    expect(order).toEqual(['ip']);
    expect(calls).toEqual([]);
  });

  it('proceeds to DB only after the IP quota allows the request', async () => {
    const calls: string[] = [];
    const app = createApp(throwingDb(calls));

    const response = await postJson(
      app,
      '/api/client/auth/register',
      validBody,
    );

    expect(response.status).toBe(500);
    expect(order).toEqual(['ip']);
    expect(calls).toEqual(['db']);
  });

  it('validates input before consuming IP quota', async () => {
    const app = createApp(throwingDb([]));
    const response = await postJson(app, '/api/client/auth/register', {
      password: 'short',
      username: 'alice',
    });
    expect(response.status).toBe(400);
    expect(mocks.consumeAuthIpRateLimit).not.toHaveBeenCalled();
  });

  it('returns 409 when concurrent register hits a wrapped unique violation', async () => {
    const db = {
      insert: () => ({
        values: () => ({
          returning: async () => {
            const error = new Error('Failed query');
            (error as Error & { cause?: unknown }).cause = {
              code: '23505',
              constraint: 'client_user_username_unique',
            };
            throw error;
          },
        }),
      }),
      select: () => resultDb([], []).select(),
    };
    const app = createApp(db);

    const response = await postJson(
      app,
      '/api/client/auth/register',
      validBody,
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 409,
      message: '用户名已被注册',
    });
  });
});

describe('client login hardening', () => {
  it('hashes the supplied password when the user does not exist', async () => {
    const calls: string[] = [];
    const app = createApp(resultDb(calls, []));
    const password = 'missing-user-password';

    const response = await postJson(app, '/api/client/auth/login', {
      password,
      username: 'missing-user',
    });

    expect(response.status).toBe(403);
    expect(passwordMocks.hashPassword).toHaveBeenCalledWith(password);
    expect(calls).toEqual(['db.select']);
  });

  it('rejects the 6th reserved attempt before DB', async () => {
    mocks.reserveLoginAttempt.mockImplementation(async () => {
      order.push('reserve');
      return 6;
    });
    const calls: string[] = [];
    const app = createApp(throwingDb(calls));

    const response = await postJson(app, '/api/client/auth/login', {
      password: 'whatever-password',
      username: 'alice',
    });

    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({
      code: 429,
      message: '登录失败次数过多，请稍后再试',
    });
    expect(order).toEqual(['ip', 'reserve']);
    expect(calls).toEqual([]);
    expect(mocks.reserveLoginAttempt).toHaveBeenCalledWith(
      fakeRedis,
      'client',
      'alice',
    );
  });

  it('applies the client IP login limit before reserving attempts', async () => {
    mocks.consumeAuthIpRateLimit.mockResolvedValue({
      allowed: false,
      count: 61,
    });
    const calls: string[] = [];
    const app = createApp(throwingDb(calls));

    const response = await postJson(app, '/api/client/auth/login', {
      password: 'whatever-password',
      username: 'alice',
    });

    expect(response.status).toBe(429);
    expect(mocks.reserveLoginAttempt).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('passes the user token version to issueRefreshToken and sets the client cookie on success', async () => {
    const calls: string[] = [];
    mocks.issueRefreshToken.mockResolvedValue({
      expiresIn: 240,
      token: 'fresh-client-refresh',
    });
    const db = resultDb(calls, [
      {
        id: 'client-1',
        passwordHash,
        status: 1,
        tokenVersion: 4,
        username: 'alice',
      },
    ]);
    const app = createApp(db);

    const response = await postJson(app, '/api/client/auth/login', {
      password: TEST_PASSWORD,
      username: 'alice',
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      code: 0,
      data: { accessToken: expect.any(String) },
    });
    expect(mocks.issueRefreshToken).toHaveBeenCalledWith(
      fakeRedis,
      'client',
      'client-1',
      4,
    );
    expect(calls).toEqual(['db.select', 'db.update']);
    expectIssuedCookie(
      response,
      'mall_client_rt',
      'fresh-client-refresh',
      '/api/client/auth',
    );
  });
});

describe('client login success ordering', () => {
  it('does not issue a session or cookie when updating lastLoginAt fails', async () => {
    const calls: string[] = [];
    const db = resultDb(
      calls,
      [
        {
          id: 'client-1',
          passwordHash,
          status: 1,
          tokenVersion: 4,
          username: 'alice',
        },
      ],
      { updateError: new Error('db write failed') },
    );
    const app = createApp(db);

    const response = await postJson(app, '/api/client/auth/login', {
      password: TEST_PASSWORD,
      username: 'alice',
    });

    expect(response.status).toBe(500);
    expect(mocks.clearLoginFailures).not.toHaveBeenCalled();
    expect(mocks.issueRefreshToken).not.toHaveBeenCalled();
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('rejects client login without issuing a session when user state changed concurrently', async () => {
    const calls: string[] = [];
    const db = resultDb(
      calls,
      [
        {
          id: 'client-1',
          passwordHash,
          status: 1,
          tokenVersion: 4,
          username: 'alice',
        },
      ],
      { updateReturning: [] },
    );
    const app = createApp(db);

    const response = await postJson(app, '/api/client/auth/login', {
      password: TEST_PASSWORD,
      username: 'alice',
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      code: 403,
      message: '账号状态已变更，请重新登录',
    });
    expect(mocks.clearLoginFailures).not.toHaveBeenCalled();
    expect(mocks.issueRefreshToken).not.toHaveBeenCalled();
    expect(response.headers.get('set-cookie')).toBeNull();
  });
});

describe('client refresh and logout', () => {
  it('returns 401 without clearing the cookie for a concurrent reusable grace hit', async () => {
    mocks.rotateRefreshToken.mockResolvedValue({ status: 'reused-grace' });
    const calls: string[] = [];
    const app = createApp(throwingDb(calls));

    const response = await postJson(
      app,
      '/api/client/auth/refresh',
      {},
      'mall_client_rt=old-client-token',
    );

    expect(response.status).toBe(401);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(calls).toEqual([]);
    expect(mocks.revokeRefreshToken).not.toHaveBeenCalled();
  });

  it('clears the cookie when the old token is replayed after the grace period', async () => {
    mocks.rotateRefreshToken.mockResolvedValue({ status: 'reused' });
    const calls: string[] = [];
    const app = createApp(throwingDb(calls));

    const response = await postJson(
      app,
      '/api/client/auth/refresh',
      {},
      'mall_client_rt=old-client-token',
    );

    expect(response.status).toBe(401);
    expect(calls).toEqual([]);
    expectClearedCookie(response, 'mall_client_rt');
  });

  it('revokes the family and clears the cookie on tokenVersion mismatch', async () => {
    mocks.rotateRefreshToken.mockResolvedValue({
      expiresIn: 240,
      status: 'ok',
      token: 'rotated-client-token',
      tokenVersion: 1,
      userId: 'client-1',
    });
    const calls: string[] = [];
    const app = createApp(
      resultDb(calls, [
        { id: 'client-1', status: 1, tokenVersion: 2, username: 'alice' },
      ]),
    );

    const response = await postJson(
      app,
      '/api/client/auth/refresh',
      {},
      'mall_client_rt=old-client-token',
    );

    expect(response.status).toBe(401);
    expect(mocks.revokeRefreshToken).toHaveBeenCalledWith(
      fakeRedis,
      'client',
      'rotated-client-token',
    );
    expectClearedCookie(response, 'mall_client_rt');
  });

  it('keeps the client envelope and rotates the cookie on success', async () => {
    mocks.rotateRefreshToken.mockResolvedValue({
      expiresIn: 240,
      status: 'ok',
      token: 'rotated-client-token',
      tokenVersion: 2,
      userId: 'client-1',
    });
    const calls: string[] = [];
    const app = createApp(
      resultDb(calls, [
        { id: 'client-1', status: 1, tokenVersion: 2, username: 'alice' },
      ]),
    );

    const response = await postJson(
      app,
      '/api/client/auth/refresh',
      {},
      'mall_client_rt=old-client-token',
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      code: 0,
      data: { accessToken: expect.any(String) },
      message: 'ok',
    });
    expect(mocks.revokeRefreshToken).not.toHaveBeenCalled();
    expectIssuedCookie(
      response,
      'mall_client_rt',
      'rotated-client-token',
      '/api/client/auth',
    );
  });

  it('still clears the client cookie in finally when Redis revocation fails on logout', async () => {
    mocks.revokeRefreshToken.mockImplementation(async () => {
      order.push('revoke');
      throw new Error('redis unavailable');
    });
    const app = createApp(throwingDb([]));
    const response = await postJson(
      app,
      '/api/client/auth/logout',
      {},
      'mall_client_rt=old-client-token',
    );
    expect(response.status).toBe(500);
    expect(order).toEqual(['revoke']);
    expectClearedCookie(response, 'mall_client_rt');
  });
});
