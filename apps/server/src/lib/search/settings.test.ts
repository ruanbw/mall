// @vitest-environment node

import type { Meilisearch, Settings } from 'meilisearch';

import type { AppDatabase } from '../../db/client.js';
import type { SearchConfig } from './config.js';

import { MeilisearchApiError } from 'meilisearch';
import { describe, expect, it } from 'vitest';

import { productAttribute, searchState } from '../../db/schema.js';
import { readSearchConfig } from './config.js';
import {
  buildIndexSettings,
  ensureIndexSettings,
  hashIndexSettings,
  indexSettingsMatch,
  stableStringify,
} from './settings.js';

const ATTRIBUTES = [
  { code: 'material', inputType: 'text', status: 1, valueSource: 'free' },
  { code: 'tags', inputType: 'multi_enum', status: 1, valueSource: 'preset' },
  { code: 'size_range', inputType: 'number', status: 1, valueSource: 'free' },
  { code: 'is_new', inputType: 'bool', status: 1, valueSource: 'preset' },
  { code: 'color', inputType: 'enum', status: 1, valueSource: 'preset' },
];

const BASE_CONFIG: SearchConfig = readSearchConfig({
  MEILI_MASTER_KEY: '0123456789abcdef',
});

function apiError(status: number, code: string): MeilisearchApiError {
  return new MeilisearchApiError(new Response(null, { status }), {
    code,
    link: 'https://docs.meilisearch.com/errors',
    message: 'error',
    type: 'invalid_request',
  });
}

interface FakeDbOptions {
  attributes?: typeof ATTRIBUTES;
  stateRows?: Array<{ value: string }>;
}

function createFakeDb(options: FakeDbOptions = {}) {
  let stateRows = options.stateRows ?? [];
  const attributes = options.attributes ?? ATTRIBUTES;
  const writes: Array<{ key: string; value: string }> = [];

  const db = {
    select: () => ({
      from: (table: unknown) => {
        if (table === productAttribute) {
          return {
            orderBy: async () => attributes,
          };
        }
        if (table === searchState) {
          return {
            where: () => ({
              limit: async () => stateRows,
            }),
          };
        }
        throw new Error('unexpected table in fake db');
      },
    }),
    insert: () => ({
      values: (value: { key: string; value: string }) => ({
        onConflictDoUpdate: async () => {
          writes.push({ key: value.key, value: value.value });
          stateRows = [{ value: value.value }];
        },
      }),
    }),
  };

  return {
    db: db as unknown as AppDatabase,
    getStateRows: () => stateRows,
    writes,
  };
}

interface FakeClientOptions {
  actualSettings?: Settings;
  existing?: boolean;
  getIndexError?: unknown;
}

function createFakeClient(options: FakeClientOptions = {}) {
  const calls = {
    createIndex: 0,
    getIndex: 0,
    getSettings: 0,
    updateSettings: [] as Settings[],
    waitTask: [] as number[],
  };
  const index = {
    getSettings: async () => {
      calls.getSettings += 1;
      return (
        options.actualSettings ??
        buildIndexSettings(ATTRIBUTES, BASE_CONFIG.maxTotalHits)
      );
    },
    updateSettings: async (settings: Settings) => {
      calls.updateSettings.push(settings);
      return { taskUid: 42 };
    },
  };
  const client = {
    createIndex: async () => {
      calls.createIndex += 1;
      return { taskUid: 7 };
    },
    getIndex: async () => {
      calls.getIndex += 1;
      if (options.existing ?? true) {
        return index;
      }
      throw options.getIndexError ?? apiError(404, 'index_not_found');
    },
    index: () => index,
    tasks: {
      waitForTask: async (taskUid: number) => {
        calls.waitTask.push(taskUid);
        return { status: 'succeeded', taskUid };
      },
    },
  };
  return { calls, client: client as unknown as Meilisearch };
}

