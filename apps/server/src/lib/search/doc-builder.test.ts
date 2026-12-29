import type { SpuDocAttributeValue, SpuDocInput } from './doc-builder.js';

import { describe, expect, it } from 'vitest';

import { buildSpuSearchDocument } from './doc-builder.js';

const BASE_PRODUCT: SpuDocInput['product'] = {
  id: 'product-1',
  spuCode: 'SPU-1',
  slug: 'test-phone',
  name: '测试手机',
  subtitle: '副标题',
  description: '商品描述',
  brandId: 'brand-default',
  categoryId: 'cat-leaf',
  salesCount: 7,
  status: 1,
  createdAt: new Date('2025-01-02T03:04:05.000Z'),
  updatedAt: new Date('2025-02-03T04:05:06.000Z'),
};

function makeInput(overrides: Partial<SpuDocInput> = {}): SpuDocInput {
  return {
    product: BASE_PRODUCT,
    brand: {
      id: 'brand-default',
      name: '品牌',
      slug: 'brand',
    },
    category: {
      id: 'cat-leaf',
      name: 'T恤',
      slug: 'tshirt',
      ancestorIds: ['cat-parent', 'cat-root'],
    },
    categoryNameById: { 'cat-parent': '男装', 'cat-root': '服饰' },
    categorySlugById: { 'cat-parent': 'menswear', 'cat-root': 'clothing' },
    attributeValues: [],
    skus: [
      {
        id: 'sku-1',
        skuCode: 'SKU-1',
        price: 10.5,
        stock: 2,
        specKey: 'color=1',
      },
    ],
    mainImageKey: 'public/products/main.jpg',
    ...overrides,
  };
}

function buildDoc(input: SpuDocInput): Record<string, unknown> {
  const doc = buildSpuSearchDocument(input);
  if (doc === null) {
    throw new Error('expected search document');
  }
  return doc;
}

const ATTRIBUTE_VALUES: SpuDocAttributeValue[] = [
  {
    attributeId: 'attr-color',
    code: 'color',
    name: '颜色',
    inputType: 'enum',
    valueId: 'v-red',
    valueText: '红色',
  },
  {
    attributeId: 'attr-color',
    code: 'color',
    name: '颜色',
    inputType: 'enum',
    valueId: 'v-red',
    valueText: '红色',
  },
  {
    attributeId: 'attr-color',
    code: 'color',
    name: '颜色',
    inputType: 'enum',
    valueId: 'v-blue',
    valueText: '蓝色',
  },
  {
    attributeId: 'attr-tags',
    code: 'tags',
    name: '标签',
    inputType: 'multi_enum',
    valueId: 't-summer',
    valueText: '夏季',
  },
  {
    attributeId: 'attr-tags',
    code: 'tags',
    name: '标签',
    inputType: 'multi_enum',
    valueId: 't-short',
    valueText: '短袖',
  },
  {
    attributeId: 'attr-new',
    code: 'is_new',
    name: '新品',
    inputType: 'bool',
    valueText: 'true',
  },
  {
    attributeId: 'attr-new',
    code: 'is_new',
    name: '新品',
    inputType: 'bool',
    valueText: 'true',
  },
  {
    attributeId: 'attr-material',
    code: 'material',
    name: '材质',
    inputType: 'text',
    valueText: '纯棉',
  },
  {
    attributeId: 'attr-capacity',
    code: 'capacity',
    name: '容量',
    inputType: 'number',
    valueText: '128',
    numericValue: 128,
  },
  {
    attributeId: 'attr-capacity',
    code: 'capacity',
    name: '容量',
    inputType: 'number',
    valueText: '256',
    numericValue: null,
  },
  {
    attributeId: 'attr-capacity',
    code: 'capacity',
    name: '容量',
    inputType: 'number',
    valueText: '64',
    numericValue: 64,
  },
  {
    attributeId: 'attr-capacity',
    code: 'capacity',
    name: '容量',
    inputType: 'number',
    valueText: 'not-a-number',
    numericValue: null,
  },
];

