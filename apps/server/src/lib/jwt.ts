import type { AuthRealm } from './env.js';

import { sign, verify } from 'hono/jwt';

import { authConfig } from './env.js';

export type { AuthRealm };

export type AccessTokenPayload = {
  exp: number;
  iat: number;
  sub: string;
  typ: AuthRealm;
  ver: number;
};

export async function signAccessToken(
  realm: AuthRealm,
  userId: string,
  tokenVersion: number,
): Promise<string> {
  const config = authConfig[realm];
  const iat = Math.floor(Date.now() / 1000);
  const payload: AccessTokenPayload = {
    sub: userId,
    typ: realm,
    ver: tokenVersion,
    iat,
    exp: iat + config.accessTtl,
  };
  return sign(payload, config.secret, 'HS256');
}

/**
 * 校验签名、有效期、realm（typ）。用户状态与 tokenVersion 由鉴权中间件回查数据库校验。
 */
export async function verifyAccessToken(
  realm: AuthRealm,
  token: string,
): Promise<AccessTokenPayload | null> {
  try {
    const payload = (await verify(
      token,
      authConfig[realm].secret,
      'HS256',
    )) as Record<string, unknown>;
    if (
      typeof payload.sub !== 'string' ||
      payload.typ !== realm ||
      typeof payload.ver !== 'number' ||
      typeof payload.exp !== 'number'
    ) {
      return null;
    }
    return payload as unknown as AccessTokenPayload;
  } catch {
    return null;
  }
}
