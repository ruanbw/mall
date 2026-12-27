import type { AppEnv } from '../../types.js';

import process from 'node:process';

import { count, desc } from 'drizzle-orm';
import { Hono } from 'hono';

import { searchJob, searchOutbox } from '../../db/schema.js';
import { fail, ok } from '../../lib/response.js';
import { createMeiliClient } from '../../lib/search/client.js';
import { readSearchConfig } from '../../lib/search/config.js';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/permission.js';

type MeiliStatus =
  | { available: false }
  | {
      available: true;
      isIndexing: boolean;
      numberOfDocuments: number;
    };

/** 搜索运维接口，挂载在 /api/product/search */
export const searchAdminRoutes = new Hono<AppEnv>();

searchAdminRoutes.post(
  '/reindex',
  requireAuth('admin'),
  requirePermission('product:search:reindex'),
  async (c) => {
    const [job] = await c.var.db
      .insert(searchJob)
      .values({ type: 'reindex' })
      .returning({
        id: searchJob.id,
        status: searchJob.status,
        type: searchJob.type,
      });
    if (!job) {
      return fail(c, 500, '创建重建任务失败');
    }
    return ok(c, { id: job.id, status: job.status, type: job.type });
  },
);

searchAdminRoutes.get(
  '/status',
  requireAuth('admin'),
  requirePermission('product:product:list'),
  async (c) => {
    const outboxRows = await c.var.db
      .select({ status: searchOutbox.status, total: count() })
      .from(searchOutbox)
      .groupBy(searchOutbox.status);
    const outbox = {
      dead: 0,
      done: 0,
      pending: 0,
      processing: 0,
      retry: 0,
    };
    for (const row of outboxRows) {
      switch (row.status) {
        case 0: {
          outbox.pending = row.total;
          break;
        }
        case 1: {
          outbox.processing = row.total;
          break;
        }
        case 2: {
          outbox.done = row.total;
          break;
        }
        case 3: {
          outbox.retry = row.total;
          break;
        }
        case 4: {
          outbox.dead = row.total;
          break;
        }
      }
    }

    const jobs = await c.var.db
      .select({
        createdAt: searchJob.createdAt,
        error: searchJob.error,
        finishedAt: searchJob.finishedAt,
        id: searchJob.id,
        startedAt: searchJob.startedAt,
        status: searchJob.status,
        type: searchJob.type,
      })
      .from(searchJob)
      .orderBy(desc(searchJob.id))
      .limit(10);

    let meili: MeiliStatus;
    try {
      const config = readSearchConfig(process.env);
      // GET /indexes/:uid/stats 需要 master key；只读 search key 无 stats 权限。
      const stats = await createMeiliClient(config, 'master')
        .index(config.indexName)
        .getStats();
      meili = {
        available: true,
        isIndexing: stats.isIndexing,
        numberOfDocuments: stats.numberOfDocuments,
      };
    } catch (error) {
      console.error('[search-admin] meili stats unavailable', error);
      meili = { available: false };
    }

    return ok(c, { jobs, meili, outbox });
  },
);
