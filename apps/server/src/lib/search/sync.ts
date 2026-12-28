import type { Index, Meilisearch } from 'meilisearch';
import type { Pool, PoolClient } from 'pg';

import type { AppDatabase } from '../../db/client.js';
import type { SearchConfig } from './config.js';
import type {
  SpuDocAttributeValue,
  SpuDocCategory,
  SpuDocInput,
  SpuDocSku,
} from './doc-builder.js';
import type { DbExecutor } from './outbox.js';

import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';

import {
  product,
  productAttribute,
  productAttributeValue,
  productAttributeValueRel,
  productBrand,
  productBrandRel,
  productCategory,
  productCategoryRel,
  productImage,
  productSku,
  productSkuSpecValue,
  searchOutbox,
} from '../../db/schema.js';
import { waitTask } from './client.js';
import { buildSpuSearchDocument } from './doc-builder.js';
import { ensureIndexSettings } from './settings.js';

export const SEARCH_LOCK_NAMESPACE = 742_001;
export const OUTBOX_LOCK_ID = 1;
export const REINDEX_LOCK_ID = 2;

const REINDEX_PAGE_SIZE = 300;
const CATCHUP_BATCH_SIZE = 100;
const MAX_CATCHUP_PASSES = 100;
const REINDEX_JOB_ERROR_MAX_LENGTH = 2000;

type OutboxClaimRow = {
  id: number | string;
  op: string;
  product_id: string;
  retry_count: number;
};

type ReindexJobRow = {
  id: number | string;
};

/** reindex 追平期间读取的 outbox 行；version 为微秒精度的 created_at 文本。 */
export interface OutboxCatchupRow {
  id: number;
  op: string;
  productId: string;
  status: number;
  version: string;
}

type SearchSyncDeps = {
  client: Meilisearch;
  config: SearchConfig;
  db: AppDatabase;
};

type SearchWorkerDeps = SearchSyncDeps & {
  pool: Pool;
};

/**
 * 读取单个 SPU 的完整搜索文档输入（商品、品牌、类目、属性值、可用 SKU、主图）。
 * 商品不存在返回 null；其余过滤（非在售/无可用 SKU）交由 buildSpuSearchDocument 处理。
 */
