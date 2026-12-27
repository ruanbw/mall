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

export async function closeRedis(): Promise<void> {
  if (redis.status === 'wait' || redis.status === 'end') {
    redis.disconnect();
    return;
  }
  await redis.quit();
}
