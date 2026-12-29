export const ATTRIBUTE_CODE_RE = /^[a-z][a-z0-9_]{0,39}$/;

export const ATTRIBUTE_INPUT_TYPES = [
  'enum',
  'multi_enum',
  'number',
  'text',
  'bool',
] as const;

export type AttributeInputType = (typeof ATTRIBUTE_INPUT_TYPES)[number];

export const ATTRIBUTE_VALUE_SOURCES = ['preset', 'free'] as const;

export type AttributeValueSource = (typeof ATTRIBUTE_VALUE_SOURCES)[number];

export const VALUE_ATTRIBUTE_INPUT_TYPES = [
  'bool',
  'enum',
  'multi_enum',
] as const;

export const INT32_MAX = 2_147_483_647;
export const INT32_MIN = -2_147_483_648;

/** numeric(18,4) 整数部分最多 14 位，取安全上限 10^14 - 1 */
export const MAX_NUMERIC_VALUE = 99_999_999_999_999;

const NUMERIC_INPUT_PATTERN = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 将 UUID 形态字符串归一化为小写，保持与 PostgreSQL uuid 文本输出一致 */
export function normalizeUuid(value: string): string {
  return UUID_PATTERN.test(value) ? value.toLowerCase() : value;
}

export function isAttributeInputType(
  value: unknown,
): value is AttributeInputType {
  return (
    typeof value === 'string' &&
    (ATTRIBUTE_INPUT_TYPES as readonly string[]).includes(value)
  );
}

export function isAttributeValueSource(
  value: unknown,
): value is AttributeValueSource {
  return (
    typeof value === 'string' &&
    (ATTRIBUTE_VALUE_SOURCES as readonly string[]).includes(value)
  );
}

export interface SpecInput {
  attributeCode: string;
  attributeValueId: string;
}

/**
 * 规范化 SKU 规格组合串：按 attributeCode 升序拼接 `code=valueId`，用 `|` 分隔。
 * 使用 UUID 值而非展示文字，属性值改名不会导致 spec_key 漂移；
 * attribute.code 创建后不可变，保证同一 SKU 组合稳定可比较。
 */
export function buildSpecKey(specs: SpecInput[]): string {
  return specs
    .toSorted((left, right) => {
      if (left.attributeCode < right.attributeCode) {
        return -1;
      }
      if (left.attributeCode > right.attributeCode) {
        return 1;
      }
      return 0;
    })
    .map((spec) => `${spec.attributeCode}=${spec.attributeValueId}`)
    .join('|');
}

/** 从 specs JSONB 快照（{code: valueId}）生成 spec_key */
export function buildSpecKeyFromSnapshot(
  specs: Record<string, string>,
): string {
  return buildSpecKey(
    Object.entries(specs).map(([attributeCode, attributeValueId]) => ({
      attributeCode,
      attributeValueId,
    })),
  );
}

/** 搜索索引中枚举/多选/布尔属性字段名 */
export function attrFieldName(code: string): string {
  return `attr_${code}`;
}

/** 搜索索引中数值属性的区间字段名（存在满足区间的取值时生效） */
export function attrRangeFieldNames(code: string): {
  max: string;
  min: string;
} {
  return { min: `attr_${code}_min`, max: `attr_${code}_max` };
}

export function isValueAttributeInputType(inputType: string): boolean {
  return (VALUE_ATTRIBUTE_INPUT_TYPES as readonly string[]).includes(inputType);
}

/** 属性在搜索文档中占用的字段名（text 属性不生成动态字段） */
export function attrSearchFieldNames(
  code: string,
  inputType: string,
): string[] {
  if (isValueAttributeInputType(inputType)) {
    return [attrFieldName(code)];
  }
  if (inputType === 'number') {
    const rangeFields = attrRangeFieldNames(code);
    return [rangeFields.min, rangeFields.max];
  }
  return [];
}

export interface AttributeFieldCandidate {
  code: string;
  inputType: string;
}

/**
 * 搜索文档保留的基础字段，动态属性字段不得覆盖。
 * attr_text 汇总所有属性值文本，若属性编码为 text 且为值类型，
 * 其动态字段 attr_text 会在文档构建时覆盖基础字段。
 */
export const RESERVED_ATTRIBUTE_SEARCH_FIELDS: ReadonlySet<string> = new Set([
  'attr_text',
]);

export type AttributeFieldConflict =
  | { field: string; otherCode: string }
  | { field: string; reserved: true };

