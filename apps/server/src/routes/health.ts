import type { AppEnv } from '../types.js';

import { sql } from 'drizzle-orm';
import { Hono } from 'hono';

const healthRoutes = new Hono<AppEnv>();

healthRoutes.get('/', (c) => {
  return c.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

healthRoutes.get('/ready', async (c) => {
  const [database, redis] = await Promise.allSettled([
    c.var.db.execute(sql`select 1`),
    c.var.redis.ping(),
  ]);

  const checks = {
    database: database.status === 'fulfilled',
    redis: redis.status === 'fulfilled',
  };
  const ready = checks.database && checks.redis;

  return c.json(
    {
      status: ready ? 'ok' : 'unavailable',
      checks,
    },
    ready ? 200 : 503,
  );
});

export { healthRoutes };
