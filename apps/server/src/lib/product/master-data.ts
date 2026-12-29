import {
  INT32_MAX,
  INT32_MIN,
  normalizeUuid,
  parseNormalizedNumericInput,
} from './spec.js';
import { MAX_CATEGORY_LEVEL } from './template.js';

export const MAX_TEMPLATE_BINDINGS = 200;

// ==================== 类目树 ====================

export interface CategoryTreeInput {
  ancestorIds: string[];
  iconKey: string;
  iconUrl: string;
  id: string;
  isLeaf: boolean;
  level: number;
  name: string;
  parentId: null | string;
  slug: string;
  sort: number;
  status: number;
}

export interface CategoryTreeNode extends CategoryTreeInput {
  children: CategoryTreeNode[];
}

/** 类目同级排序：sort 升序，其次名称按中文拼音升序 */
export function compareCategorySiblings(
  left: Pick<CategoryTreeInput, 'name' | 'sort'>,
  right: Pick<CategoryTreeInput, 'name' | 'sort'>,
): number {
  return left.sort - right.sort || left.name.localeCompare(right.name, 'zh-CN');
}

function sortCategoryTree(nodes: CategoryTreeNode[]): CategoryTreeNode[] {
  return nodes.toSorted(compareCategorySiblings).map((node) => ({
    ...node,
    children: sortCategoryTree(node.children),
  }));
}

/**
 * 由平铺类目列表构建多级树。根节点与每层子节点均按 sort/name 排序；
 * parentId 为空或指向不存在的父节点时视为根节点。
 */
