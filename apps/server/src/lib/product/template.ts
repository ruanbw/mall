export const MAX_CATEGORY_LEVEL = 4;

export interface CategoryAttributeBinding {
  attributeId: string;
  isFilterable: boolean;
  isRequired: boolean;
  isSearchable: boolean;
  isVariantSpec: boolean;
  sort: number;
}

export interface CategoryChainNode {
  bindings: CategoryAttributeBinding[];
  categoryId: string;
}

/**
 * 合并类目属性模板：chains 按 [叶子, 父, ..., 根] 顺序传入，
 * 同一 attributeId 以离叶子最近（更具体）的类目配置为准（nearest wins）。
 */
export function mergeCategoryTemplate(
  chains: CategoryChainNode[],
): Map<string, CategoryAttributeBinding> {
  const merged = new Map<string, CategoryAttributeBinding>();
  // 从根到叶覆盖写入，最终保留叶子侧配置
  for (const node of chains.toReversed()) {
    for (const binding of node.bindings) {
      merged.set(binding.attributeId, binding);
    }
  }
  return merged;
}

/** 模板按 sort 升序、attributeId 兜底排序，输出稳定顺序 */
export function sortTemplateBindings(
  template: Map<string, CategoryAttributeBinding>,
): CategoryAttributeBinding[] {
  return [...template.values()].toSorted(
    (left, right) =>
      left.sort - right.sort ||
      left.attributeId.localeCompare(right.attributeId),
  );
}

/** 带生效来源类目的合并结果（sourceCategoryId 为最终生效的那一层类目） */
export interface ResolvedCategoryBinding extends CategoryAttributeBinding {
  sourceCategoryId: string;
}

/**
 * 沿祖先链合并类目属性模板，返回排序后的生效绑定列表。
 * chains 按 [叶子, 父, ..., 根] 传入，同一 attributeId 以离叶子最近的配置为准。
 */
export function resolveCategoryTemplate(
  chains: CategoryChainNode[],
): ResolvedCategoryBinding[] {
  const merged = new Map<string, ResolvedCategoryBinding>();
  for (const node of chains.toReversed()) {
    for (const binding of node.bindings) {
      merged.set(binding.attributeId, {
        ...binding,
        sourceCategoryId: node.categoryId,
      });
    }
  }
  return [...merged.values()].toSorted(
    (left, right) =>
      left.sort - right.sort ||
      left.attributeId.localeCompare(right.attributeId),
  );
}

/** 模板中的 SKU 规格维度属性（isVariantSpec=true） */
export function variantSpecBindings(
  template: Map<string, CategoryAttributeBinding>,
): CategoryAttributeBinding[] {
  return sortTemplateBindings(template).filter(
    (binding) => binding.isVariantSpec,
  );
}
