import { pinyin } from 'pinyin-pro';
import { z } from 'zod';

export const SLUG_MAX_LENGTH = 128;
/** 自动生成的基础 slug 上限，预留编号后缀空间 */
export const SLUG_BASE_MAX_LENGTH = 100;
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const SLUG_FORMAT_MESSAGE =
  'Slug 只能包含小写字母、数字和连字符，且不能以连字符开头或结尾';
export const SLUG_MAX_LENGTH_MESSAGE = `Slug 不能超过 ${SLUG_MAX_LENGTH} 个字符`;

/** 截断 slug，并去掉截断后可能残留的尾部连字符 */
export function truncateSlug(
  slug: string,
  maxLength = SLUG_MAX_LENGTH,
): string {
  if (slug.length <= maxLength) {
    return slug;
  }
  return slug.slice(0, maxLength).replaceAll(/-+$/g, '');
}

function collapseSlug(input: string): string {
  return input
    .normalize('NFKD')
    .replaceAll(/[\u0300-\u036F]/g, '')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');
}

/**
 * 名称转 URL slug：中文按无声调拼音转换，英文/数字保留并转小写，
 * 其余字符折叠为单个连字符。无法得到任何字母数字时返回空串。
 */
export function slugify(input: string): string {
  const transliterated = pinyin(input, {
    nonZh: 'consecutive',
    toneType: 'none',
    type: 'array',
  }).join('-');
  return collapseSlug(transliterated);
}

/**
 * 生成新增实体的基础 slug：优先名称，其次兜底值（如 SPU 编码），
 * 都为空时使用默认值。结果限制在基础长度内，便于冲突时追加编号。
 */
export function buildSlugBase(
  name: string,
  fallback: string,
  defaultBase = 'item',
): string {
  const fromName = truncateSlug(slugify(name), SLUG_BASE_MAX_LENGTH);
  if (fromName.length > 0) {
    return fromName;
  }
  const fromFallback = truncateSlug(slugify(fallback), SLUG_BASE_MAX_LENGTH);
  return fromFallback.length > 0 ? fromFallback : defaultBase;
}

/**
 * 在已有 slug 集合中挑选一个可用值：优先 base 本身，
 * 冲突时依次尝试 base-2、base-3……
 */
export function pickAvailableSlug(
  base: string,
  existing: Iterable<string>,
): string {
  const normalized = truncateSlug(base) || 'item';
  const taken = new Set(existing);
  if (!taken.has(normalized)) {
    return normalized;
  }
  for (let index = 2; ; index += 1) {
    const suffix = `-${index}`;
    const prefix = truncateSlug(normalized, SLUG_MAX_LENGTH - suffix.length);
    const candidate = `${prefix}${suffix}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
}

export function isValidSlug(value: string): boolean {
  return SLUG_PATTERN.test(value) && value.length <= SLUG_MAX_LENGTH;
}

/** 可选 slug 入参校验：空白串视为未提交，交给调用方自动生成/保持原值 */
export const slugInputSchema = z.preprocess(
  (value) =>
    typeof value === 'string' && value.trim().length === 0 ? undefined : value,
  z
    .string({ error: 'Slug 格式不正确' })
    .trim()
    .max(SLUG_MAX_LENGTH, { error: SLUG_MAX_LENGTH_MESSAGE })
    .regex(SLUG_PATTERN, { error: SLUG_FORMAT_MESSAGE })
    .optional(),
);
