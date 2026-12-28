import { describe, expect, it } from 'vitest';

import {
  attrFieldName,
  ATTRIBUTE_CODE_RE,
  attrRangeFieldNames,
  attrSearchFieldNames,
  buildSpecKey,
  buildSpecKeyFromSnapshot,
  findAttributeSearchFieldConflict,
  isAttributeInputType,
  isAttributeValueSource,
  MAX_NUMERIC_VALUE,
  normalizeNumericValue,
  parseFiniteNumericInput,
  parseNormalizedNumericInput,
} from './spec.js';
import {
  MAX_CATEGORY_LEVEL,
  mergeCategoryTemplate,
  sortTemplateBindings,
  variantSpecBindings,
} from './template.js';

describe('spec key', () => {
  it('is stable regardless of spec order and uses value ids', () => {
    const specs = [
      { attributeCode: 'capacity_gb', attributeValueId: 'v-256' },
      { attributeCode: 'color', attributeValueId: 'v-black' },
    ];
    expect(buildSpecKey(specs)).toBe('capacity_gb=v-256|color=v-black');
    expect(buildSpecKey(specs.toReversed())).toBe(
      'capacity_gb=v-256|color=v-black',
    );
    expect(
      buildSpecKeyFromSnapshot({ color: 'v-black', capacity_gb: 'v-256' }),
    ).toBe('capacity_gb=v-256|color=v-black');
  });

  it('orders dimensions by code point rather than locale collation', () => {
    expect(
      buildSpecKey([
        { attributeCode: 'a_b', attributeValueId: 'v-underscore' },
        { attributeCode: 'a1', attributeValueId: 'v-digit' },
      ]),
    ).toBe('a1=v-digit|a_b=v-underscore');
  });

  it('validates attribute code and enums', () => {
    expect(ATTRIBUTE_CODE_RE.test('color')).toBe(true);
    expect(ATTRIBUTE_CODE_RE.test('capacity_gb')).toBe(true);
    expect(ATTRIBUTE_CODE_RE.test('Color')).toBe(false);
    expect(ATTRIBUTE_CODE_RE.test('1color')).toBe(false);
    expect(ATTRIBUTE_CODE_RE.test('color-name')).toBe(false);
    expect(ATTRIBUTE_CODE_RE.test('a'.repeat(41))).toBe(false);
    expect(isAttributeInputType('multi_enum')).toBe(true);
    expect(isAttributeInputType('sku')).toBe(false);
    expect(isAttributeValueSource('preset')).toBe(true);
    expect(isAttributeValueSource('auto')).toBe(false);
  });

  it('derives search field names and normalizes numeric values', () => {
    expect(attrFieldName('color')).toBe('attr_color');
    expect(attrRangeFieldNames('capacity_gb')).toEqual({
      min: 'attr_capacity_gb_min',
      max: 'attr_capacity_gb_max',
    });
    expect(attrSearchFieldNames('color', 'enum')).toEqual(['attr_color']);
    expect(attrSearchFieldNames('capacity', 'number')).toEqual([
      'attr_capacity_min',
      'attr_capacity_max',
    ]);
    expect(attrSearchFieldNames('note', 'text')).toEqual([]);
    expect(normalizeNumericValue(1.234567)).toBe(1.2346);
  });

  it('detects conflicting search fields between attributes', () => {
    const existing = [
      { code: 'capacity', inputType: 'number' },
      { code: 'capacity_min', inputType: 'enum' },
      { code: 'capacity_min_min', inputType: 'number' },
    ];
    expect(
      findAttributeSearchFieldConflict(
        { code: 'capacity_min', inputType: 'enum' },
        [{ code: 'capacity', inputType: 'number' }],
      ),
    ).toEqual({ field: 'attr_capacity_min', otherCode: 'capacity' });
    expect(
      findAttributeSearchFieldConflict(
        { code: 'capacity', inputType: 'number' },
        [{ code: 'capacity_min', inputType: 'enum' }],
      ),
    ).toEqual({ field: 'attr_capacity_min', otherCode: 'capacity_min' });
    // 数值属性之间字段名不同（attr_capacity_min vs attr_capacity_min_min），不冲突。
    expect(
      findAttributeSearchFieldConflict(
        { code: 'capacity_min', inputType: 'number' },
        [{ code: 'capacity', inputType: 'number' }],
      ),
    ).toBeNull();
    expect(
      findAttributeSearchFieldConflict(
        { code: 'capacity_min', inputType: 'enum' },
        [{ code: 'capacity_min', inputType: 'enum' }],
      ),
    ).toBeNull();
    expect(
      findAttributeSearchFieldConflict(
        { code: 'note', inputType: 'text' },
        existing,
      ),
    ).toBeNull();
  });

  it('rejects dynamic attribute fields that collide with reserved search fields', () => {
    expect(
      findAttributeSearchFieldConflict({ code: 'text', inputType: 'enum' }, []),
    ).toEqual({ field: 'attr_text', reserved: true });
    expect(
      findAttributeSearchFieldConflict(
        { code: 'text', inputType: 'multi_enum' },
        [],
      ),
    ).toEqual({ field: 'attr_text', reserved: true });
    expect(
      findAttributeSearchFieldConflict({ code: 'text', inputType: 'bool' }, []),
    ).toEqual({ field: 'attr_text', reserved: true });
    // text 属性不生成动态字段，number 属性使用 attr_text_min/max，均不占用保留字段。
    expect(
      findAttributeSearchFieldConflict({ code: 'text', inputType: 'text' }, []),
    ).toBeNull();
    expect(
      findAttributeSearchFieldConflict(
        { code: 'text', inputType: 'number' },
        [],
      ),
    ).toBeNull();
  });

  it('parses and bounds numeric inputs for numeric(18,4)', () => {
    expect(parseFiniteNumericInput(' 2.5 ')).toBe(2.5);
    expect(parseFiniteNumericInput(1.234567)).toBe(1.234567);
    expect(parseFiniteNumericInput('1e3')).toBeNull();
    expect(parseFiniteNumericInput('Infinity')).toBeNull();
    expect(parseFiniteNumericInput(Number.POSITIVE_INFINITY)).toBeNull();
    expect(parseFiniteNumericInput(Number.NaN)).toBeNull();
    expect(parseFiniteNumericInput('')).toBeNull();
    expect(parseFiniteNumericInput('abc')).toBeNull();
    expect(parseFiniteNumericInput(null)).toBeNull();
    expect(parseFiniteNumericInput(undefined)).toBeNull();

    expect(parseNormalizedNumericInput(1.234567)).toBe('1.2346');
    expect(parseNormalizedNumericInput(' 2.5 ')).toBe('2.5');
    expect(parseNormalizedNumericInput('0.00005')).toBe('0.0001');
    expect(parseNormalizedNumericInput('-0.00005')).toBe('-0.0001');
    expect(parseNormalizedNumericInput('-0.00004')).toBe('0');
    expect(parseNormalizedNumericInput('12345678901234.5678')).toBe(
      '12345678901234.5678',
    );
    expect(parseNormalizedNumericInput('99999999999998.99999')).toBe(
      '99999999999999',
    );
    expect(parseNormalizedNumericInput(MAX_NUMERIC_VALUE)).toBe(
      String(MAX_NUMERIC_VALUE),
    );
    expect(parseNormalizedNumericInput(-MAX_NUMERIC_VALUE)).toBe(
      String(-MAX_NUMERIC_VALUE),
    );
    expect(parseNormalizedNumericInput('99999999999999.00001')).toBeNull();
    expect(parseNormalizedNumericInput(MAX_NUMERIC_VALUE + 1)).toBeNull();
    expect(parseNormalizedNumericInput(-MAX_NUMERIC_VALUE - 1)).toBeNull();
    expect(parseNormalizedNumericInput(1e308)).toBeNull();
    expect(parseNormalizedNumericInput(1e-7)).toBe('0');
    expect(parseNormalizedNumericInput('Infinity')).toBeNull();
    expect(parseNormalizedNumericInput(Number.NEGATIVE_INFINITY)).toBeNull();
  });
});

