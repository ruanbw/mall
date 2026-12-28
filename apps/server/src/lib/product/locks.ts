import type { AppDatabase } from '../../db/client.js';

import { sql } from 'drizzle-orm';

type DbExecutor =
  | AppDatabase
  | Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

/**
 * 类目树结构写操作（create/move/delete/template）的全局串行化锁。
 * 固定键值且与搜索同步（742001 命名空间）区分；xact 级锁随事务提交/回滚自动释放。
 */
export const CATEGORY_TREE_LOCK_NAMESPACE = 742_002;
export const CATEGORY_TREE_LOCK_ID = 1;

/**
 * 属性字典定义写操作（新建/修改输入类型）的全局串行化锁，
 * 防止并发创建出搜索字段互相覆盖的属性组合（如 number capacity 与 enum capacity_min）。
 */
export const ATTRIBUTE_FIELD_LOCK_NAMESPACE = 742_003;
export const ATTRIBUTE_FIELD_LOCK_ID = 1;

/** 类目树写锁（独占）：结构变更或模板变更事务调用 */
export async function lockCategoryTree(tx: DbExecutor): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(${CATEGORY_TREE_LOCK_NAMESPACE}, ${CATEGORY_TREE_LOCK_ID})`,
  );
}

/** 属性字段定义写锁（独占）：属性新增/修改输入类型或值来源时调用 */
export async function lockAttributeFieldNames(tx: DbExecutor): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(${ATTRIBUTE_FIELD_LOCK_NAMESPACE}, ${ATTRIBUTE_FIELD_LOCK_ID})`,
  );
}

/**
 * 商品写入读取类目模板与属性定义前获取共享锁，与属性定义写操作、类目模板写操作互斥。
 * 必须在事务内最先调用，避免在等待锁期间持有其它行锁造成死锁。
 * 加锁顺序固定为：属性字段锁 -> 类目树锁，与各写路径的加锁顺序兼容。
 */
export async function lockCatalogDefinitionsForShare(
  tx: DbExecutor,
): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock_shared(${ATTRIBUTE_FIELD_LOCK_NAMESPACE}, ${ATTRIBUTE_FIELD_LOCK_ID})`,
  );
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock_shared(${CATEGORY_TREE_LOCK_NAMESPACE}, ${CATEGORY_TREE_LOCK_ID})`,
  );
}
