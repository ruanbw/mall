import type { AppDatabase } from '../../db/client.js';
import type { ObjectMeta, ObjectStorage } from './types.js';

import {
  product,
  productBrand,
  productCategory,
  productImage,
  productSku,
} from '../../db/schema.js';
import { extractDetailImageKeys } from '../product/detail-html.js';
import { isPublicObjectKey } from './policy.js';

export interface StorageGcResult {
  objects: ObjectMeta[];
  orphans: ObjectMeta[];
  referencedCount: number;
}

export interface RunStorageGcParams {
  collectReferencedKeys: () => Promise<Set<string>>;
  dryRun: boolean;
  graceHours: number;
  nowMs?: number;
  storage: Pick<ObjectStorage, 'deleteObjects' | 'listObjects'>;
}

/**
 * 收集数据库中仍在引用的全部对象 key（商品图集、SKU 图、品牌 Logo、分类图标、
 * 商品详情 HTML 的 data-key）。在单个事务内读取，避免跨表读取时序偏移；
 * 逐表遍历写入 Set，避免大数组展开开销。
 */
export async function collectReferencedStorageKeys(
  db: AppDatabase,
): Promise<Set<string>> {
  return db.transaction(
    async (tx) => {
      const referenced = new Set<string>();
      const addKeyRows = (rows: ReadonlyArray<{ key: string }>) => {
        for (const row of rows) {
          if (row.key) {
            referenced.add(row.key);
          }
        }
      };

      addKeyRows(
        await tx.select({ key: productImage.objectKey }).from(productImage),
      );
      addKeyRows(
        await tx.select({ key: productSku.imageKey }).from(productSku),
      );
      addKeyRows(
        await tx.select({ key: productBrand.logoKey }).from(productBrand),
      );
      addKeyRows(
        await tx.select({ key: productCategory.iconKey }).from(productCategory),
      );

      const detailRows = await tx
        .select({ detailHtml: product.detailHtml })
        .from(product);
      for (const row of detailRows) {
        for (const key of extractDetailImageKeys(row.detailHtml)) {
          referenced.add(key);
        }
      }
      return referenced;
    },
    {
      accessMode: 'read only',
      isolationLevel: 'repeatable read',
    },
  );
}

/** 挑选出未被引用且超过宽限期的公开对象 */
export function findOrphanObjects(
  objects: readonly ObjectMeta[],
  referenced: ReadonlySet<string>,
  cutoffMs: number,
): ObjectMeta[] {
  return objects.filter(
    (object) =>
      isPublicObjectKey(object.key) &&
      !referenced.has(object.key) &&
      // 只清理超过宽限期的对象，避免误删刚上传、表单尚未提交的文件
      object.lastModified !== undefined &&
      object.lastModified.getTime() < cutoffMs,
  );
}

/**
 * 执行存储垃圾回收：
 * 1. 先计算截止时间并列出存储对象，再查询数据库引用集合：
 *    若某老对象在列举期间被业务保存引用，后查库仍能看到它，避免误删新引用对象；
 *    列举之后新上传的对象不在列表中，也不会被误删。
 * 2. 仅清理未引用且早于宽限期的 public/ 对象（dryRun 时只返回不删除）。
 */
export async function runStorageGc(
  params: RunStorageGcParams,
): Promise<StorageGcResult> {
  if (!Number.isFinite(params.graceHours) || params.graceHours <= 0) {
    throw new RangeError(
      `graceHours must be a finite number greater than 0 (got: ${params.graceHours})`,
    );
  }
  const nowMs = params.nowMs ?? Date.now();
  const cutoffMs = nowMs - params.graceHours * 60 * 60 * 1000;
  const objects = await params.storage.listObjects('public/');
  const referenced = await params.collectReferencedKeys();
  const orphans = findOrphanObjects(objects, referenced, cutoffMs);

  if (orphans.length > 0 && !params.dryRun) {
    await params.storage.deleteObjects(orphans.map((object) => object.key));
  }
  return {
    objects,
    orphans,
    referencedCount: referenced.size,
  };
}
