import type { MiddlewareHandler } from 'hono';

import type { AuthRealm } from '../lib/env.js';
import type { AppEnv } from '../types.js';

import { eq } from 'drizzle-orm';

import { clientUser, sysUser } from '../db/schema.js';
import { verifyAccessToken } from '../lib/jwt.js';
import { fail } from '../lib/response.js';

function extractBearer(header: string | undefined): null | string {
  if (!header) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

const UNAUTHORIZED_MESSAGE = '未登录或登录已过期';

/**
 * 校验 Bearer access token：签名、有效期、realm（typ），并回查数据库校验
 * 用户存在、状态启用、tokenVersion 一致（用于禁用/改password后立即失效）。
 */
export function requireAuth(realm: AuthRealm): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = extractBearer(c.req.header('authorization'));
    if (!token) {
      return fail(c, 401, UNAUTHORIZED_MESSAGE);
    }
    const payload = await verifyAccessToken(realm, token);
    if (!payload) {
      return fail(c, 401, UNAUTHORIZED_MESSAGE);
    }

    if (realm === 'admin') {
      const [user] = await c.var.db
        .select()
        .from(sysUser)
        .where(eq(sysUser.id, payload.sub))
        .limit(1);
      if (!user || user.status !== 1 || user.tokenVersion !== payload.ver) {
        return fail(c, 401, UNAUTHORIZED_MESSAGE);
      }
      c.set('adminUser', user);
    } else {
      const [user] = await c.var.db
        .select()
        .from(clientUser)
        .where(eq(clientUser.id, payload.sub))
        .limit(1);
      if (!user || user.status !== 1 || user.tokenVersion !== payload.ver) {
        return fail(c, 401, UNAUTHORIZED_MESSAGE);
      }
      c.set('clientUser', user);
    }

    return next();
  };
}