export async function loadSpuDocInput(
  db: DbExecutor,
  productId: string,
): Promise<null | SpuDocInput> {
  const [productRow] = await db
    .select({
      id: product.id,
      spuCode: product.spuCode,
      slug: product.slug,
      name: product.name,
      subtitle: product.subtitle,
      description: product.description,
      brandId: product.brandId,
      categoryId: product.categoryId,
      salesCount: product.salesCount,
      status: product.status,
      createdAt: product.createdAt,
      updatedAt: product.updatedAt,
    })
    .from(product)
    .where(eq(product.id, productId))
    .limit(1);
  if (!productRow) {
    return null;
  }

  const skuRows = await db
    .select({
      id: productSku.id,
      skuCode: productSku.skuCode,
      price: productSku.price,
      stock: productSku.stock,
      specKey: productSku.specKey,
    })
    .from(productSku)
    .where(and(eq(productSku.productId, productId), eq(productSku.status, 1)))
    .orderBy(asc(productSku.sort), asc(productSku.skuCode));
  const skus: SpuDocSku[] = skuRows.map((row) => ({
    id: row.id,
    skuCode: row.skuCode,
    price: Number(row.price),
    stock: row.stock,
    specKey: row.specKey,
  }));

  const [defaultBrandRow] = await db
    .select({
      id: productBrand.id,
      name: productBrand.name,
      slug: productBrand.slug,
    })
    .from(productBrand)
    .where(eq(productBrand.id, productRow.brandId))
    .limit(1);
  const extraBrandRows = await db
    .select({
      id: productBrand.id,
      name: productBrand.name,
      slug: productBrand.slug,
    })
    .from(productBrandRel)
    .innerJoin(productBrand, eq(productBrand.id, productBrandRel.brandId))
    .where(eq(productBrandRel.productId, productId))
    .orderBy(asc(productBrand.sort), asc(productBrand.id));
  const defaultBrand = defaultBrandRow ?? {
    id: productRow.brandId,
    name: '',
    slug: '',
  };

  const [defaultCategoryRow] = await db
    .select({
      id: productCategory.id,
      name: productCategory.name,
      slug: productCategory.slug,
      ancestorIds: productCategory.ancestorIds,
    })
    .from(productCategory)
    .where(eq(productCategory.id, productRow.categoryId))
    .limit(1);
  const extraCategoryRows = await db
    .select({
      id: productCategory.id,
      name: productCategory.name,
      slug: productCategory.slug,
      ancestorIds: productCategory.ancestorIds,
    })
    .from(productCategoryRel)
    .innerJoin(
      productCategory,
      eq(productCategory.id, productCategoryRel.categoryId),
    )
    .where(eq(productCategoryRel.productId, productId))
    .orderBy(asc(productCategory.sort), asc(productCategory.id));
  const defaultCategory: SpuDocCategory = defaultCategoryRow ?? {
    id: productRow.categoryId,
    name: '',
    slug: '',
    ancestorIds: [],
  };
  const extraCategories: SpuDocCategory[] = extraCategoryRows.map((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    ancestorIds: row.ancestorIds,
  }));

  const categoryIds = new Set<string>();
  for (const category of [defaultCategory, ...extraCategories]) {
    categoryIds.add(category.id);
    for (const ancestorId of category.ancestorIds) {
      categoryIds.add(ancestorId);
    }
  }
  const categoryNameById: Record<string, string> = {};
  const categorySlugById: Record<string, string> = {};
  if (categoryIds.size > 0) {
    const categoryRows = await db
      .select({
        id: productCategory.id,
        name: productCategory.name,
        slug: productCategory.slug,
      })
      .from(productCategory)
      .where(inArray(productCategory.id, [...categoryIds]));
    for (const row of categoryRows) {
      categoryNameById[row.id] = row.name;
      categorySlugById[row.id] = row.slug;
    }
  }
  for (const category of [defaultCategory, ...extraCategories]) {
    if (categoryNameById[category.id] === undefined) {
      categoryNameById[category.id] = category.name;
    }
    if (categorySlugById[category.id] === undefined) {
      categorySlugById[category.id] = category.slug;
    }
  }

  const [mainImageRow] = await db
    .select({ objectKey: productImage.objectKey })
    .from(productImage)
    .where(eq(productImage.productId, productId))
    .orderBy(asc(productImage.sort), asc(productImage.createdAt))
    .limit(1);
  const mainImageKey = mainImageRow?.objectKey ?? '';

  const spuAttributeRows = await db
    .select({
      attributeId: productAttribute.id,
      code: productAttribute.code,
      name: productAttribute.name,
      inputType: productAttribute.inputType,
      valueId: productAttributeValueRel.valueId,
      valueText: productAttributeValueRel.valueText,
      numericValue: productAttributeValueRel.numericValue,
    })
    .from(productAttributeValueRel)
    .innerJoin(
      productAttribute,
      eq(productAttribute.id, productAttributeValueRel.attributeId),
    )
    .where(eq(productAttributeValueRel.productId, productId))
    .orderBy(
      asc(productAttribute.code),
      asc(productAttributeValueRel.sort),
      asc(productAttributeValueRel.id),
    );
  const spuAttributeValues: SpuDocAttributeValue[] = spuAttributeRows.map(
    (row) => ({
      attributeId: row.attributeId,
      code: row.code,
      name: row.name,
      inputType: row.inputType,
      valueId: row.valueId,
      valueText: row.valueText,
      numericValue: row.numericValue === null ? null : Number(row.numericValue),
    }),
  );

  const skuSpecRows = await db
    .select({
      attributeId: productAttribute.id,
      code: productAttribute.code,
      name: productAttribute.name,
      inputType: productAttribute.inputType,
      valueId: productSkuSpecValue.attributeValueId,
      valueText: productSkuSpecValue.valueText,
      numericValue: productSkuSpecValue.numericValue,
      fallbackNumericValue: productAttributeValue.numericValue,
    })
    .from(productSkuSpecValue)
    .innerJoin(productSku, eq(productSku.id, productSkuSpecValue.skuId))
    .innerJoin(
      productAttribute,
      eq(productAttribute.id, productSkuSpecValue.attributeId),
    )
    .innerJoin(
      productAttributeValue,
      eq(productAttributeValue.id, productSkuSpecValue.attributeValueId),
    )
    .where(and(eq(productSku.productId, productId), eq(productSku.status, 1)))
    .orderBy(
      asc(productAttribute.code),
      asc(productSku.sort),
      asc(productSku.skuCode),
      asc(productSkuSpecValue.id),
    );
  const skuAttributeValues: SpuDocAttributeValue[] = skuSpecRows.map((row) => {
    const numericRaw = row.numericValue ?? row.fallbackNumericValue;
    return {
      attributeId: row.attributeId,
      code: row.code,
      name: row.name,
      inputType: row.inputType,
      valueId: row.valueId,
      valueText: row.valueText,
      numericValue: numericRaw === null ? null : Number(numericRaw),
    };
  });

  return {
    product: {
      id: productRow.id,
      spuCode: productRow.spuCode,
      slug: productRow.slug,
      name: productRow.name,
      subtitle: productRow.subtitle,
      description: productRow.description,
      brandId: productRow.brandId,
      categoryId: productRow.categoryId,
      salesCount: productRow.salesCount,
      status: productRow.status,
      createdAt: productRow.createdAt,
      updatedAt: productRow.updatedAt,
    },
    defaultBrand,
    extraBrands: extraBrandRows,
    defaultCategory,
    extraCategories,
    categoryNameById,
    categorySlugById,
    attributeValues: [...spuAttributeValues, ...skuAttributeValues],
    skus,
    mainImageKey,
  };
}

