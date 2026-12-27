import { attrFieldName, attrRangeFieldNames } from '../product/spec.js';

export const SORT_VALUES = [
  'relevance',
  'price_asc',
  'price_desc',
  'sales_desc',
  'newest',
] as const;

export type SearchSort = (typeof SORT_VALUES)[number];

export const DEFAULT_PAGE = 1;
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
export const MAX_QUERY_LENGTH = 100;
export const MAX_ATTRIBUTE_VALUE_LENGTH = 64;
export const ATTR_FILTER_PREFIX = 'attr_';
export const RANGE_MIN_PREFIX = 'min:';
export const RANGE_MAX_PREFIX = 'max:';
export const RANGE_MIN_SUFFIX = '_min';
export const RANGE_MAX_SUFFIX = '_max';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATIC_QUERY_KEYS = new Set([
  'brandId',
  'categoryId',
  'inStock',
  'page',
  'pageSize',
  'priceMax',
  'priceMin',
  'q',
  'sort',
]);

const VALUE_ATTRIBUTE_TYPES = new Set(['bool', 'enum', 'multi_enum']);

const SORT_TO_MEILI: Record<SearchSort, string[] | undefined> = {
  price_asc: ['min_price:asc'],
  price_desc: ['min_price:desc'],
  sales_desc: ['sales_count:desc'],
  newest: ['created_at:desc'],
  relevance: undefined,
};

export interface SearchQueryInput {
  brandId?: string;
  categoryId?: string;
  /** 属性筛选：枚举/布尔为值列表，数值为 `min:<n>` / `max:<n>` 伪值 */
  extraFilters: Record<string, string[]>;
  inStock?: boolean;
  page: number;
  pageSize: number;
  priceMax?: number;
  priceMin?: number;
  q?: string;
  sort?: SearchSort;
}

export interface MeiliFilterParams {
  facets: string[];
  filter: string[];
  limit: number;
  offset: number;
  sort?: string[];
}

export type ParseSearchQueryResult =
  | { message: string; ok: false }
  | { ok: true; value: SearchQueryInput };

interface AttributeFilterOption {
  code: string;
  inputType: string;
}

type ResolvedAttributeFilter =
  | { bound: 'max' | 'min'; code: string; kind: 'range' }
  | { code: string; inputType: string; kind: 'values' };

