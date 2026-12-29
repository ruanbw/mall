import type {
  PresetValueMap,
  SkuInput,
  TemplateBindingLike,
} from './product-validation.js';

import { describe, expect, it } from 'vitest';

import {
  activeVariantSpecDims,
  buildTemporarySkuCode,
  INT32_MAX,
  INT32_MIN,
  parseOptionalPrice,
  parsePrice,
  validateOnSaleSkuRequirement,
  validateSkus,
  validateSpuAttributes,
} from './product-validation.js';

interface BindingOverrides {
  code?: string;
  inputType?: string;
  isRequired?: boolean;
  isVariantSpec?: boolean;
  name?: string;
  status?: number;
  valueSource?: string;
}

function makeBinding(
  attributeId: string,
  overrides: BindingOverrides = {},
): TemplateBindingLike {
  return {
    attribute: {
      code: overrides.code ?? attributeId,
      id: attributeId,
      inputType: overrides.inputType ?? 'enum',
      name: overrides.name ?? attributeId,
      status: overrides.status ?? 1,
      unit: '',
      valueSource: overrides.valueSource ?? 'preset',
    },
    attributeId,
    isRequired: overrides.isRequired ?? false,
    isVariantSpec: overrides.isVariantSpec ?? false,
  };
}

interface PresetEntry {
  attributeId: string;
  id: string;
  numericValue?: null | string;
  status?: number;
  valueText: string;
}

function makePresetMap(entries: PresetEntry[]): PresetValueMap {
  const map: PresetValueMap = new Map();
  for (const entry of entries) {
    map.set(entry.id, {
      attributeId: entry.attributeId,
      id: entry.id,
      numericValue: entry.numericValue ?? null,
      status: entry.status ?? 1,
      valueText: entry.valueText,
    });
  }
  return map;
}

function makeSku(overrides: Partial<SkuInput> & { skuCode: string }): SkuInput {
  return { price: 99, ...overrides };
}

describe('parsePrice / parseOptionalPrice', () => {
  it('normalizes numbers and numeric strings to two decimal strings', () => {
    expect(parsePrice(199.5)).toEqual({ ok: true, value: '199.50' });
    expect(parsePrice('199.5')).toEqual({ ok: true, value: '199.50' });
    expect(parsePrice(' 0 ')).toEqual({ ok: true, value: '0.00' });
    expect(parsePrice(0)).toEqual({ ok: true, value: '0.00' });
    expect(parsePrice('.5')).toEqual({ ok: true, value: '0.50' });
    expect(parsePrice('9999999999.99')).toEqual({
      ok: true,
      value: '9999999999.99',
    });
    expect(parsePrice(9_999_999_999.99)).toEqual({
      ok: true,
      value: '9999999999.99',
    });
    expect(parseOptionalPrice(undefined)).toEqual({ ok: true, value: '0.00' });
    expect(parseOptionalPrice('12')).toEqual({ ok: true, value: '12.00' });
  });

  it('rejects malformed, negative, excessive precision and out-of-range prices', () => {
    expect(parsePrice('')).toEqual({ error: '价格不能为空', ok: false });
    expect(parsePrice('abc')).toEqual({ error: '价格格式不正确', ok: false });
    expect(parsePrice('1e3')).toEqual({ error: '价格格式不正确', ok: false });
    expect(parsePrice('0x10')).toEqual({ error: '价格格式不正确', ok: false });
    expect(parsePrice(null)).toEqual({ error: '价格格式不正确', ok: false });
    expect(parsePrice(Number.NaN)).toEqual({
      error: '价格格式不正确',
      ok: false,
    });
    expect(parsePrice(Number.POSITIVE_INFINITY)).toEqual({
      error: '价格格式不正确',
      ok: false,
    });
    expect(parsePrice(-1)).toEqual({ error: '价格不能小于 0', ok: false });
    expect(parsePrice('-0.01')).toEqual({ error: '价格不能小于 0', ok: false });
    expect(parsePrice('1.234')).toEqual({
      error: '价格最多保留两位小数',
      ok: false,
    });
    expect(parsePrice(1.005)).toEqual({
      error: '价格最多保留两位小数',
      ok: false,
    });
    expect(parsePrice(10_000_000_000)).toEqual({
      error: '价格不能超过 9999999999.99',
      ok: false,
    });
    expect(parsePrice('10000000000')).toEqual({
      error: '价格不能超过 9999999999.99',
      ok: false,
    });
    expect(parseOptionalPrice('1.234', '市场价')).toEqual({
      error: '市场价最多保留两位小数',
      ok: false,
    });
  });
});

