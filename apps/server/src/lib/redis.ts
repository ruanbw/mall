import process from 'node:process';

import { Redis } from 'ioredis';

const redisUrl = process.env.REDIS_URL;

if (!redisUrl) {
  throw new Error('REDIS_URL is not set');
}

export const redis = new Redis(redisUrl, {
  connectTimeout: 5000,
  lazyConnect: true,
  maxRetriesPerRequest: 1,
});

redis.on('error', (error) => {
  // 未监听的 error 事件会直接终止进程，连接异常交给 ioredis 自动重连
  console.error('[redis]', error);
});

export interface ClosableRedis {
  disconnect(): void;
  quit(): Promise<unknown>;
  status: string;
}

/**
 * 关闭 Redis 客户端：未连接或已结束时直接断开；其余状态优先 QUIT。
 * 断线重连期间若有待发命令，QUIT 会随命令队列一起失败并保持 reconnecting 状态，
 * 必须再主动 disconnect 清理重连定时器，否则进程无法退出。
 */
export async function closeRedisClient(client: ClosableRedis): Promise<void> {
  if (client.status === 'wait' || client.status === 'end') {
    client.disconnect();
    return;
  }
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}

export async function closeRedis(): Promise<void> {
  await closeRedisClient(redis);
}
