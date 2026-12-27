import path from 'node:path';
import process from 'node:process';

import { readPositiveInt } from './policy.js';

/** 本地开发默认 fs 签名密钥；生产环境禁止使用 */
export const DEV_FS_SECRET = 'mall-dev-fs-upload-secret-change-me';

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

/**
 * 读取并校验对象存储配置（按 STORAGE_DRIVER 条件校验）。
 * 默认驱动为 fs，方便无外部依赖的本地测试；apps/server/.env 默认配置为 s3（本地 RustFS）。
 */
export function readStorageConfig(
  env: NodeJS.ProcessEnv = process.env,
): StorageConfig {
  const driver = (env.STORAGE_DRIVER?.trim() || 'fs').toLowerCase();
  const presignTtl = readPositiveInt('STORAGE_PRESIGN_TTL', 300, env);
  const isProd = env.NODE_ENV === 'production';

  switch (driver) {
    case 'fs': {
      const configured = env.STORAGE_FS_SECRET?.trim();
      const fsSecret = configured || DEV_FS_SECRET;
      if (
        isProd &&
        (!configured || configured === DEV_FS_SECRET || configured.length < 32)
      ) {
        throw new Error(
          'STORAGE_FS_SECRET must be a strong secret (>= 32 chars) in production',
        );
      }
      return {
        driver: 'fs',
        fsRoot: path.resolve(env.STORAGE_FS_ROOT?.trim() || 'data/storage'),
        fsSecret,
        presignTtl,
        publicBaseUrl: stripTrailingSlash(
          env.STORAGE_FS_PUBLIC_BASE_URL?.trim() || '/api/storage/fs',
        ),
      };
    }
    case 'oss': {
      const publicBaseUrl = env.STORAGE_OSS_PUBLIC_BASE_URL?.trim();
      return {
        driver: 'oss',
        region: required(env, 'STORAGE_OSS_REGION'),
        bucket: required(env, 'STORAGE_OSS_BUCKET'),
        accessKeyId: required(env, 'STORAGE_OSS_ACCESS_KEY_ID'),
        accessKeySecret: required(env, 'STORAGE_OSS_ACCESS_KEY_SECRET'),
        endpoint: env.STORAGE_OSS_ENDPOINT?.trim() || undefined,
        publicBaseUrl: publicBaseUrl
          ? stripTrailingSlash(publicBaseUrl)
          : undefined,
        secure: env.STORAGE_OSS_SECURE?.trim() !== 'false',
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
      const publicBaseUrl = stripTrailingSlash(
        env.STORAGE_PUBLIC_BASE_URL?.trim() || `${publicEndpoint}/${bucket}`,
      );
      return {
        driver: 's3',
        endpoint,
        publicEndpoint,
        region: env.STORAGE_S3_REGION?.trim() || 'us-east-1',
        bucket,
        accessKeyId: required(env, 'STORAGE_S3_ACCESS_KEY_ID'),
        secretAccessKey: required(env, 'STORAGE_S3_SECRET_ACCESS_KEY'),
        forcePathStyle: env.STORAGE_S3_FORCE_PATH_STYLE?.trim() !== 'false',
        publicBaseUrl,
        presignTtl,
      };
    }
    default: {
      throw new Error(`Unsupported STORAGE_DRIVER: ${driver}`);
    }
  }
}
