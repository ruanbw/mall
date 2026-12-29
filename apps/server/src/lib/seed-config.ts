import process from 'node:process';

export type SeedEnv = Record<string, string | undefined>;

export interface SeedUserConfig {
  password: string;
  username: string;
}

export interface SeedConfig {
  admin: SeedUserConfig;
  client: null | SeedUserConfig;
}

export const MIN_SEED_PASSWORD_LENGTH = 8;
/** 与登录接口的口令长度上限保持一致，避免种入无法登录的口令 */
export const MAX_SEED_PASSWORD_LENGTH = 128;
/** 与数据库 varchar(64) 及登录接口的用户名长度上限保持一致 */
export const MAX_SEED_USERNAME_LENGTH = 64;

/**
 * 仓库文档与 .env 中长期使用的开发默认口令。
 * 生产环境禁止继续使用；不要把它打印到日志或测试输出。
 */
export const DEV_DEFAULT_SEED_PASSWORD = '123456';

/** 生产环境明确拒绝的仓库默认/占位口令集合 */
const FORBIDDEN_PRODUCTION_SEED_PASSWORDS = new Set([
  DEV_DEFAULT_SEED_PASSWORD,
]);

function isProduction(env: SeedEnv): boolean {
  return env.NODE_ENV?.trim().toLowerCase() === 'production';
}

/**
 * 校验种子账号口令（纯函数）：
 * - 生产：必须显式提供、至少 8 个非空白字符、且不是仓库默认开发口令；
 * - 非生产：未提供时回退到开发默认口令，保持本地一键 seed 体验；
 * - 所有环境都限制口令不超过登录接口上限，避免写入后无法登录。
 * 错误信息只包含变量名，不包含口令值。
 */
export function validateSeedPassword(
  name: string,
  raw: string | undefined,
  production: boolean,
): string {
  if (!production) {
    const password = raw && raw.length > 0 ? raw : DEV_DEFAULT_SEED_PASSWORD;
    if (password.length > MAX_SEED_PASSWORD_LENGTH) {
      throw new Error(
        `${name} must be at most ${MAX_SEED_PASSWORD_LENGTH} characters`,
      );
    }
    return password;
  }
  if (!raw) {
    throw new Error(`${name} must be set explicitly in production`);
  }
  if (
    FORBIDDEN_PRODUCTION_SEED_PASSWORDS.has(raw) ||
    FORBIDDEN_PRODUCTION_SEED_PASSWORDS.has(raw.trim())
  ) {
    throw new Error(
      `${name} must not use the repository development default in production`,
    );
  }
  if (raw.trim().length < MIN_SEED_PASSWORD_LENGTH) {
    throw new Error(
      `${name} must be at least ${MIN_SEED_PASSWORD_LENGTH} non-whitespace characters in production`,
    );
  }
  if (raw.length > MAX_SEED_PASSWORD_LENGTH) {
    throw new Error(
      `${name} must be at most ${MAX_SEED_PASSWORD_LENGTH} characters`,
    );
  }
  return raw;
}

function validateSeedUsername(name: string, username: string): string {
  if (username.length > MAX_SEED_USERNAME_LENGTH) {
    throw new Error(
      `${name} must be at most ${MAX_SEED_USERNAME_LENGTH} characters`,
    );
  }
  return username;
}

/** 纯函数：解析 seed 所需账号；不修改 process.env，也不输出任何口令 */
export function resolveSeedConfig(env: SeedEnv = process.env): SeedConfig {
  const production = isProduction(env);

  const adminUsername = validateSeedUsername(
    'SEED_ADMIN_USERNAME',
    env.SEED_ADMIN_USERNAME?.trim() || 'admin',
  );
  const adminPassword = validateSeedPassword(
    'SEED_ADMIN_PASSWORD',
    env.SEED_ADMIN_PASSWORD,
    production,
  );

  const rawClientUsername = env.SEED_CLIENT_USERNAME?.trim() || '';
  const clientUsername = rawClientUsername
    ? validateSeedUsername('SEED_CLIENT_USERNAME', rawClientUsername)
    : '';
  const client = clientUsername
    ? {
        password: validateSeedPassword(
          'SEED_CLIENT_PASSWORD',
          env.SEED_CLIENT_PASSWORD,
          production,
        ),
        username: clientUsername,
      }
    : null;

  return {
    admin: { password: adminPassword, username: adminUsername },
    client,
  };
}