async function loadSearchDocument(
  db: AppDatabase,
  productId: string,
): Promise<null | Record<string, unknown>> {
  const input = await loadSpuDocInput(db, productId);
  return input === null ? null : buildSpuSearchDocument(input);
}

async function applyProductToIndex(
  client: Meilisearch,
  index: Index,
  productId: string,
  doc: null | Record<string, unknown>,
  op: string,
): Promise<void> {
  if (op === 'delete' || doc === null) {
    const task = await index.deleteDocument(productId);
    await waitTask(client, task.taskUid);
    return;
  }
  const task = await index.addDocuments([doc]);
  await waitTask(client, task.taskUid);
}

/**
 * 处理一批 outbox 事件：单实例串行（advisory lock 单飞），
 * 成功标记 done，失败按指数退避重试或进入 dead。
 */
export async function processOutboxBatch(
  deps: SearchWorkerDeps,
  indexName = deps.config.indexName,
): Promise<number> {
  const pgClient = await deps.pool.connect();
  let locked = false;
  let destroyOnRelease = false;
  try {
    const lockResult = await pgClient.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1, $2) AS locked',
      [SEARCH_LOCK_NAMESPACE, OUTBOX_LOCK_ID],
    );
    locked = lockResult.rows[0]?.locked === true;
    if (!locked) {
      return 0;
    }

    // 回收处理超时的 processing 行。必须改为 status=3（待重试）而不是 0（pending）：
    // search_outbox_pending_uq 只允许每个商品一条 status=0 行，若 API 在处理期间
    // 已插入新的 pending 行，直接改回 0 会触发 23505 唯一索引冲突。
    await pgClient.query(
      `UPDATE search_outbox
       SET status = 3, locked_at = NULL, next_retry_at = now()
       WHERE status = 1 AND locked_at < now() - ($1 * interval '1 minute')`,
      [deps.config.lockTimeoutMinutes],
    );

    const claimResult = await pgClient.query<OutboxClaimRow>(
      `WITH claimed AS (
         SELECT id
         FROM search_outbox
         WHERE status IN (0, 3) AND next_retry_at <= now()
         ORDER BY id
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       ),
       updated AS (
         UPDATE search_outbox
         SET status = 1, locked_at = now()
         WHERE id IN (SELECT id FROM claimed)
         RETURNING id, product_id, op, retry_count
       )
       SELECT id, product_id, op, retry_count
       FROM updated
       ORDER BY id`,
      [deps.config.outboxBatchSize],
    );

    const index = deps.client.index(indexName);
    let processed = 0;
    for (const row of claimResult.rows) {
      try {
        const doc = await loadSearchDocument(deps.db, row.product_id);
        await applyProductToIndex(
          deps.client,
          index,
          row.product_id,
          doc,
          row.op,
        );
        await pgClient.query(
          `UPDATE search_outbox
           SET status = 2, processed_at = now(), locked_at = NULL, last_error = ''
           WHERE id = $1`,
          [row.id],
        );
        processed += 1;
      } catch (error) {
        console.error(
          '[search-outbox] failed to process event',
          {
            id: row.id,
            productId: row.product_id,
          },
          error,
        );
        const message = error instanceof Error ? error.message : String(error);
        const nextRetry = row.retry_count + 1;
        const status = nextRetry >= deps.config.maxRetries ? 4 : 3;
        const backoffSeconds = Math.min(2 ** nextRetry, 300);
        try {
          await pgClient.query(
            `UPDATE search_outbox
             SET status = $2,
                 retry_count = $3,
                 locked_at = NULL,
                 last_error = $4,
                 next_retry_at = now() + ($5 * interval '1 second')
             WHERE id = $1`,
            [row.id, status, nextRetry, message, backoffSeconds],
          );
          processed += 1;
        } catch (updateError) {
          console.error(
            '[search-outbox] failed to record failure',
            {
              id: row.id,
            },
            updateError,
          );
        }
      }
    }
    return processed;
  } finally {
    if (locked) {
      try {
        await pgClient.query('SELECT pg_advisory_unlock($1, $2)', [
          SEARCH_LOCK_NAMESPACE,
          OUTBOX_LOCK_ID,
        ]);
      } catch (error) {
        console.error('[search-outbox] failed to release advisory lock', error);
        // 解锁失败时销毁连接，避免带会话级 advisory lock 的连接回到连接池。
        destroyOnRelease = true;
      }
    }
    pgClient.release(destroyOnRelease);
  }
}

