import type { Key } from 'meilisearch';

import { describe, expect, it, vi } from 'vitest';

import {
  findSearchOnlyKey,
  isExactSearchOnlyKey,
  SEARCH_KEY_DESCRIPTION,
} from './keys.js';

function makeKey(overrides: Partial<Key> = {}): Key {
  return {
    actions: ['search'],
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    description: SEARCH_KEY_DESCRIPTION,
    expiresAt: null as unknown as Date,
    indexes: ['spu_search'],
    key: 'secret-search-key',
    name: null,
    uid: 'uid-1',
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('isExactSearchOnlyKey', () => {
  it('accepts a key scoped strictly to search on the target index without expiry', () => {
    expect(isExactSearchOnlyKey(makeKey(), 'spu_search')).toBe(true);
  });

  it('rejects over-privileged actions, extra indexes, wildcards, expiry or mismatched description', () => {
    expect(
      isExactSearchOnlyKey(
        makeKey({ actions: ['search', 'documents.delete'] }),
        'spu_search',
      ),
    ).toBe(false);
    expect(
      isExactSearchOnlyKey(makeKey({ actions: ['*'] }), 'spu_search'),
    ).toBe(false);
    expect(
      isExactSearchOnlyKey(
        makeKey({ indexes: ['spu_search', 'other_index'] }),
        'spu_search',
      ),
    ).toBe(false);
    expect(
      isExactSearchOnlyKey(makeKey({ indexes: ['*'] }), 'spu_search'),
    ).toBe(false);
    expect(
      isExactSearchOnlyKey(
        makeKey({ expiresAt: new Date('2030-01-01T00:00:00.000Z') }),
        'spu_search',
      ),
    ).toBe(false);
    expect(
      isExactSearchOnlyKey(makeKey({ description: 'other key' }), 'spu_search'),
    ).toBe(false);
  });
});

describe('findSearchOnlyKey', () => {
  it('skips over-privileged keys and finds the exact search-only key across pages', async () => {
    const exact = makeKey({ key: 'exact-key', uid: 'uid-exact' });
    const getKeys = vi
      .fn()
      .mockResolvedValueOnce({
        limit: 100,
        offset: 0,
        results: [
          makeKey({
            actions: ['search', 'indexes.delete'],
            key: 'overpriv-key',
            uid: 'uid-overpriv',
          }),
        ],
        total: 2,
      })
      .mockResolvedValueOnce({
        limit: 100,
        offset: 1,
        results: [exact],
        total: 2,
      });

    const found = await findSearchOnlyKey({ getKeys }, 'spu_search');
    expect(found).toBe(exact);
    expect(getKeys).toHaveBeenNthCalledWith(1, { limit: 100, offset: 0 });
    expect(getKeys).toHaveBeenNthCalledWith(2, { limit: 100, offset: 1 });
  });

  it('returns null when no matching key exists', async () => {
    const getKeys = vi.fn().mockResolvedValueOnce({
      limit: 100,
      offset: 0,
      results: [],
      total: 0,
    });
    await expect(findSearchOnlyKey({ getKeys }, 'spu_search')).resolves.toBe(
      null,
    );
  });

  it('fails fast when pagination ends prematurely before total', async () => {
    const getKeys = vi.fn().mockResolvedValueOnce({
      limit: 100,
      offset: 0,
      results: [],
      total: 5,
    });
    await expect(findSearchOnlyKey({ getKeys }, 'spu_search')).rejects.toThrow(
      /提前结束/,
    );
  });
});
