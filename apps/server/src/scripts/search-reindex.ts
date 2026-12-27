import process from 'node:process';

import { closeDb, db } from '../db/client.js';
import { searchJob } from '../db/schema.js';

async function main(): Promise<void> {
  const [job] = await db
    .insert(searchJob)
    .values({ status: 0, type: 'reindex' })
    .returning({ id: searchJob.id, status: searchJob.status });
  if (!job) {
    throw new Error('failed to enqueue reindex job');
  }
  console.log(
    `[search:reindex] enqueued job id=${String(job.id)} status=${String(job.status)}`,
  );
  console.log(
    '[search:reindex] run `pnpm -F @vben/server worker:search` to process the job',
  );
}

try {
  await main();
} catch (error) {
  console.error('[search:reindex] failed', error);
  process.exitCode = 1;
} finally {
  try {
    await closeDb();
  } catch (error) {
    console.error('[search:reindex] failed to close database', error);
  }
}