/**
 * 追平版本签名：status/op 或 created_at（微秒精度）任一变化都视为新版本。
 * 同一 pending 行被 API 原地合并（ON CONFLICT DO UPDATE 更新 op/created_at）时，
 * 签名会变化，从而在下一轮追平中重新应用当前文档。
 */
export function outboxCatchupSignature(
  row: Pick<OutboxCatchupRow, 'op' | 'status' | 'version'>,
): string {
  return `${row.status}|${row.op}|${row.version}`;
}

/** 记录追平过程中每一行 outbox 已应用的版本。 */
export class OutboxCatchupTracker {
  get size(): number {
    return this.applied.size;
  }

  private readonly applied = new Map<number, string>();

  markApplied(row: OutboxCatchupRow): void {
    this.applied.set(row.id, outboxCatchupSignature(row));
  }

  needsApply(row: OutboxCatchupRow): boolean {
    return this.applied.get(row.id) !== outboxCatchupSignature(row);
  }
}

export interface ReplayOutboxCatchupParams {
  applyRow: (row: OutboxCatchupRow) => Promise<void>;
  fetchPage: (cursor: null | number) => Promise<OutboxCatchupRow[]>;
  maxPasses?: number;
  pageSize?: number;
}

/**
 * 有限轮追平 outbox 到临时索引（纯控制流，便于单测）：
 * - 只读取并应用当前文档，绝不修改 outbox 状态/processed_at；
 * - 每轮按键集分页扫描 pending/retry 行；与上一轮相比签名未变的行跳过；
 * - 某轮没有任何新应用或行版本变化即结束，最多 maxPasses 轮避免无限循环。
 * 即使追平期间仍有新事件写入/合并，swap 后这些行仍是 pending/retry，
 * 会由常规 outbox worker 幂等重放到新索引。
 */
export async function replayOutboxCatchup(
  params: ReplayOutboxCatchupParams,
): Promise<{ applied: number; passes: number }> {
  const tracker = new OutboxCatchupTracker();
  const maxPasses = params.maxPasses ?? MAX_CATCHUP_PASSES;
  const pageSize = params.pageSize ?? CATCHUP_BATCH_SIZE;
  let applied = 0;
  let passes = 0;

  for (let pass = 0; pass < maxPasses; pass += 1) {
    passes += 1;
    let appliedInPass = false;
    let cursor: null | number = null;
    for (;;) {
      const rows = await params.fetchPage(cursor);
      if (rows.length === 0) {
        break;
      }
      for (const row of rows) {
        if (!tracker.needsApply(row)) {
          continue;
        }
        tracker.markApplied(row);
        await params.applyRow(row);
        appliedInPass = true;
        applied += 1;
      }
      const lastRow = rows.at(-1);
      if (lastRow !== undefined) {
        cursor = lastRow.id;
      }
      if (rows.length < pageSize) {
        break;
      }
    }
    if (!appliedInPass) {
      break;
    }
  }
  return { applied, passes };
}

const OUTBOX_CATCHUP_VERSION = sql<string>`to_char(${searchOutbox.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')`;

/**
 * 读取 outbox 中待处理/待重试（status 0/3）的行并应用到目标（临时）索引。
 * 只读 search_outbox，不执行任何 UPDATE/INSERT；applyDocument 仅用于测试注入。
 */
