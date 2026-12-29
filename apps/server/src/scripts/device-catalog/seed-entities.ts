import type {
  AttributeDef,
  BrandKey,
  CategoryKey,
  InputType,
  ValueSource,
} from './generator.js';

import { ATTRIBUTE_DEFS, BRAND_DEFS, CATEGORY_DEFS } from './generator.js';

export interface ApiAttributeValue {
  id: string;
  valueText: string;
  numericValue: null | string;
  sort: number;
  status: number;
}

export interface ApiAttribute {
  id: string;
  code: string;
  name: string;
  inputType: InputType;
  valueSource: ValueSource;
  unit: string;
  status: number;
  values: ApiAttributeValue[];
}

export interface SeedApiClient {
  request<T>(
    method: string,
    path: string,
    body?: unknown,
    withAuth?: boolean,
  ): Promise<T>;
}

interface ApiPaged<T> {
  items: T[];
  total: number;
}

interface ApiAttributeListItem {
  id: string;
  code: string;
  name: string;
  inputType: InputType;
  valueSource: ValueSource;
  unit: string;
  status: number;
}

interface ApiBrandListItem {
  id: string;
  name: string;
  slug: string;
  status: number;
}

export interface ApiCategoryNode {
  id: string;
  name: string;
  slug: string;
  parentId: null | string;
  isLeaf: boolean;
  status: number;
  children?: ApiCategoryNode[];
}

const PAGE_SIZE = 100;
const MAX_PAGES = 1000;

export async function fetchAllPages<T>(
  api: SeedApiClient,
  path: string,
): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const data = await api.request<ApiPaged<T>>(
      'GET',
      `${path}?page=${page}&pageSize=${PAGE_SIZE}`,
    );
    if (
      !Array.isArray(data.items) ||
      !Number.isSafeInteger(data.total) ||
      data.total < 0
    ) {
      throw new Error(`分页获取 ${path} 返回的分页数据无效`);
    }
    for (const item of data.items) {
      items.push(item);
    }
    if (items.length >= data.total) {
      return items;
    }
    if (data.items.length === 0) {
      throw new Error(
        `分页获取 ${path} 在第 ${page} 页提前结束，仅获取 ${items.length}/${data.total} 条`,
      );
    }
    if (data.items.length < PAGE_SIZE) {
      throw new Error(
        `分页获取 ${path} 在第 ${page} 页仅返回 ${data.items.length}/${PAGE_SIZE} 条，继续翻页会遗漏数据`,
      );
    }
  }
  throw new Error(`分页获取 ${path} 超过最大页数`);
}

function assertAttributeDefinitionMatches(
  existing: ApiAttributeListItem,
  def: AttributeDef,
): void {
  if (
    existing.inputType !== def.inputType ||
    existing.valueSource !== def.valueSource
  ) {
    throw new Error(
      `属性 ${def.code} 已存在，但类型（${existing.inputType}/${existing.valueSource}）与数据集定义（${def.inputType}/${def.valueSource}）不一致`,
    );
  }
  if (existing.name !== def.name || existing.unit !== def.unit) {
    throw new Error(
      `属性 ${def.code} 已存在，但名称或单位与数据集定义不一致：${existing.name}/${existing.unit}`,
    );
  }
}

