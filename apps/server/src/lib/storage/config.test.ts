// @vitest-environment node
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { DEV_FS_SECRET, readStorageConfig } from './config.js';

/** 非仓库已知开发值的测试专用强密钥 */
const STRONG_FS_SECRET = 'test-only-strong-fs-secret-0123456789abcdef';

const BASE_S3_ENV = {
  STORAGE_DRIVER: 's3',
  STORAGE_S3_ACCESS_KEY_ID: 'ak',
  STORAGE_S3_SECRET_ACCESS_KEY: 'sk',
};

const BASE_OSS_ENV = {
  STORAGE_DRIVER: 'oss',
  STORAGE_OSS_ACCESS_KEY_ID: 'ak',
  STORAGE_OSS_ACCESS_KEY_SECRET: 'sk',
  STORAGE_OSS_BUCKET: 'mall-assets',
};

describe('readStorageConfig (fs)', () => {
  it('requires an explicit strong STORAGE_FS_SECRET', () => {
    expect(() => readStorageConfig({})).toThrow('STORAGE_FS_SECRET is not set');
    expect(() => readStorageConfig({ STORAGE_FS_SECRET: '   ' })).toThrow(
      'STORAGE_FS_SECRET is not set',
    );
    expect(() =>
      readStorageConfig({ STORAGE_FS_SECRET: 'a'.repeat(31) }),
    ).toThrow('>= 32');
    expect(() =>
      readStorageConfig({
        ALLOW_INSECURE_DEV_SECRETS: 'true',
        STORAGE_FS_SECRET: 'too-short',
      }),
    ).toThrow('>= 32');

    const config = readStorageConfig({
      STORAGE_FS_PUBLIC_BASE_URL: '/files/',
      STORAGE_FS_ROOT: 'data/custom-storage',
      STORAGE_FS_SECRET: STRONG_FS_SECRET,
    });
    expect(config.driver).toBe('fs');
    if (config.driver !== 'fs') {
      throw new Error('expected fs config');
    }
    expect(config.fsSecret).toBe(STRONG_FS_SECRET);
    expect(config.fsRoot).toBe(path.resolve('data/custom-storage'));
    expect(config.publicBaseUrl).toBe('/files');
    expect(config.presignTtl).toBe(300);
  });

  it('rejects known development secrets unless explicitly allowed in non-production', () => {
    expect(() =>
      readStorageConfig({ STORAGE_FS_SECRET: DEV_FS_SECRET }),
    ).toThrow('known development secret');
    expect(() =>
      readStorageConfig({
        ALLOW_INSECURE_DEV_SECRETS: 'false',
        NODE_ENV: 'development',
        STORAGE_FS_SECRET: DEV_FS_SECRET,
      }),
    ).toThrow('known development secret');
    expect(() =>
      readStorageConfig({
        ALLOW_INSECURE_DEV_SECRETS: '1',
        NODE_ENV: 'test',
        STORAGE_FS_SECRET: DEV_FS_SECRET,
      }),
    ).toThrow('known development secret');

    for (const nodeEnv of [undefined, 'development', 'test']) {
      const config = readStorageConfig({
        ALLOW_INSECURE_DEV_SECRETS: 'true',
        NODE_ENV: nodeEnv,
        STORAGE_FS_SECRET: DEV_FS_SECRET,
      });
      expect(config.driver).toBe('fs');
      expect(config.driver === 'fs' ? config.fsSecret : undefined).toBe(
        DEV_FS_SECRET,
      );
    }
  });

  it('rejects missing, short and known secrets in production regardless of flags', () => {
    const prod = {
      ALLOW_INSECURE_DEV_SECRETS: 'true',
      NODE_ENV: 'production',
    };
    expect(() => readStorageConfig({ ...prod })).toThrow('STORAGE_FS_SECRET');
    expect(() =>
      readStorageConfig({ ...prod, STORAGE_FS_SECRET: 'short' }),
    ).toThrow('>= 32');
    expect(() =>
      readStorageConfig({ ...prod, STORAGE_FS_SECRET: DEV_FS_SECRET }),
    ).toThrow('known development secret in production');

    const strong = readStorageConfig({
      ...prod,
      STORAGE_FS_SECRET: STRONG_FS_SECRET,
    });
    expect(strong.driver).toBe('fs');
  });
});