describe('category attribute template', () => {
  const binding = (
    attributeId: string,
    overrides: Partial<{
      isFilterable: boolean;
      isRequired: boolean;
      isSearchable: boolean;
      isVariantSpec: boolean;
      sort: number;
    }> = {},
  ) => ({
    attributeId,
    isRequired: false,
    isFilterable: true,
    isSearchable: true,
    isVariantSpec: false,
    sort: 0,
    ...overrides,
  });

  it('merges along the ancestor chain with nearest-wins semantics', () => {
    const merged = mergeCategoryTemplate([
      {
        categoryId: 'leaf',
        bindings: [binding('color', { isRequired: true, isVariantSpec: true })],
      },
      {
        categoryId: 'parent',
        bindings: [
          binding('color', { isRequired: false, sort: 5 }),
          binding('material', { sort: 2 }),
        ],
      },
      { categoryId: 'root', bindings: [binding('gender', { sort: 1 })] },
    ]);
    expect(merged.get('color')).toMatchObject({
      isRequired: true,
      isVariantSpec: true,
    });
    expect(merged.get('material')?.sort).toBe(2);
    expect(merged.size).toBe(3);

    const sorted = sortTemplateBindings(merged);
    expect(sorted.map((item) => item.attributeId)).toEqual([
      'color',
      'gender',
      'material',
    ]);
    expect(variantSpecBindings(merged).map((item) => item.attributeId)).toEqual(
      ['color'],
    );
  });

  it('exposes max category depth', () => {
    expect(MAX_CATEGORY_LEVEL).toBe(4);
  });
});
