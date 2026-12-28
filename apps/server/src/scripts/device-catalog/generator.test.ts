import { describe, expect, it } from 'vitest';

import {
  ATTRIBUTE_DEFS,
  BRAND_DEFS,
  CATEGORY_DEFS,
  displayAttributeValue,
  generateCatalog,
  getAttributeDef,
  validateCatalog,
} from './generator.js';

const dataset = generateCatalog();

describe('device catalog generator', () => {
  it('produces a valid catalog without validation errors', () => {
    expect(validateCatalog(dataset)).toEqual([]);
  });

  it('rejects non-finite SKU cost prices', () => {
    const mutated = structuredClone(dataset);
    const [product] = mutated.products;
    const [sku] = product?.skus ?? [];
    expect(product).toBeDefined();
    expect(sku).toBeDefined();
    if (!product || !sku) {
      return;
    }
    sku.costPrice = Number.NaN;
    expect(validateCatalog(mutated)).toContain(
      `${product.spuCode} ${product.name}：SKU ${sku.skuCode} 市场价或成本价不合理`,
    );
  });

  it('has the expected volume and category split', () => {
    expect(dataset.products).toHaveLength(100);
    expect(dataset.summary).toMatchObject({
      maxPrice: 16_599,
      minPrice: 999,
      totalProducts: 100,
      totalSkus: 1014,
      totalStock: 90_097,
    });
    expect(
      dataset.summary.categories.map((category) => ({
        key: category.key,
        products: category.products,
        skus: category.skus,
      })),
    ).toEqual([
      { key: 'phone', products: 40, skus: 358 },
      { key: 'tablet', products: 30, skus: 416 },
      { key: 'laptop', products: 30, skus: 240 },
    ]);
    expect(
      dataset.summary.brands.map((brand) => [brand.key, brand.products]),
    ).toEqual([
      ['xinglan', 17],
      ['qinghe', 18],
      ['yuanshan', 17],
      ['jizhou', 16],
      ['yunfan', 16],
      ['songjian', 16],
    ]);
  });

  it('keeps SPU codes, slugs, SKU codes and spec combinations unique', () => {
    const spuCodes = new Set(
      dataset.products.map((product) => product.spuCode),
    );
    const slugs = new Set(dataset.products.map((product) => product.slug));
    const names = new Set(dataset.products.map((product) => product.name));
    const skuCodes = new Set(
      dataset.products.flatMap((product) =>
        product.skus.map((sku) => sku.skuCode),
      ),
    );
    const skuCount = dataset.products.reduce(
      (total, product) => total + product.skuCount,
      0,
    );
    expect(spuCodes.size).toBe(100);
    expect(slugs.size).toBe(100);
    expect(names.size).toBe(100);
    expect(skuCodes.size).toBe(skuCount);
    for (const product of dataset.products) {
      const keys = product.skus.map((sku) =>
        Object.entries(sku.specs)
          .toSorted(([left], [right]) => left.localeCompare(right))
          .map(([code, value]) => `${code}=${value}`)
          .join('|'),
      );
      expect(new Set(keys).size).toBe(product.skus.length);
    }
  });

  it('covers every template attribute with coherent SKU variants', () => {
    expect(CATEGORY_DEFS).toHaveLength(3);
    expect(BRAND_DEFS).toHaveLength(6);
    expect(ATTRIBUTE_DEFS).toHaveLength(37);
    for (const product of dataset.products) {
      const category = CATEGORY_DEFS.find(
        (item) => item.key === product.categoryKey,
      );
      expect(category).toBeDefined();
      const expectedSpuCodes = category?.template
        .filter((binding) => !binding.isVariantSpec)
        .map((binding) => binding.code)
        .toSorted();
      const expectedVariantCodes = category?.template
        .filter((binding) => binding.isVariantSpec)
        .map((binding) => binding.code)
        .toSorted();
      expect(
        product.attributes.map((attribute) => attribute.code).toSorted(),
      ).toEqual(expectedSpuCodes);
      expect(
        product.variants.map((variant) => variant.code).toSorted(),
      ).toEqual(expectedVariantCodes);
      for (const variant of product.variants) {
        const def = getAttributeDef(variant.code);
        expect(variant.name).toBe(def.name);
        for (const value of variant.values) {
          expect(def.values).toContain(value);
        }
      }
      for (const attribute of product.attributes) {
        const def = getAttributeDef(attribute.code);
        expect(attribute.name).toBe(def.name);
        expect(attribute.inputType).toBe(def.inputType);
        expect(attribute.valueSource).toBe(def.valueSource);
        expect(attribute.values.length).toBeGreaterThan(0);
        expect(attribute.values.length > 1).toBe(
          def.inputType === 'multi_enum',
        );
        expect(displayAttributeValue(attribute).length).toBeGreaterThan(0);
      }
    }
  });

  it('keeps SKU prices, costs and stock consistent', () => {
    for (const product of dataset.products) {
      const prices = product.skus.map((sku) => sku.price);
      expect(product.minPrice).toBe(Math.min(...prices));
      expect(product.maxPrice).toBe(Math.max(...prices));
      expect(product.marketPriceMin).toBe(
        Math.min(...product.skus.map((sku) => sku.marketPrice)),
      );
      expect(product.marketPriceMax).toBe(
        Math.max(...product.skus.map((sku) => sku.marketPrice)),
      );
      expect(product.totalStock).toBe(
        product.skus.reduce((total, sku) => total + sku.stock, 0),
      );
      for (const sku of product.skus) {
        expect(sku.price).toBeGreaterThan(0);
        expect(sku.marketPrice).toBeGreaterThan(sku.price);
        expect(sku.costPrice).toBeGreaterThan(0);
        expect(sku.costPrice).toBeLessThan(sku.price);
        expect(Number.isInteger(sku.stock)).toBe(true);
        expect(sku.stock).toBeGreaterThan(0);
      }
      expect(product.detailHtml).toContain('<h3>核心参数</h3>');
      expect(product.detailHtml).toContain('商城演示数据');
      expect(product.subtitle.length).toBeLessThanOrEqual(255);
      expect(product.description.length).toBeGreaterThan(60);
    }
    const first = dataset.products[0];
    expect(first).toMatchObject({
      categoryKey: 'phone',
      name: '星澜 Aurora X1',
      skuCount: 12,
      slug: 'xing-lan-aurora-x1',
      spuCode: 'DEV-PH-001',
    });
    expect(first?.minPrice).toBe(4299);
    const firstTablet = dataset.products.find(
      (product) => product.categoryKey === 'tablet',
    );
    expect(firstTablet).toMatchObject({
      categoryKey: 'tablet',
      skuCount: 16,
      spuCode: 'DEV-TB-001',
    });
    const firstLaptop = dataset.products.find(
      (product) => product.categoryKey === 'laptop',
    );
    expect(firstLaptop).toMatchObject({
      categoryKey: 'laptop',
      skuCount: 8,
      spuCode: 'DEV-LT-001',
    });
  });
});