describe('readStorageConfig (s3)', () => {
  it('validates required credentials and rejects unknown drivers', () => {
    expect(() => readStorageConfig({ STORAGE_DRIVER: 's3' })).toThrow(
      'STORAGE_S3_ACCESS_KEY_ID is not set',
    );
    expect(() => readStorageConfig({ STORAGE_DRIVER: 'unknown' })).toThrow(
      'Unsupported STORAGE_DRIVER',
    );
  });

  it('builds path-style public base url by default', () => {
    const config = readStorageConfig({
      ...BASE_S3_ENV,
      STORAGE_S3_PUBLIC_ENDPOINT: 'http://localhost:9000/',
    });
    expect(config.driver).toBe('s3');
    if (config.driver !== 's3') {
      throw new Error('expected s3 config');
    }
    expect(config.bucket).toBe('mall');
    expect(config.forcePathStyle).toBe(true);
    expect(config.endpoint).toBe('http://127.0.0.1:9000');
    expect(config.publicEndpoint).toBe('http://localhost:9000');
    expect(config.publicBaseUrl).toBe('http://localhost:9000/mall');
  });

  it('builds virtual-host public base url when forcePathStyle=false', () => {
    const config = readStorageConfig({
      ...BASE_S3_ENV,
      STORAGE_S3_BUCKET: 'assets',
      STORAGE_S3_ENDPOINT: 'http://internal:9000',
      STORAGE_S3_FORCE_PATH_STYLE: 'false',
      STORAGE_S3_PUBLIC_ENDPOINT: 'https://s3.example.com:9443/',
    });
    expect(config.driver).toBe('s3');
    if (config.driver !== 's3') {
      throw new Error('expected s3 config');
    }
    expect(config.forcePathStyle).toBe(false);
    expect(config.endpoint).toBe('http://internal:9000');
    expect(config.publicBaseUrl).toBe('https://assets.s3.example.com:9443');

    const local = readStorageConfig({
      ...BASE_S3_ENV,
      STORAGE_S3_BUCKET: 'mall',
      STORAGE_S3_FORCE_PATH_STYLE: 'false',
      STORAGE_S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
    });
    if (local.driver !== 's3') {
      throw new Error('expected s3 config');
    }
    expect(local.publicBaseUrl).toBe('http://mall.localhost:9000');
  });

  it('prefers explicit STORAGE_PUBLIC_BASE_URL over derived urls', () => {
    const config = readStorageConfig({
      ...BASE_S3_ENV,
      STORAGE_PUBLIC_BASE_URL: 'https://cdn.example.com/assets/',
      STORAGE_S3_FORCE_PATH_STYLE: 'false',
      STORAGE_S3_PUBLIC_ENDPOINT: 'https://s3.example.com',
    });
    if (config.driver !== 's3') {
      throw new Error('expected s3 config');
    }
    expect(config.publicBaseUrl).toBe('https://cdn.example.com/assets');
  });

  it('parses S3 boolean env flags case-insensitively', () => {
    const config = readStorageConfig({
      ...BASE_S3_ENV,
      STORAGE_S3_FORCE_PATH_STYLE: 'FALSE',
      STORAGE_S3_PUBLIC_ENDPOINT: 'https://s3.example.com',
    });
    expect(config.driver).toBe('s3');
    if (config.driver !== 's3') {
      throw new Error('expected s3 config');
    }
    expect(config.forcePathStyle).toBe(false);
  });
});