export function buildCategoryTree(
  nodes: readonly CategoryTreeInput[],
): CategoryTreeNode[] {
  const nodeMap = new Map<string, CategoryTreeNode>(
    nodes.map((node) => [node.id, { ...node, children: [] }]),
  );
  const roots: CategoryTreeNode[] = [];
  for (const node of nodeMap.values()) {
    const parent =
      node.parentId === null || node.parentId === node.id
        ? undefined
        : nodeMap.get(node.parentId);
    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return sortCategoryTree(roots);
}

export interface CategoryPathSource {
  ancestorIds: string[];
  id: string;
  name: string;
}

/**
 * 解析类目从根到自身的名称路径。ancestor_ids 为 [self, parent, ..., root]，
 * 需要反转后映射名称；缺失的祖先名称以空串占位。
 */
export function resolveCategoryPathNames(
  category: CategoryPathSource,
  nameById: ReadonlyMap<string, string>,
): string[] {
  const chain =
    category.ancestorIds.length > 0 ? category.ancestorIds : [category.id];
  return chain
    .toReversed()
    .map((id) => nameById.get(id) ?? (id === category.id ? category.name : ''));
}

// ==================== 类目层级与移动 ====================

export interface CategoryParentRef {
  ancestorIds: string[];
  id: string;
  level: number;
}

export type CategoryPlacementPlan =
  | {
      ancestorIds: string[];
      level: number;
      ok: true;
      parentId: null | string;
    }
  | { error: string; ok: false };

/** 计算新建类目的 level/parentId/ancestorIds，父级已达最大层级时返回错误 */
export function planCategoryPlacement(
  id: string,
  parent: CategoryParentRef | null,
  maxLevel = MAX_CATEGORY_LEVEL,
): CategoryPlacementPlan {
  if (!parent) {
    return { ok: true, parentId: null, level: 1, ancestorIds: [id] };
  }
  if (parent.level >= maxLevel) {
    return { ok: false, error: `分类层级最多 ${maxLevel} 级` };
  }
  return {
    ok: true,
    parentId: parent.id,
    level: parent.level + 1,
    ancestorIds: [id, ...parent.ancestorIds],
  };
}

export interface CategoryMoveNode {
  ancestorIds: string[];
  id: string;
  level: number;
  parentId: null | string;
}

export interface CategoryMoveUpdate {
  ancestorIds: string[];
  id: string;
  level: number;
  parentId: null | string;
}

export type CategoryMovePlan =
  | {
      changed: false;
      descendants: [];
      node: CategoryMoveNode;
      ok: true;
      subtreeIds: string[];
    }
  | {
      changed: true;
      descendants: CategoryMoveUpdate[];
      node: CategoryMoveUpdate;
      ok: true;
      subtreeIds: string[];
    }
  | { error: string; ok: false };

/** 收集类目自身及其全部后代（依赖 ancestor_ids 含自身与所有祖先） */
export function collectCategorySubtree(
  categories: readonly CategoryMoveNode[],
  categoryId: string,
): CategoryMoveNode[] {
  return categories.filter(
    (category) =>
      category.id === categoryId || category.ancestorIds.includes(categoryId),
  );
}

/**
 * 计算类目移动计划：
 * - 与当前父级相同 → no-op；
 * - 目标为自身或后代 → 错误；
 * - 移动后子树超过最大层级 → 错误；
 * - 否则返回节点与全部后代的 level/ancestorIds 更新值（保留后代到节点的路径，再拼接新祖先链）。
 */
export function planCategoryMove(params: {
  categories: readonly CategoryMoveNode[];
  maxLevel?: number;
  newParent: CategoryMoveNode | null;
  node: CategoryMoveNode;
}): CategoryMovePlan {
  const { categories, maxLevel = MAX_CATEGORY_LEVEL, newParent, node } = params;
  const subtree = collectCategorySubtree(categories, node.id);
  const subtreeIds = subtree.map((category) => category.id);
  if (!subtreeIds.includes(node.id)) {
    subtree.push(node);
    subtreeIds.unshift(node.id);
  }

  const targetParentId = newParent ? newParent.id : null;
  if (node.parentId === targetParentId) {
    return { ok: true, changed: false, node, descendants: [], subtreeIds };
  }
  if (
    newParent &&
    (newParent.id === node.id || newParent.ancestorIds.includes(node.id))
  ) {
    return { ok: false, error: '不能移动到自身或子分类下' };
  }

  const newLevel = newParent ? newParent.level + 1 : 1;
  let maxSubtreeLevel = node.level;
  for (const category of subtree) {
    if (category.level > maxSubtreeLevel) {
      maxSubtreeLevel = category.level;
    }
  }
  if (newLevel + (maxSubtreeLevel - node.level) > maxLevel) {
    return {
      ok: false,
      error: `移动后分类层级将超过 ${maxLevel} 级`,
    };
  }

  const newAncestors = newParent ? newParent.ancestorIds : [];
  const movedNode: CategoryMoveUpdate = {
    id: node.id,
    parentId: targetParentId,
    level: newLevel,
    ancestorIds: [node.id, ...newAncestors],
  };
  const descendants: CategoryMoveUpdate[] = subtree
    .filter((category) => category.id !== node.id)
    .map((category) => {
      const nodeIndex = category.ancestorIds.indexOf(node.id);
      const prefix =
        nodeIndex === -1
          ? [category.id, node.id]
          : category.ancestorIds.slice(0, nodeIndex + 1);
      return {
        id: category.id,
        parentId: category.parentId,
        level: newLevel + (category.level - node.level),
        ancestorIds: [...prefix, ...newAncestors],
      };
    });

  return { ok: true, changed: true, node: movedNode, descendants, subtreeIds };
}

// ==================== 类目属性模板绑定 ====================

export interface CategoryTemplateBindingInput {
  attributeId: string;
  isFilterable: boolean;
  isRequired: boolean;
  isSearchable: boolean;
  isVariantSpec: boolean;
  sort: number;
}

export type TemplateBindingNormalizationResult =
  | { bindings: CategoryTemplateBindingInput[]; ok: true }
  | { error: string; ok: false };

/** 校验模板绑定载荷：数量上限、attributeId 去重、sort 为 int32 整数，并输出规范化副本 */
export function normalizeTemplateBindings(
  bindings: readonly CategoryTemplateBindingInput[],
  maxBindings = MAX_TEMPLATE_BINDINGS,
): TemplateBindingNormalizationResult {
  if (bindings.length > maxBindings) {
    return {
      ok: false,
      error: `绑定属性数量不能超过 ${maxBindings} 个`,
    };
  }
  const seen = new Set<string>();
  const normalized: CategoryTemplateBindingInput[] = [];
  for (const binding of bindings) {
    const attributeId = normalizeUuid(binding.attributeId);
    if (seen.has(attributeId)) {
      return { ok: false, error: '属性重复' };
    }
    if (!Number.isInteger(binding.sort)) {
      return { ok: false, error: '排序值必须为整数' };
    }
    if (binding.sort < INT32_MIN || binding.sort > INT32_MAX) {
      return { ok: false, error: '排序值超出范围' };
    }
    seen.add(attributeId);
    normalized.push({
      attributeId,
      isRequired: binding.isRequired,
      isFilterable: binding.isFilterable,
      isSearchable: binding.isSearchable,
      isVariantSpec: binding.isVariantSpec,
      sort: binding.sort,
    });
  }
  return { ok: true, bindings: normalized };
}

export interface TemplateBindingAttributeMeta {
  id: string;
  inputType: string;
  status: number;
  valueSource: string;
}

export type TemplateBindingAttributeValidation =
  | { error: string; ok: false }
  | { ok: true };

/** 只有预设枚举属性可以作为 SKU 规格维度 */
export function isVariantSpecEligible(
  attribute: Pick<TemplateBindingAttributeMeta, 'inputType' | 'valueSource'>,
): boolean {
  return attribute.inputType === 'enum' && attribute.valueSource === 'preset';
}

/**
 * 校验绑定引用的属性全部存在且处于启用状态，且 isVariantSpec=true 的绑定指向预设枚举属性。
 */
export function validateTemplateBindingAttributes(
  bindings: readonly CategoryTemplateBindingInput[],
  attributes: readonly TemplateBindingAttributeMeta[],
): TemplateBindingAttributeValidation {
  const attributeById = new Map(
    attributes.map((attribute) => [normalizeUuid(attribute.id), attribute]),
  );
  for (const binding of bindings) {
    const attribute = attributeById.get(normalizeUuid(binding.attributeId));
    if (!attribute) {
      return { ok: false, error: '属性不存在' };
    }
    if (attribute.status !== 1) {
      return { ok: false, error: '属性已停用，不能绑定到类目模板' };
    }
    if (binding.isVariantSpec && !isVariantSpecEligible(attribute)) {
      return {
        ok: false,
        error: '只有预设枚举属性可以作为 SKU 规格维度',
      };
    }
  }
  return { ok: true };
}

// ==================== 属性预设值 ====================

export interface AttributePresetValueInput {
  numericValue?: null | number | string;
  sort?: number;
  valueText: string;
}

export interface NormalizedAttributePresetValue {
  numericValue: null | string;
  sort: number;
  valueText: string;
}

export type AttributePresetValuesResult =
  | { error: string; ok: false }
  | { ok: true; values: NormalizedAttributePresetValue[] };

export function hasDuplicateAttributeValueText(
  values: readonly Pick<AttributePresetValueInput, 'valueText'>[],
): boolean {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value.valueText)) {
      return true;
    }
    seen.add(value.valueText);
  }
  return false;
}

