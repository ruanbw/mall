import type { Index, Meilisearch, Settings } from 'meilisearch';

import type { AppDatabase } from '../../db/client.js';
import type { SearchConfig } from './config.js';

import { createHash } from 'node:crypto';

import { asc, eq } from 'drizzle-orm';

import { productAttribute, searchState } from '../../db/schema.js';
import { attrFieldName, attrRangeFieldNames } from '../product/spec.js';
import { waitTask } from './client.js';

const SEARCHABLE_ATTRIBUTES = [
  'name',
  'subtitle',
  'spu_code',
  'brand_names',
  'category_names',
  'attr_text',
];

const BASE_FILTERABLE_ATTRIBUTES = [
  'default_brand_id',
  'brand_ids',
  'default_category_id',
  'category_ids',
  'min_price',
  'max_price',
  'total_stock',
  'sales_count',
  'created_at',
  'updated_at',
];

const SORTABLE_ATTRIBUTES = [
  'min_price',
  'max_price',
  'sales_count',
  'total_stock',
  'created_at',
  'updated_at',
];

const VALUE_ATTRIBUTE_INPUT_TYPES = new Set(['bool', 'enum', 'multi_enum']);

export interface SettingsAttribute {
  code: string;
  inputType: string;
  status: number;
  valueSource: string;
}

export interface EnsureIndexSettingsResult {
  changed: boolean;
  hash: string;
  settings: Settings;
}

function compareText(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

/**
 * 生成 Meilisearch 索引设置（纯函数，确定性顺序便于哈希比对）。
 * 所有属性（含停用属性）都映射为 filterableAttributes，避免属性启停触发重建索引。
 */
export function buildIndexSettings(attributes: SettingsAttribute[]): Settings {
  const sorted = attributes.toSorted((left, right) =>
    compareText(left.code, right.code),
  );
  const filterable = new Set<string>(BASE_FILTERABLE_ATTRIBUTES);
  for (const attribute of sorted) {
    if (VALUE_ATTRIBUTE_INPUT_TYPES.has(attribute.inputType)) {
      filterable.add(attrFieldName(attribute.code));
      continue;
    }
    if (attribute.inputType === 'number') {
      const { max, min } = attrRangeFieldNames(attribute.code);
      filterable.add(min);
      filterable.add(max);
    }
  }

  return {
    searchableAttributes: [...SEARCHABLE_ATTRIBUTES],
    filterableAttributes: [...filterable],
    sortableAttributes: [...SORTABLE_ATTRIBUTES],
    typoTolerance: {
      enabled: true,
      minWordSizeForTypos: {
        oneTypo: 4,
        twoTypos: 8,
      },
    },
    pagination: {
      maxTotalHits: 1000,
    },
    synonyms: {},
    stopWords: [],
  };
}

/**
 * 稳定序列化：对象键递归按字典序排列，数组保持原顺序，用于设置哈希。
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const entries = Object.entries(value)
    .filter(([, entryValue]) => entryValue !== undefined)
    .toSorted(([leftKey], [rightKey]) => compareText(leftKey, rightKey));
  const serialized = entries.map(
    ([key, entryValue]) =>
      `${JSON.stringify(key)}:${stableStringify(entryValue)}`,
  );
  return `{${serialized.join(',')}}`;
}

export function hashIndexSettings(settings: Settings): string {
  return createHash('sha256').update(stableStringify(settings)).digest('hex');
}

async function ensureIndex(
  client: Meilisearch,
  indexName: string,
): Promise<{ created: boolean; index: Index }> {
  try {
    const index = await client.getIndex(indexName);
    return { created: false, index };
  } catch {
    const task = await client.createIndex(indexName, { primaryKey: 'id' });
    await waitTask(client, task.taskUid);
    return { created: true, index: client.index(indexName) };
  }
}

/**
 * 确保目标索引存在并应用最新设置。
 * 设置哈希记录在 search_state 的 `settings_hash:<基础索引名>` 下，
 * 与数据库记录的哈希一致时跳过 updateSettings。
 */
export async function ensureIndexSettings(
  db: AppDatabase,
  client: Meilisearch,
  config: SearchConfig,
  targetIndex = config.indexName,
): Promise<EnsureIndexSettingsResult> {
  const attributes = await db
    .select({
      code: productAttribute.code,
      inputType: productAttribute.inputType,
      valueSource: productAttribute.valueSource,
      status: productAttribute.status,
    })
    .from(productAttribute)
    .orderBy(asc(productAttribute.code));

  const settings = buildIndexSettings(attributes);
  const hash = hashIndexSettings(settings);
  const { created, index } = await ensureIndex(client, targetIndex);

  const stateKey = `settings_hash:${config.indexName}`;
  const [stateRow] = await db
    .select({ value: searchState.value })
    .from(searchState)
    .where(eq(searchState.key, stateKey))
    .limit(1);

  const changed = created || stateRow?.value !== hash;
  if (changed) {
    const task = await index.updateSettings(settings);
    await waitTask(client, task.taskUid);
    const now = new Date();
    await db
      .insert(searchState)
      .values({ key: stateKey, value: hash, updatedAt: now })
      .onConflictDoUpdate({
        target: searchState.key,
        set: { value: hash, updatedAt: now },
      });
  }

  return { changed, hash, settings };
}
