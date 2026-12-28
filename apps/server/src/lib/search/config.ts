import process from 'node:process';

export const SEARCH_INDEX_NAME = 'spu_search';
export const DEFAULT_MAX_TOTAL_HITS = 10_000;
export const DEFAULT_REINDEX_TIMEOUT_MINUTES = 30;

const DEFAULT_HOST = 'http://127.0.0.1:7700';
const PRODUCTION_MASTER_KEY_MIN_LENGTH = 16;

export interface SearchConfig {
  indexName: string;
  host: string;
  masterKey: string;
  searchKey: string;
  env: string;
  rateLimitPerMin: number;
  maxTotalHits: number;
  workerIntervalMs: number;
  outboxBatchSize: number;
  maxRetries: number;
  lockTimeoutMinutes: number;
  reindexTimeoutMinutes: number;
}

export interface ReadSearchConfigOptions {
  /**
   * 是否要求进程持有 MEILI_MASTER_KEY（默认 true）。
   * 公开搜索/健康检查等只读路径可传 false，仅使用 MEILI_SEARCH_KEY。
   */
  requireMaster?: boolean;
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

function normalizeNodeEnv(raw: string | undefined): string {
  return raw?.trim().toLowerCase() || 'development';
}

function isProductionEnvName(value: string): boolean {
  return value.trim().toLowerCase() === 'production';
}

/**
 * 读取搜索配置（不依赖 lib/env.ts，便于单测与纯模块引用）。
 * - requireMaster=true（默认，用于 worker/脚本/运维接口）：MEILI_MASTER_KEY 必填，生产环境至少 16 个字符；
 * - requireMaster=false（公开搜索/健康检查）：不要求 master key，但生产环境仍要求 MEILI_SEARCH_KEY。
 */
export function readSearchConfig(
  env: NodeJS.ProcessEnv = process.env,
  options: ReadSearchConfigOptions = {},
): SearchConfig {
  const requireMaster = options.requireMaster ?? true;
  const masterKey = env.MEILI_MASTER_KEY?.trim() ?? '';
  const nodeEnv = normalizeNodeEnv(env.NODE_ENV);
  if (requireMaster) {
    if (masterKey.length === 0) {
      throw new Error('MEILI_MASTER_KEY is not set');
    }
    if (
      isProductionEnvName(nodeEnv) &&
      masterKey.length < PRODUCTION_MASTER_KEY_MIN_LENGTH
    ) {
      throw new Error(
        `MEILI_MASTER_KEY must be at least ${PRODUCTION_MASTER_KEY_MIN_LENGTH} characters in production`,
      );
    }
  }
  const searchKey = env.MEILI_SEARCH_KEY?.trim() ?? '';
  if (!requireMaster && isProductionEnvName(nodeEnv) && searchKey.length === 0) {
    throw new Error('MEILI_SEARCH_KEY is not set');
  }

  return {
    indexName: SEARCH_INDEX_NAME,
    host: normalizeHost(env.MEILI_HOST),
    masterKey,
    searchKey,
    env: nodeEnv,
    rateLimitPerMin: readPositiveInt(env, 'SEARCH_RATE_LIMIT_PER_MIN', 120),
    maxTotalHits: readPositiveInt(
      env,
      'SEARCH_MAX_TOTAL_HITS',
      DEFAULT_MAX_TOTAL_HITS,
    ),
    workerIntervalMs: readPositiveInt(env, 'SEARCH_WORKER_INTERVAL_MS', 1000),
    outboxBatchSize: readPositiveInt(env, 'SEARCH_OUTBOX_BATCH_SIZE', 100),
    maxRetries: 10,
    lockTimeoutMinutes: 5,
    reindexTimeoutMinutes: DEFAULT_REINDEX_TIMEOUT_MINUTES,
  };
}

/**
 * 解析 Meilisearch API key：
 * - master：仅 worker / 初始化 / 重建脚本 / 运维 status 使用；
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
  if (isProductionEnvName(config.env)) {
    throw new Error('MEILI_SEARCH_KEY is not set');
  }
  if (config.masterKey.length === 0) {
    throw new Error('MEILI_MASTER_KEY is not set');
  }
  return config.masterKey;
}
