import type { AppEnv } from './types.js';

import { Hono } from 'hono';

import { db } from './db/client.js';
import { redis } from './lib/redis.js';
import { healthRoutes } from './routes/health.js';

const app = new Hono<AppEnv>();

app.use(async (c, next) => {
  c.set('db', db);
  c.set('redis', redis);
  await next();
});

app.get('/', (c) => c.text('Hello Hono!'));

const api = new Hono<AppEnv>();

api.route('/health', healthRoutes);

app.route('/api', api);

export default app;
