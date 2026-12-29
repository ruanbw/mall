import process from 'node:process';

import { closeDb, db } from '../db/client.js';
import { createMeiliClient } from '../lib/search/client.js';
import { readSearchConfig } from '../lib/search/config.js';
import {
  findSearchOnlyKey,
  SEARCH_KEY_DESCRIPTION,
} from '../lib/search/keys.js';
import { ensureIndexSettings } from '../lib/search/settings.js';

async function main(): Promise<void> {
  const config = readSearchConfig();
  const client = createMeiliClient(config, 'master');

  await ensureIndexSettings(db, client, config);
  console.log(`[search:init] index=${config.indexName} settings applied`);

  let key = await findSearchOnlyKey(client, config.indexName);
  if (key === null) {
    key = await client.createKey({
      actions: ['search'],
      description: SEARCH_KEY_DESCRIPTION,
      expiresAt: null,
      indexes: [config.indexName],
    });
    console.log(`[search:init] created search-only key uid=${key.uid}`);
  } else {
    console.log(`[search:init] reused search-only key uid=${key.uid}`);
  }

  console.log(`[search:init] MEILI_SEARCH_KEY=${key.key}`);
  console.log(
    '[search:init] copy MEILI_SEARCH_KEY into apps/server/.env for the server process',
  );
}

try {
  await main();
} catch (error) {
  console.error('[search:init] failed', error);
  process.exitCode = 1;
} finally {
  try {
    await closeDb();
  } catch (error) {
    console.error('[search:init] failed to close database', error);
  }
}
