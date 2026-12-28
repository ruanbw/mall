import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MAX_TOTAL_HITS,
  DEFAULT_REINDEX_TIMEOUT_MINUTES,
  readSearchConfig,
  resolveSearchApiKey,
  SEARCH_INDEX_NAME,
} from './config.js';

const MASTER_KEY = '0123456789abcdef';

describe('search config', () => {
  it('reads defaults when only the master key is set', () => {
    const config = readSearchConfig({ MEILI_MASTER_KEY: MASTER_KEY });
    expect(config).toEqual({
      indexName: SEARCH_INDEX_NAME,
      host: 'http://127.0.0.1:7700',
      masterKey: MASTER_KEY,
      searchKey: '',
      env: 'development',
      rateLimitPerMin: 120,
      maxTotalHits: DEFAULT_MAX_TOTAL_HITS,
      workerIntervalMs: 1000,
      outboxBatchSize: 100,
      maxRetries: 10,
      lockTimeoutMinutes: 5,
      reindexTimeoutMinutes: DEFAULT_REINDEX_TIMEOUT_MINUTES,
    });
    expect(config.maxTotalHits).toBe(10_000);
    expect(config.reindexTimeoutMinutes).toBe(30);
  });

  it('normalizes host and reads numeric overrides with invalid fallbacks', () => {
    const config = readSearchConfig({
      MEILI_MASTER_KEY: `  ${MASTER_KEY}  `,
      MEILI_HOST: 'http://meili.internal:7700///',
      MEILI_SEARCH_KEY: ' search-key ',
      NODE_ENV: 'production',
      SEARCH_RATE_LIMIT_PER_MIN: '30',
      SEARCH_MAX_TOTAL_HITS: '2500',
      SEARCH_WORKER_INTERVAL_MS: '250',
      SEARCH_OUTBOX_BATCH_SIZE: '50',
    });
    expect(config.host).toBe('http://meili.internal:7700');
    expect(config.masterKey).toBe(MASTER_KEY);
    expect(config.searchKey).toBe('search-key');
    expect(config.env).toBe('production');
    expect(config.rateLimitPerMin).toBe(30);
    expect(config.maxTotalHits).toBe(2500);
    expect(config.workerIntervalMs).toBe(250);
    expect(config.outboxBatchSize).toBe(50);

    const fallback = readSearchConfig({
      MEILI_MASTER_KEY: MASTER_KEY,
      SEARCH_RATE_LIMIT_PER_MIN: '-1',
      SEARCH_MAX_TOTAL_HITS: 'abc',
      SEARCH_WORKER_INTERVAL_MS: 'abc',
      SEARCH_OUTBOX_BATCH_SIZE: '0',
    });
    expect(fallback.rateLimitPerMin).toBe(120);
    expect(fallback.maxTotalHits).toBe(10_000);
    expect(fallback.workerIntervalMs).toBe(1000);
    expect(fallback.outboxBatchSize).toBe(100);
  });

  it('requires a master key and enforces minimum length in production', () => {
    expect(() => readSearchConfig({})).toThrow('MEILI_MASTER_KEY is not set');
    expect(() => readSearchConfig({ MEILI_MASTER_KEY: '   ' })).toThrow(
      'MEILI_MASTER_KEY is not set',
    );
    expect(() =>
      readSearchConfig({
        MEILI_MASTER_KEY: 'short-key',
        NODE_ENV: 'production',
      }),
    ).toThrow(/at least 16 characters/);
    expect(() =>
      readSearchConfig({
        MEILI_MASTER_KEY: 'short-key',
        NODE_ENV: ' Production ',
      }),
    ).toThrow(/at least 16 characters/);
    expect(
      readSearchConfig({
        MEILI_MASTER_KEY: 'short-key',
        NODE_ENV: 'development',
      }).masterKey,
    ).toBe('short-key');
    expect(
      readSearchConfig({
        MEILI_MASTER_KEY: MASTER_KEY,
        NODE_ENV: ' Production ',
      }).env,
    ).toBe('production');
    expect(
      readSearchConfig({
        MEILI_MASTER_KEY: MASTER_KEY,
        NODE_ENV: 'production',
      }).masterKey,
    ).toBe(MASTER_KEY);
  });

  it('allows search-only config without a master key when requireMaster is false', () => {
    const development = readSearchConfig(
      { MEILI_SEARCH_KEY: 'readonly-key' },
      { requireMaster: false },
    );
    expect(development.masterKey).toBe('');
    expect(development.searchKey).toBe('readonly-key');

    const production = readSearchConfig(
      { MEILI_SEARCH_KEY: 'readonly-key', NODE_ENV: 'production' },
      { requireMaster: false },
    );
    expect(production.masterKey).toBe('');
    expect(production.searchKey).toBe('readonly-key');

    // 生产环境即使不要求 master，也必须有只读 search key。
    expect(() =>
      readSearchConfig(
        { MEILI_MASTER_KEY: MASTER_KEY, NODE_ENV: 'production' },
        {
          requireMaster: false,
        },
      ),
    ).toThrow('MEILI_SEARCH_KEY is not set');
    expect(() =>
      readSearchConfig(
        { MEILI_MASTER_KEY: MASTER_KEY, NODE_ENV: 'PRODUCTION' },
        {
          requireMaster: false,
        },
      ),
    ).toThrow('MEILI_SEARCH_KEY is not set');

    // master key 存在但过短时，search-only 模式不因无关的 master 校验阻塞公开搜索。
    expect(
      readSearchConfig(
        {
          MEILI_MASTER_KEY: 'short',
          MEILI_SEARCH_KEY: 'readonly-key',
          NODE_ENV: 'production',
        },
        { requireMaster: false },
      ).searchKey,
    ).toBe('readonly-key');

    // 默认仍要求 master key。
    expect(() =>
      readSearchConfig({ MEILI_SEARCH_KEY: 'readonly-key' }),
    ).toThrow('MEILI_MASTER_KEY is not set');
  });

  it('resolves master and search API keys with development fallback', () => {
    const base = readSearchConfig({ MEILI_MASTER_KEY: MASTER_KEY });
    expect(resolveSearchApiKey(base, 'master')).toBe(MASTER_KEY);
    expect(resolveSearchApiKey(base, 'search')).toBe(MASTER_KEY);
    expect(
      resolveSearchApiKey({ ...base, searchKey: 'readonly-key' }, 'search'),
    ).toBe('readonly-key');

    const production = { ...base, env: 'production', searchKey: '' };
    expect(() => resolveSearchApiKey(production, 'search')).toThrow(
      'MEILI_SEARCH_KEY is not set',
    );
    expect(() =>
      resolveSearchApiKey({ ...production, env: ' Production ' }, 'search'),
    ).toThrow('MEILI_SEARCH_KEY is not set');
    expect(
      resolveSearchApiKey(
        { ...production, searchKey: 'readonly-key' },
        'search',
      ),
    ).toBe('readonly-key');

    expect(() =>
      resolveSearchApiKey({ ...base, masterKey: '' }, 'master'),
    ).toThrow('MEILI_MASTER_KEY is not set');
    expect(() =>
      resolveSearchApiKey({ ...base, masterKey: '' }, 'search'),
    ).toThrow('MEILI_MASTER_KEY is not set');

    // 公开搜索只需要只读 key，进程不持有 master 也能工作。
    const searchOnly = readSearchConfig(
      { MEILI_SEARCH_KEY: 'readonly-key', NODE_ENV: 'production' },
      { requireMaster: false },
    );
    expect(resolveSearchApiKey(searchOnly, 'search')).toBe('readonly-key');
    expect(() => resolveSearchApiKey(searchOnly, 'master')).toThrow(
      'MEILI_MASTER_KEY is not set',
    );
  });
});
