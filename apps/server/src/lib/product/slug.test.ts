import { describe, expect, it } from 'vitest';

import {
  buildSlugBase,
  isValidSlug,
  pickAvailableSlug,
  SLUG_BASE_MAX_LENGTH,
  SLUG_MAX_LENGTH,
  slugify,
  slugInputSchema,
  truncateSlug,
} from './slug.js';

describe('slugify', () => {
  it('keeps ascii words and numbers lowercase separated by hyphens', () => {
    expect(slugify('Apple iPhone 15 Pro')).toBe('apple-iphone-15-pro');
  });

  it('transliterates chinese names to toneless pinyin', () => {
    expect(slugify('华为 Mate 60')).toBe('hua-wei-mate-60');
    expect(slugify('小天鹅洗衣机')).toBe('xiao-tian-e-xi-yi-ji');
  });

  it('strips diacritics and collapses punctuation', () => {
    expect(slugify('Café Crème')).toBe('cafe-creme');
    expect(slugify('  Hello, World!! ')).toBe('hello-world');
  });

  it('returns an empty string when nothing transliterable remains', () => {
    expect(slugify('🎉🎉')).toBe('');
    expect(slugify('---')).toBe('');
  });
});

describe('truncateSlug', () => {
  it('truncates to max length and trims trailing hyphens', () => {
    expect(truncateSlug('abc', 5)).toBe('abc');
    expect(truncateSlug('abcdef', 4)).toBe('abcd');
    expect(truncateSlug('abc-def', 4)).toBe('abc');
  });
});

describe('buildSlugBase', () => {
  it('prefers the name and falls back to the provided value', () => {
    expect(buildSlugBase('Mate 60', 'SPU-001')).toBe('mate-60');
    expect(buildSlugBase('🎉', 'SPU_001')).toBe('spu-001');
    expect(buildSlugBase('🎉', '🎉', 'brand')).toBe('brand');
  });

  it('reserves room for collision suffixes', () => {
    const base = buildSlugBase('a'.repeat(200), 'fallback');
    expect(base).toHaveLength(SLUG_BASE_MAX_LENGTH);
    expect(base).toBe('a'.repeat(SLUG_BASE_MAX_LENGTH));
  });
});

describe('pickAvailableSlug', () => {
  it('returns the base when free and appends an incrementing suffix', () => {
    expect(pickAvailableSlug('phone', [])).toBe('phone');
    expect(pickAvailableSlug('phone', ['phone'])).toBe('phone-2');
    expect(pickAvailableSlug('phone', ['phone', 'phone-2'])).toBe('phone-3');
    expect(pickAvailableSlug('phone', ['phone-3'])).toBe('phone');
  });

  it('keeps suffixed candidates within the max length', () => {
    const base = 'a'.repeat(SLUG_MAX_LENGTH);
    const candidate = pickAvailableSlug(base, [base]);
    expect(candidate).toHaveLength(SLUG_MAX_LENGTH);
    expect(candidate.endsWith('-2')).toBe(true);
    expect(isValidSlug(candidate)).toBe(true);
  });
});

describe('isValidSlug', () => {
  it('accepts lowercase alphanumeric hyphen-separated values', () => {
    expect(isValidSlug('apple-iphone-15')).toBe(true);
    expect(isValidSlug('a')).toBe(true);
  });

  it('rejects invalid formats and overlong values', () => {
    expect(isValidSlug('Apple')).toBe(false);
    expect(isValidSlug('-apple')).toBe(false);
    expect(isValidSlug('apple-')).toBe(false);
    expect(isValidSlug('apple--15')).toBe(false);
    expect(isValidSlug('apple_15')).toBe(false);
    expect(isValidSlug('a'.repeat(SLUG_MAX_LENGTH + 1))).toBe(false);
  });
});

describe('slugInputSchema', () => {
  it('trims valid input', () => {
    const parsed = slugInputSchema.safeParse('  apple-15  ');
    expect(parsed.success).toBe(true);
    expect(parsed.success ? parsed.data : null).toBe('apple-15');
  });

  it('treats empty or whitespace-only values as omitted', () => {
    for (const value of ['', '   ']) {
      const parsed = slugInputSchema.safeParse(value);
      expect(parsed.success).toBe(true);
      expect(parsed.success ? parsed.data : null).toBeUndefined();
    }
  });

  it('rejects malformed or overlong values', () => {
    for (const value of [
      'Apple',
      '-apple',
      'apple-',
      'apple--15',
      'apple_15',
      'a'.repeat(SLUG_MAX_LENGTH + 1),
      123,
    ]) {
      expect(slugInputSchema.safeParse(value).success).toBe(false);
    }
  });
});
