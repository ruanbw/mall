import type { StorageConfig } from './config.js';
import type { ObjectStorage } from './types.js';

import { readStorageConfig } from './config.js';
import { FsStorage } from './fs.js';
import { OssStorage } from './oss.js';
import { S3Storage } from './s3.js';

export type {
  FsStorageConfig,
  OssStorageConfig,
  S3StorageConfig,
  StorageConfig,
} from './config.js';
export { readStorageConfig } from './config.js';
export { FsObjectExistsError, FsStorage, resolveFsObjectPath } from './fs.js';
export { OssStorage } from './oss.js';
export * from './policy.js';
export { S3Storage } from './s3.js';
export type * from './types.js';

/** 按配置创建对象存储驱动实例 */
export function createStorage(config: StorageConfig): ObjectStorage {
  switch (config.driver) {
    case 'fs': {
      return new FsStorage({
        fsRoot: config.fsRoot,
        fsSecret: config.fsSecret,
        presignTtl: config.presignTtl,
        publicBaseUrl: config.publicBaseUrl,
      });
    }
    case 'oss': {
      return new OssStorage(config);
    }
    case 's3': {
      return new S3Storage(config);
    }
    default: {
      throw new Error('Unsupported storage driver');
    }
  }
}

let cachedStorage: ObjectStorage | undefined;

/** 获取全局对象存储实例（按 STORAGE_DRIVER 惰性创建并缓存） */
export function getStorage(): ObjectStorage {
  if (!cachedStorage) {
    cachedStorage = createStorage(readStorageConfig());
  }
  return cachedStorage;
}

/** 仅测试用：清除单例，使下次 getStorage() 重新读取环境变量 */
export function resetStorageForTests(): void {
  cachedStorage = undefined;
}