/**
 * 解析数值输入（number/string/null），转为 numeric(18,4) 范围内保留 4 位小数的数值；
 * 非数字、Infinity/NaN 或越界返回 null。预设值 create/update 与属性批量配置共用。
 */
export function parseAttributeNumericInput(
  value: null | number | string | undefined,
): null | string {
  if (value === null || value === undefined) {
    return null;
  }
  return parseNormalizedNumericInput(value);
}

export const BOOL_PRESET_VALUE_ERROR = '布尔属性预设值只能为 true 或 false';

export function isBoolPresetValueText(valueText: string): boolean {
  return valueText === 'true' || valueText === 'false';
}

export interface AttributePresetValueExisting {
  numericValue: null | string;
  valueText: string;
}

export interface AttributePresetValuePatch {
  numericValue?: null | number | string;
  sort?: number;
  status?: number;
  valueText?: string;
}

export interface AttributePresetValueUpdate {
  numericValue?: null | string;
  sort?: number;
  status?: number;
  valueText?: string;
}

export type AttributePresetValueUpdatePlan =
  | { error: string; ok: false }
  | { ok: true; updates: AttributePresetValueUpdate };

/**
 * 计算属性预设值更新内容：
 * - 数值属性更新 numericValue 时按 numeric(18,4) 校验并归一化；
 * - 数值属性修改 valueText 但未同时提供 numericValue 时拒绝（避免文本与数值漂移）；
 * - 非数值属性强制清空 numericValue；
 * - sort 限定 int32。
 */
