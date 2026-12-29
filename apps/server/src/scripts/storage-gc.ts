import process from 'node:process';

import { closeDb, db } from '../db/client.js';
import { readStorageConfig } from '../lib/storage/config.js';
import { parseGcArgs, readGcGraceHours } from '../lib/storage/gc-config.js';
import {
  collectReferencedStorageKeys,
  runStorageGc,
} from '../lib/storage/gc.js';
import { getStorage } from '../lib/storage/index.js';

async function main() {
  const parsedArgs = parseGcArgs(process.argv.slice(2));
  if (parsedArgs.error !== undefined) {
    console.error(`[storage:gc] ${parsedArgs.error}`);
    process.exitCode = 1;
    return;
  }
  const { dryRun } = parsedArgs;
  const graceHours = parsedArgs.graceHours ?? readGcGraceHours();

  const config = readStorageConfig();
  const storage = getStorage();
  const { objects, orphans, referencedCount } = await runStorageGc({
    collectReferencedKeys: () => collectReferencedStorageKeys(db),
    dryRun,
    graceHours,
    storage,
  });
  console.log(
    `[storage:gc] driver=${config.driver} objects=${objects.length} referenced=${referencedCount} orphans=${orphans.length}${dryRun ? ' (dry-run, not deleted)' : ''}`,
  );
  for (const object of orphans) {
    console.log(`[storage:gc] orphan: ${object.key}`);
  }
}

try {
  await main();
} catch (error) {
  console.error('[storage:gc] failed', error);
  process.exitCode = 1;
} finally {
  await closeDb();
}
