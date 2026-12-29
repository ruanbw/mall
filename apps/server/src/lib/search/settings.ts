import type { Index, Meilisearch, Settings } from 'meilisearch';

import type { AppDatabase } from '../../db/client.js';
import type { SearchConfig } from './config.js';

import { createHash } from 'node:crypto';

import { asc, eq } from 'drizzle-orm';

import { productAttribute, searchState } from '../../db/schema.js';
import { attrFieldName, attrRangeFieldNames } from '../product/spec.js';
import { isIndexNotFoundError, waitTask } from './client.js';
import { DEFAULT_MAX_TOTAL_HITS } from './config.js';

const SEARCHABLE_ATTRIBUTES = [
  'name',
  'subtitle',
  'spu_code',
  'brand_name',
  'category_names',
  'attr_text',
];

const BASE_FILTERABLE_ATTRIBUTES = [
  'brand_id',
  'category_id',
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
export function buildIndexSettings(
  attributes: SettingsAttribute[],
  maxTotalHits: number = DEFAULT_MAX_TOTAL_HITS,
): Settings {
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
      maxTotalHits,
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

function toStringArrayOrEmpty(value: unknown): null | string[] {
  if (value === null || value === undefined) {
    return [];
  }
  if (
    !Array.isArray(value) ||
    !value.every((item) => typeof item === 'string')
  ) {
    return null;
  }
  return value;
}

function sameOrderedStrings(
  actual: unknown,
  desired: readonly string[],
): boolean {
  const values = toStringArrayOrEmpty(actual);
  return (
    values !== null &&
    values.length === desired.length &&
    values.every((value, index) => value === desired[index])
  );
}

function sameUnorderedStrings(
  actual: unknown,
  desired: readonly string[],
): boolean {
  const values = toStringArrayOrEmpty(actual);
  if (values === null || values.length !== desired.length) {
    return false;
  }
  const set = new Set(values);
  return (
    set.size === desired.length && desired.every((value) => set.has(value))
  );
}

function sameSynonyms(
  actual: Settings['synonyms'],
  desired: Settings['synonyms'],
): boolean {
  const actualRecord = actual ?? {};
  const desiredRecord = desired ?? {};
  const actualKeys = Object.keys(actualRecord);
  const desiredKeys = Object.keys(desiredRecord);
  if (actualKeys.length !== desiredKeys.length) {
    return false;
  }
  return desiredKeys.every((key) => {
    if (!Object.hasOwn(actualRecord, key)) {
      return false;
    }
    const actualValues = actualRecord[key];
    const desiredValues = desiredRecord[key];
    return (
      desiredValues !== undefined &&
      sameOrderedStrings(actualValues, desiredValues)
    );
  });
}

/**
 * 语义比较「期望设置」与 Meilisearch 实例返回的实际设置。
 * 只核对本模块管理的字段，并忽略集合类字段的顺序差异，
 * 避免 SDK 返回的默认字段/顺序差异导致每个 tick 误判为需要重新写入。
 */
export function indexSettingsMatch(
  desired: Settings,
  actual: Settings,
): boolean {
  if (
    !sameUnorderedStrings(
      actual.filterableAttributes,
      toStringArrayOrEmpty(desired.filterableAttributes) ?? [],
    )
  ) {
    return false;
  }
  if (
    !sameOrderedStrings(
      actual.searchableAttributes,
      toStringArrayOrEmpty(desired.searchableAttributes) ?? [],
    )
  ) {
    return false;
  }
  if (
    !sameUnorderedStrings(
      actual.sortableAttributes,
      toStringArrayOrEmpty(desired.sortableAttributes) ?? [],
    )
  ) {
    return false;
  }
  if (!sameUnorderedStrings(actual.stopWords, desired.stopWords ?? [])) {
    return false;
  }
  if (!sameSynonyms(actual.synonyms, desired.synonyms)) {
    return false;
  }

  const desiredTypo = desired.typoTolerance ?? null;
  const actualTypo = actual.typoTolerance ?? null;
  if (desiredTypo === null || actualTypo === null) {
    if (desiredTypo !== actualTypo) {
      return false;
    }
  } else {
    if (actualTypo.enabled !== desiredTypo.enabled) {
      return false;
    }
    const desiredMin = desiredTypo.minWordSizeForTypos ?? {};
    const actualMin = actualTypo.minWordSizeForTypos ?? {};
    if (
      actualMin.oneTypo !== desiredMin.oneTypo ||
      actualMin.twoTypos !== desiredMin.twoTypos
    ) {
      return false;
    }
  }

  const desiredMaxHits = desired.pagination?.maxTotalHits ?? null;
  const actualMaxHits = actual.pagination?.maxTotalHits ?? null;
  return actualMaxHits === desiredMaxHits;
}

async function ensureIndex(
  client: Meilisearch,
  indexName: string,
): Promise<{ created: boolean; index: Index }> {
  try {
    const index = await client.getIndex(indexName);
    return { created: false, index };
  } catch (error) {
    if (!isIndexNotFoundError(error)) {
      throw error;
    }
    const task = await client.createIndex(indexName, { primaryKey: 'id' });
    await waitTask(client, task.taskUid);
    return { created: true, index: client.index(indexName) };
  }
}

/**
 * 确保目标索引存在并应用最新设置。
 * 设置哈希记录在 search_state 的 `settings_hash:<基础索引名>` 下：
 * - 索引刚创建或本地哈希不一致时写入设置；
 * - 哈希一致时仍会核对 Meilisearch 实际设置（如换 host/外部改动），
 *   只有语义不一致才重新写入，避免每个 tick 误判导致重复 updateSettings。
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

  const settings = buildIndexSettings(attributes, config.maxTotalHits);
  const hash = hashIndexSettings(settings);
  const { created, index } = await ensureIndex(client, targetIndex);

  const stateKey = `settings_hash:${config.indexName}`;
  const [stateRow] = await db
    .select({ value: searchState.value })
    .from(searchState)
    .where(eq(searchState.key, stateKey))
    .limit(1);
  const stateMatches = stateRow?.value === hash;

  let actualMatches = false;
  if (!created) {
    const actual = await index.getSettings();
    actualMatches = indexSettingsMatch(settings, actual);
  }
  const changed = created || !actualMatches;
  if (changed) {
    const task = await index.updateSettings(settings);
    await waitTask(client, task.taskUid);
  }
  if (changed || !stateMatches) {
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
