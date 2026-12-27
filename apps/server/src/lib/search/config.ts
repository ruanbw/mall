import process from 'node:process';

export const SEARCH_INDEX_NAME = 'spu_search';

const DEFAULT_HOST = 'http://127.0.0.1:7700';
const PRODUCTION_MASTER_KEY_MIN_LENGTH = 16;

export interface SearchConfig {
  indexName: string;
  host: string;
  masterKey: string;
  searchKey: string;
  env: string;
  rateLimitPerMin: number;
  workerIntervalMs: number;
  outboxBatchSize: number;
  maxRetries: number;
  lockTimeoutMinutes: number;
}

function readPositiveInt(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
): number {
  const raw = env[name]?.trim();
  if (!raw) {
    return fallback;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

function normalizeHost(raw: string | undefined): string {
  const host = raw?.trim() || DEFAULT_HOST;
  return host.replace(/\/+$/, '');
}

/**
 * 读取搜索配置（不依赖 lib/env.ts，便于单测与纯模块引用）。
 * MEILI_MASTER_KEY 必填；生产环境额外要求至少 16 个字符。
 */
export function readSearchConfig(
  env: NodeJS.ProcessEnv = process.env,
): SearchConfig {
  const masterKey = env.MEILI_MASTER_KEY?.trim() ?? '';
  if (masterKey.length === 0) {
    throw new Error('MEILI_MASTER_KEY is not set');
  }
  const nodeEnv = env.NODE_ENV?.trim() || 'development';
  if (
    nodeEnv === 'production' &&
    masterKey.length < PRODUCTION_MASTER_KEY_MIN_LENGTH
  ) {
    throw new Error(
      `MEILI_MASTER_KEY must be at least ${PRODUCTION_MASTER_KEY_MIN_LENGTH} characters in production`,
    );
  }
  const searchKey = env.MEILI_SEARCH_KEY?.trim() ?? '';

  return {
    indexName: SEARCH_INDEX_NAME,
    host: normalizeHost(env.MEILI_HOST),
    masterKey,
    searchKey,
    env: nodeEnv,
    rateLimitPerMin: readPositiveInt(env, 'SEARCH_RATE_LIMIT_PER_MIN', 120),
    workerIntervalMs: readPositiveInt(env, 'SEARCH_WORKER_INTERVAL_MS', 1000),
    outboxBatchSize: readPositiveInt(env, 'SEARCH_OUTBOX_BATCH_SIZE', 100),
    maxRetries: 10,
    lockTimeoutMinutes: 5,
  };
}

/**
 * 解析 Meilisearch API key：
 * - master：仅 worker / 初始化 / 重建脚本使用；
 * - search：优先只读 MEILI_SEARCH_KEY，非生产环境缺失时回退 master key，
 *   生产环境缺失直接报错，避免把 master key 暴露给搜索接口。
 */
export function resolveSearchApiKey(
  config: SearchConfig,
  role: 'master' | 'search',
): string {
  if (role === 'master') {
    if (config.masterKey.length === 0) {
      throw new Error('MEILI_MASTER_KEY is not set');
    }
    return config.masterKey;
  }
  if (config.searchKey.length > 0) {
    return config.searchKey;
  }
  if (config.env === 'production') {
    throw new Error('MEILI_SEARCH_KEY is not set');
  }
  if (config.masterKey.length === 0) {
    throw new Error('MEILI_MASTER_KEY is not set');
  }
  return config.masterKey;
}
