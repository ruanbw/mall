// @vitest-environment node
import type { ObjectMeta } from './types.js';

import { describe, expect, it, vi } from 'vitest';

import { findOrphanObjects, runStorageGc } from './gc.js';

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
});
