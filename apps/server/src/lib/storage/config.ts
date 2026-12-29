import path from 'node:path';
import process from 'node:process';

import { readPositiveInt } from './policy.js';

/**
 * 本地开发占位 fs 签名密钥；仅为兼容旧测试/脚本引用保留。
 * readStorageConfig 不会默认回退到该值，且未显式开启
 * ALLOW_INSECURE_DEV_SECRETS 的开发环境与生产环境都会拒绝它。
 */
export const DEV_FS_SECRET = 'mall-dev-fs-upload-secret-change-me';

/**
 * 仓库历史/开发环境中出现过的已知开发密钥集合。
 * 生产环境一律拒绝；非生产环境仅当 ALLOW_INSECURE_DEV_SECRETS=true 时允许。
 * 注意：不要把这些值打印到日志或测试输出中。
 */
const KNOWN_DEV_FS_SECRETS: ReadonlySet<string> = new Set([
  DEV_FS_SECRET,
  // 当前 apps/server/.env 中预置的 36 位开发密钥
  'mall-dev-fs-upload-secret-0123456789',
]);

export interface FsStorageConfig {
  driver: 'fs';
  fsRoot: string;
  fsSecret: string;
  presignTtl: number;
  publicBaseUrl: string;
}

export interface OssStorageConfig {
  accessKeyId: string;
  accessKeySecret: string;
  bucket: string;
  /**
   * 是否通过绑定到 Bucket 的自定义域名访问。
   * 与 publicBaseUrl 无关（publicBaseUrl 仅用于拼接公开读 URL）。
   */
  cname: boolean;
  driver: 'oss';
  endpoint?: string;
  presignTtl: number;
  publicBaseUrl?: string;
  region: string;
  secure: boolean;
}

export interface S3StorageConfig {
  accessKeyId: string;
  bucket: string;
  driver: 's3';
  endpoint: string;
  /** 浏览器可达端点，用于签发预签名 URL */
  publicEndpoint: string;
  publicBaseUrl: string;
  region: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  presignTtl: number;
}

export type StorageConfig =
  | FsStorageConfig
  | OssStorageConfig
  | S3StorageConfig;

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is not set`);
  }
  return value;
}

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

/** OSS region 规范化：去空白、统一小写，并补全 `oss-` 前缀 */
function normalizeOssRegion(region: string): string {
  const normalized = region.trim().toLowerCase();
  return normalized.startsWith('oss-') ? normalized : `oss-${normalized}`;
}

/** S3 虚拟主机风格（forcePathStyle=false）的默认公开访问基址 */
function buildVirtualHostBaseUrl(endpoint: string, bucket: string): string {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error(
      `STORAGE_S3_PUBLIC_ENDPOINT is not a valid URL: ${endpoint}`,
    );
  }
  return `${url.protocol}//${bucket}.${url.host}`;
}

/**
 * 读取并校验对象存储配置（按 STORAGE_DRIVER 条件校验）。
 * 默认驱动为 fs，方便无外部依赖的本地测试；apps/server/.env 默认配置为 s3（本地 RustFS）。
 */
export function readStorageConfig(
  env: NodeJS.ProcessEnv = process.env,
): StorageConfig {
  const driver = (env.STORAGE_DRIVER?.trim() || 'fs').toLowerCase();
  const presignTtl = readPositiveInt('STORAGE_PRESIGN_TTL', 300, env);
  const isProd = env.NODE_ENV?.trim().toLowerCase() === 'production';

  switch (driver) {
    case 'fs': {
      const configured = env.STORAGE_FS_SECRET?.trim();
      if (!configured) {
        throw new Error(
          'STORAGE_FS_SECRET is not set; set an explicit strong secret (>= 32 chars)',
        );
      }
      if (configured.length < 32) {
        throw new Error(
          'STORAGE_FS_SECRET must be a strong secret (>= 32 chars)',
        );
      }
      if (KNOWN_DEV_FS_SECRETS.has(configured)) {
        if (isProd) {
          throw new Error(
            'STORAGE_FS_SECRET must not use a known development secret in production',
          );
        }
        const allowInsecureDev =
          env.ALLOW_INSECURE_DEV_SECRETS?.trim().toLowerCase() === 'true';
        if (!allowInsecureDev) {
          throw new Error(
            'STORAGE_FS_SECRET uses a known development secret; use a unique strong secret or, for local development only, set ALLOW_INSECURE_DEV_SECRETS=true',
          );
        }
      }
      return {
        driver: 'fs',
        fsRoot: path.resolve(env.STORAGE_FS_ROOT?.trim() || 'data/storage'),
        fsSecret: configured,
        presignTtl,
        publicBaseUrl: stripTrailingSlash(
          env.STORAGE_FS_PUBLIC_BASE_URL?.trim() || '/api/storage/fs',
        ),
      };
    }
    case 'oss': {
      const publicBaseUrl = env.STORAGE_OSS_PUBLIC_BASE_URL?.trim();
      const endpoint = env.STORAGE_OSS_ENDPOINT?.trim() || undefined;
      const cname = env.STORAGE_OSS_CNAME?.trim().toLowerCase() === 'true';
      if (cname && !endpoint) {
        throw new Error(
          'STORAGE_OSS_CNAME=true requires STORAGE_OSS_ENDPOINT to be a custom domain bound to the bucket',
        );
      }
      return {
        driver: 'oss',
        region: normalizeOssRegion(required(env, 'STORAGE_OSS_REGION')),
        bucket: required(env, 'STORAGE_OSS_BUCKET'),
        accessKeyId: required(env, 'STORAGE_OSS_ACCESS_KEY_ID'),
        accessKeySecret: required(env, 'STORAGE_OSS_ACCESS_KEY_SECRET'),
        endpoint,
        cname,
        publicBaseUrl: publicBaseUrl
          ? stripTrailingSlash(publicBaseUrl)
          : undefined,
        secure: env.STORAGE_OSS_SECURE?.trim().toLowerCase() !== 'false',
        presignTtl,
      };
    }
    case 's3': {
      const endpoint = stripTrailingSlash(
        env.STORAGE_S3_ENDPOINT?.trim() || 'http://127.0.0.1:9000',
      );
      const publicEndpoint = stripTrailingSlash(
        env.STORAGE_S3_PUBLIC_ENDPOINT?.trim() || endpoint,
      );
      const bucket = env.STORAGE_S3_BUCKET?.trim() || 'mall';
      const forcePathStyle =
        env.STORAGE_S3_FORCE_PATH_STYLE?.trim().toLowerCase() !== 'false';
      const explicitPublicBaseUrl = env.STORAGE_PUBLIC_BASE_URL?.trim();
      const publicBaseUrl = stripTrailingSlash(
        explicitPublicBaseUrl ||
          (forcePathStyle
            ? `${publicEndpoint}/${bucket}`
            : buildVirtualHostBaseUrl(publicEndpoint, bucket)),
      );
      return {
        driver: 's3',
        endpoint,
        publicEndpoint,
        region: env.STORAGE_S3_REGION?.trim() || 'us-east-1',
        bucket,
        accessKeyId: required(env, 'STORAGE_S3_ACCESS_KEY_ID'),
        secretAccessKey: required(env, 'STORAGE_S3_SECRET_ACCESS_KEY'),
        forcePathStyle,
        publicBaseUrl,
        presignTtl,
      };
    }
    default: {
      throw new Error(`Unsupported STORAGE_DRIVER: ${driver}`);
    }
  }
}