describe('buildIndexSettings', () => {
  it('builds searchable, filterable and sortable attributes deterministically', () => {
    const settings = buildIndexSettings(ATTRIBUTES);
    expect(settings.searchableAttributes).toEqual([
      'name',
      'subtitle',
      'spu_code',
      'brand_name',
      'category_names',
      'attr_text',
    ]);
    expect(settings.filterableAttributes).toEqual([
      'brand_id',
      'category_id',
      'category_ids',
      'min_price',
      'max_price',
      'total_stock',
      'sales_count',
      'created_at',
      'updated_at',
      'attr_color',
      'attr_is_new',
      'attr_size_range_min',
      'attr_size_range_max',
      'attr_tags',
    ]);
    expect(settings.sortableAttributes).toEqual([
      'min_price',
      'max_price',
      'sales_count',
      'total_stock',
      'created_at',
      'updated_at',
    ]);
    expect(settings.typoTolerance).toEqual({
      enabled: true,
      minWordSizeForTypos: { oneTypo: 4, twoTypos: 8 },
    });
    expect(settings.pagination).toEqual({ maxTotalHits: 10_000 });
    expect(settings.synonyms).toEqual({});
    expect(settings.stopWords).toEqual([]);
    expect(settings.rankingRules).toBeUndefined();
  });

  it('applies a custom maxTotalHits', () => {
    const settings = buildIndexSettings(ATTRIBUTES, 250);
    expect(settings.pagination).toEqual({ maxTotalHits: 250 });
    expect(hashIndexSettings(settings)).not.toBe(
      hashIndexSettings(buildIndexSettings(ATTRIBUTES)),
    );
  });

  it('includes all attributes regardless of status', () => {
    const settings = buildIndexSettings([
      { code: 'legacy', inputType: 'enum', status: 0, valueSource: 'preset' },
    ]);
    expect(settings.filterableAttributes).toContain('attr_legacy');
  });

  it('is independent of input order and hash changes when settings change', () => {
    const forward = buildIndexSettings(ATTRIBUTES);
    const reversed = buildIndexSettings(ATTRIBUTES.toReversed());
    expect(reversed).toEqual(forward);
    const hash = hashIndexSettings(forward);
    expect(hash).toBe(hashIndexSettings(reversed));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    const changed = buildIndexSettings([
      ...ATTRIBUTES,
      {
        code: 'brand_origin',
        inputType: 'enum',
        status: 1,
        valueSource: 'preset',
      },
    ]);
    expect(hashIndexSettings(changed)).not.toBe(hash);
  });

  it('stable-stringifies objects with sorted keys but keeps array order', () => {
    expect(
      stableStringify({ b: 1, a: { d: 2, c: [3, 1] }, e: undefined }),
    ).toBe('{"a":{"c":[3,1],"d":2},"b":1}');
  });
});

describe('indexSettingsMatch', () => {
  const desired = buildIndexSettings(ATTRIBUTES);

  it('ignores unmanaged default fields and set-order differences', () => {
    const actual = {
      ...desired,
      filterableAttributes: [
        ...((desired.filterableAttributes as string[]) ?? []).toReversed(),
      ],
      sortableAttributes: [
        ...((desired.sortableAttributes as string[]) ?? []).toReversed(),
      ],
      rankingRules: [
        'words',
        'typo',
        'proximity',
        'attribute',
        'sort',
        'exactness',
      ],
      displayedAttributes: ['*'],
      distinctAttribute: null,
    } as Settings;
    expect(indexSettingsMatch(desired, actual)).toBe(true);
  });

  it('detects drift in managed fields', () => {
    const base = desired as Required<
      Pick<
        Settings,
        | 'filterableAttributes'
        | 'pagination'
        | 'searchableAttributes'
        | 'sortableAttributes'
        | 'stopWords'
        | 'synonyms'
        | 'typoTolerance'
      >
    >;
    const target = {
      ...base,
      typoTolerance: {
        enabled: true,
        minWordSizeForTypos: { oneTypo: 4, twoTypos: 8 },
      },
      pagination: { maxTotalHits: 10_000 },
    } as Settings;

    expect(indexSettingsMatch(desired, target)).toBe(true);
    expect(
      indexSettingsMatch(desired, {
        ...target,
        filterableAttributes: ['brand_id'],
      }),
    ).toBe(false);
    expect(
      indexSettingsMatch(desired, {
        ...target,
        searchableAttributes: [
          ...((base.searchableAttributes as string[]) ?? []).toReversed(),
        ],
      }),
    ).toBe(false);
    expect(
      indexSettingsMatch(desired, {
        ...target,
        sortableAttributes: [],
      }),
    ).toBe(false);
    expect(
      indexSettingsMatch(desired, {
        ...target,
        stopWords: ['the'],
      }),
    ).toBe(false);
    expect(
      indexSettingsMatch(desired, {
        ...target,
        synonyms: { phone: ['mobile'] },
      }),
    ).toBe(false);
    expect(
      indexSettingsMatch(
        { ...desired, synonyms: { foo: [] } },
        { ...target, synonyms: { bar: ['x'] } },
      ),
    ).toBe(false);
    expect(
      indexSettingsMatch(desired, {
        ...target,
        typoTolerance: {
          enabled: false,
          minWordSizeForTypos: { oneTypo: 4, twoTypos: 8 },
        },
      }),
    ).toBe(false);
    expect(
      indexSettingsMatch(desired, {
        ...target,
        pagination: { maxTotalHits: 1000 },
      }),
    ).toBe(false);
  });
});

