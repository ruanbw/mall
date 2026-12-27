import type { Meilisearch } from 'meilisearch';
import type { Pool } from 'pg';

import type { AppDatabase } from '../../db/client.js';
import type { SearchConfig } from './config.js';

import { ensureIndexSettings } from './settings.js';
import { processOutboxBatch, processReindexJobs } from './sync.js';

export interface SearchWorkerDeps {
  client: Meilisearch;
  config: SearchConfig;
  db: AppDatabase;
  pool: Pool;
}

/**
 * 搜索同步 worker：定时消费 outbox、执行 reindex 任务，
 * 每个 tick 校验索引设置（属性字典变更时自动同步 filterable/searchable 等设置，
 * 并核对 Meilisearch 实际设置以发现换 host/外部改动）。
 */
export class SearchWorker {
  private readonly client: Meilisearch;
  private readonly config: SearchConfig;
  private readonly db: AppDatabase;
  private interval: null | ReturnType<typeof setInterval> = null;
  private readonly pool: Pool;
  private tickPromise: null | Promise<void> = null;

  constructor(deps: SearchWorkerDeps) {
    this.pool = deps.pool;
    this.db = deps.db;
    this.client = deps.client;
    this.config = deps.config;
  }

  start(): void {
    if (this.interval !== null) {
      return;
    }
    void this.tick();
    this.interval = setInterval(() => {
      void this.tick();
    }, this.config.workerIntervalMs);
  }

  async stop(): Promise<void> {
    if (this.interval !== null) {
      clearInterval(this.interval);
      this.interval = null;
    }
    while (this.tickPromise !== null) {
      await this.tickPromise;
    }
  }

  async tick(): Promise<void> {
    if (this.tickPromise !== null) {
      return this.tickPromise;
    }
    const run = this.runTick().finally(() => {
      this.tickPromise = null;
    });
    this.tickPromise = run;
    return run;
  }

  private buildDeps(): SearchWorkerDeps {
    return {
      client: this.client,
      config: this.config,
      db: this.db,
      pool: this.pool,
    };
  }

  private async runTick(): Promise<void> {
    try {
      try {
        // 每次 tick 重算设置哈希并核对实际实例：
        // 属性新增/修改/停用后无需手动重建即可生效，且不会因返回字段/顺序差异重复写入。
        await ensureIndexSettings(this.db, this.client, this.config);
      } catch (error) {
        console.error('[search-worker] failed to ensure index settings', error);
        return;
      }
      const deps = this.buildDeps();
      await processOutboxBatch(deps);
      await processReindexJobs(deps);
    } catch (error) {
      console.error('[search-worker] tick failed', error);
    }
  }
}