describe('readStorageConfig (oss)', () => {
  it('normalizes region and defaults cname to false', () => {
    const config = readStorageConfig({
      ...BASE_OSS_ENV,
      STORAGE_OSS_PUBLIC_BASE_URL: 'https://cdn.example.com/',
      STORAGE_OSS_REGION: ' cn-hangzhou ',
    });
    expect(config.driver).toBe('oss');
    if (config.driver !== 'oss') {
      throw new Error('expected oss config');
    }
    expect(config.region).toBe('oss-cn-hangzhou');
    expect(config.cname).toBe(false);
    expect(config.endpoint).toBeUndefined();
    expect(config.publicBaseUrl).toBe('https://cdn.example.com');

    const prefixed = readStorageConfig({
      ...BASE_OSS_ENV,
      STORAGE_OSS_REGION: 'OSS-cn-shanghai',
    });
    if (prefixed.driver !== 'oss') {
      throw new Error('expected oss config');
    }
    expect(prefixed.region).toBe('oss-cn-shanghai');
    expect(prefixed.cname).toBe(false);
  });

  it('requires STORAGE_OSS_ENDPOINT when cname=true', () => {
    expect(() =>
      readStorageConfig({
        ...BASE_OSS_ENV,
        STORAGE_OSS_CNAME: 'true',
        STORAGE_OSS_REGION: 'oss-cn-hangzhou',
      }),
    ).toThrow('STORAGE_OSS_ENDPOINT');
    // publicBaseUrl 不能替代 endpoint 推断 cname
    expect(() =>
      readStorageConfig({
        ...BASE_OSS_ENV,
        STORAGE_OSS_CNAME: 'true',
        STORAGE_OSS_PUBLIC_BASE_URL: 'https://cdn.example.com',
        STORAGE_OSS_REGION: 'oss-cn-hangzhou',
      }),
    ).toThrow('STORAGE_OSS_ENDPOINT');

    const config = readStorageConfig({
      ...BASE_OSS_ENV,
      STORAGE_OSS_CNAME: 'true',
      STORAGE_OSS_ENDPOINT: 'https://assets.example.com',
      STORAGE_OSS_REGION: 'oss-cn-hangzhou',
    });
    if (config.driver !== 'oss') {
      throw new Error('expected oss config');
    }
    expect(config.cname).toBe(true);
    expect(config.endpoint).toBe('https://assets.example.com');

    const uppercase = readStorageConfig({
      ...BASE_OSS_ENV,
      STORAGE_OSS_CNAME: 'TRUE',
      STORAGE_OSS_ENDPOINT: 'https://assets.example.com',
      STORAGE_OSS_REGION: 'oss-cn-hangzhou',
      STORAGE_OSS_SECURE: 'FALSE',
    });
    if (uppercase.driver !== 'oss') {
      throw new Error('expected oss config');
    }
    expect(uppercase.cname).toBe(true);
    expect(uppercase.secure).toBe(false);
  });

  it('requires region, bucket and credentials', () => {
    expect(() => readStorageConfig({ STORAGE_DRIVER: 'oss' })).toThrow(
      'STORAGE_OSS_REGION is not set',
    );
    expect(() =>
      readStorageConfig({
        STORAGE_DRIVER: 'oss',
        STORAGE_OSS_REGION: 'cn-hangzhou',
      }),
    ).toThrow('STORAGE_OSS_BUCKET is not set');
    expect(() =>
      readStorageConfig({
        STORAGE_DRIVER: 'oss',
        STORAGE_OSS_REGION: 'cn-hangzhou',
        STORAGE_OSS_BUCKET: 'mall-assets',
      }),
    ).toThrow('STORAGE_OSS_ACCESS_KEY_ID is not set');
    expect(() =>
      readStorageConfig({
        STORAGE_DRIVER: 'oss',
        STORAGE_OSS_ACCESS_KEY_ID: 'ak',
        STORAGE_OSS_BUCKET: 'mall-assets',
        STORAGE_OSS_REGION: 'cn-hangzhou',
      }),
    ).toThrow('STORAGE_OSS_ACCESS_KEY_SECRET is not set');
  });
});
