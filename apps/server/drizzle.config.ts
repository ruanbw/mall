import process from 'node:process';

import { defineConfig } from 'drizzle-kit';

try {
  process.loadEnvFile();
} catch {
  // .env 不存在时直接使用进程环境变量
}

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? '',
  },
});
