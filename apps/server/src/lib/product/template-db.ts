import type { AppDatabase } from '../../db/client.js';
import type { CategoryChainNode } from './template.js';

import { eq, inArray } from 'drizzle-orm';

import {
  productAttribute,
  productCategory,
  productCategoryAttribute,
} from '../../db/schema.js';
import { resolveCategoryTemplate } from './template.js';

type DbExecutor =
  | AppDatabase
  | Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

/** 类目生效属性模板（已关联属性元数据与生效来源类目） */
export interface EffectiveTemplateBinding {
  attribute: {
    code: string;
    id: string;
    inputType: string;
    name: string;
    status: number;
    unit: string;
    valueSource: string;
  };
  attributeId: string;
  isFilterable: boolean;
  isRequired: boolean;
  isSearchable: boolean;
  isVariantSpec: boolean;
  sort: number;
  sourceCategoryId: string;
}

/**
 * 查询类目沿祖先链合并后的生效属性模板（nearest wins）。
 * 类目不存在时返回 null；返回结果保留全部属性（包括已停用属性），
 * 由调用方按自身场景决定是否过滤 attribute.status === 1。
 */
export async function loadEffectiveCategoryTemplate(
  db: DbExecutor,
  categoryId: string,
): Promise<EffectiveTemplateBinding[] | null> {
  const [category] = await db
    .select({ ancestorIds: productCategory.ancestorIds })
    .from(productCategory)
    .where(eq(productCategory.id, categoryId))
    .limit(1);
  if (!category) {
    return null;
  }
  const chainIds = category.ancestorIds;
  if (chainIds.length === 0) {
    return [];
  }
  const rows = await db
    .select({
      attributeId: productCategoryAttribute.attributeId,
      categoryId: productCategoryAttribute.categoryId,
      isFilterable: productCategoryAttribute.isFilterable,
      isRequired: productCategoryAttribute.isRequired,
      isSearchable: productCategoryAttribute.isSearchable,
      isVariantSpec: productCategoryAttribute.isVariantSpec,
      sort: productCategoryAttribute.sort,
      attrCode: productAttribute.code,
      attrId: productAttribute.id,
      attrInputType: productAttribute.inputType,
      attrName: productAttribute.name,
      attrStatus: productAttribute.status,
      attrUnit: productAttribute.unit,
      attrValueSource: productAttribute.valueSource,
    })
    .from(productCategoryAttribute)
    .innerJoin(
      productAttribute,
      eq(productAttribute.id, productCategoryAttribute.attributeId),
    )
    .where(inArray(productCategoryAttribute.categoryId, chainIds));

  const byCategory = new Map<string, CategoryChainNode['bindings']>();
  const attrMeta = new Map<string, EffectiveTemplateBinding['attribute']>();
  for (const row of rows) {
    attrMeta.set(row.attributeId, {
      id: row.attrId,
      code: row.attrCode,
      name: row.attrName,
      inputType: row.attrInputType,
      unit: row.attrUnit,
      valueSource: row.attrValueSource,
      status: row.attrStatus,
    });
    const list = byCategory.get(row.categoryId) ?? [];
    list.push({
      attributeId: row.attributeId,
      isFilterable: row.isFilterable,
      isRequired: row.isRequired,
      isSearchable: row.isSearchable,
      isVariantSpec: row.isVariantSpec,
      sort: row.sort,
    });
    byCategory.set(row.categoryId, list);
  }

  // ancestor_ids 形如 [self, parent, ..., root]：链顺序即 [叶子..根]
  const chains: CategoryChainNode[] = chainIds.map((id) => ({
    categoryId: id,
    bindings: byCategory.get(id) ?? [],
  }));
  return resolveCategoryTemplate(chains).map((binding) => ({
    ...binding,
    attribute: attrMeta.get(binding.attributeId) ?? {
      id: binding.attributeId,
      code: '',
      name: '',
      inputType: 'enum',
      unit: '',
      valueSource: 'preset',
      status: 0,
    },
  }));
}
