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
export const MAX_ATTRIBUTE_VALUE_LENGTH = 255;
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

const DECIMAL_NUMBER_PATTERN =
  /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function parseDecimalNumber(raw: string): null | number {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || !DECIMAL_NUMBER_PATTERN.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

function parseNonNegativeNumber(raw: string): null | number {
  const value = parseDecimalNumber(raw);
  return value !== null && value >= 0 ? value : null;
}

function parseFiniteNumber(raw: string): null | number {
  return parseDecimalNumber(raw);
}

/**
 * 把数字序列化为 Meilisearch filter 可解析的十进制字面量。
 * JS 对 |value| >= 1e21 会输出 `1e+21`，其中的 `+` 会被 Meilisearch
 * 过滤器解析器拒绝（invalid_search_filter），这里统一展开为普通十进制。
 */
function formatFilterNumber(value: number): string {
  const text = String(value);
  if (!/[eE]/.test(text)) {
    return text;
  }
  const [mantissa = '', exponentText = '0'] = text.split(/[eE]/);
  const negative = mantissa.startsWith('-');
  const unsigned = negative ? mantissa.slice(1) : mantissa;
  const [intPart = '0', fracPart = ''] = unsigned.split('.');
  const digits = `${intPart}${fracPart}`;
  const pointIndex = intPart.length + Number(exponentText);
  let plain: string;
  if (pointIndex <= 0) {
    plain = `0.${'0'.repeat(-pointIndex)}${digits}`;
  } else if (pointIndex >= digits.length) {
    plain = `${digits}${'0'.repeat(pointIndex - digits.length)}`;
  } else {
    plain = `${digits.slice(0, pointIndex)}.${digits.slice(pointIndex)}`;
  }
  return negative ? `-${plain}` : plain;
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

  // 值类型属性 code 优先按完整匹配（如属性 code 本身以 _min/_max 结尾）；
  // number/text 属性没有 attr_<code> 筛选参数，继续尝试解析区间后缀，
  // 避免 code 以 _min/_max 结尾的不可筛选属性遮挡数值属性的区间筛选。
  const exactType = attributeTypes.get(rest);
  if (exactType !== undefined && VALUE_ATTRIBUTE_TYPES.has(exactType)) {
    return { code: rest, inputType: exactType, kind: 'values' };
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
 * 拆分属性筛选参数值为 token 列表：
 * - 默认以逗号分隔，并支持重复参数（由调用方合并）；
 * - 支持反斜杠转义：`\,` 表示值内的字面逗号，`\\` 表示字面反斜杠，
 *   因此包含逗号的值（如 `a\,b`）也能作为单个值筛选。
 */
export function splitAttributeFilterValues(raw: string): string[] {
  const tokens: string[] = [];
  let current = '';
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (char === '\\' && index + 1 < raw.length) {
      const next = raw[index + 1];
      if (next === ',' || next === '\\') {
        current += next;
        index += 1;
        continue;
      }
    }
    if (char === ',') {
      const token = current.trim();
      if (token.length > 0) {
        tokens.push(token);
      }
      current = '';
      continue;
    }
    current += char;
  }
  const last = current.trim();
  if (last.length > 0) {
    tokens.push(last);
  }
  return tokens;
}

/** 第 page 页（从 1 开始）的 offset（命中数偏移）。 */
export function computeOffset(page: number, pageSize: number): number {
  return (page - 1) * pageSize;
}

/**
 * 分页窗口 [offset, offset + limit) 是否超出 Meilisearch 的 maxTotalHits 上限。
 * 非安全整数（异常大的 page）也视为越界，避免精度丢失后绕过校验。
 */
export function exceedsMaxTotalHits(
  page: number,
  pageSize: number,
  maxTotalHits: number,
): boolean {
  const offset = computeOffset(page, pageSize);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    return true;
  }
  const end = offset + pageSize;
  return !Number.isSafeInteger(end) || end > maxTotalHits;
}

function readSingleParam(
  searchParams: URLSearchParams,
  key: string,
): null | string {
  const values = searchParams.getAll(key);
  return values.length === 1 ? (values[0] ?? '') : null;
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
      const raw = readSingleParam(searchParams, 'q');
      if (raw === null) {
        return { message: '参数错误', ok: false };
      }
      const value = raw.trim();
      if (value.length > MAX_QUERY_LENGTH) {
        return { message: '参数错误', ok: false };
      }
      if (value.length > 0) {
        q = value;
      }
      continue;
    }
    if (key === 'brandId') {
      const raw = readSingleParam(searchParams, 'brandId');
      const value = raw?.trim() ?? '';
      if (raw === null || !UUID_RE.test(value)) {
        return { message: '参数错误', ok: false };
      }
      brandId = value.toLowerCase();
      continue;
    }
    if (key === 'categoryId') {
      const raw = readSingleParam(searchParams, 'categoryId');
      const value = raw?.trim() ?? '';
      if (raw === null || !UUID_RE.test(value)) {
        return { message: '参数错误', ok: false };
      }
      categoryId = value.toLowerCase();
      continue;
    }
    if (key === 'priceMin') {
      const raw = readSingleParam(searchParams, 'priceMin');
      const value = raw === null ? null : parseNonNegativeNumber(raw);
      if (value === null) {
        return { message: '参数错误', ok: false };
      }
      priceMin = value;
      continue;
    }
    if (key === 'priceMax') {
      const raw = readSingleParam(searchParams, 'priceMax');
      const value = raw === null ? null : parseNonNegativeNumber(raw);
      if (value === null) {
        return { message: '参数错误', ok: false };
      }
      priceMax = value;
      continue;
    }
    if (key === 'inStock') {
      const raw = readSingleParam(searchParams, 'inStock');
      if (raw === null) {
        return { message: '参数错误', ok: false };
      }
      const value = raw.trim();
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
      const raw = readSingleParam(searchParams, 'sort');
      const value = raw?.trim() ?? '';
      if (raw === null || !isSearchSort(value)) {
        return { message: '参数错误', ok: false };
      }
      sort = value;
      continue;
    }
    if (key === 'page') {
      const raw = readSingleParam(searchParams, 'page');
      const value = raw === null ? null : parseIntInRange(raw, 1, undefined);
      if (value === null) {
        return { message: '参数错误', ok: false };
      }
      page = value;
      continue;
    }
    if (key === 'pageSize') {
      const raw = readSingleParam(searchParams, 'pageSize');
      const value =
        raw === null ? null : parseIntInRange(raw, 1, MAX_PAGE_SIZE);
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
        const raw = readSingleParam(searchParams, key);
        const value = raw === null ? null : parseFiniteNumber(raw);
        if (value === null) {
          return { message: '参数错误', ok: false };
        }
        const prefix =
          resolved.bound === 'min' ? RANGE_MIN_PREFIX : RANGE_MAX_PREFIX;
        // 避免属性编码与 Object.prototype 属性（如 constructor）重名时读到原型函数
        const existing = Object.hasOwn(extraFilters, resolved.code)
          ? (extraFilters[resolved.code] ?? [])
          : [];
        existing.push(`${prefix}${String(value)}`);
        extraFilters[resolved.code] = existing;
        continue;
      }

      const tokens: string[] = [];
      for (const raw of searchParams.getAll(key)) {
        for (const token of splitAttributeFilterValues(raw)) {
          tokens.push(token);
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
    filter.push(`brand_id = ${quoteFilterValue(query.brandId)}`);
  }
  if (query.categoryId !== undefined) {
    filter.push(`category_ids = ${quoteFilterValue(query.categoryId)}`);
  }
  if (query.priceMin !== undefined) {
    filter.push(`max_price >= ${formatFilterNumber(query.priceMin)}`);
  }
  if (query.priceMax !== undefined) {
    filter.push(`min_price <= ${formatFilterNumber(query.priceMax)}`);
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
        filter.push(`${rangeFields.max} >= ${formatFilterNumber(queryMin)}`);
      }
      if (queryMax !== undefined) {
        filter.push(`${rangeFields.min} <= ${formatFilterNumber(queryMax)}`);
      }
    }
  }

  const facetSet = new Set<string>(['brand_id', 'category_ids']);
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
    offset: computeOffset(query.page, query.pageSize),
  };
  const sort = query.sort === undefined ? undefined : SORT_TO_MEILI[query.sort];
  if (sort !== undefined) {
    params.sort = sort;
  }
  return params;
}
