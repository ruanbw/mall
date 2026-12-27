import { requestClient } from '#/api/request';

export namespace ProductAttributeApi {
  export type AttributeInputType =
    | 'bool'
    | 'enum'
    | 'multi_enum'
    | 'number'
    | 'text';

  export type AttributeValueSource = 'free' | 'preset';

  export interface AttributeValue {
    attributeId: string;
    createdAt?: string;
    id: string;
    numericValue: null | string;
    sort: number;
    status: number;
    updatedAt?: string;
    valueText: string;
  }

  export interface Attribute {
    code: string;
    createdAt: string;
    id: string;
    inputType: AttributeInputType;
    name: string;
    status: number;
    unit: string;
    updatedAt: string;
    valueCount?: number;
    valueSource: AttributeValueSource;
    values?: AttributeValue[];
  }

  export interface AttributeOption {
    code: string;
    id: string;
    inputType: AttributeInputType;
    name: string;
    unit: string;
    valueSource: AttributeValueSource;
    values: AttributeValue[];
  }

  export interface ListParams {
    inputType?: AttributeInputType;
    keyword?: string;
    page?: number;
    pageSize?: number;
    status?: number;
  }

  export interface ListResult {
    items: Attribute[];
    total: number;
  }

  export interface ValueInput {
    numericValue?: null | number | string;
    sort?: number;
    status?: number;
    valueText: string;
  }

  export interface SaveParams {
    code: string;
    inputType: AttributeInputType;
    name: string;
    status?: number;
    unit?: string;
    valueSource?: AttributeValueSource;
    values?: ValueInput[];
  }

  export interface UpdateParams {
    inputType?: AttributeInputType;
    name?: string;
    status?: number;
    unit?: string;
    valueSource?: AttributeValueSource;
  }
}

export async function getAttributeListApi(
  params?: ProductAttributeApi.ListParams,
): Promise<ProductAttributeApi.ListResult> {
  return requestClient.get<ProductAttributeApi.ListResult>(
    '/product/attributes',
    { params },
  );
}

export async function getAttributeOptionsApi(): Promise<
  ProductAttributeApi.AttributeOption[]
> {
  return requestClient.get<ProductAttributeApi.AttributeOption[]>(
    '/product/attributes/options',
  );
}

export async function getAttributeDetailApi(
  id: string,
): Promise<ProductAttributeApi.Attribute> {
  return requestClient.get<ProductAttributeApi.Attribute>(
    `/product/attributes/${id}`,
  );
}

export async function createAttributeApi(
  data: ProductAttributeApi.SaveParams,
): Promise<ProductAttributeApi.Attribute> {
  return requestClient.post<ProductAttributeApi.Attribute>(
    '/product/attributes',
    data,
  );
}

export async function updateAttributeApi(
  id: string,
  data: ProductAttributeApi.UpdateParams,
): Promise<ProductAttributeApi.Attribute> {
  return requestClient.put<ProductAttributeApi.Attribute>(
    `/product/attributes/${id}`,
    data,
  );
}

export async function deleteAttributeApi(id: string): Promise<{ id: string }> {
  return requestClient.delete<{ id: string }>(`/product/attributes/${id}`);
}

export async function createAttributeValueApi(
  id: string,
  data: ProductAttributeApi.ValueInput,
): Promise<ProductAttributeApi.AttributeValue> {
  return requestClient.post<ProductAttributeApi.AttributeValue>(
    `/product/attributes/${id}/values`,
    data,
  );
}

export async function updateAttributeValueApi(
  id: string,
  valueId: string,
  data: Partial<ProductAttributeApi.ValueInput>,
): Promise<ProductAttributeApi.AttributeValue> {
  return requestClient.put<ProductAttributeApi.AttributeValue>(
    `/product/attributes/${id}/values/${valueId}`,
    data,
  );
}

export async function deleteAttributeValueApi(
  id: string,
  valueId: string,
): Promise<{ id: string }> {
  return requestClient.delete<{ id: string }>(
    `/product/attributes/${id}/values/${valueId}`,
  );
}
