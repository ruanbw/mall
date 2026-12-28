import process from 'node:process';

import { closeDb, db } from '../db/client.js';
import {
  product,
  productBrand,
  productCategory,
  productImage,
  productSku,
} from '../db/schema.js';
import { extractDetailImageKeys } from '../lib/product/detail-html.js';
import { readStorageConfig } from '../lib/storage/config.js';
import {
  parseGcGraceHoursArgs,
  readGcGraceHours,
} from '../lib/storage/gc-config.js';
import { getStorage } from '../lib/storage/index.js';
import { isPublicObjectKey } from '../lib/storage/policy.js';

async function collectReferencedKeys(): Promise<Set<string>> {
  const [images, skuImages, brands, categories, detailRows] = await Promise.all(
    [
      db.select({ key: productImage.objectKey }).from(productImage),
      db.select({ key: productSku.imageKey }).from(productSku),
      db.select({ key: productBrand.logoKey }).from(productBrand),
      db.select({ key: productCategory.iconKey }).from(productCategory),
      db.select({ detailHtml: product.detailHtml }).from(product),
    ],
  );
  const referenced = new Set<string>();
  for (const row of [...images, ...skuImages, ...brands, ...categories]) {
    if (row.key) {
      referenced.add(row.key);
    }
  }
  for (const row of detailRows) {
    for (const key of extractDetailImageKeys(row.detailHtml)) {
      referenced.add(key);
    }
  }
  return referenced;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const parsedGraceHours = parseGcGraceHoursArgs(args);
  if (parsedGraceHours.error !== undefined) {
    console.error(`[storage:gc] ${parsedGraceHours.error}`);
    process.exitCode = 1;
    return;
  }
  const graceHours = parsedGraceHours.graceHours ?? readGcGraceHours();

  const config = readStorageConfig();
  const storage = getStorage();
  const referenced = await collectReferencedKeys();
  const objects = await storage.listObjects('public/');
  const cutoff = Date.now() - graceHours * 60 * 60 * 1000;
  const orphans = objects.filter(
    (object) =>
      isPublicObjectKey(object.key) &&
      !referenced.has(object.key) &&
      // 只清理超过宽限期的对象，避免误删刚上传、表单尚未提交的文件
      object.lastModified !== undefined &&
      object.lastModified.getTime() < cutoff,
  );

  if (orphans.length > 0 && !dryRun) {
    await storage.deleteObjects(orphans.map((object) => object.key));
  }
  console.log(
    `[storage:gc] driver=${config.driver} objects=${objects.length} referenced=${referenced.size} orphans=${orphans.length}${dryRun ? ' (dry-run, not deleted)' : ''}`,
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
