// cspell:ignore skus
import { requestClient } from '#/api/request';

export namespace ProductApi {
  export type ProductStatus = 0 | 1 | 2;

  export interface ProductListItem {
    brandId: string;
    brandName: string;
    categoryId: string;
    categoryName: string;
    createdAt: string;
    id: string;
    mainImageKey: string;
    mainImageUrl: string;
    maxPrice: string;
    minPrice: string;
    name: string;
    salesCount: number;
    slug: string;
    skuCount: number;
    sort: number;
    spuCode: string;
    status: ProductStatus;
    subtitle: string;
    totalStock: number;
    updatedAt: string;
    version: number;
  }

  export interface ProductImage {
    id: string;
    objectKey: string;
    sort: number;
    url: string;
  }

  export interface ProductAttributeItem {
    attributeId: string;
    code: string;
    id: string;
    inputType: string;
    name: string;
    numericValue: null | string;
    unit: string;
    valueId: null | string;
    valueText: string;
  }

  export interface ProductSkuSpecItem {
    attributeId: string;
    code: string;
    name: string;
    valueId: string;
    valueText: string;
  }

  export interface ProductSkuItem {
    costPrice: string;
    id: string;
    imageKey: string;
    imageUrl: string;
    marketPrice: string;
    name: string;
    price: string;
    skuCode: string;
    sort: number;
    specItems: ProductSkuSpecItem[];
    specKey: string;
    specs: Record<string, string>;
    status: number;
    stock: number;
  }

  export interface ProductDetail extends ProductListItem {
    attributes: ProductAttributeItem[];
    brands: Array<{ brandId: string; name: string }>;
    categories: Array<{ categoryId: string; name: string }>;
    description: string;
    images: ProductImage[];
    skus: ProductSkuItem[];
    template: import('./category').ProductCategoryApi.EffectiveTemplateBinding[];
  }

  export interface ListParams {
    brandId?: string;
    categoryId?: string;
    keyword?: string;
    page?: number;
    pageSize?: number;
    status?: ProductStatus;
  }

  export interface ListResult {
    items: ProductListItem[];
    total: number;
  }

  export interface SkuInput {
    costPrice?: number;
    id?: string;
    imageKey?: string;
    marketPrice?: number;
    name?: string;
    price: number;
    skuCode: string;
    sort?: number;
    specs?: Record<string, string>;
    stock?: number;
  }

  export interface AttributeValueInput {
    attributeId: string;
    numericValue?: null | number | string;
    sort?: number;
    valueId?: null | string;
    valueText?: string;
  }

  export interface SaveParams {
    attributes?: AttributeValueInput[];
    brandId: string;
    brandIds?: string[];
    categoryId: string;
    categoryIds?: string[];
    description?: string;
    images?: Array<{ objectKey: string; sort?: number }>;
    name: string;
    skus?: SkuInput[];
    slug?: string;
    sort?: number;
    spuCode: string;
    status?: ProductStatus;
    subtitle?: string;
  }

  export interface UpdateParams extends SaveParams {
    version: number;
  }
}

export async function getProductListApi(
  params?: ProductApi.ListParams,
): Promise<ProductApi.ListResult> {
  return requestClient.get<ProductApi.ListResult>('/product/products', {
    params,
  });
}

export async function getProductDetailApi(
  id: string,
): Promise<ProductApi.ProductDetail> {
  return requestClient.get<ProductApi.ProductDetail>(`/product/products/${id}`);
}

export async function createProductApi(
  data: ProductApi.SaveParams,
): Promise<ProductApi.ProductDetail> {
  return requestClient.post<ProductApi.ProductDetail>(
    '/product/products',
    data,
  );
}

export async function updateProductApi(
  id: string,
  data: ProductApi.UpdateParams,
): Promise<ProductApi.ProductDetail> {
  return requestClient.put<ProductApi.ProductDetail>(
    `/product/products/${id}`,
    data,
  );
}

export async function updateProductStatusApi(
  id: string,
  status: ProductApi.ProductStatus,
  version: number,
): Promise<{ id: string; status: number; version: number }> {
  return requestClient.request<{ id: string; status: number; version: number }>(
    `/product/products/${id}/status`,
    {
      data: { status, version },
      method: 'PATCH',
    },
  );
}

export async function deleteProductApi(id: string): Promise<{ id: string }> {
  return requestClient.delete<{ id: string }>(`/product/products/${id}`);
}
