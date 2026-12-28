import type { AppDatabase } from '../../db/client.js';

import { sql } from 'drizzle-orm';

export type DbExecutor =
  | AppDatabase
  | Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

/**
 * 入队单个商品的搜索同步事件（与业务写库同事务调用）。
 * 同一商品只保留一条 pending 事件（部分唯一索引），重复入队合并为最新 op；
 * worker 处理时始终重读 PG 当前状态，因此合并是安全的。
 */
export async function enqueueProductSearchEvent(
  db: DbExecutor,
  productId: string,
  op: 'delete' | 'upsert' = 'upsert',
): Promise<void> {
  await db.execute(sql`
    INSERT INTO search_outbox (product_id, op)
    VALUES (${productId}::uuid, ${op})
    ON CONFLICT (product_id) WHERE status = 0
    DO UPDATE SET
      op = EXCLUDED.op,
      created_at = now(),
      next_retry_at = now()
  `);
}

/**
 * 品牌变更（改名/改 Logo/删除失败前的兜底）后，fan-out 受影响商品：
 * 默认品牌或附加品牌指向该品牌的商品。
 */
export async function enqueueProductsByBrand(
  db: DbExecutor,
  brandId: string,
): Promise<void> {
  await db.execute(sql`
    INSERT INTO search_outbox (product_id, op)
    SELECT DISTINCT p.id, 'upsert'
    FROM product p
    WHERE p.brand_id = ${brandId}::uuid
       OR EXISTS (
         SELECT 1 FROM product_brand_rel r
         WHERE r.product_id = p.id AND r.brand_id = ${brandId}::uuid
       )
    ON CONFLICT (product_id) WHERE status = 0
    DO UPDATE SET
      op = EXCLUDED.op,
      created_at = now(),
      next_retry_at = now()
  `);
}

/**
 * 类目变更（改名/移动/停用/模板调整）后，fan-out 受影响商品：
 * 默认分类或附加分类是给定类目或其子孙类目的商品。
 * 依赖 product_category.ancestor_ids 含自身与所有祖先。
 */
export async function enqueueProductsByCategory(
  db: DbExecutor,
  categoryIds: string[],
): Promise<void> {
  if (categoryIds.length === 0) {
    return;
  }
  const idList = sql.join(
    categoryIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  await db.execute(sql`
    INSERT INTO search_outbox (product_id, op)
    SELECT DISTINCT p.id, 'upsert'
    FROM product p
    WHERE p.category_id IN (
        SELECT c.id FROM product_category c
        WHERE c.id IN (${idList}) OR c.ancestor_ids && ARRAY[${idList}]
      )
       OR EXISTS (
         SELECT 1
         FROM product_category_rel r
         JOIN product_category c ON c.id = r.category_id
         WHERE r.product_id = p.id
           AND (c.id IN (${idList}) OR c.ancestor_ids && ARRAY[${idList}])
       )
    ON CONFLICT (product_id) WHERE status = 0
    DO UPDATE SET
      op = EXCLUDED.op,
      created_at = now(),
      next_retry_at = now()
  `);
}

/**
 * 属性/属性值变更后，fan-out 使用该属性的商品：
 * SPU 普通属性值引用，或 SKU 规格值引用。
 */
export async function enqueueProductsByAttribute(
  db: DbExecutor,
  attributeId: string,
): Promise<void> {
  await db.execute(sql`
    INSERT INTO search_outbox (product_id, op)
    SELECT DISTINCT p.id, 'upsert'
    FROM product p
    WHERE EXISTS (
        SELECT 1 FROM product_attribute_value_rel v
        WHERE v.product_id = p.id AND v.attribute_id = ${attributeId}::uuid
      )
       OR EXISTS (
         SELECT 1
         FROM product_sku s
         JOIN product_sku_spec_value sv ON sv.sku_id = s.id
         WHERE s.product_id = p.id AND sv.attribute_id = ${attributeId}::uuid
       )
    ON CONFLICT (product_id) WHERE status = 0
    DO UPDATE SET
      op = EXCLUDED.op,
      created_at = now(),
      next_retry_at = now()
  `);
}

/** 全量商品入队（如筛选字段映射调整后的兜底重建，运维用） */
export async function enqueueAllProducts(db: DbExecutor): Promise<void> {
  await db.execute(sql`
    INSERT INTO search_outbox (product_id, op)
    SELECT id, 'upsert' FROM product
    ON CONFLICT (product_id) WHERE status = 0
    DO UPDATE SET
      op = EXCLUDED.op,
      created_at = now(),
      next_retry_at = now()
  `);
}