export async function catchUpOutboxToIndex(
  db: AppDatabase,
  client: Meilisearch,
  targetHandle: Index,
  options: {
    applyDocument?: (row: OutboxCatchupRow) => Promise<void>;
  } = {},
): Promise<{ applied: number; passes: number }> {
  const applyDocument =
    options.applyDocument ??
    (async (row: OutboxCatchupRow) => {
      const doc = await loadSearchDocument(db, row.productId);
      await applyProductToIndex(
        client,
        targetHandle,
        row.productId,
        doc,
        row.op,
      );
    });
  return replayOutboxCatchup({
    applyRow: applyDocument,
    fetchPage: async (cursor) => {
      const statusCondition = inArray(searchOutbox.status, [0, 3]);
      const rows = await db
        .select({
          id: searchOutbox.id,
          op: searchOutbox.op,
          productId: searchOutbox.productId,
          status: searchOutbox.status,
          version: OUTBOX_CATCHUP_VERSION,
        })
        .from(searchOutbox)
        .where(
          cursor === null
            ? statusCondition
            : and(statusCondition, gt(searchOutbox.id, cursor)),
        )
        .orderBy(asc(searchOutbox.id))
        .limit(CATCHUP_BATCH_SIZE);
      return rows;
    },
  });
}

/**
 * 全量重建索引（调用方 processReindexJobs 持有 OUTBOX_LOCK_ID 与 REINDEX_LOCK_ID）：
 * 1. 确保基础索引存在且设置最新；
 * 2. 构建临时索引（同 settings，primaryKey=id）并全量写入在售且含可用 SKU 的商品；
 * 3. 有限轮追平 outbox 中 pending/retry 的当前文档到临时索引——只读 outbox 不改状态，
 *    期间 outbox worker 因 OUTBOX 锁被阻塞，不会并发消费；
 * 4. swap 交换两个索引，随后尽力删除旧索引。
 * 任意失败都会尽力清理临时索引并抛出异常；outbox 事件未被消费，swap 失败可安全重试。
 */
export async function runReindex(
  deps: SearchSyncDeps,
  jobId?: number,
): Promise<void> {
  const targetIndex = `${deps.config.indexName}_v${Date.now()}`;
  const { client, config, db } = deps;
  console.log('[search-reindex] start', { jobId, targetIndex });

  try {
    const { settings } = await ensureIndexSettings(db, client, config);

    const targetHandle = client.index(targetIndex);
    const createTask = await client.createIndex(targetIndex, {
      primaryKey: 'id',
    });
    await waitTask(client, createTask.taskUid);
    const settingsTask = await targetHandle.updateSettings(settings);
    await waitTask(client, settingsTask.taskUid);

    let lastId = '00000000-0000-0000-0000-000000000000';
    let indexed = 0;
    let hasMore = true;
    while (hasMore) {
      const rows = await db
        .select({ id: product.id })
        .from(product)
        .where(
          and(
            eq(product.status, 1),
            sql`EXISTS (SELECT 1 FROM product_sku s WHERE s.product_id = product.id AND s.status = 1)`,
            gt(product.id, lastId),
          ),
        )
        .orderBy(asc(product.id))
        .limit(REINDEX_PAGE_SIZE);
      if (rows.length === 0) {
        break;
      }
      const docs: Record<string, unknown>[] = [];
      for (const row of rows) {
        const doc = await loadSearchDocument(db, row.id);
        if (doc !== null) {
          docs.push(doc);
        }
      }
      if (docs.length > 0) {
        const task = await targetHandle.addDocuments(docs);
        await waitTask(client, task.taskUid);
        indexed += docs.length;
      }
      const lastRow = rows.at(-1);
      if (lastRow !== undefined) {
        lastId = lastRow.id;
      }
      hasMore = rows.length === REINDEX_PAGE_SIZE;
    }

    // 只应用当前文档到临时索引：不更新 outbox 的 status/processed_at。
    const catchUp = await catchUpOutboxToIndex(db, client, targetHandle);
    console.log('[search-reindex] catch-up', { ...catchUp, jobId });

    const swapTask = await client.swapIndexes([
      { indexes: [targetIndex, config.indexName] },
    ]);
    await waitTask(client, swapTask.taskUid);
    console.log('[search-reindex] swapped', { indexed, jobId, targetIndex });
  } catch (error) {
    try {
      const deleteTask = await client.deleteIndex(targetIndex);
      await waitTask(client, deleteTask.taskUid);
    } catch {
      // 清理临时索引失败不覆盖原始错误
    }
    throw error;
  }

  // swap 成功后旧索引（原基础索引）已被交换到 targetIndex 名称下，尽力删除
  try {
    const deleteTask = await client.deleteIndex(targetIndex);
    await waitTask(client, deleteTask.taskUid);
  } catch (error) {
    console.error(
      '[search-reindex] failed to delete old index',
      {
        targetIndex,
      },
      error,
    );
  }
}

