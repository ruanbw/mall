import process from 'node:process';

import { closeDb, db, pool } from '../db/client.js';
import { createMeiliClient } from '../lib/search/client.js';
import { readSearchConfig } from '../lib/search/config.js';
import { SearchWorker } from '../lib/search/worker.js';

async function main(): Promise<void> {
  const config = readSearchConfig();
  const client = createMeiliClient(config, 'master');
  const worker = new SearchWorker({ client, config, db, pool });
  let stopping = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) {
      return;
    }
    stopping = true;
    console.log(`[search-worker] received ${signal}, shutting down`);
    try {
      await worker.stop();
      await closeDb();
    } catch (error) {
      console.error('[search-worker] shutdown failed', error);
      process.exitCode = 1;
    }
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  worker.start();
  console.log(
    `[search-worker] started host=${config.host} index=${config.indexName} interval=${String(config.workerIntervalMs)}ms`,
  );
}

try {
  await main();
} catch (error) {
  console.error('[search-worker] failed to start', error);
  process.exitCode = 1;
}
