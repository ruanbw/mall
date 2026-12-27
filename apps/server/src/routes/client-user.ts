import type { AppEnv } from '../types.js';

import { Hono } from 'hono';

import { ok } from '../lib/response.js';
import { requireAuth } from '../middleware/auth.js';

/** 客户端用户接口，挂载在 /api/client/user */
const clientUserRoutes = new Hono<AppEnv>();

clientUserRoutes.get('/me', requireAuth('client'), (c) => {
  const user = c.get('clientUser');
  return ok(c, {
    id: user.id,
    username: user.username,
    nickname: user.nickname,
    avatar: user.avatar,
  });
});

export { clientUserRoutes };
