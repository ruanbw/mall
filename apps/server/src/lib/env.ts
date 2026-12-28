import process from 'node:process';

export type AuthRealm = 'admin' | 'client';

/** 读取认证配置所需的 env 形状，便于纯函数单测 */
export type AuthEnv = Record<string, string | undefined>;

export interface RealmAuthConfig {
  accessTtl: number;
  refreshTtl: number;
  secret: string;
}

export interface AuthIpRateLimitConfig {
  loginPerMinute: number;
  registerPerMinute: number;
}

export interface AuthConfig {
  admin: RealmAuthConfig;
  client: RealmAuthConfig;
  cookieSecure: boolean;
  ipRateLimit: AuthIpRateLimitConfig;
}

/** .env 中随仓库提交的开发占位值，生产环境禁止使用；非生产也必须显式允许 */
const DEV_PLACEHOLDER_SECRETS = new Set([
  'dev-admin-jwt-secret-change-me-0123456789',
  'dev-client-jwt-secret-change-me-0123456789',
]);

export const MIN_JWT_SECRET_LENGTH = 32;

const DEFAULT_ADMIN_ACCESS_TTL = 900;
const DEFAULT_ADMIN_REFRESH_TTL = 14 * 24 * 60 * 60;
const DEFAULT_CLIENT_ACCESS_TTL = 1800;
const DEFAULT_CLIENT_REFRESH_TTL = 30 * 24 * 60 * 60;

export const DEFAULT_LOGIN_IP_RATE_LIMIT_PER_MIN = 60;
export const DEFAULT_REGISTER_IP_RATE_LIMIT_PER_MIN = 10;

export function isProductionEnv(env: AuthEnv): boolean {
  return env.NODE_ENV?.trim().toLowerCase() === 'production';
}

export function parsePositiveInt(
  raw: string | undefined,
  fallback: number,
): number {
  const value = raw?.trim();
  if (!value) {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** 仅显式的 ALLOW_INSECURE_DEV_SECRETS=true 才允许本地使用占位/短密钥 */
export function allowsInsecureDevSecrets(env: AuthEnv): boolean {
  return env.ALLOW_INSECURE_DEV_SECRETS?.trim().toLowerCase() === 'true';
}

export function isWeakJwtSecret(secret: string): boolean {
  return (
    DEV_PLACEHOLDER_SECRETS.has(secret) || secret.length < MIN_JWT_SECRET_LENGTH
  );
}

function readSecret(env: AuthEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is not set`);
  }
  if (isWeakJwtSecret(value)) {
    if (isProductionEnv(env)) {
      throw new Error(
        `${name} must be replaced with a strong secret (>= 32 chars) in production`,
      );
    }
    if (!allowsInsecureDevSecrets(env)) {
      throw new Error(
        `${name} is a development placeholder or shorter than 32 chars; use a strong secret or explicitly set ALLOW_INSECURE_DEV_SECRETS=true for local development`,
      );
    }
  }
  return value;
}

/**
 * 生产默认启用 Secure Cookie，只有显式 AUTH_COOKIE_SECURE=false 才关闭；
 * 非生产沿用环境变量（仅 'true' 开启）。
 */
export function resolveCookieSecure(env: AuthEnv): boolean {
  const raw = env.AUTH_COOKIE_SECURE?.trim().toLowerCase();
  if (isProductionEnv(env)) {
    return raw !== 'false';
  }
  return raw === 'true';
}

/** 纯函数：从给定 env 读取并校验认证配置 */
export function loadAuthConfig(env: AuthEnv = process.env): AuthConfig {
  const adminSecret = readSecret(env, 'AUTH_ADMIN_JWT_SECRET');
  const clientSecret = readSecret(env, 'AUTH_CLIENT_JWT_SECRET');

  if (adminSecret === clientSecret) {
    throw new Error(
      'AUTH_ADMIN_JWT_SECRET and AUTH_CLIENT_JWT_SECRET must be different values',
    );
  }

  return {
    admin: {
      accessTtl: parsePositiveInt(
        env.AUTH_ADMIN_ACCESS_TTL,
        DEFAULT_ADMIN_ACCESS_TTL,
      ),
      refreshTtl: parsePositiveInt(
        env.AUTH_ADMIN_REFRESH_TTL,
        DEFAULT_ADMIN_REFRESH_TTL,
      ),
      secret: adminSecret,
    },
    client: {
      accessTtl: parsePositiveInt(
        env.AUTH_CLIENT_ACCESS_TTL,
        DEFAULT_CLIENT_ACCESS_TTL,
      ),
      refreshTtl: parsePositiveInt(
        env.AUTH_CLIENT_REFRESH_TTL,
        DEFAULT_CLIENT_REFRESH_TTL,
      ),
      secret: clientSecret,
    },
    cookieSecure: resolveCookieSecure(env),
    ipRateLimit: {
      loginPerMinute: parsePositiveInt(
        env.AUTH_LOGIN_IP_RATE_LIMIT_PER_MIN,
        DEFAULT_LOGIN_IP_RATE_LIMIT_PER_MIN,
      ),
      registerPerMinute: parsePositiveInt(
        env.AUTH_REGISTER_IP_RATE_LIMIT_PER_MIN,
        DEFAULT_REGISTER_IP_RATE_LIMIT_PER_MIN,
      ),
    },
  };
}

/** 导入时读取一次 process.env（保持既有导出 API） */
export const authConfig: AuthConfig = loadAuthConfig(process.env);