export function planAttributePresetValueUpdate(
  inputType: string,
  existing: AttributePresetValueExisting,
  patch: AttributePresetValuePatch,
): AttributePresetValueUpdatePlan {
  const updates: AttributePresetValueUpdate = {};
  if (patch.valueText !== undefined) {
    updates.valueText = patch.valueText;
  }
  if (patch.sort !== undefined) {
    if (!Number.isInteger(patch.sort)) {
      return { ok: false, error: '排序值必须为整数' };
    }
    if (patch.sort < INT32_MIN || patch.sort > INT32_MAX) {
      return { ok: false, error: '排序值超出范围' };
    }
    updates.sort = patch.sort;
  }
  if (patch.status !== undefined) {
    updates.status = patch.status;
  }
  if (
    inputType === 'bool' &&
    !isBoolPresetValueText(patch.valueText ?? existing.valueText)
  ) {
    return { ok: false, error: BOOL_PRESET_VALUE_ERROR };
  }
  if (inputType === 'number') {
    if (patch.numericValue !== undefined) {
      const parsed = parseAttributeNumericInput(patch.numericValue);
      if (parsed === null) {
        return { ok: false, error: '数值属性预设值必须填写数字值' };
      }
      updates.numericValue = parsed;
    } else if (
      patch.valueText !== undefined &&
      patch.valueText !== existing.valueText
    ) {
      return {
        ok: false,
        error: '数值属性修改属性值文本时必须同时提供数字值',
      };
    }
  } else {
    updates.numericValue = null;
  }
  return { ok: true, updates };
}

/**
 * 规范化属性预设值列表：检查 valueText 重复；数值属性要求可解析的 numericValue
 * 并保留 4 位小数（转为 numeric(18,4) 对应的字符串）；其他输入类型 numericValue 置空。
 */
export function normalizeAttributePresetValues(
  inputType: string,
  values: readonly AttributePresetValueInput[],
): AttributePresetValuesResult {
  if (hasDuplicateAttributeValueText(values)) {
    return { ok: false, error: '属性值重复' };
  }
  const normalized: NormalizedAttributePresetValue[] = [];
  for (const value of values) {
    const sort = value.sort ?? 0;
    if (!Number.isInteger(sort)) {
      return { ok: false, error: '排序值必须为整数' };
    }
    if (sort < INT32_MIN || sort > INT32_MAX) {
      return { ok: false, error: '排序值超出范围' };
    }
    if (inputType === 'bool' && !isBoolPresetValueText(value.valueText)) {
      return { ok: false, error: BOOL_PRESET_VALUE_ERROR };
    }
    let numericValue: null | string = null;
    if (inputType === 'number') {
      const parsed = parseAttributeNumericInput(value.numericValue);
      if (parsed === null) {
        return {
          ok: false,
          error: '数值属性预设值必须填写数字值',
        };
      }
      numericValue = parsed;
    }
    normalized.push({
      valueText: value.valueText,
      numericValue,
      sort,
    });
  }
  return { ok: true, values: normalized };
}

// ==================== 通用工具 ====================

/** 构造 ILIKE 包含匹配模式，转义 %、_ 与反斜杠 */
export function likeContainsPattern(keyword: string): string {
  const escaped = keyword.replaceAll(/[\\%_]/g, String.raw`\$&`);
  return `%${escaped}%`;
}

export interface PgErrorInfo {
  code: string;
  constraint: null | string;
}

/** 沿 cause 链找到 PostgreSQL 驱动错误（Drizzle 可能把原始错误包在 cause 中） */
export function findPgError(error: unknown): null | PgErrorInfo {
  let current: unknown = error;
  const visited = new Set<unknown>();
  while (typeof current === 'object' && current !== null) {
    if (visited.has(current)) {
      return null;
    }
    visited.add(current);
    const record = current as Record<string, unknown>;
    if (typeof record.code === 'string') {
      return {
        code: record.code,
        constraint:
          typeof record.constraint === 'string' ? record.constraint : null,
      };
    }
    current = record.cause;
  }
  return null;
}

/** 提取 PostgreSQL 驱动错误码（如 23505 唯一冲突、23503 外键冲突） */
export function getPgErrorCode(error: unknown): null | string {
  return findPgError(error)?.code ?? null;
}

/** 提取 PostgreSQL 唯一冲突对应的约束名（如 product_slug_unique） */
export function getPgErrorConstraint(error: unknown): null | string {
  return findPgError(error)?.constraint ?? null;
}

export function isUniqueViolation(error: unknown): boolean {
  return getPgErrorCode(error) === '23505';
}

export function isForeignKeyViolation(error: unknown): boolean {
  return getPgErrorCode(error) === '23503';
}
