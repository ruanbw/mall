import type { Key, Meilisearch } from 'meilisearch';

import process from 'node:process';

import { closeDb, db } from '../db/client.js';
import { createMeiliClient } from '../lib/search/client.js';
import { readSearchConfig } from '../lib/search/config.js';
import { ensureIndexSettings } from '../lib/search/settings.js';

const SEARCH_KEY_DESCRIPTION = 'mall search read-only key';

function hasNoExpiry(key: Key): boolean {
  const expiresAt: unknown = key.expiresAt;
  return expiresAt === null || expiresAt === undefined;
}

async function findSearchKey(
  client: Meilisearch,
  indexName: string,
): Promise<Key | null> {
  let offset = 0;
  for (;;) {
    const page = await client.getKeys({ limit: 100, offset });
    const found = page.results.find(
      (key) =>
        key.description === SEARCH_KEY_DESCRIPTION &&
        key.actions.includes('search') &&
        key.indexes.includes(indexName) &&
        hasNoExpiry(key),
    );
    if (found !== undefined) {
      return found;
    }
    offset += page.results.length;
    if (page.results.length === 0 || offset >= page.total) {
      return null;
    }
  }
}

async function main(): Promise<void> {
  const config = readSearchConfig();
  const client = createMeiliClient(config, 'master');

  await ensureIndexSettings(db, client, config);
  console.log(`[search:init] index=${config.indexName} settings applied`);

  let key = await findSearchKey(client, config.indexName);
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
