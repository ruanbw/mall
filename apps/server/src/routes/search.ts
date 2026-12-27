import type { SearchResponse } from 'meilisearch';

import type { AppEnv } from '../types.js';

import process from 'node:process';

import { asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';

import { productAttribute } from '../db/schema.js';
import { attrFieldName } from '../lib/product/spec.js';
import { fail, ok } from '../lib/response.js';
import { createMeiliClient } from '../lib/search/client.js';
import { readSearchConfig } from '../lib/search/config.js';
import {
  buildMeiliSearchParams,
  parseSearchQuery,
} from '../lib/search/filters.js';

/** 公开商品搜索接口，挂载在 /api/search */
export const searchRoutes = new Hono<AppEnv>();

searchRoutes.get('/products', async (c) => {
  const config = readSearchConfig(process.env);

  const forwardedFor = c.req.header('x-forwarded-for');
  const forwardedIp = forwardedFor?.split(',')[0]?.trim();
  const ip = forwardedIp || c.req.header('x-real-ip')?.trim() || 'anonymous';
  const rateLimitKey = `mall:search:rl:${ip}`;
  try {
    const count = await c.var.redis.incr(rateLimitKey);
    if (count === 1) {
      await c.var.redis.expire(rateLimitKey, 60);
    }
    if (count > config.rateLimitPerMin) {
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

  const searchParams = new URL(c.req.url).searchParams;
  const parsed = parseSearchQuery(searchParams, attributes);
  if (!parsed.ok) {
    return fail(c, 400, parsed.message);
  }
  const query = parsed.value;
  const meiliParams = buildMeiliSearchParams(query, attributes);

  let result: SearchResponse;
  try {
    result = await createMeiliClient(config, 'search')
      .index(config.indexName)
      .search(query.q ?? '', {
        facets: meiliParams.facets,
        filter: meiliParams.filter.length > 0 ? meiliParams.filter : undefined,
        limit: meiliParams.limit,
        offset: meiliParams.offset,
        sort: meiliParams.sort,
      });
  } catch (error) {
    console.error('[search] query failed', error);
    return fail(c, 503, '搜索服务暂不可用');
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
      brands: distribution.brand_ids ?? {},
      categories: distribution.category_ids ?? {},
      attributes: attributeFacets,
    },
    processingTimeMs: result.processingTimeMs,
  });
});
