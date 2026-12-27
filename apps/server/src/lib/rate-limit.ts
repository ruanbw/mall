import type { Redis } from 'ioredis';

const FIXED_WINDOW_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 or redis.call('TTL', KEYS[1]) < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return current
`;

export interface FixedWindowRateLimitResult {
  allowed: boolean;
  count: number;
}

/**
 * 固定窗口计数限流。INCR 与首次 EXPIRE 在 Redis 内原子完成，
 * 并修复历史遗留的无 TTL 计数键。
 */
export async function consumeFixedWindow(
  redis: Pick<Redis, 'eval'>,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<FixedWindowRateLimitResult> {
  const count = Number(
    await redis.eval(FIXED_WINDOW_SCRIPT, 1, key, String(windowSeconds)),
  );
  return { allowed: count <= limit, count };
}
