import process from 'node:process';

import { readStorageConfig } from '../lib/storage/config.js';
import { initStorage } from '../lib/storage/init.js';

const DEFAULT_CORS_ORIGINS = ['http://localhost:5666', 'http://127.0.0.1:5666'];

function parseOrigins(value: string | undefined): string[] {
  const origins = (value ?? DEFAULT_CORS_ORIGINS.join(','))
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return origins.length > 0 ? origins : DEFAULT_CORS_ORIGINS;
}

async function main() {
  const config = readStorageConfig();
  const result = await initStorage(config, {
    corsOrigins: parseOrigins(process.env.RUSTFS_CORS_ALLOWED_ORIGINS),
  });
  console.log(`[storage:init] driver=${result.driver}`);
  for (const message of result.messages) {
    console.log(`[storage:init] ${message}`);
  }
}

try {
  await main();
} catch (error) {
  console.error('[storage:init] failed', error);
  process.exitCode = 1;
}
