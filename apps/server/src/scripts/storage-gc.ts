import process from 'node:process';

import { closeDb, db } from '../db/client.js';
import {
  productBrand,
  productCategory,
  productImage,
  productSku,
} from '../db/schema.js';
import { readStorageConfig } from '../lib/storage/config.js';
import { getStorage } from '../lib/storage/index.js';
import { isPublicObjectKey } from '../lib/storage/policy.js';

function readGcGraceHours(): number {
  const fromEnv = Number(process.env.STORAGE_GC_GRACE_HOURS);
  if (Number.isFinite(fromEnv) && fromEnv > 0) {
    return fromEnv;
  }
  return 24;
}

async function collectReferencedKeys(): Promise<Set<string>> {
  const [images, skuImages, brands, categories] = await Promise.all([
    db.select({ key: productImage.objectKey }).from(productImage),
    db.select({ key: productSku.imageKey }).from(productSku),
    db.select({ key: productBrand.logoKey }).from(productBrand),
    db.select({ key: productCategory.iconKey }).from(productCategory),
  ]);
  const referenced = new Set<string>();
  for (const row of [...images, ...skuImages, ...brands, ...categories]) {
    if (row.key) {
      referenced.add(row.key);
    }
  }
  return referenced;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const graceHoursArg = args.find((arg) => arg.startsWith('--grace-hours='));
  const graceHours = graceHoursArg
    ? Number(graceHoursArg.slice('--grace-hours='.length))
    : readGcGraceHours();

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
