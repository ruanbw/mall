import type { Redis } from 'ioredis';

import type { AppDatabase } from './db/client.js';
import type { ClientUser, SysUser } from './db/schema.js';

export type AppEnv = {
  Variables: {
    adminUser: SysUser;
    clientUser: ClientUser;
    db: AppDatabase;
    redis: Redis;
  };
};
