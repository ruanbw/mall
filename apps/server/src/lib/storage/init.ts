import type { StorageConfig } from './config.js';

import { mkdir } from 'node:fs/promises';

import { initS3Bucket } from './s3.js';

export interface StorageInitOptions {
  /** 浏览器直传来源（CORS），默认 http://localhost:5666 与 http://127.0.0.1:5666 */
  corsOrigins?: string[];
}

export interface StorageInitResult {
  driver: StorageConfig['driver'];
  messages: string[];
}

/** 幂等初始化对象存储：创建桶/目录、配置 CORS 与公开读策略 */
export async function initStorage(
  config: StorageConfig,
  options: StorageInitOptions = {},
): Promise<StorageInitResult> {
  switch (config.driver) {
    case 'fs': {
      await mkdir(config.fsRoot, { recursive: true });
      return {
        driver: 'fs',
        messages: [`fs 存储目录已就绪：${config.fsRoot}`],
      };
    }
    case 'oss': {
      return {
        driver: 'oss',
        messages: [
          'aliyun oss：请在 OSS 控制台确认 Bucket 已创建，并将 public/* 设为公共读（或配置 CDN 自定义域名），CORS 放行管理后台来源的 PUT/GET/HEAD',
        ],
      };
    }
    case 's3': {
      const messages = await initS3Bucket(config, {
        corsOrigins: options.corsOrigins ?? [
          'http://localhost:5666',
          'http://127.0.0.1:5666',
        ],
      });
      return { driver: 's3', messages };
    }
    default: {
      throw new Error('Unsupported storage driver');
    }
  }
}
