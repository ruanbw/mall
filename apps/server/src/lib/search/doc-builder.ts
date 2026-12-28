import { attrFieldName, attrRangeFieldNames } from '../product/spec.js';

export interface SpuDocCategory {
  id: string;
  name: string;
  slug: string;
  ancestorIds: string[];
}

export interface SpuDocBrand {
  id: string;
  name: string;
  slug: string;
}

export interface SpuDocAttributeValue {
  attributeId: string;
  code: string;
  name: string;
  inputType: string;
  valueId?: null | string;
  valueText: string;
  numericValue?: null | number;
}

export interface SpuDocSku {
  id: string;
  skuCode: string;
  price: number;
  stock: number;
  specKey: string;
}

export interface SpuDocInput {
  product: {
    id: string;
    spuCode: string;
    slug: string;
    name: string;
    subtitle: string;
    description: string;
    brandId: string;
    categoryId: string;
    salesCount: number;
    status: number;
    createdAt: Date;
    updatedAt: Date;
  };
  defaultBrand: SpuDocBrand;
  extraBrands: SpuDocBrand[];
  defaultCategory: SpuDocCategory;
  extraCategories: SpuDocCategory[];
  categoryNameById: Record<string, string>;
  categorySlugById: Record<string, string>;
  attributeValues: SpuDocAttributeValue[];
  skus: SpuDocSku[];
  mainImageKey: string;
}

interface AttributeGroup {
  entries: SpuDocAttributeValue[];
  inputType: string;
}

function buildBrandFields(input: SpuDocInput): {
  brandIds: string[];
  brandNames: string[];
  brandSlugs: string[];
} {
  const seen = new Set<string>();
  const brandIds: string[] = [];
  const brandNames: string[] = [];
  const brandSlugs: string[] = [];
  for (const brand of [input.defaultBrand, ...input.extraBrands]) {
    if (seen.has(brand.id)) {
      continue;
    }
    seen.add(brand.id);
    brandIds.push(brand.id);
    brandNames.push(brand.name);
    brandSlugs.push(brand.slug);
  }
  return { brandIds, brandNames, brandSlugs };
}

function buildCategoryFields(input: SpuDocInput): {
  categoryIds: string[];
  categoryNames: string[];
  categorySlugs: string[];
} {
  const selfNames = new Map<string, string>();
  const selfSlugs = new Map<string, string>();
  for (const category of [input.defaultCategory, ...input.extraCategories]) {
    selfNames.set(category.id, category.name);
    selfSlugs.set(category.id, category.slug);
  }
  const resolveName = (id: string): string => {
    const fromMap = input.categoryNameById[id];
    if (fromMap !== undefined && fromMap.length > 0) {
      return fromMap;
    }
    return selfNames.get(id) ?? '';
  };
  const resolveSlug = (id: string): string => {
    const fromMap = input.categorySlugById[id];
    if (fromMap !== undefined && fromMap.length > 0) {
      return fromMap;
    }
    return selfSlugs.get(id) ?? '';
  };

  const seen = new Set<string>();
  const categoryIds: string[] = [];
  const categoryNames: string[] = [];
  const categorySlugs: string[] = [];
  const addCategory = (id: string): void => {
    if (id.length === 0 || seen.has(id)) {
      return;
    }
    seen.add(id);
    categoryIds.push(id);
    categoryNames.push(resolveName(id));
    categorySlugs.push(resolveSlug(id));
  };

  for (const category of [input.defaultCategory, ...input.extraCategories]) {
    addCategory(category.id);
    for (const ancestorId of category.ancestorIds) {
      addCategory(ancestorId);
    }
  }
  return { categoryIds, categoryNames, categorySlugs };
}

function buildAttrText(values: SpuDocAttributeValue[]): string {
  const seen = new Set<string>();
  const texts: string[] = [];
  for (const value of values) {
    const text = value.valueText.trim();
    if (text.length === 0 || seen.has(text)) {
      continue;
    }
    seen.add(text);
    texts.push(text);
  }
  return texts.join(' ');
}