async function tryAdvisoryLock(
  pgClient: PoolClient,
  lockId: number,
): Promise<boolean> {
  const result = await pgClient.query<{ locked: boolean }>(
    'SELECT pg_try_advisory_lock($1, $2) AS locked',
    [SEARCH_LOCK_NAMESPACE, lockId],
  );
  return result.rows[0]?.locked === true;
}

async function releaseAdvisoryLock(
  pgClient: PoolClient,
  lockId: number,
  label: string,
): Promise<boolean> {
  try {
    await pgClient.query('SELECT pg_advisory_unlock($1, $2)', [
      SEARCH_LOCK_NAMESPACE,
      lockId,
    ]);
    return true;
  } catch (error) {
    console.error(
      `[search-reindex] failed to release ${label} advisory lock`,
      error,
    );
    return false;
  }
}

/**
 * 领取并执行一个 pending 的 reindex 任务（多 worker 下同一时刻仅一个重建任务）。
 * 互斥顺序：先获取 OUTBOX_LOCK_ID 阻塞 outbox worker，再获取 REINDEX_LOCK_ID；
 * 释放时逆序。任一锁拿不到直接返回 0，等下次 tick 重试。
 */
export async function processReindexJobs(
  deps: SearchWorkerDeps,
): Promise<number> {
  const pgClient = await deps.pool.connect();
  let outboxLocked = false;
  let reindexLocked = false;
  let destroyOnRelease = false;
  try {
    outboxLocked = await tryAdvisoryLock(pgClient, OUTBOX_LOCK_ID);
    if (!outboxLocked) {
      return 0;
    }
    reindexLocked = await tryAdvisoryLock(pgClient, REINDEX_LOCK_ID);
    if (!reindexLocked) {
      return 0;
    }

    // 持有 REINDEX 锁说明没有进程正在执行重建；超时仍为 running 的任务视为
    // 孤儿任务（worker 崩溃/连接断开），标记失败，避免永久阻塞后续任务。
    const timeoutMinutes = deps.config.reindexTimeoutMinutes ?? 30;
    await pgClient.query(
      `UPDATE search_job
       SET status = 3, finished_at = now(), error = $2
       WHERE type = 'reindex'
         AND status = 1
         AND COALESCE(started_at, created_at) < now() - ($1 * interval '1 minute')`,
      [timeoutMinutes, `reindex job timed out after ${timeoutMinutes} minutes`],
    );

    const claimResult = await pgClient.query<ReindexJobRow>(
      `UPDATE search_job
       SET status = 1, started_at = now()
       WHERE id = (
         SELECT id
         FROM search_job
         WHERE type = 'reindex' AND status = 0
         ORDER BY id
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       RETURNING id`,
    );
    const job = claimResult.rows[0];
    if (!job) {
      return 0;
    }

    const jobId = Number(job.id);
    try {
      await runReindex(
        { client: deps.client, config: deps.config, db: deps.db },
        jobId,
      );
      await pgClient.query(
        `UPDATE search_job
         SET status = 2, finished_at = now(), error = ''
         WHERE id = $1`,
        [jobId],
      );
    } catch (error) {
      console.error('[search-reindex] job failed', { jobId }, error);
      const message = error instanceof Error ? error.message : String(error);
      try {
        await pgClient.query(
          `UPDATE search_job
           SET status = 3, finished_at = now(), error = $2
           WHERE id = $1`,
          [jobId, message.slice(0, REINDEX_JOB_ERROR_MAX_LENGTH)],
        );
      } catch (updateError) {
        console.error(
          '[search-reindex] failed to record job failure',
          { jobId },
          updateError,
        );
      }
    }
    return 1;
  } finally {
    // 逆序释放；解锁失败时销毁连接，避免带锁连接回到连接池造成死锁。
    if (reindexLocked) {
      const released = await releaseAdvisoryLock(
        pgClient,
        REINDEX_LOCK_ID,
        'reindex',
      );
      if (!released) {
        destroyOnRelease = true;
      }
    }
    if (outboxLocked) {
      const released = await releaseAdvisoryLock(
        pgClient,
        OUTBOX_LOCK_ID,
        'outbox',
      );
      if (!released) {
        destroyOnRelease = true;
      }
    }
    pgClient.release(destroyOnRelease);
  }
}
