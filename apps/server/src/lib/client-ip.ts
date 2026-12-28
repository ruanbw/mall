import type { Context } from 'hono';

import type { AppEnv } from '../types.js';

import { isIP } from 'node:net';
import process from 'node:process';

import { getConnInfo } from '@hono/node-server/conninfo';

/**
 * 解析客户端 IP。
 * 只有配置了受信代理层数（TRUST_PROXY_HOPS > 0）时才读取 X-Forwarded-For，
 * 且从右往左跳过受信代理，避免客户端伪造链首地址。
 */
export function resolveClientIp(input: {
  forwardedFor: string | undefined;
  remoteAddress: string | undefined;
  trustProxyHops: number;
}): string {
  const remote =
    input.remoteAddress && isIP(input.remoteAddress)
      ? input.remoteAddress
      : undefined;
  if (input.trustProxyHops > 0 && input.forwardedFor) {
    const chain = input.forwardedFor
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    const index = chain.length - input.trustProxyHops;
    if (index >= 0) {
      const candidate = chain[index];
      if (candidate && isIP(candidate)) {
        return candidate;
      }
    }
  }
  return remote ?? 'anonymous';
}

function readTrustProxyHops(): number {
  const value = Number(process.env.TRUST_PROXY_HOPS?.trim() || 0);
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

export function getClientIp(c: Context<AppEnv>): string {
  let remoteAddress: string | undefined;
  try {
    remoteAddress = getConnInfo(c).remote.address;
  } catch {
    // 非 Node HTTP 请求（如单元测试 app.request）没有 socket 信息。
  }
  return resolveClientIp({
    forwardedFor: c.req.header('x-forwarded-for'),
    remoteAddress,
    trustProxyHops: readTrustProxyHops(),
  });
}
