import type { Redis } from 'ioredis';

import type { AppDatabase } from './db/client.js';

export type AppEnv = {
  Variables: {
    db: AppDatabase;
    redis: Redis;
  };
};
