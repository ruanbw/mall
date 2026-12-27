import type { SearchQueryInput } from './filters.js';

import { describe, expect, it } from 'vitest';

import { buildMeiliSearchParams, parseSearchQuery } from './filters.js';

const ATTRIBUTES = [
  { code: 'color', inputType: 'enum' },
  { code: 'size', inputType: 'multi_enum' },
  { code: 'capacity', inputType: 'number' },
  { code: 'material', inputType: 'text' },
  { code: 'is_new', inputType: 'bool' },
];

function paramsFrom(entries: Array<[string, string]>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of entries) {
    params.append(key, value);
  }
  return params;
}

function parseValue(
  entries: Array<[string, string]>,
  attributes = ATTRIBUTES,
): SearchQueryInput {
  const result = parseSearchQuery(paramsFrom(entries), attributes);
  if (!result.ok) {
    throw new Error(`expected parse success: ${result.message}`);
  }
  return result.value;
}

function parseError(
  entries: Array<[string, string]>,
  attributes = ATTRIBUTES,
): string {
  const result = parseSearchQuery(paramsFrom(entries), attributes);
  if (result.ok) {
    throw new Error('expected parse failure');
  }
  return result.message;
}

const BRAND_ID = '11111111-1111-4111-8111-111111111111';
const CATEGORY_ID = '22222222-2222-4222-8222-222222222222';

describe('parseSearchQuery', () => {
  it('applies defaults for empty query', () => {
    expect(parseValue([])).toEqual({
      extraFilters: {},
      page: 1,
      pageSize: 20,
      sort: 'relevance',
    });
  });

  it('parses all known parameters and dynamic attribute filters', () => {
    const value = parseValue([
      ['q', ' 手机 '],
      ['brandId', BRAND_ID],
      ['categoryId', CATEGORY_ID],
      ['priceMin', '99.5'],
      ['priceMax', '299'],
      ['inStock', '1'],
      ['sort', 'price_desc'],
      ['page', '3'],
      ['pageSize', '50'],
      ['attr_color', ' 红 , 蓝 ,红 '],
      ['attr_size', 'S,M'],
      ['attr_size', 'L'],
      ['attr_is_new', 'true,false'],
      ['attr_capacity_min', '64'],
      ['attr_capacity_max', '512.5'],
    ]);
    expect(value).toEqual({
      q: '手机',
      brandId: BRAND_ID,
      categoryId: CATEGORY_ID,
      priceMin: 99.5,
      priceMax: 299,
      inStock: true,
      sort: 'price_desc',
      page: 3,
      pageSize: 50,
      extraFilters: {
        color: ['红', '蓝'],
        size: ['S', 'M', 'L'],
        is_new: ['true', 'false'],
        capacity: ['min:64', 'max:512.5'],
      },
    });
  });

  it('parses inStock boolean variants', () => {
    expect(parseValue([['inStock', 'true']]).inStock).toBe(true);
    expect(parseValue([['inStock', '0']]).inStock).toBe(false);
    expect(parseValue([['inStock', 'false']]).inStock).toBe(false);
  });

  it('validates q length, ids, numbers, sort and pagination bounds', () => {
    expect(parseValue([['q', 'a'.repeat(100)]]).q).toHaveLength(100);
    expect(parseValue([['pageSize', '100']]).pageSize).toBe(100);

    const invalidCases: Array<Array<[string, string]>> = [
      [['q', 'a'.repeat(101)]],
      [['brandId', 'not-a-uuid']],
      [['categoryId', '123']],
      [['priceMin', '-1']],
      [['priceMin', 'abc']],
      [['priceMax', '-0.1']],
      [['inStock', 'maybe']],
      [['sort', 'hot']],
      [['page', '0']],
      [['page', '1.5']],
      [['page', 'abc']],
      [['pageSize', '0']],
      [['pageSize', '101']],
      [['pageSize', '2.5']],
    ];
    for (const entries of invalidCases) {
      expect(parseError(entries)).toBe('参数错误');
    }
  });

  it('rejects unknown keys and attribute keys not matching enabled attributes', () => {
    expect(parseError([['foo', 'bar']])).toBe('不支持的筛选条件: foo');
    expect(parseError([['attr_unknown', 'x']])).toBe(
      '不支持的筛选条件: attr_unknown',
    );
    expect(parseError([['attr_color_min', '1']])).toBe(
      '不支持的筛选条件: attr_color_min',
    );
    expect(parseError([['attr_capacity', '100']])).toBe(
      '不支持的筛选条件: attr_capacity',
    );
    expect(parseError([['attr_material', '纯棉']])).toBe(
      '不支持的筛选条件: attr_material',
    );
    expect(parseError([['attr_size_min', '1']])).toBe(
      '不支持的筛选条件: attr_size_min',
    );
  });

  it('validates dynamic attribute values', () => {
    expect(parseError([['attr_is_new', 'maybe']])).toBe('参数错误');
    expect(parseError([['attr_capacity_min', 'abc']])).toBe('参数错误');
    expect(parseError([['attr_capacity_max', '']])).toBe('参数错误');
    expect(parseError([['attr_color', 'x'.repeat(65)]])).toBe('参数错误');
    expect(parseError([['attr_color', ' , ']])).toBe('参数错误');
  });

  it('prefers exact attribute code match before range suffix parsing', () => {
    const value = parseValue(
      [['attr_capacity_min', 'low']],
      [
        { code: 'capacity', inputType: 'number' },
        { code: 'capacity_min', inputType: 'enum' },
      ],
    );
    expect(value.extraFilters).toEqual({ capacity_min: ['low'] });
  });
});

