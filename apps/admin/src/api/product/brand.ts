import { requestClient } from '#/api/request';

export namespace ProductBrandApi {
  export interface Brand {
    createdAt: string;
    description: string;
    id: string;
    logoKey: string;
    logoUrl: string;
    name: string;
    slug: string;
    sort: number;
    status: number;
    updatedAt: string;
  }

  export interface BrandOption {
    id: string;
    logoKey: string;
    logoUrl: string;
    name: string;
    slug: string;
  }

  export interface ListParams {
    keyword?: string;
    page?: number;
    pageSize?: number;
    status?: number;
  }

  export interface ListResult {
    items: Brand[];
    total: number;
  }

  export interface SaveParams {
    description?: string;
    logoKey?: string;
    name: string;
    slug?: string;
    sort?: number;
    status?: number;
  }
}

export async function getBrandListApi(
  params?: ProductBrandApi.ListParams,
): Promise<ProductBrandApi.ListResult> {
  return requestClient.get<ProductBrandApi.ListResult>('/product/brands', {
    params,
  });
}

export async function getBrandOptionsApi(): Promise<
  ProductBrandApi.BrandOption[]
> {
  return requestClient.get<ProductBrandApi.BrandOption[]>(
    '/product/brands/options',
  );
}

export async function createBrandApi(
  data: ProductBrandApi.SaveParams,
): Promise<ProductBrandApi.Brand> {
  return requestClient.post<ProductBrandApi.Brand>('/product/brands', data);
}

export async function updateBrandApi(
  id: string,
  data: Partial<ProductBrandApi.SaveParams>,
): Promise<ProductBrandApi.Brand> {
  return requestClient.put<ProductBrandApi.Brand>(
    `/product/brands/${id}`,
    data,
  );
}

export async function deleteBrandApi(id: string): Promise<{ id: string }> {
  return requestClient.delete<{ id: string }>(`/product/brands/${id}`);
}