export async function ensureAttributes(
  api: SeedApiClient,
): Promise<Map<string, ApiAttribute>> {
  // 后台列表接口返回全部属性（含禁用项及 status），避免选项接口过滤禁用项后误判为缺失
  const initial = await fetchAllPages<ApiAttributeListItem>(
    api,
    '/product/attributes',
  );
  const initialByCode = new Map(
    initial.map((attribute) => [attribute.code, attribute]),
  );
  const details = new Map<string, ApiAttribute>();
  let createdCount = 0;
  let addedValueCount = 0;

  for (const def of ATTRIBUTE_DEFS) {
    const existing = initialByCode.get(def.code);
    if (!existing) {
      const created = await api.request<ApiAttribute>(
        'POST',
        '/product/attributes',
        {
          code: def.code,
          inputType: def.inputType,
          name: def.name,
          status: 1,
          unit: def.unit,
          valueSource: def.valueSource,
          values:
            def.valueSource === 'preset'
              ? def.values.map((valueText, index) => ({
                  sort: index + 1,
                  valueText,
                }))
              : [],
        },
      );
      details.set(def.code, created);
      createdCount += 1;
      continue;
    }
    assertAttributeDefinitionMatches(existing, def);
    if (existing.status !== 1) {
      throw new Error(
        `属性 ${def.code} 已存在但处于禁用状态，请先启用后再导入`,
      );
    }
    // 详情接口返回该属性的全部预设值（含禁用项及 status），用于识别被禁用的预设值
    let detail = await api.request<ApiAttribute>(
      'GET',
      `/product/attributes/${existing.id}`,
    );
    const existingValues = new Map(
      detail.values.map((value) => [value.valueText, value]),
    );
    for (const [index, valueText] of def.values.entries()) {
      const value = existingValues.get(valueText);
      if (value) {
        if (value.status !== 1) {
          throw new Error(
            `属性 ${def.code} 的预设值「${valueText}」处于禁用状态，请先启用后再导入`,
          );
        }
        continue;
      }
      const createdValue = await api.request<ApiAttributeValue>(
        'POST',
        `/product/attributes/${existing.id}/values`,
        {
          sort: index + 1,
          status: 1,
          valueText,
        },
      );
      detail = { ...detail, values: [...detail.values, createdValue] };
      existingValues.set(valueText, createdValue);
      addedValueCount += 1;
    }
    details.set(def.code, detail);
  }

  if (createdCount > 0 || addedValueCount > 0) {
    console.log(
      `[device-catalog] 属性准备完成：新建 ${createdCount} 个属性、补充 ${addedValueCount} 个预设值`,
    );
  } else {
    console.log('[device-catalog] 属性已就绪，无需新建');
  }

  for (const def of ATTRIBUTE_DEFS) {
    const attribute = details.get(def.code);
    if (!attribute) {
      throw new Error(`属性 ${def.code} 未出现在属性列表中`);
    }
    if (attribute.status !== 1) {
      throw new Error(
        `属性 ${def.code} 已存在但处于禁用状态，请先启用后再导入`,
      );
    }
    for (const valueText of def.values) {
      const value = attribute.values.find(
        (item) => item.valueText === valueText && item.status === 1,
      );
      if (!value) {
        throw new Error(`属性 ${def.name} 缺少启用状态的预设值：${valueText}`);
      }
    }
  }
  return details;
}

export async function ensureBrands(
  api: SeedApiClient,
): Promise<Map<BrandKey, string>> {
  // 后台列表接口返回全部品牌（含禁用项及 status），避免选项接口过滤禁用项后重复创建
  const existing = await fetchAllPages<ApiBrandListItem>(
    api,
    '/product/brands',
  );
  const bySlug = new Map(existing.map((brand) => [brand.slug, brand]));
  const byName = new Map(existing.map((brand) => [brand.name, brand]));
  const brandIds = new Map<BrandKey, string>();
  let createdCount = 0;
  for (const brand of BRAND_DEFS) {
    const existingBySlug = bySlug.get(brand.slug);
    const existingByName = byName.get(brand.name);
    if (existingBySlug) {
      if (existingBySlug.name !== brand.name) {
        throw new Error(
          `品牌 slug ${brand.slug} 已被其他品牌占用（${existingBySlug.name}），无法导入 ${brand.name}`,
        );
      }
      if (existingBySlug.status !== 1) {
        throw new Error(
          `品牌「${brand.name}」已存在但处于禁用状态，请先启用后再导入`,
        );
      }
      brandIds.set(brand.key, existingBySlug.id);
      continue;
    }
    if (existingByName) {
      if (existingByName.status !== 1) {
        throw new Error(
          `品牌「${brand.name}」已存在但处于禁用状态，请先启用后再导入`,
        );
      }
      throw new Error(
        `品牌名称 ${brand.name} 已存在但 slug 不同（${existingByName.slug}），请先核对已有品牌`,
      );
    }
    const created = await api.request<{ id: string }>(
      'POST',
      '/product/brands',
      {
        description: brand.description,
        name: brand.name,
        slug: brand.slug,
        sort: brand.sort,
        status: 1,
      },
    );
    brandIds.set(brand.key, created.id);
    createdCount += 1;
  }
  console.log(
    createdCount > 0
      ? `[device-catalog] 品牌准备完成：新建 ${createdCount} 个品牌`
      : '[device-catalog] 品牌已就绪，无需新建',
  );
  return brandIds;
}

