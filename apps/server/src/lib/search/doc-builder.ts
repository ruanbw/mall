import {
  attrFieldName,
  attrRangeFieldNames,
  parseFiniteNumericInput,
  RESERVED_ATTRIBUTE_SEARCH_FIELDS,
} from '../product/spec.js';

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
  brand: SpuDocBrand;
  category: SpuDocCategory;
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

function buildCategoryFields(input: SpuDocInput): {
  categoryIds: string[];
  categoryNames: string[];
  categorySlugs: string[];
} {
  const resolveName = (id: string): string => {
    const fromMap = Object.hasOwn(input.categoryNameById, id)
      ? input.categoryNameById[id]
      : undefined;
    if (fromMap !== undefined && fromMap.length > 0) {
      return fromMap;
    }
    return id === input.category.id ? input.category.name : '';
  };
  const resolveSlug = (id: string): string => {
    const fromMap = Object.hasOwn(input.categorySlugById, id)
      ? input.categorySlugById[id]
      : undefined;
    if (fromMap !== undefined && fromMap.length > 0) {
      return fromMap;
    }
    return id === input.category.id ? input.category.slug : '';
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

  addCategory(input.category.id);
  for (const ancestorId of input.category.ancestorIds) {
    addCategory(ancestorId);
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
      const field = attrFieldName(code);
      if (texts.length > 0 && !RESERVED_ATTRIBUTE_SEARCH_FIELDS.has(field)) {
        fields[field] = texts;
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
            : parseFiniteNumericInput(entry.valueText);
        if (numeric !== null) {
          numbers.push(numeric);
        }
      }
      if (numbers.length > 0) {
        const rangeFields = attrRangeFieldNames(code);
        let min = numbers[0] ?? 0;
        let max = min;
        for (const numeric of numbers) {
          if (numeric < min) {
            min = numeric;
          }
          if (numeric > max) {
            max = numeric;
          }
        }
        if (!RESERVED_ATTRIBUTE_SEARCH_FIELDS.has(rangeFields.min)) {
          fields[rangeFields.min] = min;
        }
        if (!RESERVED_ATTRIBUTE_SEARCH_FIELDS.has(rangeFields.max)) {
          fields[rangeFields.max] = max;
        }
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

  const { categoryIds, categoryNames, categorySlugs } =
    buildCategoryFields(input);
  let minPrice = input.skus[0]?.price ?? 0;
  let maxPrice = minPrice;
  let totalStock = 0;
  const specKeys: string[] = [];
  const seenSpecKeys = new Set<string>();
  for (const sku of input.skus) {
    totalStock += sku.stock;
    if (sku.price < minPrice) {
      minPrice = sku.price;
    }
    if (sku.price > maxPrice) {
      maxPrice = sku.price;
    }
    if (sku.specKey.length > 0 && !seenSpecKeys.has(sku.specKey)) {
      seenSpecKeys.add(sku.specKey);
      specKeys.push(sku.specKey);
    }
  }

  const dynamicFields = buildDynamicAttributeFields(input.attributeValues);
  return {
    ...dynamicFields,
    id: input.product.id,
    spu_code: input.product.spuCode,
    slug: input.product.slug,
    name: input.product.name,
    subtitle: input.product.subtitle,
    description: input.product.description,
    brand_id: input.product.brandId,
    brand_name: input.brand.name,
    brand_slug: input.brand.slug,
    category_id: input.product.categoryId,
    category_name: input.category.name,
    category_slug: input.category.slug,
    category_ids: categoryIds,
    category_names: categoryNames,
    category_slugs: categorySlugs,
    attr_text: buildAttrText(input.attributeValues),
    spec_keys: specKeys,
    min_price: minPrice,
    max_price: maxPrice,
    total_stock: totalStock,
    sku_count: input.skus.length,
    sales_count: input.product.salesCount,
    created_at: input.product.createdAt.getTime(),
    updated_at: input.product.updatedAt.getTime(),
    main_image_key: input.mainImageKey ?? '',
  };
}
