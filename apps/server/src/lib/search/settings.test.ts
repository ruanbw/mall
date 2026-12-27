import { describe, expect, it } from 'vitest';

import {
  buildIndexSettings,
  hashIndexSettings,
  stableStringify,
} from './settings.js';

const ATTRIBUTES = [
  { code: 'material', inputType: 'text', status: 1, valueSource: 'free' },
  { code: 'tags', inputType: 'multi_enum', status: 1, valueSource: 'preset' },
  { code: 'size_range', inputType: 'number', status: 1, valueSource: 'free' },
  { code: 'is_new', inputType: 'bool', status: 1, valueSource: 'preset' },
  { code: 'color', inputType: 'enum', status: 1, valueSource: 'preset' },
];

describe('buildIndexSettings', () => {
  it('builds searchable, filterable and sortable attributes deterministically', () => {
    const settings = buildIndexSettings(ATTRIBUTES);
    expect(settings.searchableAttributes).toEqual([
      'name',
      'subtitle',
      'spu_code',
      'brand_names',
      'category_names',
      'attr_text',
    ]);
    expect(settings.filterableAttributes).toEqual([
      'default_brand_id',
      'brand_ids',
      'default_category_id',
      'category_ids',
      'min_price',
      'max_price',
      'total_stock',
      'sales_count',
      'created_at',
      'updated_at',
      'attr_color',
      'attr_is_new',
      'attr_size_range_min',
      'attr_size_range_max',
      'attr_tags',
    ]);
    expect(settings.sortableAttributes).toEqual([
      'min_price',
      'max_price',
      'sales_count',
      'total_stock',
      'created_at',
      'updated_at',
    ]);
    expect(settings.typoTolerance).toEqual({
      enabled: true,
      minWordSizeForTypos: { oneTypo: 4, twoTypos: 8 },
    });
    expect(settings.pagination).toEqual({ maxTotalHits: 1000 });
    expect(settings.synonyms).toEqual({});
    expect(settings.stopWords).toEqual([]);
    expect(settings.rankingRules).toBeUndefined();
  });

  it('includes all attributes regardless of status', () => {
    const settings = buildIndexSettings([
      { code: 'legacy', inputType: 'enum', status: 0, valueSource: 'preset' },
    ]);
    expect(settings.filterableAttributes).toContain('attr_legacy');
  });

  it('is independent of input order and hash changes when settings change', () => {
    const forward = buildIndexSettings(ATTRIBUTES);
    const reversed = buildIndexSettings(ATTRIBUTES.toReversed());
    expect(reversed).toEqual(forward);
    const hash = hashIndexSettings(forward);
    expect(hash).toBe(hashIndexSettings(reversed));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    const changed = buildIndexSettings([
      ...ATTRIBUTES,
      {
        code: 'brand_origin',
        inputType: 'enum',
        status: 1,
        valueSource: 'preset',
      },
    ]);
    expect(hashIndexSettings(changed)).not.toBe(hash);
  });

  it('stable-stringifies objects with sorted keys but keeps array order', () => {
    expect(
      stableStringify({ b: 1, a: { d: 2, c: [3, 1] }, e: undefined }),
    ).toBe('{"a":{"c":[3,1],"d":2},"b":1}');
  });
});
