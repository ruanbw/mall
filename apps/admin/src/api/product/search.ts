// cspell:ignore meili
import { requestClient } from '#/api/request';

export namespace ProductSearchApi {
  export interface SearchHit {
    brand_ids: string[];
    brand_names: string[];
    category_ids: string[];
    category_names: string[];
    created_at: number;
    default_brand_id: string;
    default_brand_name: string;
    default_category_id: string;
    default_category_name: string;
    description?: string;
    id: string;
    main_image_key: string;
    max_price: number;
    min_price: number;
    name: string;
    sales_count: number;
    sku_count: number;
    spu_code: string;
    subtitle?: string;
    total_stock: number;
    updated_at: number;
    [key: string]: unknown;
  }

  export interface SearchProductsParams {
    brandId?: string;
    categoryId?: string;
    inStock?: boolean;
    page?: number;
    pageSize?: number;
    priceMax?: number;
    priceMin?: number;
    q?: string;
    sort?: 'newest' | 'price_asc' | 'price_desc' | 'relevance' | 'sales_desc';
    [key: string]: unknown;
  }

  export interface SearchFacets {
    attributes: Record<string, Record<string, number>>;
    brands: Record<string, number>;
    categories: Record<string, number>;
  }

  export interface SearchResult {
    facets: SearchFacets;
    items: SearchHit[];
    page: number;
    pageSize: number;
    processingTimeMs?: number;
    total: number;
  }

  export interface SearchStatus {
    jobs: Array<{
      createdAt: string;
      error: string;
      finishedAt: null | string;
      id: number;
      startedAt: null | string;
      status: number;
      type: string;
    }>;
    meili: {
      available: boolean;
      isIndexing?: boolean;
      numberOfDocuments?: number;
    };
    outbox: {
      dead: number;
      done: number;
      pending: number;
      processing: number;
      retry: number;
    };
  }
}

export async function searchProductsApi(
  params?: ProductSearchApi.SearchProductsParams,
): Promise<ProductSearchApi.SearchResult> {
  return requestClient.get<ProductSearchApi.SearchResult>('/search/products', {
    params,
  });
}

export async function getSearchStatusApi(): Promise<ProductSearchApi.SearchStatus> {
  return requestClient.get<ProductSearchApi.SearchStatus>(
    '/product/search/status',
  );
}

export async function reindexSearchApi(): Promise<{
  id: number;
  status: number;
  type: string;
}> {
  return requestClient.post<{ id: number; status: number; type: string }>(
    '/product/search/reindex',
  );
}
