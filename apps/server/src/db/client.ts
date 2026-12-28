import process from 'node:process';

import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import * as schema from './schema.js';

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('DATABASE_URL is not set');
}

export const pool = new Pool({
  connectionString,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (error) => {
  // 空闲连接被数据库或网络中断时 pg-pool 会 emit 'error'，
  // 未监听的 error 事件会直接终止进程；丢弃该连接后交给池按需重建
  console.error('[db]', error);
});

export const db = drizzle({ client: pool, schema });

export type AppDatabase = typeof db;

export async function closeDb(): Promise<void> {
  await pool.end();
}
