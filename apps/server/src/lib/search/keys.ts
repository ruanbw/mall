import type { Key, Meilisearch } from 'meilisearch';

export const SEARCH_KEY_DESCRIPTION = 'mall search read-only key';

function hasNoExpiry(key: Key): boolean {
  const expiresAt: unknown = key.expiresAt;
  return expiresAt === null || expiresAt === undefined;
}

/**
 * 校验 API key 严格满足最小权限：仅包含单一 `search` 权限、仅作用于目标索引、
 * 描述匹配且永不过期。避免复用带有写权限、通配权限或跨索引范围的 key。
 */
export function isExactSearchOnlyKey(key: Key, indexName: string): boolean {
  return (
    key.description === SEARCH_KEY_DESCRIPTION &&
    key.actions.length === 1 &&
    key.actions[0] === 'search' &&
    key.indexes.length === 1 &&
    key.indexes[0] === indexName &&
    hasNoExpiry(key)
  );
}

/** 分页查找目标索引的只读 search key；若分页被截断或元数据非法则立即失败 */
export async function findSearchOnlyKey(
  client: Pick<Meilisearch, 'getKeys'>,
  indexName: string,
): Promise<Key | null> {
  let offset = 0;
  for (;;) {
    const page = await client.getKeys({ limit: 100, offset });
    if (
      !Array.isArray(page.results) ||
      !Number.isSafeInteger(page.total) ||
      page.total < 0
    ) {
      throw new Error('Meilisearch API key 分页返回无效结果');
    }
    const found = page.results.find((key) =>
      isExactSearchOnlyKey(key, indexName),
    );
    if (found !== undefined) {
      return found;
    }
    offset += page.results.length;
    if (offset >= page.total) {
      return null;
    }
    if (page.results.length === 0) {
      throw new Error(
        `Meilisearch API key 列表在 offset=${offset} 提前结束（total=${page.total}）`,
      );
    }
  }
}
