import type { AppEnv } from '../types.js';

import process from 'node:process';

import { sql } from 'drizzle-orm';
import { Hono } from 'hono';

import { createMeiliClient } from '../lib/search/client.js';
import { readSearchConfig } from '../lib/search/config.js';
import { getStorage } from '../lib/storage/index.js';

const healthRoutes = new Hono<AppEnv>();

healthRoutes.get('/', (c) => {
  return c.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

healthRoutes.get('/ready', async (c) => {
  const [database, redis, storage, search] = await Promise.allSettled([
    c.var.db.execute(sql`select 1`),
    c.var.redis.ping(),
    // 真实探测底层存储：fs 校验根目录、S3 HeadBucket、OSS 查询桶信息；
    // 桶/目录缺失或不满足权限时 reject，避免假阳性。
    Promise.resolve().then(() => getStorage().checkReady()),
    Promise.resolve().then(() => {
      // 就绪检查只执行 Meilisearch health，不需要 master key
      const config = readSearchConfig(process.env, { requireMaster: false });
      return createMeiliClient(config, 'search').health();
    }),
  ]);

  const checks = {
    database: database.status === 'fulfilled',
    redis: redis.status === 'fulfilled',
    storage: storage.status === 'fulfilled',
    search: search.status === 'fulfilled',
  };
  const ready =
    checks.database && checks.redis && checks.storage && checks.search;

  return c.json(
    {
      status: ready ? 'ok' : 'unavailable',
      checks,
    },
    ready ? 200 : 503,
  );
});

export { healthRoutes };