describe('ensureIndexSettings', () => {
  it('skips updateSettings when stored hash and actual settings both match', async () => {
    const settings = buildIndexSettings(ATTRIBUTES, BASE_CONFIG.maxTotalHits);
    const hash = hashIndexSettings(settings);
    const fakeDb = createFakeDb({ stateRows: [{ value: hash }] });
    const fakeClient = createFakeClient();

    const result = await ensureIndexSettings(
      fakeDb.db,
      fakeClient.client,
      BASE_CONFIG,
    );

    expect(result.changed).toBe(false);
    expect(result.hash).toBe(hash);
    expect(fakeClient.calls.getIndex).toBe(1);
    expect(fakeClient.calls.getSettings).toBe(1);
    expect(fakeClient.calls.updateSettings).toEqual([]);
    expect(fakeDb.writes).toEqual([]);
  });

  it('repairs the stored hash without rewriting settings when the instance already matches', async () => {
    const settings = buildIndexSettings(ATTRIBUTES, BASE_CONFIG.maxTotalHits);
    const hash = hashIndexSettings(settings);
    const fakeDb = createFakeDb({ stateRows: [] });
    const fakeClient = createFakeClient();

    const result = await ensureIndexSettings(
      fakeDb.db,
      fakeClient.client,
      BASE_CONFIG,
    );

    expect(result.changed).toBe(false);
    expect(fakeClient.calls.getSettings).toBe(1);
    expect(fakeClient.calls.updateSettings).toEqual([]);
    expect(fakeDb.writes).toEqual([
      { key: `settings_hash:${BASE_CONFIG.indexName}`, value: hash },
    ]);
  });

  it('updates settings when the instance differs even if the stored hash matches (host switch/drift)', async () => {
    const config = { ...BASE_CONFIG, maxTotalHits: 5000 };
    const desired = buildIndexSettings(ATTRIBUTES, config.maxTotalHits);
    const hash = hashIndexSettings(desired);
    const fakeDb = createFakeDb({ stateRows: [{ value: hash }] });
    // 模拟换到一台新 Meilisearch：DB 里的 hash 没变，但新实例上的索引仍是默认设置。
    const fakeClient = createFakeClient({
      actualSettings: { ...desired, pagination: { maxTotalHits: 1000 } },
    });

    const result = await ensureIndexSettings(
      fakeDb.db,
      fakeClient.client,
      config,
    );

    expect(result.changed).toBe(true);
    expect(fakeClient.calls.updateSettings).toEqual([desired]);
    expect(desired.pagination).toEqual({ maxTotalHits: 5000 });
    expect(fakeDb.writes).toEqual([
      {
        key: `settings_hash:${config.indexName}`,
        value: hash,
      },
    ]);
  });

  it('does not churn when Meilisearch returns extra default fields and reordered sets', async () => {
    const desired = buildIndexSettings(ATTRIBUTES, BASE_CONFIG.maxTotalHits);
    const fakeDb = createFakeDb({
      stateRows: [{ value: hashIndexSettings(desired) }],
    });
    const fakeClient = createFakeClient({
      actualSettings: {
        ...desired,
        filterableAttributes: [
          ...((desired.filterableAttributes as string[]) ?? []).toReversed(),
        ],
        sortableAttributes: [
          ...((desired.sortableAttributes as string[]) ?? []).toReversed(),
        ],
        rankingRules: ['words', 'typo'],
      },
    });

    const result = await ensureIndexSettings(
      fakeDb.db,
      fakeClient.client,
      BASE_CONFIG,
    );
    expect(result.changed).toBe(false);
    expect(fakeClient.calls.updateSettings).toEqual([]);
  });

  it('creates the index only when getIndex reports a missing index', async () => {
    const fakeDb = createFakeDb({ stateRows: [] });
    const fakeClient = createFakeClient({ existing: false });

    const result = await ensureIndexSettings(
      fakeDb.db,
      fakeClient.client,
      BASE_CONFIG,
    );

    expect(result.changed).toBe(true);
    expect(fakeClient.calls.createIndex).toBe(1);
    expect(fakeClient.calls.getSettings).toBe(0);
    expect(fakeClient.calls.updateSettings).toHaveLength(1);
    expect(fakeClient.calls.waitTask).toEqual([7, 42]);
    expect(fakeDb.writes).toHaveLength(1);
  });

  it('propagates non-404 getIndex errors without creating the index', async () => {
    const fakeDb = createFakeDb({ stateRows: [] });
    const fakeClient = createFakeClient({
      existing: false,
      getIndexError: apiError(500, 'internal'),
    });

    await expect(
      ensureIndexSettings(fakeDb.db, fakeClient.client, BASE_CONFIG),
    ).rejects.toBeInstanceOf(MeilisearchApiError);
    expect(fakeClient.calls.createIndex).toBe(0);
    expect(fakeClient.calls.updateSettings).toEqual([]);
    expect(fakeDb.writes).toEqual([]);
  });

  it('propagates network errors without creating the index', async () => {
    const fakeDb = createFakeDb({ stateRows: [] });
    const fakeClient = createFakeClient({
      existing: false,
      getIndexError: new Error('socket hang up'),
    });

    await expect(
      ensureIndexSettings(fakeDb.db, fakeClient.client, BASE_CONFIG),
    ).rejects.toThrow('socket hang up');
    expect(fakeClient.calls.createIndex).toBe(0);
  });
});
