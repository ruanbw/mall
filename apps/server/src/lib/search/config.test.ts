import { describe, expect, it } from 'vitest';

import {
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
      workerIntervalMs: 1000,
      outboxBatchSize: 100,
      maxRetries: 10,
      lockTimeoutMinutes: 5,
    });
  });

  it('normalizes host and reads numeric overrides with invalid fallbacks', () => {
    const config = readSearchConfig({
      MEILI_MASTER_KEY: `  ${MASTER_KEY}  `,
      MEILI_HOST: 'http://meili.internal:7700///',
      MEILI_SEARCH_KEY: ' search-key ',
      NODE_ENV: 'production',
      SEARCH_RATE_LIMIT_PER_MIN: '30',
      SEARCH_WORKER_INTERVAL_MS: '250',
      SEARCH_OUTBOX_BATCH_SIZE: '50',
    });
    expect(config.host).toBe('http://meili.internal:7700');
    expect(config.masterKey).toBe(MASTER_KEY);
    expect(config.searchKey).toBe('search-key');
    expect(config.env).toBe('production');
    expect(config.rateLimitPerMin).toBe(30);
    expect(config.workerIntervalMs).toBe(250);
    expect(config.outboxBatchSize).toBe(50);

    const fallback = readSearchConfig({
      MEILI_MASTER_KEY: MASTER_KEY,
      SEARCH_RATE_LIMIT_PER_MIN: '-1',
      SEARCH_WORKER_INTERVAL_MS: 'abc',
      SEARCH_OUTBOX_BATCH_SIZE: '0',
    });
    expect(fallback.rateLimitPerMin).toBe(120);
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
    expect(
      readSearchConfig({
        MEILI_MASTER_KEY: 'short-key',
        NODE_ENV: 'development',
      }).masterKey,
    ).toBe('short-key');
    expect(
      readSearchConfig({
        MEILI_MASTER_KEY: MASTER_KEY,
        NODE_ENV: 'production',
      }).masterKey,
    ).toBe(MASTER_KEY);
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
  });
});
