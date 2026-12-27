// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ORIGINAL_ENV = { ...process.env };
const STRONG_ADMIN = 'admin-strong-secret-0123456789abcdef'; // >= 32
const STRONG_CLIENT = 'client-strong-secret-0123456789abcdef'; // >= 32
const PLACEHOLDER_ADMIN = 'dev-admin-jwt-secret-change-me-0123456789';
const PLACEHOLDER_CLIENT = 'dev-client-jwt-secret-change-me-0123456789';

type EnvModule = typeof import('./env.js');
let env: EnvModule;

beforeAll(async () => {
  process.env.AUTH_ADMIN_JWT_SECRET = STRONG_ADMIN;
  process.env.AUTH_CLIENT_JWT_SECRET = STRONG_CLIENT;
  delete process.env.ALLOW_INSECURE_DEV_SECRETS;
  delete process.env.NODE_ENV;
  delete process.env.AUTH_COOKIE_SECURE;
  env = await import('./env.js');
});

afterAll(() => {
  process.env = { ...ORIGINAL_ENV };
});

function strongEnv(overrides: Record<string, string | undefined> = {}) {
  return {
    AUTH_ADMIN_JWT_SECRET: STRONG_ADMIN,
    AUTH_CLIENT_JWT_SECRET: STRONG_CLIENT,
    ...overrides,
  };
}

describe('loadAuthConfig secrets', () => {
  it('rejects placeholder and short secrets in production even when dev override is set', () => {
    expect(() =>
      env.loadAuthConfig(
        strongEnv({
          ALLOW_INSECURE_DEV_SECRETS: 'true',
          AUTH_ADMIN_JWT_SECRET: PLACEHOLDER_ADMIN,
          NODE_ENV: 'production',
        }),
      ),
    ).toThrow(/AUTH_ADMIN_JWT_SECRET/);
    expect(() =>
      env.loadAuthConfig(
        strongEnv({
          ALLOW_INSECURE_DEV_SECRETS: 'true',
          AUTH_CLIENT_JWT_SECRET: PLACEHOLDER_CLIENT,
          NODE_ENV: 'production',
        }),
      ),
    ).toThrow(/AUTH_CLIENT_JWT_SECRET/);
    expect(() =>
      env.loadAuthConfig(
        strongEnv({
          ALLOW_INSECURE_DEV_SECRETS: 'true',
          AUTH_ADMIN_JWT_SECRET: 'short-secret',
          NODE_ENV: 'production',
        }),
      ),
    ).toThrow(/AUTH_ADMIN_JWT_SECRET/);
  });

  it('accepts strong distinct secrets in production', () => {
    const config = env.loadAuthConfig(strongEnv({ NODE_ENV: 'production' }));
    expect(config.admin.secret).toBe(STRONG_ADMIN);
    expect(config.client.secret).toBe(STRONG_CLIENT);
  });

  it('rejects missing secrets', () => {
    expect(() =>
      env.loadAuthConfig({ AUTH_CLIENT_JWT_SECRET: STRONG_CLIENT }),
    ).toThrow(/AUTH_ADMIN_JWT_SECRET is not set/);
    expect(() =>
      env.loadAuthConfig({ AUTH_ADMIN_JWT_SECRET: STRONG_ADMIN }),
    ).toThrow(/AUTH_CLIENT_JWT_SECRET is not set/);
  });

  it('rejects identical secrets in every environment', () => {
    expect(() =>
      env.loadAuthConfig(strongEnv({ AUTH_CLIENT_JWT_SECRET: STRONG_ADMIN })),
    ).toThrow(/must be different/);
    expect(() =>
      env.loadAuthConfig(
        strongEnv({
          ALLOW_INSECURE_DEV_SECRETS: 'true',
          AUTH_ADMIN_JWT_SECRET: PLACEHOLDER_ADMIN,
          AUTH_CLIENT_JWT_SECRET: PLACEHOLDER_ADMIN,
          NODE_ENV: 'development',
        }),
      ),
    ).toThrow(/must be different/);
  });

  it('allows placeholder or short secrets outside production only with explicit opt-in', () => {
    for (const secret of [PLACEHOLDER_ADMIN, 'short-secret']) {
      expect(() =>
        env.loadAuthConfig(
          strongEnv({
            AUTH_ADMIN_JWT_SECRET: secret,
            NODE_ENV: 'development',
          }),
        ),
      ).toThrow(/ALLOW_INSECURE_DEV_SECRETS=true/);
      expect(() =>
        env.loadAuthConfig(
          strongEnv({
            ALLOW_INSECURE_DEV_SECRETS: '1',
            AUTH_ADMIN_JWT_SECRET: secret,
            NODE_ENV: 'development',
          }),
        ),
      ).toThrow(/ALLOW_INSECURE_DEV_SECRETS=true/);
      const config = env.loadAuthConfig(
        strongEnv({
          ALLOW_INSECURE_DEV_SECRETS: 'true',
          AUTH_ADMIN_JWT_SECRET: secret,
          NODE_ENV: 'development',
        }),
      );
      expect(config.admin.secret).toBe(secret);
    }
  });

  it('accepts strong secrets outside production without the dev opt-in', () => {
    expect(() =>
      env.loadAuthConfig(strongEnv({ NODE_ENV: 'test' })),
    ).not.toThrow();
    expect(() => env.loadAuthConfig(strongEnv())).not.toThrow();
  });
});