function compareText(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

function isSearchSort(value: string): value is SearchSort {
  return (SORT_VALUES as readonly string[]).includes(value);
}

function parseNonNegativeNumber(raw: string): null | number {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function parseFiniteNumber(raw: string): null | number {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

function parseIntInRange(
  raw: string,
  min: number,
  max: number | undefined,
): null | number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < min) {
    return null;
  }
  if (max !== undefined && value > max) {
    return null;
  }
  return value;
}

function resolveAttributeFilter(
  key: string,
  attributeTypes: Map<string, string>,
): null | ResolvedAttributeFilter {
  if (!key.startsWith(ATTR_FILTER_PREFIX)) {
    return null;
  }
  const rest = key.slice(ATTR_FILTER_PREFIX.length);
  if (rest.length === 0) {
    return null;
  }

  // 先按完整 code 精确匹配（如属性 code 本身以 _min/_max 结尾），再解析区间后缀
  const exactType = attributeTypes.get(rest);
  if (exactType !== undefined) {
    if (VALUE_ATTRIBUTE_TYPES.has(exactType)) {
      return { code: rest, inputType: exactType, kind: 'values' };
    }
    return null;
  }

  if (rest.endsWith(RANGE_MIN_SUFFIX)) {
    const code = rest.slice(0, -RANGE_MIN_SUFFIX.length);
    if (attributeTypes.get(code) === 'number') {
      return { bound: 'min', code, kind: 'range' };
    }
  }
  if (rest.endsWith(RANGE_MAX_SUFFIX)) {
    const code = rest.slice(0, -RANGE_MAX_SUFFIX.length);
    if (attributeTypes.get(code) === 'number') {
      return { bound: 'max', code, kind: 'range' };
    }
  }
  return null;
}

/**
 * 解析公开搜索接口 query 参数（严格白名单）。
 */
export function parseSearchQuery(
  searchParams: URLSearchParams,
  attributes: AttributeFilterOption[],
): ParseSearchQueryResult {
  const attributeTypes = new Map(
    attributes.map((attribute) => [attribute.code, attribute.inputType]),
  );

  let q: string | undefined;
  let brandId: string | undefined;
  let categoryId: string | undefined;
  let priceMin: number | undefined;
  let priceMax: number | undefined;
  let inStock: boolean | undefined;
  let sort: SearchSort = 'relevance';
  let page = DEFAULT_PAGE;
  let pageSize = DEFAULT_PAGE_SIZE;
  const extraFilters: Record<string, string[]> = {};

  const keys = [...new Set(searchParams.keys())];
  for (const key of keys) {
    if (key === 'q') {
      const value = searchParams.get('q')?.trim() ?? '';
      if (value.length > MAX_QUERY_LENGTH) {
        return { message: '参数错误', ok: false };
      }
      if (value.length > 0) {
        q = value;
      }
      continue;
    }
    if (key === 'brandId') {
      const value = searchParams.get('brandId')?.trim() ?? '';
      if (!UUID_RE.test(value)) {
        return { message: '参数错误', ok: false };
      }
      brandId = value;
      continue;
    }
    if (key === 'categoryId') {
      const value = searchParams.get('categoryId')?.trim() ?? '';
      if (!UUID_RE.test(value)) {
        return { message: '参数错误', ok: false };
      }
      categoryId = value;
      continue;
    }
    if (key === 'priceMin') {
      const value = parseNonNegativeNumber(searchParams.get('priceMin') ?? '');
      if (value === null) {
        return { message: '参数错误', ok: false };
      }
      priceMin = value;
      continue;
    }
    if (key === 'priceMax') {
      const value = parseNonNegativeNumber(searchParams.get('priceMax') ?? '');
      if (value === null) {
        return { message: '参数错误', ok: false };
      }
      priceMax = value;
      continue;
    }
    if (key === 'inStock') {
      const value = searchParams.get('inStock')?.trim() ?? '';
      if (value === 'true' || value === '1') {
        inStock = true;
      } else if (value === 'false' || value === '0') {
        inStock = false;
      } else {
        return { message: '参数错误', ok: false };
      }
      continue;
    }
    if (key === 'sort') {
      const value = searchParams.get('sort')?.trim() ?? '';
      if (!isSearchSort(value)) {
        return { message: '参数错误', ok: false };
      }
      sort = value;
      continue;
    }
    if (key === 'page') {
      const value = parseIntInRange(
        searchParams.get('page') ?? '',
        1,
        undefined,
      );
      if (value === null) {
        return { message: '参数错误', ok: false };
      }
      page = value;
      continue;
    }
    if (key === 'pageSize') {
      const value = parseIntInRange(
        searchParams.get('pageSize') ?? '',
        1,
        MAX_PAGE_SIZE,
      );
      if (value === null) {
        return { message: '参数错误', ok: false };
      }
      pageSize = value;
      continue;
    }

    if (!STATIC_QUERY_KEYS.has(key)) {
      const resolved = resolveAttributeFilter(key, attributeTypes);
      if (resolved === null) {
        return { message: `不支持的筛选条件: ${key}`, ok: false };
      }
      if (resolved.kind === 'range') {
        const value = parseFiniteNumber(searchParams.get(key) ?? '');
        if (value === null) {
          return { message: '参数错误', ok: false };
        }
        const prefix =
          resolved.bound === 'min' ? RANGE_MIN_PREFIX : RANGE_MAX_PREFIX;
        const existing = extraFilters[resolved.code] ?? [];
        existing.push(`${prefix}${String(value)}`);
        extraFilters[resolved.code] = existing;
        continue;
      }

      const tokens: string[] = [];
      for (const raw of searchParams.getAll(key)) {
        for (const part of raw.split(',')) {
          const token = part.trim();
          if (token.length > 0) {
            tokens.push(token);
          }
        }
      }
      if (tokens.length === 0) {
        return { message: '参数错误', ok: false };
      }
      for (const token of tokens) {
        if (token.length > MAX_ATTRIBUTE_VALUE_LENGTH) {
          return { message: '参数错误', ok: false };
        }
        if (
          resolved.inputType === 'bool' &&
          token !== 'true' &&
          token !== 'false'
        ) {
          return { message: '参数错误', ok: false };
        }
      }
      extraFilters[resolved.code] = [...new Set(tokens)];
    }
  }

  const value: SearchQueryInput = {
    extraFilters,
    page,
    pageSize,
    sort,
  };
  if (q !== undefined) {
    value.q = q;
  }
  if (brandId !== undefined) {
    value.brandId = brandId;
  }
  if (categoryId !== undefined) {
    value.categoryId = categoryId;
  }
  if (priceMin !== undefined) {
    value.priceMin = priceMin;
  }
  if (priceMax !== undefined) {
    value.priceMax = priceMax;
  }
  if (inStock !== undefined) {
    value.inStock = inStock;
  }
  return { ok: true, value };
}

export function quoteFilterValue(value: string): string {
  return JSON.stringify(value);
}

/**
 * 把解析后的查询参数转换为 Meilisearch 搜索选项。
 */
export function buildMeiliSearchParams(
  query: SearchQueryInput,
  attributes: AttributeFilterOption[],
): MeiliFilterParams {
  const attributeTypes = new Map(
    attributes.map((attribute) => [attribute.code, attribute.inputType]),
  );
  const filter: string[] = [];

  if (query.brandId !== undefined) {
    filter.push(`brand_ids = ${quoteFilterValue(query.brandId)}`);
  }
  if (query.categoryId !== undefined) {
    filter.push(`category_ids = ${quoteFilterValue(query.categoryId)}`);
  }
  if (query.priceMin !== undefined) {
    filter.push(`max_price >= ${String(query.priceMin)}`);
  }
  if (query.priceMax !== undefined) {
    filter.push(`min_price <= ${String(query.priceMax)}`);
  }
  if (query.inStock !== undefined) {
    filter.push(query.inStock ? 'total_stock > 0' : 'total_stock = 0');
  }

  const extraCodes = Object.keys(query.extraFilters).toSorted(compareText);
  for (const code of extraCodes) {
    const inputType = attributeTypes.get(code);
    const values = query.extraFilters[code];
    if (
      inputType === undefined ||
      values === undefined ||
      values.length === 0
    ) {
      continue;
    }
    if (VALUE_ATTRIBUTE_TYPES.has(inputType)) {
      const escaped = values.map((value) => quoteFilterValue(value)).join(', ');
      filter.push(`${attrFieldName(code)} IN [${escaped}]`);
      continue;
    }
    if (inputType === 'number') {
      let queryMin: number | undefined;
      let queryMax: number | undefined;
      for (const value of values) {
        if (value.startsWith(RANGE_MIN_PREFIX)) {
          const parsed = parseFiniteNumber(
            value.slice(RANGE_MIN_PREFIX.length),
          );
          if (parsed !== null) {
            queryMin = parsed;
          }
        } else if (value.startsWith(RANGE_MAX_PREFIX)) {
          const parsed = parseFiniteNumber(
            value.slice(RANGE_MAX_PREFIX.length),
          );
          if (parsed !== null) {
            queryMax = parsed;
          }
        }
      }
      const rangeFields = attrRangeFieldNames(code);
      if (queryMin !== undefined) {
        filter.push(`${rangeFields.max} >= ${String(queryMin)}`);
      }
      if (queryMax !== undefined) {
        filter.push(`${rangeFields.min} <= ${String(queryMax)}`);
      }
    }
  }

  const facetSet = new Set<string>(['brand_ids', 'category_ids']);
  const sortedAttributes = attributes.toSorted((left, right) =>
    compareText(left.code, right.code),
  );
  for (const attribute of sortedAttributes) {
    if (VALUE_ATTRIBUTE_TYPES.has(attribute.inputType)) {
      facetSet.add(attrFieldName(attribute.code));
    }
  }

  const params: MeiliFilterParams = {
    facets: [...facetSet],
    filter,
    limit: query.pageSize,
    offset: (query.page - 1) * query.pageSize,
  };
  const sort = query.sort === undefined ? undefined : SORT_TO_MEILI[query.sort];
  if (sort !== undefined) {
    params.sort = sort;
  }
  return params;
}