describe('validateSpuAttributes', () => {
  const template: TemplateBindingLike[] = [
    makeBinding('color', { isRequired: true, name: '颜色' }),
    makeBinding('gender', { isRequired: true, name: '性别' }),
    makeBinding('material', {
      inputType: 'text',
      name: '材质',
      valueSource: 'free',
    }),
    makeBinding('weight', {
      inputType: 'number',
      name: '重量',
      valueSource: 'free',
    }),
    makeBinding('waterproof', {
      inputType: 'bool',
      name: '防水',
      valueSource: 'free',
    }),
    makeBinding('capacity', { inputType: 'number', name: '容量' }),
    makeBinding('tags', { inputType: 'multi_enum', name: '标签' }),
    makeBinding('sleeve', { name: '袖长', status: 0 }),
  ];
  const presets = makePresetMap([
    { attributeId: 'color', id: 'color-red', valueText: '红色' },
    { attributeId: 'color', id: 'color-blue', valueText: '蓝色' },
    {
      attributeId: 'color',
      id: 'color-disabled',
      status: 0,
      valueText: '停用色',
    },
    { attributeId: 'gender', id: 'gender-women', valueText: '女士' },
    { attributeId: 'gender', id: 'gender-men', valueText: '男士' },
    {
      attributeId: 'capacity',
      id: 'capacity-1t',
      numericValue: '1.23456',
      valueText: '1T',
    },
    { attributeId: 'tags', id: 'tag-a', valueText: '新品' },
    { attributeId: 'tags', id: 'tag-b', valueText: '热销' },
  ]);
  const requiredBase = [
    { attributeId: 'color', valueId: 'color-red' },
    { attributeId: 'gender', valueId: 'gender-women' },
  ];

  it('normalizes preset, free text, number and bool attribute values', () => {
    const result = validateSpuAttributes(
      [
        { attributeId: 'color', sort: 9, valueId: 'color-red' },
        { attributeId: 'gender', valueId: 'gender-women' },
        { attributeId: 'material', valueText: ' 纯棉 ' },
        { attributeId: 'weight', numericValue: '1.23456', valueText: '1.2' },
        { attributeId: 'waterproof', valueText: ' true ' },
        { attributeId: 'capacity', valueId: 'capacity-1t' },
      ],
      template,
      presets,
    );
    expect(result).toEqual({
      ok: true,
      value: [
        {
          attributeId: 'color',
          numericValue: null,
          sort: 9,
          valueId: 'color-red',
          valueText: '红色',
        },
        {
          attributeId: 'gender',
          numericValue: null,
          sort: 1,
          valueId: 'gender-women',
          valueText: '女士',
        },
        {
          attributeId: 'material',
          numericValue: null,
          sort: 2,
          valueId: null,
          valueText: '纯棉',
        },
        {
          attributeId: 'weight',
          numericValue: '1.2346',
          sort: 3,
          valueId: null,
          valueText: '1.2',
        },
        {
          attributeId: 'waterproof',
          numericValue: null,
          sort: 4,
          valueId: null,
          valueText: 'true',
        },
        {
          attributeId: 'capacity',
          numericValue: '1.2346',
          sort: 5,
          valueId: 'capacity-1t',
          valueText: '1T',
        },
      ],
    });
  });

  it('parses numeric attribute value from valueText when numericValue is absent', () => {
    const result = validateSpuAttributes(
      [
        ...requiredBase,
        { attributeId: 'weight', valueText: '12.5' },
        { attributeId: 'waterproof', valueText: 'false' },
      ],
      template,
      presets,
    );
    expect(result).toEqual({
      ok: true,
      value: [
        {
          attributeId: 'color',
          numericValue: null,
          sort: 0,
          valueId: 'color-red',
          valueText: '红色',
        },
        {
          attributeId: 'gender',
          numericValue: null,
          sort: 1,
          valueId: 'gender-women',
          valueText: '女士',
        },
        {
          attributeId: 'weight',
          numericValue: '12.5',
          sort: 2,
          valueId: null,
          valueText: '12.5',
        },
        {
          attributeId: 'waterproof',
          numericValue: null,
          sort: 3,
          valueId: null,
          valueText: 'false',
        },
      ],
    });
  });

  it('rejects missing required attributes, unknown or disabled attributes and duplicates', () => {
    expect(
      validateSpuAttributes(
        [{ attributeId: 'color', valueId: 'color-red' }],
        template,
        presets,
      ),
    ).toEqual({ error: '缺少必填属性：性别', ok: false });

    expect(
      validateSpuAttributes(
        [...requiredBase, { attributeId: 'sleeve', valueText: '长袖' }],
        template,
        presets,
      ),
    ).toEqual({ error: '属性不在该类目模板中：袖长', ok: false });

    expect(
      validateSpuAttributes(
        [...requiredBase, { attributeId: 'nope', valueText: 'x' }],
        template,
        presets,
      ),
    ).toEqual({ error: '属性不在该类目模板中：nope', ok: false });

    expect(
      validateSpuAttributes(
        [...requiredBase, { attributeId: 'edition', valueText: 'x' }],
        template,
        presets,
        new Map([['edition', '版本']]),
      ),
    ).toEqual({ error: '属性不在该类目模板中：版本', ok: false });

    expect(
      validateSpuAttributes(
        [...requiredBase, { attributeId: 'color', valueId: 'color-blue' }],
        template,
        presets,
      ),
    ).toEqual({ error: '属性重复', ok: false });
  });

  it('enforces preset attribute value rules', () => {
    expect(
      validateSpuAttributes(
        [
          { attributeId: 'color' },
          { attributeId: 'gender', valueId: 'gender-women' },
        ],
        template,
        presets,
      ),
    ).toEqual({ error: '颜色必须选择预设值', ok: false });

    expect(
      validateSpuAttributes(
        [
          { attributeId: 'color', valueId: 'color-missing' },
          { attributeId: 'gender', valueId: 'gender-women' },
        ],
        template,
        presets,
      ),
    ).toEqual({ error: '颜色的预设值不存在或已停用', ok: false });

    expect(
      validateSpuAttributes(
        [
          { attributeId: 'color', valueId: 'gender-women' },
          { attributeId: 'gender', valueId: 'gender-women' },
        ],
        template,
        presets,
      ),
    ).toEqual({ error: '颜色的预设值不存在或已停用', ok: false });

    expect(
      validateSpuAttributes(
        [
          { attributeId: 'color', valueId: 'color-disabled' },
          { attributeId: 'gender', valueId: 'gender-women' },
        ],
        template,
        presets,
      ),
    ).toEqual({ error: '颜色的预设值不存在或已停用', ok: false });

    const boolTemplate = [
      makeBinding('flag', { inputType: 'bool', name: '标记' }),
    ];
    const boolPresets = makePresetMap([
      { attributeId: 'flag', id: 'flag-yes', valueText: '是' },
      { attributeId: 'flag', id: 'flag-true', valueText: 'true' },
    ]);
    expect(
      validateSpuAttributes(
        [{ attributeId: 'flag', valueId: 'flag-yes' }],
        boolTemplate,
        boolPresets,
      ),
    ).toEqual({ error: '标记的值必须为 true 或 false', ok: false });
    expect(
      validateSpuAttributes(
        [{ attributeId: 'flag', valueId: 'flag-true' }],
        boolTemplate,
        boolPresets,
      ),
    ).toEqual({
      ok: true,
      value: [
        {
          attributeId: 'flag',
          numericValue: null,
          sort: 0,
          valueId: 'flag-true',
          valueText: 'true',
        },
      ],
    });
  });

  it('enforces free attribute value rules for text, number and bool', () => {
    expect(
      validateSpuAttributes(
        [
          ...requiredBase,
          { attributeId: 'material', valueId: 'color-red', valueText: '棉' },
        ],
        template,
        presets,
      ),
    ).toEqual({ error: '材质不支持选择预设值', ok: false });

    expect(
      validateSpuAttributes(
        [...requiredBase, { attributeId: 'material', valueText: '   ' }],
        template,
        presets,
      ),
    ).toEqual({ error: '材质不能为空', ok: false });

    expect(
      validateSpuAttributes(
        [...requiredBase, { attributeId: 'weight', valueText: 'abc' }],
        template,
        presets,
      ),
    ).toEqual({ error: '重量必须为数字', ok: false });

    expect(
      validateSpuAttributes(
        [
          ...requiredBase,
          { attributeId: 'weight', numericValue: 'abc', valueText: '12' },
        ],
        template,
        presets,
      ),
    ).toEqual({ error: '重量必须为数字', ok: false });

    expect(
      validateSpuAttributes(
        [...requiredBase, { attributeId: 'waterproof', valueText: 'yes' }],
        template,
        presets,
      ),
    ).toEqual({ error: '防水的值必须为 true 或 false', ok: false });
  });

  it('bounds numeric attribute values and SPU attribute sort', () => {
    expect(
      validateSpuAttributes(
        [
          ...requiredBase,
          {
            attributeId: 'weight',
            numericValue: 100_000_000_000_000,
            valueText: '12',
          },
        ],
        template,
        presets,
      ),
    ).toEqual({ error: '重量必须为数字', ok: false });
    expect(
      validateSpuAttributes(
        [
          ...requiredBase,
          {
            attributeId: 'weight',
            numericValue: Number.POSITIVE_INFINITY,
            valueText: '12',
          },
        ],
        template,
        presets,
      ),
    ).toEqual({ error: '重量必须为数字', ok: false });
    expect(
      validateSpuAttributes(
        [...requiredBase, { attributeId: 'weight', valueText: '12e3' }],
        template,
        presets,
      ),
    ).toEqual({ error: '重量必须为数字', ok: false });
    expect(
      validateSpuAttributes(
        [
          ...requiredBase,
          {
            attributeId: 'weight',
            numericValue: 99_999_999_999_999,
            valueText: '12',
          },
        ],
        template,
        presets,
      ),
    ).toEqual({
      ok: true,
      value: [
        {
          attributeId: 'color',
          numericValue: null,
          sort: 0,
          valueId: 'color-red',
          valueText: '红色',
        },
        {
          attributeId: 'gender',
          numericValue: null,
          sort: 1,
          valueId: 'gender-women',
          valueText: '女士',
        },
        {
          attributeId: 'weight',
          numericValue: '99999999999999',
          sort: 2,
          valueId: null,
          valueText: '12',
        },
      ],
    });
    expect(
      validateSpuAttributes(
        [
          ...requiredBase,
          { attributeId: 'weight', valueText: '1', sort: INT32_MAX + 1 },
        ],
        template,
        presets,
      ),
    ).toEqual({
      error: '重量排序必须为 -2147483648 到 2147483647 的整数',
      ok: false,
    });
    expect(
      validateSpuAttributes(
        [
          ...requiredBase,
          { attributeId: 'weight', valueText: '1', sort: INT32_MIN - 1 },
        ],
        template,
        presets,
      ),
    ).toEqual({
      error: '重量排序必须为 -2147483648 到 2147483647 的整数',
      ok: false,
    });
    expect(
      validateSpuAttributes(
        [...requiredBase, { attributeId: 'weight', valueText: '1', sort: 1.5 }],
        template,
        presets,
      ),
    ).toEqual({
      error: '重量排序必须为 -2147483648 到 2147483647 的整数',
      ok: false,
    });
    const outOfRangePresets: PresetValueMap = makePresetMap([
      ...[...presets.entries()].map(([id, value]) => ({
        ...value,
        id,
      })),
      {
        attributeId: 'capacity',
        id: 'capacity-too-large',
        numericValue: '100000000000000',
        valueText: '超大',
      },
    ]);
    expect(
      validateSpuAttributes(
        [
          ...requiredBase,
          { attributeId: 'capacity', valueId: 'capacity-too-large' },
        ],
        template,
        outOfRangePresets,
      ),
    ).toEqual({ error: '容量必须为数字', ok: false });
  });

  it('allows multiple distinct values for multi_enum attributes', () => {
    const result = validateSpuAttributes(
      [
        ...requiredBase,
        { attributeId: 'tags', valueId: 'tag-a' },
        { attributeId: 'tags', sort: 9, valueId: 'tag-b' },
      ],
      template,
      presets,
    );
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(result.value.filter((item) => item.attributeId === 'tags')).toEqual([
      {
        attributeId: 'tags',
        numericValue: null,
        sort: 2,
        valueId: 'tag-a',
        valueText: '新品',
      },
      {
        attributeId: 'tags',
        numericValue: null,
        sort: 9,
        valueId: 'tag-b',
        valueText: '热销',
      },
    ]);
  });

  it('rejects duplicate multi_enum values and duplicate ids for other types', () => {
    expect(
      validateSpuAttributes(
        [
          ...requiredBase,
          { attributeId: 'tags', valueId: 'tag-a' },
          { attributeId: 'tags', valueId: 'tag-a' },
        ],
        template,
        presets,
      ),
    ).toEqual({ error: '属性重复', ok: false });

    const freeMultiTemplate = [
      makeBinding('labels', {
        inputType: 'multi_enum',
        name: '标签组',
        valueSource: 'free',
      }),
    ];
    const freeMultiResult = validateSpuAttributes(
      [
        { attributeId: 'labels', valueText: ' A ' },
        { attributeId: 'labels', valueText: 'B' },
      ],
      freeMultiTemplate,
      presets,
    );
    if (!freeMultiResult.ok) {
      throw new Error(freeMultiResult.error);
    }
    expect(freeMultiResult.value).toEqual([
      {
        attributeId: 'labels',
        numericValue: null,
        sort: 0,
        valueId: null,
        valueText: 'A',
      },
      {
        attributeId: 'labels',
        numericValue: null,
        sort: 1,
        valueId: null,
        valueText: 'B',
      },
    ]);
    expect(
      validateSpuAttributes(
        [
          { attributeId: 'labels', valueText: 'A' },
          { attributeId: 'labels', valueText: ' A ' },
        ],
        freeMultiTemplate,
        presets,
      ),
    ).toEqual({ error: '属性重复', ok: false });
  });

  it('treats required multi_enum as satisfied by at least one entry', () => {
    const requiredMultiTemplate = [
      makeBinding('tags', {
        inputType: 'multi_enum',
        isRequired: true,
        name: '标签',
      }),
    ];
    expect(validateSpuAttributes([], requiredMultiTemplate, presets)).toEqual({
      error: '缺少必填属性：标签',
      ok: false,
    });
    const result = validateSpuAttributes(
      [{ attributeId: 'tags', valueId: 'tag-a' }],
      requiredMultiTemplate,
      presets,
    );
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(result.value).toEqual([
      {
        attributeId: 'tags',
        numericValue: null,
        sort: 0,
        valueId: 'tag-a',
        valueText: '新品',
      },
    ]);
  });

  it('normalizes uppercase UUID attribute and preset value ids to lowercase', () => {
    const attrId = '11111111-1111-4111-8111-11111111111a';
    const valueId = '22222222-2222-4222-8222-22222222222b';
    const uuidTemplate = [
      makeBinding(attrId, { code: 'color', isRequired: true, name: '颜色' }),
    ];
    const uuidPresets = makePresetMap([
      { attributeId: attrId, id: valueId, valueText: '红色' },
    ]);
    expect(
      validateSpuAttributes(
        [{ attributeId: attrId.toUpperCase(), valueId: valueId.toUpperCase() }],
        uuidTemplate,
        uuidPresets,
      ),
    ).toEqual({
      ok: true,
      value: [
        {
          attributeId: attrId,
          numericValue: null,
          sort: 0,
          valueId,
          valueText: '红色',
        },
      ],
    });
    expect(
      validateSpuAttributes(
        [
          { attributeId: attrId, valueId },
          { attributeId: attrId.toUpperCase(), valueId },
        ],
        uuidTemplate,
        uuidPresets,
      ),
    ).toEqual({ error: '属性重复', ok: false });
  });

  it('rejects variant spec attributes submitted as SPU attributes', () => {
    const specTemplate = [
      makeBinding('color', {
        isRequired: true,
        isVariantSpec: true,
        name: '颜色',
      }),
      makeBinding('gender', { isRequired: true, name: '性别' }),
    ];
    expect(
      validateSpuAttributes(
        [
          { attributeId: 'gender', valueId: 'gender-women' },
          { attributeId: 'color', valueId: 'color-red' },
        ],
        specTemplate,
        presets,
      ),
    ).toEqual({
      error: 'SKU 规格维度不能作为普通属性提交：颜色',
      ok: false,
    });
    expect(
      validateSpuAttributes(
        [{ attributeId: 'gender', valueId: 'gender-women' }],
        specTemplate,
        presets,
      ),
    ).toEqual({
      ok: true,
      value: [
        {
          attributeId: 'gender',
          numericValue: null,
          sort: 0,
          valueId: 'gender-women',
          valueText: '女士',
        },
      ],
    });
  });
});