describe('resolveCookieSecure', () => {
  it('defaults to secure in production unless explicitly false', () => {
    expect(env.resolveCookieSecure({ NODE_ENV: 'production' })).toBe(true);
    expect(
      env.resolveCookieSecure({
        AUTH_COOKIE_SECURE: 'true',
        NODE_ENV: 'production',
      }),
    ).toBe(true);
    expect(
      env.resolveCookieSecure({
        AUTH_COOKIE_SECURE: 'FALSE',
        NODE_ENV: 'production',
      }),
    ).toBe(false);
  });

  it('follows the env value outside production', () => {
    expect(env.resolveCookieSecure({ NODE_ENV: 'development' })).toBe(false);
    expect(
      env.resolveCookieSecure({
        AUTH_COOKIE_SECURE: 'false',
        NODE_ENV: 'development',
      }),
    ).toBe(false);
    expect(
      env.resolveCookieSecure({
        AUTH_COOKIE_SECURE: 'true',
        NODE_ENV: 'development',
      }),
    ).toBe(true);
  });
});

describe('loadAuthConfig TTLs and rate limits', () => {
  it('uses documented defaults when env is absent', () => {
    const config = env.loadAuthConfig(strongEnv({ NODE_ENV: 'development' }));
    expect(config.admin.accessTtl).toBe(900);
    expect(config.admin.refreshTtl).toBe(14 * 24 * 60 * 60);
    expect(config.client.accessTtl).toBe(1800);
    expect(config.client.refreshTtl).toBe(30 * 24 * 60 * 60);
    expect(config.ipRateLimit).toEqual({
      loginPerMinute: 60,
      registerPerMinute: 10,
    });
    expect(config.cookieSecure).toBe(false);
  });

  it('reads positive integers from env and falls back on invalid values', () => {
    const config = env.loadAuthConfig(
      strongEnv({
        AUTH_ADMIN_ACCESS_TTL: '60',
        AUTH_ADMIN_REFRESH_TTL: '120',
        AUTH_CLIENT_ACCESS_TTL: '75',
        AUTH_CLIENT_REFRESH_TTL: '240',
        AUTH_COOKIE_SECURE: 'true',
        AUTH_LOGIN_IP_RATE_LIMIT_PER_MIN: '7',
        AUTH_REGISTER_IP_RATE_LIMIT_PER_MIN: '3',
        NODE_ENV: 'development',
      }),
    );
    expect(config.admin).toMatchObject({ accessTtl: 60, refreshTtl: 120 });
    expect(config.client).toMatchObject({ accessTtl: 75, refreshTtl: 240 });
    expect(config.cookieSecure).toBe(true);
    expect(config.ipRateLimit).toEqual({
      loginPerMinute: 7,
      registerPerMinute: 3,
    });

    for (const invalid of ['0', '-1', 'abc', '1.5', '']) {
      const fallback = env.loadAuthConfig(
        strongEnv({
          AUTH_ADMIN_ACCESS_TTL: invalid,
          AUTH_CLIENT_REFRESH_TTL: invalid,
          AUTH_LOGIN_IP_RATE_LIMIT_PER_MIN: invalid,
          AUTH_REGISTER_IP_RATE_LIMIT_PER_MIN: invalid,
          NODE_ENV: 'development',
        }),
      );
      expect(fallback.admin.accessTtl).toBe(900);
      expect(fallback.client.refreshTtl).toBe(30 * 24 * 60 * 60);
      expect(fallback.ipRateLimit).toEqual({
        loginPerMinute: 60,
        registerPerMinute: 10,
      });
    }
  });
});
