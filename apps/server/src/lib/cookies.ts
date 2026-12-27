import type { Context } from 'hono';

import type { AppEnv } from '../types.js';
import type { AuthRealm } from './env.js';

import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

import { authConfig } from './env.js';

/** refresh token 的 Cookie 名与 Path（按 realm 隔离；Path 限定在对应的 auth 路由下） */
export const REFRESH_COOKIE: Record<AuthRealm, { name: string; path: string }> =
  {
    admin: { name: 'mall_admin_rt', path: '/api/auth' },
    client: { name: 'mall_client_rt', path: '/api/client/auth' },
  };

export function setRefreshCookie(
  c: Context<AppEnv>,
  realm: AuthRealm,
  token: string,
): void {
  const { name, path } = REFRESH_COOKIE[realm];
  setCookie(c, name, token, {
    httpOnly: true,
    secure: authConfig.cookieSecure,
    sameSite: 'Lax',
    path,
    maxAge: authConfig[realm].refreshTtl,
  });
}

export function clearRefreshCookie(c: Context<AppEnv>, realm: AuthRealm): void {
  const { name, path } = REFRESH_COOKIE[realm];
  deleteCookie(c, name, {
    httpOnly: true,
    secure: authConfig.cookieSecure,
    sameSite: 'Lax',
    path,
  });
}

export function getRefreshCookie(
  c: Context<AppEnv>,
  realm: AuthRealm,
): string | undefined {
  return getCookie(c, REFRESH_COOKIE[realm].name);
}