describe('validateSkus', () => {
  const template: TemplateBindingLike[] = [
    makeBinding('color', {
      isRequired: true,
      isVariantSpec: true,
      name: '颜色',
    }),
    makeBinding('size', {
      isRequired: true,
      isVariantSpec: true,
      name: '尺码',
    }),
    makeBinding('material', {
      inputType: 'text',
      name: '材质',
      valueSource: 'free',
    }),
  ];
  const presets = makePresetMap([
    { attributeId: 'color', id: 'color-red', valueText: '红色' },
    { attributeId: 'color', id: 'color-blue', valueText: '蓝色' },
    {
      attributeId: 'color',
      id: 'color-disabled',
      status: 0,
      valueText: '停用色',
    },
    { attributeId: 'size', id: 'size-s', valueText: 'S' },
    { attributeId: 'size', id: 'size-m', valueText: 'M' },
  ]);

  it('normalizes SKU fields and builds sorted spec keys and snapshot rows', () => {
    const result = validateSkus(
      [
        makeSku({
          costPrice: '100.00',
          imageKey: 'public/skus/a.jpg',
          marketPrice: 299,
          name: ' 标准款 ',
          price: '199.5',
          skuCode: ' SKU-001 ',
          sort: 2,
          specs: { size: 'size-s', color: 'color-red' },
          stock: 5,
        }),
        {
          price: 0,
          skuCode: 'SKU-002',
          specs: { color: 'color-blue', size: 'size-m' },
        },
      ],
      template,
      presets,
    );
    expect(result).toEqual({
      ok: true,
      value: [
        {
          costPrice: '100.00',
          id: null,
          imageKey: 'public/skus/a.jpg',
          marketPrice: '299.00',
          name: '标准款',
          price: '199.50',
          skuCode: 'SKU-001',
          sort: 2,
          specKey: 'color=color-red|size=size-s',
          specRows: [
            {
              attributeId: 'color',
              attributeValueId: 'color-red',
              numericValue: null,
              valueText: '红色',
            },
            {
              attributeId: 'size',
              attributeValueId: 'size-s',
              numericValue: null,
              valueText: 'S',
            },
          ],
          specs: { color: 'color-red', size: 'size-s' },
          stock: 5,
        },
        {
          costPrice: '0.00',
          id: null,
          imageKey: '',
          marketPrice: '0.00',
          name: '',
          price: '0.00',
          skuCode: 'SKU-002',
          sort: 1,
          specKey: 'color=color-blue|size=size-m',
          specRows: [
            {
              attributeId: 'color',
              attributeValueId: 'color-blue',
              numericValue: null,
              valueText: '蓝色',
            },
            {
              attributeId: 'size',
              attributeValueId: 'size-m',
              numericValue: null,
              valueText: 'M',
            },
          ],
          specs: { color: 'color-blue', size: 'size-m' },
          stock: 0,
        },
      ],
    });
  });

  it('keeps provided SKU ids', () => {
    const result = validateSkus(
      [
        makeSku({
          id: 'sku-1',
          skuCode: 'SKU-001',
          specs: { color: 'color-red', size: 'size-s' },
        }),
      ],
      template,
      presets,
    );
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(result.value[0]?.id).toBe('sku-1');
  });

  it('requires every variant spec dimension and rejects unknown specs', () => {
    expect(
      validateSkus(
        [
          makeSku({
            skuCode: 'SKU-001',
            specs: { color: 'color-red' },
          }),
        ],
        template,
        presets,
      ),
    ).toEqual({ error: 'SKU 缺少规格：尺码', ok: false });

    expect(
      validateSkus(
        [
          makeSku({
            skuCode: 'SKU-001',
            specs: { color: 'color-red', material: '棉', size: 'size-s' },
          }),
        ],
        template,
        presets,
      ),
    ).toEqual({ error: 'SKU 规格不在模板中：material', ok: false });

    expect(
      validateSkus(
        [makeSku({ skuCode: 'SKU-001', specs: {} })],
        template,
        presets,
      ),
    ).toEqual({ error: 'SKU 缺少规格：颜色', ok: false });
  });

  it('rejects unknown, mismatched or disabled spec values', () => {
    expect(
      validateSkus(
        [
          makeSku({
            skuCode: 'SKU-001',
            specs: { color: 'nope', size: 'size-s' },
          }),
        ],
        template,
        presets,
      ),
    ).toEqual({ error: 'SKU 规格值不存在：颜色', ok: false });

    expect(
      validateSkus(
        [
          makeSku({
            skuCode: 'SKU-001',
            specs: { color: 'size-s', size: 'size-s' },
          }),
        ],
        template,
        presets,
      ),
    ).toEqual({ error: 'SKU 规格值不存在：颜色', ok: false });

    expect(
      validateSkus(
        [
          makeSku({
            skuCode: 'SKU-001',
            specs: { color: 'color-disabled', size: 'size-s' },
          }),
        ],
        template,
        presets,
      ),
    ).toEqual({ error: 'SKU 规格值不存在：颜色', ok: false });
  });

  it('rejects duplicate spec combinations regardless of key order', () => {
    expect(
      validateSkus(
        [
          makeSku({
            skuCode: 'SKU-001',
            specs: { color: 'color-red', size: 'size-s' },
          }),
          makeSku({
            skuCode: 'SKU-002',
            specs: { size: 'size-s', color: 'color-red' },
          }),
        ],
        template,
        presets,
      ),
    ).toEqual({ error: 'SKU 规格组合重复', ok: false });
  });

  it('uses empty specs when the template has no variant dimensions', () => {
    const plainTemplate = [
      makeBinding('material', {
        inputType: 'text',
        valueSource: 'free',
      }),
    ];
    const result = validateSkus(
      [makeSku({ skuCode: 'SKU-001' })],
      plainTemplate,
      presets,
    );
    expect(result).toEqual({
      ok: true,
      value: [
        {
          costPrice: '0.00',
          id: null,
          imageKey: '',
          marketPrice: '0.00',
          name: '',
          price: '99.00',
          skuCode: 'SKU-001',
          sort: 0,
          specKey: '',
          specRows: [],
          specs: {},
          stock: 0,
        },
      ],
    });

    expect(
      validateSkus(
        [makeSku({ skuCode: 'SKU-001', specs: { color: 'color-red' } })],
        plainTemplate,
        presets,
      ),
    ).toEqual({ error: 'SKU 规格不在模板中：color', ok: false });

    expect(
      validateSkus(
        [makeSku({ skuCode: 'SKU-001' }), makeSku({ skuCode: 'SKU-002' })],
        plainTemplate,
        presets,
      ),
    ).toEqual({ error: 'SKU 规格组合重复', ok: false });
  });

  it('validates SKU scalar fields', () => {
    const validSpecs = { color: 'color-red', size: 'size-s' };

    expect(
      validateSkus(
        [makeSku({ skuCode: '   ', specs: validSpecs })],
        template,
        presets,
      ),
    ).toEqual({ error: 'SKU 编码不能为空', ok: false });
    expect(
      validateSkus(
        [makeSku({ skuCode: 'a'.repeat(65), specs: validSpecs })],
        template,
        presets,
      ),
    ).toEqual({ error: 'SKU 编码长度不能超过 64 个字符', ok: false });
    expect(
      validateSkus(
        [
          makeSku({ skuCode: 'SKU-001', specs: validSpecs }),
          makeSku({ skuCode: ' SKU-001 ', specs: validSpecs }),
        ],
        template,
        presets,
      ),
    ).toEqual({ error: 'SKU 编码重复', ok: false });
    expect(
      validateSkus(
        [
          makeSku({
            name: 'a'.repeat(129),
            skuCode: 'SKU-001',
            specs: validSpecs,
          }),
        ],
        template,
        presets,
      ),
    ).toEqual({ error: 'SKU 名称长度不能超过 128 个字符', ok: false });
    expect(
      validateSkus(
        [makeSku({ price: -1, skuCode: 'SKU-001', specs: validSpecs })],
        template,
        presets,
      ),
    ).toEqual({ error: 'SKU 价格不能小于 0', ok: false });
    expect(
      validateSkus(
        [makeSku({ price: '1.234', skuCode: 'SKU-001', specs: validSpecs })],
        template,
        presets,
      ),
    ).toEqual({ error: 'SKU 价格最多保留两位小数', ok: false });
    expect(
      validateSkus(
        [
          makeSku({
            marketPrice: 'abc',
            skuCode: 'SKU-001',
            specs: validSpecs,
          }),
        ],
        template,
        presets,
      ),
    ).toEqual({ error: '市场价格式不正确', ok: false });
    expect(
      validateSkus(
        [makeSku({ skuCode: 'SKU-001', specs: validSpecs, stock: -1 })],
        template,
        presets,
      ),
    ).toEqual({ error: '库存必须为 0 到 2147483647 的整数', ok: false });
    expect(
      validateSkus(
        [makeSku({ skuCode: 'SKU-001', specs: validSpecs, stock: 1.5 })],
        template,
        presets,
      ),
    ).toEqual({ error: '库存必须为 0 到 2147483647 的整数', ok: false });
    expect(
      validateSkus(
        [
          makeSku({
            skuCode: 'SKU-001',
            specs: validSpecs,
            stock: 2_147_483_648,
          }),
        ],
        template,
        presets,
      ),
    ).toEqual({ error: '库存必须为 0 到 2147483647 的整数', ok: false });
    expect(
      validateSkus(
        [makeSku({ skuCode: 'SKU-001', sort: 1.5, specs: validSpecs })],
        template,
        presets,
      ),
    ).toEqual({ error: 'SKU 排序必须为整数', ok: false });
    expect(
      validateSkus(
        [
          makeSku({
            imageKey: 'a'.repeat(513),
            skuCode: 'SKU-001',
            specs: validSpecs,
          }),
        ],
        template,
        presets,
      ),
    ).toEqual({ error: 'SKU 图片 key 长度不能超过 512 个字符', ok: false });
    expect(
      validateSkus(
        [
          makeSku({ id: 'sku-1', skuCode: 'SKU-001', specs: validSpecs }),
          makeSku({ id: 'sku-1', skuCode: 'SKU-002', specs: validSpecs }),
        ],
        template,
        presets,
      ),
    ).toEqual({ error: 'SKU 重复', ok: false });

    const attrId = '11111111-1111-4111-8111-11111111111a';
    const valId = '22222222-2222-4222-8222-22222222222b';
    const skuId = '33333333-3333-4333-8333-33333333333c';
    const uuidTemplate = [
      makeBinding(attrId, {
        code: 'color',
        isVariantSpec: true,
        name: '颜色',
      }),
    ];
    const uuidPresets = makePresetMap([
      { attributeId: attrId, id: valId, valueText: '红色' },
    ]);
    const normalizedSku = validateSkus(
      [
        makeSku({
          id: skuId.toUpperCase(),
          skuCode: 'SKU-UUID-1',
          specs: { color: valId.toUpperCase() },
        }),
      ],
      uuidTemplate,
      uuidPresets,
    );
    expect(normalizedSku).toEqual({
      ok: true,
      value: [
        expect.objectContaining({
          id: skuId,
          specKey: `color=${valId}`,
          specs: { color: valId },
        }),
      ],
    });
    expect(
      validateSkus(
        [
          makeSku({
            id: skuId,
            skuCode: 'SKU-UUID-1',
            specs: { color: valId },
          }),
          makeSku({
            id: skuId.toUpperCase(),
            skuCode: 'SKU-UUID-2',
            specs: { color: valId },
          }),
        ],
        uuidTemplate,
        uuidPresets,
      ),
    ).toEqual({ error: 'SKU 重复', ok: false });
  });
});