function flattenCategoryTree(
  nodes: readonly ApiCategoryNode[],
): ApiCategoryNode[] {
  const result: ApiCategoryNode[] = [];
  const visit = (list: readonly ApiCategoryNode[]): void => {
    for (const node of list) {
      result.push(node);
      if (node.children) {
        visit(node.children);
      }
    }
  };
  visit(nodes);
  return result;
}

export async function ensureCategories(
  api: SeedApiClient,
): Promise<Map<CategoryKey, string>> {
  const tree = await api.request<ApiCategoryNode[]>(
    'GET',
    '/product/categories/tree',
  );
  const flattened = flattenCategoryTree(tree);
  const digitalRoots = flattened.filter(
    (node) => node.name === '数码' && node.parentId === null,
  );
  if (digitalRoots.length > 1) {
    throw new Error('存在多个顶级分类「数码」，无法确定导入目标');
  }
  const digitalRoot = digitalRoots[0];
  if (!digitalRoot) {
    throw new Error('未找到顶级分类「数码」，请先初始化类目数据');
  }
  if (digitalRoot.status !== 1) {
    throw new Error('顶级分类「数码」已禁用，请先启用后再导入');
  }
  const categoryIds = new Map<CategoryKey, string>();
  let createdCount = 0;
  for (const category of CATEGORY_DEFS) {
    const matches = flattened.filter(
      (node) => node.name === category.name && node.parentId === digitalRoot.id,
    );
    if (matches.length > 1) {
      throw new Error(
        `分类「${category.name}」在「数码」下存在多个同名节点，无法确定导入目标`,
      );
    }
    const existing = matches[0];
    if (existing) {
      if (!existing.isLeaf) {
        throw new Error(`分类「${category.name}」不是叶子分类，不能挂载商品`);
      }
      if (existing.status !== 1) {
        throw new Error(`分类「${category.name}」已禁用，请先启用后再导入`);
      }
      if (existing.slug !== category.slug) {
        throw new Error(
          `分类名称 ${category.name} 已存在但 slug 不同（${existing.slug}），请先核对已有分类`,
        );
      }
      categoryIds.set(category.key, existing.id);
      continue;
    }
    if (category.key === 'phone') {
      throw new Error('未找到现有叶子分类「手机」（父级应为「数码」）');
    }
    const slugConflict = flattened.find((node) => node.slug === category.slug);
    if (slugConflict) {
      throw new Error(
        `分类 slug「${category.slug}」已被「${slugConflict.name}」占用，无法创建「${category.name}」`,
      );
    }
    const created = await api.request<{ id: string }>(
      'POST',
      '/product/categories',
      {
        name: category.name,
        parentId: digitalRoot.id,
        slug: category.slug,
        sort: category.sort,
        status: 1,
      },
    );
    categoryIds.set(category.key, created.id);
    createdCount += 1;
  }
  console.log(
    createdCount > 0
      ? `[device-catalog] 分类准备完成：新建 ${createdCount} 个叶子类目`
      : '[device-catalog] 分类已就绪，无需新建',
  );
  return categoryIds;
}