describe('buildSpuSearchDocument', () => {
  it('returns null when product is not on sale', () => {
    const input = makeInput({
      product: { ...BASE_PRODUCT, status: 0 },
    });
    expect(buildSpuSearchDocument(input)).toBeNull();
  });

  it('returns null when there are no active skus', () => {
    expect(buildSpuSearchDocument(makeInput({ skus: [] }))).toBeNull();
  });

  it('builds core fields, single brand and expanded category ancestors', () => {
    const doc = buildDoc(
      makeInput({
        category: {
          id: 'cat-leaf',
          name: 'T恤',
          slug: 'tshirt',
          ancestorIds: ['cat-parent', 'cat-root', 'cat-parent'],
        },
        skus: [
          {
            id: 'sku-1',
            skuCode: 'SKU-1',
            price: 10.5,
            stock: 2,
            specKey: 'color=red',
          },
          {
            id: 'sku-2',
            skuCode: 'SKU-2',
            price: 20,
            stock: 3,
            specKey: 'color=blue',
          },
          {
            id: 'sku-3',
            skuCode: 'SKU-3',
            price: 15,
            stock: 0,
            specKey: 'color=red',
          },
          {
            id: 'sku-4',
            skuCode: 'SKU-4',
            price: 12,
            stock: 1,
            specKey: '',
          },
        ],
      }),
    );

    expect(doc.id).toBe('product-1');
    expect(doc.spu_code).toBe('SPU-1');
    expect(doc.slug).toBe('test-phone');
    expect(doc.name).toBe('测试手机');
    expect(doc.subtitle).toBe('副标题');
    expect(doc.description).toBe('商品描述');
    expect(doc.brand_id).toBe('brand-default');
    expect(doc.brand_name).toBe('品牌');
    expect(doc.brand_slug).toBe('brand');
    expect(doc.category_id).toBe('cat-leaf');
    expect(doc.category_name).toBe('T恤');
    expect(doc.category_slug).toBe('tshirt');
    expect(doc.category_ids).toEqual(['cat-leaf', 'cat-parent', 'cat-root']);
    expect(doc.category_names).toEqual(['T恤', '男装', '服饰']);
    expect(doc.category_slugs).toEqual(['tshirt', 'menswear', 'clothing']);
    expect(doc).not.toHaveProperty('brand_ids');
    expect(doc).not.toHaveProperty('default_brand_id');
    expect(doc).not.toHaveProperty('default_category_id');
    expect(doc.attr_text).toBe('');
    expect(doc.spec_keys).toEqual(['color=red', 'color=blue']);
    expect(doc.min_price).toBe(10.5);
    expect(doc.max_price).toBe(20);
    expect(doc.total_stock).toBe(6);
    expect(doc.sku_count).toBe(4);
    expect(doc.sales_count).toBe(7);
    expect(doc.created_at).toBe(BASE_PRODUCT.createdAt.getTime());
    expect(doc.updated_at).toBe(BASE_PRODUCT.updatedAt.getTime());
    expect(doc.main_image_key).toBe('public/products/main.jpg');
  });

  it('maps attribute values into dynamic fields and unique attr_text', () => {
    const doc = buildDoc(makeInput({ attributeValues: ATTRIBUTE_VALUES }));

    expect(doc.attr_color).toEqual(['红色', '蓝色']);
    expect(doc.attr_tags).toEqual(['夏季', '短袖']);
    expect(doc.attr_is_new).toEqual(['true']);
    expect(doc.attr_capacity_min).toBe(64);
    expect(doc.attr_capacity_max).toBe(256);
    expect(doc.attr_material).toBeUndefined();
    expect(doc.attr_material_min).toBeUndefined();
    expect(doc.attr_text).toBe(
      '红色 蓝色 夏季 短袖 true 纯棉 128 256 64 not-a-number',
    );
  });

  it('omits numeric range fields when no numeric value is parsable', () => {
    const doc = buildDoc(
      makeInput({
        attributeValues: [
          {
            attributeId: 'attr-weight',
            code: 'weight',
            name: '重量',
            inputType: 'number',
            valueText: 'about 1kg',
            numericValue: null,
          },
        ],
      }),
    );
    expect(doc.attr_weight_min).toBeUndefined();
    expect(doc.attr_weight_max).toBeUndefined();
    expect(doc.attr_text).toBe('about 1kg');
  });

  it('falls back to an empty main image key', () => {
    expect(buildDoc(makeInput({ mainImageKey: '' })).main_image_key).toBe('');
  });

  it('handles very large sku and numeric attribute lists', () => {
    const count = 140_000;
    const doc = buildDoc(
      makeInput({
        attributeValues: Array.from({ length: count }, (_, index) => ({
          attributeId: 'attr-capacity',
          code: 'capacity',
          name: '容量',
          inputType: 'number',
          valueText: '',
          numericValue: index + 1,
        })),
        skus: Array.from({ length: count }, (_, index) => ({
          id: `sku-${index}`,
          skuCode: `SKU-${index}`,
          price: index === 1 ? 0.5 : 99,
          stock: 1,
          specKey: '',
        })),
      }),
    );
    expect(doc.attr_capacity_min).toBe(1);
    expect(doc.attr_capacity_max).toBe(count);
    expect(doc.min_price).toBe(0.5);
    expect(doc.max_price).toBe(99);
    expect(doc.total_stock).toBe(count);
    expect(doc.sku_count).toBe(count);
  });

  it('never lets dynamic attributes overwrite attr_text and ignores non-decimal numbers or prototype lookups', () => {
    const doc = buildDoc(
      makeInput({
        attributeValues: [
          {
            attributeId: 'attr-reserved',
            code: 'text',
            name: '文本枚举',
            inputType: 'enum',
            valueText: '示例值',
          },
          {
            attributeId: 'attr-hex',
            code: 'capacity',
            name: '容量',
            inputType: 'number',
            numericValue: null,
            valueText: '0x10',
          },
        ],
        category: {
          ancestorIds: ['toString'],
          id: 'cat-leaf',
          name: 'T恤',
          slug: 'tshirt',
        },
        categoryNameById: {},
        categorySlugById: {},
      }),
    );

    expect(doc.attr_text).toBe('示例值 0x10');
    expect(doc.attr_capacity_min).toBeUndefined();
    expect(doc.attr_capacity_max).toBeUndefined();
    expect(doc.category_names).toEqual(['T恤', '']);
    expect(doc.category_slugs).toEqual(['tshirt', '']);
  });
});