describe('status and variant spec helpers', () => {
  it('requires at least one active SKU only for on-sale products', () => {
    expect(validateOnSaleSkuRequirement(1, 0)).toBe(
      '在售商品至少需要一个启用 SKU',
    );
    expect(validateOnSaleSkuRequirement(1, 1)).toBeNull();
    expect(validateOnSaleSkuRequirement(0, 0)).toBeNull();
    expect(validateOnSaleSkuRequirement(2, 0)).toBeNull();
  });

  it('allows empty SKU list for draft and off-shelf, rejects on-sale', () => {
    const emptyTemplate: TemplateBindingLike[] = [];
    const result = validateSkus([], emptyTemplate, new Map());
    expect(result).toEqual({ ok: true, value: [] });
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(validateOnSaleSkuRequirement(0, result.value.length)).toBeNull();
    expect(validateOnSaleSkuRequirement(2, result.value.length)).toBeNull();
    expect(validateOnSaleSkuRequirement(1, result.value.length)).toBe(
      '在售商品至少需要一个启用 SKU',
    );
  });

  it('filters active variant spec dimensions', () => {
    const dims = activeVariantSpecDims([
      makeBinding('color', { isVariantSpec: true, name: '颜色' }),
      makeBinding('material', { name: '材质', valueSource: 'free' }),
      makeBinding('size', { isVariantSpec: true, name: '尺码', status: 0 }),
      makeBinding('edition', { code: 'edition', isVariantSpec: true }),
    ]);
    expect(dims).toEqual([
      { attributeId: 'color', code: 'color', name: '颜色' },
      { attributeId: 'edition', code: 'edition', name: 'edition' },
    ]);
  });

  it('builds a 42-character temporary sku code from a uuid', () => {
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    const code = buildTemporarySkuCode(uuid);
    expect(code).toBe(`__tmp_${uuid}`);
    expect(code).toHaveLength(42);
    expect(buildTemporarySkuCode(uuid)).not.toBe(
      buildTemporarySkuCode('123e4567-e89b-12d3-a456-426614174001'),
    );
  });
});
