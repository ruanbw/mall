import process from 'node:process';

export type AuthRealm = 'admin' | 'client';

interface RealmAuthConfig {
  accessTtl: number;
  refreshTtl: number;
  secret: string;
}

interface AuthConfig {
  admin: RealmAuthConfig;
  client: RealmAuthConfig;
  cookieSecure: boolean;
}

/** .env 中随仓库提交的开发占位值，生产环境禁止使用 */
const DEV_PLACEHOLDER_SECRETS = new Set([
  'dev-admin-jwt-secret-change-me-0123456789',
  'dev-client-jwt-secret-change-me-0123456789',
]);

function readSecret(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is not set`);
  }
  if (
    process.env.NODE_ENV === 'production' &&
    (DEV_PLACEHOLDER_SECRETS.has(value) || value.length < 32)
  ) {
    throw new Error(
      `${name} must be replaced with a strong secret (>= 32 chars) in production`,
    );
  }
  return value;
}

function positiveInt(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return fallback;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

const adminSecret = readSecret('AUTH_ADMIN_JWT_SECRET');
const clientSecret = readSecret('AUTH_CLIENT_JWT_SECRET');

if (adminSecret === clientSecret) {
  throw new Error(
    'AUTH_ADMIN_JWT_SECRET and AUTH_CLIENT_JWT_SECRET must be different values',
  );
}

export const authConfig: AuthConfig = {
  admin: {
    accessTtl: positiveInt('AUTH_ADMIN_ACCESS_TTL', 900),
    refreshTtl: positiveInt('AUTH_ADMIN_REFRESH_TTL', 14 * 24 * 60 * 60),
    secret: adminSecret,
  },
  client: {
    accessTtl: positiveInt('AUTH_CLIENT_ACCESS_TTL', 1800),
    refreshTtl: positiveInt('AUTH_CLIENT_REFRESH_TTL', 30 * 24 * 60 * 60),
    secret: clientSecret,
  },
  cookieSecure: process.env.AUTH_COOKIE_SECURE === 'true',
};
