import type { MiddlewareHandler } from 'hono';

import type { AppEnv } from '../types.js';

import { getAdminAccess } from '../lib/rbac.js';
import { fail } from '../lib/response.js';

/**
 * 系统用户权限码校验（需放在 requireAuth('admin') 之后）。
 * 用法：router.get('/list', requireAuth('admin'), requirePermission('system:user:list'), handler)
 */
export function requirePermission(code: string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = c.get('adminUser');
    const access = await getAdminAccess(c.var.db, user.id);
    if (!access.codes.includes(code)) {
      return fail(c, 403, '没有访问权限');
    }
    return next();
  };
}