/**
 * 检查属性在搜索文档中的字段名是否与已有属性或保留字段冲突。
 * 例如数值属性 capacity 使用 attr_capacity_min/attr_capacity_max，
 * 而枚举属性 capacity_min 使用 attr_capacity_min，两者会互相覆盖。
 */
export function findAttributeSearchFieldConflict(
  candidate: AttributeFieldCandidate,
  existing: readonly AttributeFieldCandidate[],
): AttributeFieldConflict | null {
  const candidateFields = attrSearchFieldNames(
    candidate.code,
    candidate.inputType,
  );
  if (candidateFields.length === 0) {
    return null;
  }
  for (const field of candidateFields) {
    if (RESERVED_ATTRIBUTE_SEARCH_FIELDS.has(field)) {
      return { field, reserved: true };
    }
  }
  for (const other of existing) {
    if (other.code === candidate.code) {
      continue;
    }
    const otherFields = new Set(
      attrSearchFieldNames(other.code, other.inputType),
    );
    for (const field of candidateFields) {
      if (otherFields.has(field)) {
        return { field, otherCode: other.code };
      }
    }
  }
  return null;
}

/** 页面/索引中数值属性统一保留 4 位小数（与 numeric(18,4) 对齐） */
export function normalizeNumericValue(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** 解析十进制 number/string 输入为有限数；空串、非数字、Infinity/NaN 返回 null */
export function parseFiniteNumericInput(raw: unknown): null | number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (text.length === 0 || !NUMERIC_INPUT_PATTERN.test(text)) {
      return null;
    }
    const value = Number(text);
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

const MAX_NUMERIC_VALUE_TEXT = '99999999999999';

/**
 * 按十进制字符串四舍五入保留 4 位小数（远离零方向），避免大数乘 10000
 * 超出 IEEE-754 安全整数范围造成精度漂移。
 */
function normalizeDecimalText(text: string): null | string {
  const match = /^(-?)(\d*)(?:\.(\d*))?$/.exec(text);
  if (!match) {
    return null;
  }
  const [, sign, intRaw = '', fracRaw = ''] = match;
  if (intRaw.length === 0 && fracRaw.length === 0) {
    return null;
  }
  const intPart = intRaw.replace(/^0+/, '') || '0';
  if (intPart.length > 14) {
    return null;
  }
  if (intPart === MAX_NUMERIC_VALUE_TEXT && /[1-9]/.test(fracRaw)) {
    return null;
  }
  // 取前 4 位小数，第 5 位及之后按四舍五入进位。
  const frac4 = `${fracRaw}0000`.slice(0, 4);
  const fifthDigit = fracRaw.charAt(4) || '0';
  let scaled = BigInt(`${intPart}${frac4}`);
  if (fifthDigit >= '5') {
    scaled += 1n;
  }
  if (scaled === 0n) {
    return '0';
  }
  const scaledText = scaled.toString().padStart(5, '0');
  const roundedInt = scaledText.slice(0, -4) || '0';
  const roundedFrac = scaledText.slice(-4).replace(/0+$/, '');
  if (
    roundedInt.length > 14 ||
    (roundedInt.length === 14 && roundedInt > MAX_NUMERIC_VALUE_TEXT) ||
    (roundedInt === MAX_NUMERIC_VALUE_TEXT && roundedFrac.length > 0)
  ) {
    return null;
  }
  const body =
    roundedFrac.length > 0 ? `${roundedInt}.${roundedFrac}` : roundedInt;
  return `${sign === '-' ? '-' : ''}${body}`;
}

/**
 * 解析并归一化为 numeric(18,4) 范围内保留 4 位小数的十进制字符串。
 * 非有限值、超过 99999999999999 或四舍五入后越界的输入返回 null。
 * 以字符串输出以保留大数值的 4 位小数精度。
 */
export function parseNormalizedNumericInput(raw: unknown): null | string {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || Math.abs(raw) > MAX_NUMERIC_VALUE) {
      return null;
    }
    const text = String(raw);
    if (!NUMERIC_INPUT_PATTERN.test(text)) {
      // 仅可能是极小值（如 1e-7），保留 4 位小数后为 0。
      return '0';
    }
    return normalizeDecimalText(text);
  }
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (text.length === 0 || !NUMERIC_INPUT_PATTERN.test(text)) {
      return null;
    }
    return normalizeDecimalText(text);
  }
  return null;
}
