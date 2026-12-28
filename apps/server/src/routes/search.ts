import type { Index, SearchResponse } from 'meilisearch';

import type { SearchConfig } from '../lib/search/config.js';
import type { AppEnv } from '../types.js';

import { createHash } from 'node:crypto';
import process from 'node:process';

import { asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';

import { productAttribute } from '../db/schema.js';
import { getClientIp } from '../lib/client-ip.js';
import { attrFieldName } from '../lib/product/spec.js';
import { consumeFixedWindow } from '../lib/rate-limit.js';
import { fail, ok } from '../lib/response.js';
import {
  createMeiliClient,
  isSearchSettingsLagError,
} from '../lib/search/client.js';
import { readSearchConfig } from '../lib/search/config.js';
import {
  buildMeiliSearchParams,
  exceedsMaxTotalHits,
  parseSearchQuery,
} from '../lib/search/filters.js';

/** 属性设置变更刚提交时，等待下一次 worker 同步的退避时间（毫秒） */
const SETTINGS_LAG_RETRY_DELAYS_MS = [200, 400, 600];
const SEARCH_UNAVAILABLE_MESSAGE = '搜索服务暂不可用';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** 公开商品搜索接口，挂载在 /api/search */
export const searchRoutes = new Hono<AppEnv>();

searchRoutes.get('/products', async (c) => {
  let config: SearchConfig;
  try {
    // 公开搜索只使用只读 search key；生产环境仍要求 MEILI_SEARCH_KEY，
    // 但进程无需持有 master key。
    config = readSearchConfig(process.env, { requireMaster: false });
  } catch (error) {
    console.error('[search] search config invalid', error);
    return fail(c, 503, SEARCH_UNAVAILABLE_MESSAGE);
  }

  try {
    const ip = getClientIp(c);
    // IP 以 sha256 存入 Redis，避免键中保留明文客户端地址
    const ipHash = createHash('sha256').update(ip).digest('hex');
    const rateLimitKey = `mall:search:rl:${ipHash}`;
    const rate = await consumeFixedWindow(
      c.var.redis,
      rateLimitKey,
      config.rateLimitPerMin,
      60,
    );
    if (!rate.allowed) {
      return fail(c, 429, '请求过于频繁，请稍后再试');
    }
  } catch (error) {
    // Redis 不可用时跳过限流，不阻塞公开搜索
    console.error('[search] rate limit unavailable', error);
  }

  const attributes = await c.var.db
    .select({
      code: productAttribute.code,
      inputType: productAttribute.inputType,
    })
    .from(productAttribute)
    .where(eq(productAttribute.status, 1))
    .orderBy(asc(productAttribute.code));

  const urlSearchParams = new URL(c.req.url).searchParams;
  const parsed = parseSearchQuery(urlSearchParams, attributes);
  if (!parsed.ok) {
    return fail(c, 400, parsed.message);
  }
  const query = parsed.value;
  if (exceedsMaxTotalHits(query.page, query.pageSize, config.maxTotalHits)) {
    return fail(
      c,
      400,
      `分页超出最大结果数限制（最多 ${config.maxTotalHits} 条），请缩小筛选范围或调整分页`,
    );
  }
  const meiliParams = buildMeiliSearchParams(query, attributes);

  let index: Index;
  try {
    index = createMeiliClient(config, 'search').index(config.indexName);
  } catch (error) {
    console.error('[search] failed to create meili client', error);
    return fail(c, 503, SEARCH_UNAVAILABLE_MESSAGE);
  }

  const searchParams = {
    facets: meiliParams.facets,
    filter: meiliParams.filter.length > 0 ? meiliParams.filter : undefined,
    limit: meiliParams.limit,
    offset: meiliParams.offset,
    sort: meiliParams.sort,
  };
  let result: SearchResponse | undefined;
  let lastError: unknown;
  for (
    let attempt = 0;
    attempt <= SETTINGS_LAG_RETRY_DELAYS_MS.length;
    attempt += 1
  ) {
    try {
      result = await index.search(query.q ?? '', searchParams);
      break;
    } catch (error) {
      lastError = error;
      const delayMs = SETTINGS_LAG_RETRY_DELAYS_MS[attempt];
      if (delayMs === undefined || !isSearchSettingsLagError(error)) {
        break;
      }
      await sleep(delayMs);
    }
  }
  if (result === undefined) {
    console.error('[search] query failed', lastError);
    return fail(c, 503, SEARCH_UNAVAILABLE_MESSAGE);
  }

  const distribution = result.facetDistribution ?? {};
  const attributeFacets: Record<string, Record<string, number>> = {};
  for (const attribute of attributes) {
    if (
      attribute.inputType === 'enum' ||
      attribute.inputType === 'multi_enum' ||
      attribute.inputType === 'bool'
    ) {
      const field = attrFieldName(attribute.code);
      attributeFacets[attribute.code] = distribution[field] ?? {};
    }
  }

  return ok(c, {
    items: result.hits,
    total: result.estimatedTotalHits ?? result.hits.length,
    page: query.page,
    pageSize: query.pageSize,
    facets: {
      brands: distribution.brand_id ?? {},
      categories: distribution.category_ids ?? {},
      attributes: attributeFacets,
    },
    processingTimeMs: result.processingTimeMs,
  });
});
