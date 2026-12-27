export type NumericInputValue = number | string | undefined;

export interface SkuRow {
  costPrice: NumericInputValue;
  id?: string;
  imageKey: string;
  imageUrl: string;
  marketPrice: NumericInputValue;
  name: string;
  price: NumericInputValue;
  skuCode: string;
  specKey: string;
  specText: string;
  specs: Record<string, string>;
  stock: NumericInputValue;
}

export interface VariantDimOption {
  id: string;
  valueText: string;
}

export interface VariantDim {
  attributeId: string;
  code: string;
  name: string;
  options: VariantDimOption[];
}

/** 与后端一致的规格组合 key：按属性编码升序拼接 `code=valueId`，用 `|` 分隔 */
export function buildSpecKey(specs: Record<string, string>): string {
  return Object.entries(specs)
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([code, valueId]) => `${code}=${valueId}`)
    .join('|');
}

export function createDefaultSkuRow(spuCode: string, index = 0): SkuRow {
  const base = spuCode.trim() || 'SKU';
  return {
    costPrice: 0,
    imageKey: '',
    imageUrl: '',
    marketPrice: 0,
    name: '',
    price: 0,
    skuCode: `${base}-${index + 1}`,
    specKey: '',
    specText: '',
    specs: {},
    stock: 0,
  };
}

export function parseNumericInput(value: unknown): null | number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