describe('buildMeiliSearchParams', () => {
  it('builds filters, sort, facets and pagination', () => {
    const query: SearchQueryInput = {
      q: '手机',
      brandId: BRAND_ID,
      categoryId: CATEGORY_ID,
      priceMin: 100,
      priceMax: 500,
      inStock: true,
      sort: 'price_asc',
      page: 2,
      pageSize: 10,
      extraFilters: {
        color: ['红', '蓝'],
        size: ['S'],
        is_new: ['true'],
        capacity: ['min:128', 'max:256'],
      },
    };
    expect(buildMeiliSearchParams(query, ATTRIBUTES)).toEqual({
      filter: [
        `brand_ids = "${BRAND_ID}"`,
        `category_ids = "${CATEGORY_ID}"`,
        'max_price >= 100',
        'min_price <= 500',
        'total_stock > 0',
        'attr_capacity_max >= 128',
        'attr_capacity_min <= 256',
        'attr_color IN ["红", "蓝"]',
        'attr_is_new IN ["true"]',
        'attr_size IN ["S"]',
      ],
      sort: ['min_price:asc'],
      facets: [
        'brand_ids',
        'category_ids',
        'attr_color',
        'attr_is_new',
        'attr_size',
      ],
      offset: 10,
      limit: 10,
    });
  });

  it('returns empty filters and omitted sort for the default query', () => {
    const params = buildMeiliSearchParams(
      { extraFilters: {}, page: 1, pageSize: 20, sort: 'relevance' },
      ATTRIBUTES,
    );
    expect(params.filter).toEqual([]);
    expect(params.sort).toBeUndefined();
    expect(params.facets).toEqual([
      'brand_ids',
      'category_ids',
      'attr_color',
      'attr_is_new',
      'attr_size',
    ]);
    expect(params.offset).toBe(0);
    expect(params.limit).toBe(20);
  });

  it('maps sort options', () => {
    const base: SearchQueryInput = {
      extraFilters: {},
      page: 1,
      pageSize: 20,
    };
    expect(
      buildMeiliSearchParams({ ...base, sort: 'price_desc' }, ATTRIBUTES).sort,
    ).toEqual(['min_price:desc']);
    expect(
      buildMeiliSearchParams({ ...base, sort: 'sales_desc' }, ATTRIBUTES).sort,
    ).toEqual(['sales_count:desc']);
    expect(
      buildMeiliSearchParams({ ...base, sort: 'newest' }, ATTRIBUTES).sort,
    ).toEqual(['created_at:desc']);
    expect(
      buildMeiliSearchParams({ ...base, sort: 'relevance' }, ATTRIBUTES).sort,
    ).toBeUndefined();
  });

  it('maps out-of-stock and single-bound numeric filters', () => {
    const base: SearchQueryInput = {
      extraFilters: {},
      page: 1,
      pageSize: 20,
    };
    expect(
      buildMeiliSearchParams({ ...base, inStock: false }, ATTRIBUTES).filter,
    ).toEqual(['total_stock = 0']);
    expect(
      buildMeiliSearchParams(
        { ...base, extraFilters: { capacity: ['min:100'] } },
        ATTRIBUTES,
      ).filter,
    ).toEqual(['attr_capacity_max >= 100']);
    expect(
      buildMeiliSearchParams(
        { ...base, extraFilters: { capacity: ['max:200'] } },
        ATTRIBUTES,
      ).filter,
    ).toEqual(['attr_capacity_min <= 200']);
  });

  it('escapes filter values safely', () => {
    const query: SearchQueryInput = {
      extraFilters: { color: ['a"b', String.raw`c\d`] },
      page: 1,
      pageSize: 20,
    };
    expect(buildMeiliSearchParams(query, ATTRIBUTES).filter).toEqual([
      String.raw`attr_color IN ["a\"b", "c\\d"]`,
    ]);
  });

  it('computes offset and limit from page and pageSize', () => {
    const params = buildMeiliSearchParams(
      { extraFilters: {}, page: 3, pageSize: 25 },
      ATTRIBUTES,
    );
    expect(params.offset).toBe(50);
    expect(params.limit).toBe(25);
  });
});
