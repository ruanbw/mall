// @vitest-environment node
import type { AppDatabase } from '../../db/client.js';
import type { ObjectMeta } from './types.js';

import { describe, expect, it, vi } from 'vitest';

import {
  product,
  productBrand,
  productCategory,
  productImage,
  productSku,
} from '../../db/schema.js';
import {
  collectReferencedStorageKeys,
  findOrphanObjects,
  runStorageGc,
} from './gc.js';

function objectMeta(key: string, lastModified?: Date): ObjectMeta {
  return {
    contentType: 'image/jpeg',
    key,
    lastModified,
    size: 128,
  };
}

describe('storage GC ordering and orphan selection', () => {
  const nowMs = Date.parse('2026-12-29T12:00:00.000Z');
  const oldTime = new Date(nowMs - 25 * 60 * 60 * 1000);
  const freshTime = new Date(nowMs - 2 * 60 * 60 * 1000);

  it('lists storage objects before collecting DB references to avoid deleting newly-saved objects', async () => {
    const order: string[] = [];
    const referenced = new Set<string>();
    const deleteObjects = vi.fn(async () => {
      order.push('delete');
    });
    const listObjects = vi.fn(async () => {
      order.push('list');
      // 模拟在对象列举期间，一个老对象刚被业务表单保存写入数据库
      referenced.add('public/products/saved-during-list.jpg');
      return [
        objectMeta('public/products/saved-during-list.jpg', oldTime),
        objectMeta('public/products/orphan.jpg', oldTime),
        objectMeta('public/products/fresh.jpg', freshTime),
        objectMeta('public/products/no-mtime.jpg'),
        objectMeta('private/internal.jpg', oldTime),
      ];
    });

    const result = await runStorageGc({
      collectReferencedKeys: async () => {
        order.push('collect-db');
        return new Set(referenced);
      },
      dryRun: false,
      graceHours: 24,
      nowMs,
      storage: { deleteObjects, listObjects },
    });

    expect(order).toEqual(['list', 'collect-db', 'delete']);
    expect(listObjects).toHaveBeenCalledWith('public/');
    expect(result.orphans.map((item) => item.key)).toEqual([
      'public/products/orphan.jpg',
    ]);
    expect(deleteObjects).toHaveBeenCalledWith(['public/products/orphan.jpg']);
    expect(result.referencedCount).toBe(1);
  });

  it('does not delete objects during dry-run', async () => {
    const deleteObjects = vi.fn(async () => {});
    const result = await runStorageGc({
      collectReferencedKeys: async () => new Set(),
      dryRun: true,
      graceHours: 24,
      nowMs,
      storage: {
        deleteObjects,
        listObjects: async () => [
          objectMeta('public/products/orphan.jpg', oldTime),
        ],
      },
    });

    expect(result.orphans.map((item) => item.key)).toEqual([
      'public/products/orphan.jpg',
    ]);
    expect(deleteObjects).not.toHaveBeenCalled();
  });

  it('ignores objects with invalid dates or non-public keys', () => {
    const cutoffMs = nowMs - 24 * 60 * 60 * 1000;
    const orphans = findOrphanObjects(
      [
        objectMeta('public/products/invalid-date.jpg', new Date('invalid')),
        objectMeta('public/products/at-cutoff.jpg', new Date(cutoffMs)),
        objectMeta('private/old.jpg', oldTime),
        objectMeta('public/products/old.jpg', oldTime),
      ],
      new Set(),
      cutoffMs,
    );
    expect(orphans.map((item) => item.key)).toEqual([
      'public/products/old.jpg',
    ]);
  });

  it('rejects non-positive or non-finite graceHours before touching storage', async () => {
    const listObjects = vi.fn(async () => []);
    const deleteObjects = vi.fn(async () => {});
    for (const graceHours of [
      0,
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      await expect(
        runStorageGc({
          collectReferencedKeys: async () => new Set(),
          dryRun: false,
          graceHours,
          nowMs,
          storage: { deleteObjects, listObjects },
        }),
      ).rejects.toBeInstanceOf(RangeError);
    }
    expect(listObjects).not.toHaveBeenCalled();
    expect(deleteObjects).not.toHaveBeenCalled();
  });

  it('reads all reference tables in a single read-only repeatable-read snapshot', async () => {
    let txOptions: unknown;
    const tx = {
      select: () => ({
        from: async (table: unknown) => {
          if (table === productImage) {
            return [{ key: 'public/products/a.jpg' }, { key: '' }];
          }
          if (table === productSku) {
            return [{ key: 'public/skus/b.jpg' }];
          }
          if (table === productBrand) {
            return [{ key: 'public/brands/c.jpg' }];
          }
          if (table === productCategory) {
            return [{ key: 'public/categories/d.jpg' }];
          }
          if (table === product) {
            return [
              {
                detailHtml:
                  '<p><img data-key="public/product-details/e.webp"></p>',
              },
            ];
          }
          throw new Error('unexpected table');
        },
      }),
    };
    const db = {
      transaction: async <T>(
        callback: (client: unknown) => Promise<T>,
        config?: unknown,
      ): Promise<T> => {
        txOptions = config;
        return callback(tx);
      },
    } as unknown as AppDatabase;

    const keys = await collectReferencedStorageKeys(db);

    expect(txOptions).toEqual({
      accessMode: 'read only',
      isolationLevel: 'repeatable read',
    });
    expect([...keys].toSorted()).toEqual([
      'public/brands/c.jpg',
      'public/categories/d.jpg',
      'public/product-details/e.webp',
      'public/products/a.jpg',
      'public/skus/b.jpg',
    ]);
  });
});