function parseFiniteNumber(value: string): null | number {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function buildDynamicAttributeFields(
  values: SpuDocAttributeValue[],
): Record<string, unknown> {
  const groups = new Map<string, AttributeGroup>();
  for (const value of values) {
    const existing = groups.get(value.code);
    if (existing === undefined) {
      groups.set(value.code, {
        entries: [value],
        inputType: value.inputType,
      });
    } else {
      existing.entries.push(value);
    }
  }

  const fields: Record<string, unknown> = {};
  for (const [code, group] of groups) {
    if (
      group.inputType === 'enum' ||
      group.inputType === 'multi_enum' ||
      group.inputType === 'bool'
    ) {
      const seen = new Set<string>();
      const texts: string[] = [];
      for (const entry of group.entries) {
        const text = entry.valueText.trim();
        if (text.length === 0 || seen.has(text)) {
          continue;
        }
        seen.add(text);
        texts.push(text);
      }
      if (texts.length > 0) {
        fields[attrFieldName(code)] = texts;
      }
      continue;
    }
    if (group.inputType === 'number') {
      const numbers: number[] = [];
      for (const entry of group.entries) {
        const numeric =
          typeof entry.numericValue === 'number' &&
          Number.isFinite(entry.numericValue)
            ? entry.numericValue
            : parseFiniteNumber(entry.valueText);
        if (numeric !== null) {
          numbers.push(numeric);
        }
      }
      if (numbers.length > 0) {
        const rangeFields = attrRangeFieldNames(code);
        fields[rangeFields.min] = Math.min(...numbers);
        fields[rangeFields.max] = Math.max(...numbers);
      }
    }
    // text 属性不生成动态字段，仅参与 attr_text
  }
  return fields;
}

/**
 * 由商品聚合输入生成 Meilisearch 文档。
 * 商品非在售（status !== 1）或无可用 SKU 时返回 null（调用方应删除索引文档）。
 */
export function buildSpuSearchDocument(
  input: SpuDocInput,
): null | Record<string, unknown> {
  if (input.product.status !== 1 || input.skus.length === 0) {
    return null;
  }

  const { brandIds, brandNames, brandSlugs } = buildBrandFields(input);
  const { categoryIds, categoryNames, categorySlugs } =
    buildCategoryFields(input);
  const prices = input.skus.map((sku) => sku.price);
  let totalStock = 0;
  const specKeys: string[] = [];
  const seenSpecKeys = new Set<string>();
  for (const sku of input.skus) {
    totalStock += sku.stock;
    if (sku.specKey.length > 0 && !seenSpecKeys.has(sku.specKey)) {
      seenSpecKeys.add(sku.specKey);
      specKeys.push(sku.specKey);
    }
  }

  const dynamicFields = buildDynamicAttributeFields(input.attributeValues);
  return {
    id: input.product.id,
    spu_code: input.product.spuCode,
    slug: input.product.slug,
    name: input.product.name,
    subtitle: input.product.subtitle,
    description: input.product.description,
    default_brand_id: input.product.brandId,
    default_brand_name: input.defaultBrand.name,
    default_brand_slug: input.defaultBrand.slug,
    brand_ids: brandIds,
    brand_names: brandNames,
    brand_slugs: brandSlugs,
    default_category_id: input.product.categoryId,
    default_category_name: input.defaultCategory.name,
    default_category_slug: input.defaultCategory.slug,
    category_ids: categoryIds,
    category_names: categoryNames,
    category_slugs: categorySlugs,
    attr_text: buildAttrText(input.attributeValues),
    spec_keys: specKeys,
    min_price: Math.min(...prices),
    max_price: Math.max(...prices),
    total_stock: totalStock,
    sku_count: input.skus.length,
    sales_count: input.product.salesCount,
    created_at: input.product.createdAt.getTime(),
    updated_at: input.product.updatedAt.getTime(),
    main_image_key: input.mainImageKey ?? '',
    ...dynamicFields,
  };
}
