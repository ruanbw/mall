import { requestClient } from '#/api/request';

export namespace ProductCategoryApi {
  export interface CategoryNode {
    ancestorIds: string[];
    children: CategoryNode[];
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

  export interface CategoryOption {
    ancestorIds: string[];
    id: string;
    level: number;
    name: string;
    parentId: null | string;
    pathNames: string[];
    slug: string;
  }

  export interface TemplateBinding {
    attributeId: string;
    isFilterable: boolean;
    isRequired: boolean;
    isSearchable: boolean;
    isVariantSpec: boolean;
    sort: number;
  }

  export interface EffectiveTemplateBinding extends TemplateBinding {
    attribute: {
      code: string;
      id: string;
      inputType: 'bool' | 'enum' | 'multi_enum' | 'number' | 'text';
      name: string;
      status: number;
      unit: string;
      valueSource: 'free' | 'preset';
    };
    sourceCategoryId: string;
  }

  export interface TemplateResult {
    effective: EffectiveTemplateBinding[];
    own: TemplateBinding[];
  }

  export interface SaveParams {
    iconKey?: string;
    name?: string;
    parentId?: null | string;
    slug?: string;
    sort?: number;
    status?: number;
  }
}

export async function getCategoryTreeApi(): Promise<
  ProductCategoryApi.CategoryNode[]
> {
  return requestClient.get<ProductCategoryApi.CategoryNode[]>(
    '/product/categories/tree',
  );
}

export async function getCategoryOptionsApi(): Promise<
  ProductCategoryApi.CategoryOption[]
> {
  return requestClient.get<ProductCategoryApi.CategoryOption[]>(
    '/product/categories/options',
  );
}

export async function createCategoryApi(
  data: ProductCategoryApi.SaveParams,
): Promise<ProductCategoryApi.CategoryNode> {
  return requestClient.post<ProductCategoryApi.CategoryNode>(
    '/product/categories',
    data,
  );
}

export async function updateCategoryApi(
  id: string,
  data: Omit<ProductCategoryApi.SaveParams, 'parentId'>,
): Promise<ProductCategoryApi.CategoryNode> {
  return requestClient.put<ProductCategoryApi.CategoryNode>(
    `/product/categories/${id}`,
    data,
  );
}

export async function moveCategoryApi(
  id: string,
  data: { parentId: null | string },
): Promise<{ id: string }> {
  return requestClient.put<{ id: string }>(
    `/product/categories/${id}/move`,
    data,
  );
}

export async function getCategoryTemplateApi(
  id: string,
): Promise<ProductCategoryApi.TemplateResult> {
  return requestClient.get<ProductCategoryApi.TemplateResult>(
    `/product/categories/${id}/template`,
  );
}

export async function updateCategoryTemplateApi(
  id: string,
  data: { bindings: ProductCategoryApi.TemplateBinding[] },
): Promise<{ effective: ProductCategoryApi.EffectiveTemplateBinding[] }> {
  return requestClient.put<{
    effective: ProductCategoryApi.EffectiveTemplateBinding[];
  }>(`/product/categories/${id}/template`, data);
}

export async function deleteCategoryApi(id: string): Promise<{ id: string }> {
  return requestClient.delete<{ id: string }>(`/product/categories/${id}`);
}
