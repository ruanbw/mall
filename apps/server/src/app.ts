import type { AppEnv } from './types.js';

import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';

import { db } from './db/client.js';
import { redis } from './lib/redis.js';
import { fail } from './lib/response.js';
import { authRoutes } from './routes/auth.js';
import { clientAuthRoutes } from './routes/client-auth.js';
import { clientUserRoutes } from './routes/client-user.js';
import { healthRoutes } from './routes/health.js';
import { productRoutes } from './routes/product/index.js';
import { searchRoutes } from './routes/search.js';
import { storageRoutes } from './routes/storage.js';
import { systemRoutes } from './routes/system/index.js';
import { userRoutes } from './routes/user.js';

const app = new Hono<AppEnv>();

app.use(async (c, next) => {
  c.set('db', db);
  c.set('redis', redis);
  await next();
});

app.onError((error, c) => {
  if (error instanceof HTTPException) {
    return c.json(
      { code: error.status, data: null, message: error.message || '请求失败' },
      error.status,
    );
  }
  console.error('[server] unhandled error', error);
  return c.json({ code: 500, data: null, message: '服务器内部错误' }, 500);
});

app.notFound((c) => {
  return fail(c, 404, '接口不存在');
});

app.get('/', (c) => c.text('Hello Hono!'));

const api = new Hono<AppEnv>();

api.use(
  bodyLimit({
    maxSize: 11 * 1024 * 1024,
    onError: (c) => fail(c, 413, '请求体过大'),
  }),
);

api.route('/health', healthRoutes);
api.route('/auth', authRoutes);
api.route('/user', userRoutes);
api.route('/client/auth', clientAuthRoutes);
api.route('/client/user', clientUserRoutes);
api.route('/storage', storageRoutes);
api.route('/product', productRoutes);
api.route('/search', searchRoutes);
api.route('/system', systemRoutes);

app.route('/api', api);

export default app;
