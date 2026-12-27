import type { AppEnv } from '../types.js';

import { Hono } from 'hono';

import { getAdminAccess } from '../lib/rbac.js';
import { ok } from '../lib/response.js';
import { requireAuth } from '../middleware/auth.js';

/** 系统用户接口，挂载在 /api/user */
const userRoutes = new Hono<AppEnv>();

userRoutes.get('/info', requireAuth('admin'), async (c) => {
  const user = c.get('adminUser');
  const access = await getAdminAccess(c.var.db, user.id);
  return ok(c, {
    userId: user.id,
    username: user.username,
    realName: user.realName || user.username,
    avatar: user.avatar,
    roles: access.roles,
    homePath: '/dashboard/workspace',
    desc: '',
    token: '',
  });
});

export { userRoutes };
