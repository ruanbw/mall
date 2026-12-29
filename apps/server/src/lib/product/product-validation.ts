import { isBoolPresetValueText } from './master-data.js';
import {
  buildSpecKey,
  INT32_MAX,
  INT32_MIN,
  normalizeUuid,
  parseNormalizedNumericInput,
} from './spec.js';

export { INT32_MAX, INT32_MIN } from './spec.js';

export const MAX_PRICE = 9_999_999_999.99;

const NUMERIC_PATTERN = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/;
const PRICE_PATTERN = /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/;

export interface TemplateAttributeLike {
  code: string;
  id: string;
  inputType: string;
  name: string;
  status: number;
  unit: string;
  valueSource: string;
}

export interface TemplateBindingLike {
  attribute: TemplateAttributeLike;
  attributeId: string;
  isRequired: boolean;
  isVariantSpec: boolean;
}

export interface PresetValueInfo {
  attributeId: string;
  id: string;
  numericValue: null | string;
  status: number;
  valueText: string;
}

export type PresetValueMap = Map<string, PresetValueInfo>;

export interface ValidationError {
  error: string;
  ok: false;
}

export interface ValidationSuccess<T> {
  ok: true;
  value: T;
}

export type ValidationResult<T> = ValidationError | ValidationSuccess<T>;

export interface SpuAttributeInput {
  attributeId: string;
  numericValue?: null | number | string;
  sort?: number;
  valueId?: null | string;
  valueText?: null | string;
}

export interface NormalizedSpuAttribute {
  attributeId: string;
  numericValue: null | string;
  sort: number;
  valueId: null | string;
  valueText: string;
}

export interface SkuInput {
  costPrice?: unknown;
  id?: string;
  imageKey?: string;
  marketPrice?: unknown;
  name?: string;
  price: unknown;
  skuCode: string;
  sort?: number;
  specs?: Record<string, string>;
  stock?: number;
}

export interface NormalizedSkuSpecRow {
  attributeId: string;
  attributeValueId: string;
  numericValue: null | string;
  valueText: string;
}

export interface NormalizedSku {
  costPrice: string;
  id: null | string;
  imageKey: string;
  marketPrice: string;
  name: string;
  price: string;
  skuCode: string;
  sort: number;
  specKey: string;
  specRows: NormalizedSkuSpecRow[];
  specs: Record<string, string>;
  stock: number;
}

interface VariantSpecDim {
  attributeId: string;
  code: string;
  name: string;
}

interface NormalizedSkuSpecs {
  specKey: string;
  specRows: NormalizedSkuSpecRow[];
  specs: Record<string, string>;
}

function errorResult<T>(error: string): ValidationResult<T> {
  return { error, ok: false };
}

function successResult<T>(value: T): ValidationResult<T> {
  return { ok: true, value };
}

/** 解析金额：接受数字或数字字符串，限制非负、上限与最多两位小数，输出两位小数字符串 */
export function parsePrice(
  raw: unknown,
  label = '价格',
): ValidationResult<string> {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return errorResult(`${label}格式不正确`);
    }
    if (raw < 0) {
      return errorResult(`${label}不能小于 0`);
    }
    if (raw > MAX_PRICE) {
      return errorResult(`${label}不能超过 ${MAX_PRICE.toFixed(2)}`);
    }
    if (!PRICE_PATTERN.test(String(raw))) {
      return errorResult(`${label}最多保留两位小数`);
    }
    return successResult(raw.toFixed(2));
  }
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (text.length === 0) {
      return errorResult(`${label}不能为空`);
    }
    if (!NUMERIC_PATTERN.test(text)) {
      return errorResult(`${label}格式不正确`);
    }
    const value = Number(text);
    if (!Number.isFinite(value)) {
      return errorResult(`${label}格式不正确`);
    }
    if (value < 0) {
      return errorResult(`${label}不能小于 0`);
    }
    if (value > MAX_PRICE) {
      return errorResult(`${label}不能超过 ${MAX_PRICE.toFixed(2)}`);
    }
    if (!PRICE_PATTERN.test(text)) {
      return errorResult(`${label}最多保留两位小数`);
    }
    return successResult(value.toFixed(2));
  }
  return errorResult(`${label}格式不正确`);
}

/** 可选金额：缺省为 '0.00'，其余按 parsePrice 校验 */
export function parseOptionalPrice(
  raw: unknown,
  label = '价格',
): ValidationResult<string> {
  return raw === undefined ? successResult('0.00') : parsePrice(raw, label);
}

/** 生效模板中的 SKU 规格维度（启用的 isVariantSpec 属性） */
export function activeVariantSpecDims(
  template: TemplateBindingLike[],
): VariantSpecDim[] {
  return template
    .filter(
      (binding) => binding.attribute.status === 1 && binding.isVariantSpec,
    )
    .map((binding) => ({
      attributeId: binding.attributeId,
      code: binding.attribute.code,
      name:
        binding.attribute.name || binding.attribute.code || binding.attributeId,
    }));
}

function normalizeSpuAttribute(
  input: SpuAttributeInput,
  binding: TemplateBindingLike,
  presetValues: PresetValueMap,
  index: number,
): ValidationResult<NormalizedSpuAttribute> {
  const meta = binding.attribute;
  const name = meta.name || meta.code || binding.attributeId;
  const sort = input.sort ?? index;
  if (!Number.isInteger(sort) || sort < INT32_MIN || sort > INT32_MAX) {
    return errorResult(`${name}排序必须为 -2147483648 到 2147483647 的整数`);
  }

  if (meta.valueSource === 'preset') {
    const valueId = input.valueId ? normalizeUuid(input.valueId) : null;
    if (!valueId) {
      return errorResult(`${name}必须选择预设值`);
    }
    const preset = presetValues.get(valueId);
    if (
      !preset ||
      normalizeUuid(preset.attributeId) !==
        normalizeUuid(binding.attributeId) ||
      preset.status !== 1
    ) {
      return errorResult(`${name}的预设值不存在或已停用`);
    }
    const valueText = preset.valueText;
    if (meta.inputType === 'bool' && !isBoolPresetValueText(valueText)) {
      return errorResult(`${name}的值必须为 true 或 false`);
    }
    let numericValue: null | string = null;
    if (meta.inputType === 'number') {
      const parsed = parseNormalizedNumericInput(
        preset.numericValue ?? valueText,
      );
      if (parsed === null) {
        return errorResult(`${name}必须为数字`);
      }
      numericValue = parsed;
    } else if (meta.inputType !== 'bool') {
      numericValue = preset.numericValue;
    }
    return successResult({
      attributeId: normalizeUuid(binding.attributeId),
      numericValue,
      sort,
      valueId,
      valueText,
    });
  }

  if (input.valueId) {
    return errorResult(`${name}不支持选择预设值`);
  }
  const valueText = (input.valueText ?? '').trim();
  if (valueText.length === 0) {
    return errorResult(`${name}不能为空`);
  }
  if (valueText.length > 255) {
    return errorResult(`${name}长度不能超过 255 个字符`);
  }
  let numericValue: null | string = null;
  if (meta.inputType === 'number') {
    const hasNumeric =
      input.numericValue !== undefined &&
      input.numericValue !== null &&
      input.numericValue !== '';
    const parsed = parseNormalizedNumericInput(
      hasNumeric ? input.numericValue : valueText,
    );
    if (parsed === null) {
      return errorResult(`${name}必须为数字`);
    }
    numericValue = parsed;
  } else if (meta.inputType === 'bool' && !isBoolPresetValueText(valueText)) {
    return errorResult(`${name}的值必须为 true 或 false`);
  }
  return successResult({
    attributeId: normalizeUuid(binding.attributeId),
    numericValue,
    sort,
    valueId: null,
    valueText,
  });
}

/**
 * 校验 SPU 普通属性值：未知属性、SKU 规格维度属性、重复属性、预设/自由填写规则、必填属性。
 * 仅 status=1 且非 isVariantSpec 的模板绑定参与 SPU 普通属性校验；
 * multi_enum 允许同一属性多条不同取值，其余 inputType 的同一属性只能出现一次。
 */
export function validateSpuAttributes(
  attributes: SpuAttributeInput[],
  template: TemplateBindingLike[],
  presetValues: PresetValueMap,
  attributeNames?: Map<string, string>,
): ValidationResult<NormalizedSpuAttribute[]> {
  const activeBindings = new Map<string, TemplateBindingLike>();
  const variantSpecIds = new Set<string>();
  const displayNames = new Map<string, string>();
  for (const binding of template) {
    const bindingAttrId = normalizeUuid(binding.attributeId);
    displayNames.set(
      bindingAttrId,
      binding.attribute.name || binding.attribute.code || bindingAttrId,
    );
    if (binding.attribute.status === 1) {
      if (binding.isVariantSpec) {
        variantSpecIds.add(bindingAttrId);
      } else {
        activeBindings.set(bindingAttrId, binding);
      }
    }
  }

  const providedIds = new Set<string>();
  const seenSingleIds = new Set<string>();
  const seenMultiValues = new Map<string, Set<string>>();
  const normalized: NormalizedSpuAttribute[] = [];
  for (const [index, attribute] of attributes.entries()) {
    const attributeId = normalizeUuid(attribute.attributeId);
    if (variantSpecIds.has(attributeId)) {
      const name =
        displayNames.get(attributeId) ??
        attributeNames?.get(attributeId) ??
        attribute.attributeId;
      return errorResult(`SKU 规格维度不能作为普通属性提交：${name}`);
    }
    const binding = activeBindings.get(attributeId);
    if (!binding) {
      const name =
        displayNames.get(attributeId) ??
        attributeNames?.get(attributeId) ??
        attribute.attributeId;
      return errorResult(`属性不在该类目模板中：${name}`);
    }
    const isMultiEnum = binding.attribute.inputType === 'multi_enum';
    if (!isMultiEnum && seenSingleIds.has(attributeId)) {
      return errorResult('属性重复');
    }
    const result = normalizeSpuAttribute(
      attribute,
      binding,
      presetValues,
      index,
    );
    if (!result.ok) {
      return result;
    }
    if (isMultiEnum) {
      const valueKey =
        result.value.valueId === null
          ? `text:${result.value.valueText}`
          : `id:${result.value.valueId}`;
      const seenValues = seenMultiValues.get(attributeId) ?? new Set<string>();
      if (seenValues.has(valueKey)) {
        return errorResult('属性重复');
      }
      seenValues.add(valueKey);
      seenMultiValues.set(attributeId, seenValues);
    } else {
      seenSingleIds.add(attributeId);
    }
    providedIds.add(attributeId);
    normalized.push(result.value);
  }

  for (const binding of template) {
    const bindingAttrId = normalizeUuid(binding.attributeId);
    if (
      binding.attribute.status === 1 &&
      binding.isRequired &&
      !binding.isVariantSpec &&
      !providedIds.has(bindingAttrId)
    ) {
      const name =
        binding.attribute.name || binding.attribute.code || bindingAttrId;
      return errorResult(`缺少必填属性：${name}`);
    }
  }

  return successResult(normalized);
}

function normalizeSkuSpecs(
  inputSpecs: Record<string, string>,
  variantDims: VariantSpecDim[],
  dimByCode: Map<string, VariantSpecDim>,
  presetValues: PresetValueMap,
): ValidationResult<NormalizedSkuSpecs> {
  for (const code of Object.keys(inputSpecs)) {
    if (!dimByCode.has(code)) {
      return errorResult(`SKU 规格不在模板中：${code}`);
    }
  }
  if (variantDims.length === 0) {
    return successResult({ specKey: '', specRows: [], specs: {} });
  }

  const specs: Record<string, string> = {};
  const specRows: NormalizedSkuSpecRow[] = [];
  const keyEntries: Array<{
    attributeCode: string;
    attributeValueId: string;
  }> = [];
  for (const dim of variantDims) {
    const rawValueId = inputSpecs[dim.code];
    if (!rawValueId) {
      return errorResult(`SKU 缺少规格：${dim.name}`);
    }
    const valueId = normalizeUuid(rawValueId);
    const preset = presetValues.get(valueId);
    if (
      !preset ||
      normalizeUuid(preset.attributeId) !== normalizeUuid(dim.attributeId) ||
      preset.status !== 1
    ) {
      return errorResult(`SKU 规格值不存在：${dim.name}`);
    }
    specs[dim.code] = valueId;
    keyEntries.push({ attributeCode: dim.code, attributeValueId: valueId });
    specRows.push({
      attributeId: normalizeUuid(dim.attributeId),
      attributeValueId: valueId,
      numericValue: preset.numericValue,
      valueText: preset.valueText,
    });
  }
  return successResult({
    specKey: buildSpecKey(keyEntries),
    specRows,
    specs,
  });
}

/**
 * 校验 SKU 列表：编码/名称/价格/库存/排序/图片 key、规格组合（维度齐全、值合法、
 * 组合不重复）。提交的 SKU 均视为启用（status=1）。
 */
export function validateSkus(
  skus: SkuInput[],
  template: TemplateBindingLike[],
  presetValues: PresetValueMap,
): ValidationResult<NormalizedSku[]> {
  const variantDims = activeVariantSpecDims(template);
  const dimByCode = new Map(variantDims.map((dim) => [dim.code, dim]));
  const seenCodes = new Set<string>();
  const seenIds = new Set<string>();
  const seenSpecKeys = new Set<string>();
  const normalized: NormalizedSku[] = [];

  for (const [index, sku] of skus.entries()) {
    const skuCode = (sku.skuCode ?? '').trim();
    if (skuCode.length === 0) {
      return errorResult('SKU 编码不能为空');
    }
    if (skuCode.length > 64) {
      return errorResult('SKU 编码长度不能超过 64 个字符');
    }
    if (seenCodes.has(skuCode)) {
      return errorResult('SKU 编码重复');
    }
    seenCodes.add(skuCode);

    const id = sku.id ? normalizeUuid(sku.id) : null;
    if (id) {
      if (seenIds.has(id)) {
        return errorResult('SKU 重复');
      }
      seenIds.add(id);
    }

    const name = (sku.name ?? '').trim();
    if (name.length > 128) {
      return errorResult('SKU 名称长度不能超过 128 个字符');
    }

    const priceResult = parsePrice(sku.price, 'SKU 价格');
    if (!priceResult.ok) {
      return errorResult(priceResult.error);
    }
    const marketPriceResult = parseOptionalPrice(sku.marketPrice, '市场价');
    if (!marketPriceResult.ok) {
      return errorResult(marketPriceResult.error);
    }
    const costPriceResult = parseOptionalPrice(sku.costPrice, '成本价');
    if (!costPriceResult.ok) {
      return errorResult(costPriceResult.error);
    }

    const stock = sku.stock ?? 0;
    if (!Number.isInteger(stock) || stock < 0 || stock > INT32_MAX) {
      return errorResult('库存必须为 0 到 2147483647 的整数');
    }
    const sort = sku.sort ?? index;
    if (!Number.isInteger(sort) || sort < INT32_MIN || sort > INT32_MAX) {
      return errorResult('SKU 排序必须为整数');
    }
    const imageKey = sku.imageKey ?? '';
    if (imageKey.length > 512) {
      return errorResult('SKU 图片 key 长度不能超过 512 个字符');
    }

    const specsResult = normalizeSkuSpecs(
      sku.specs ?? {},
      variantDims,
      dimByCode,
      presetValues,
    );
    if (!specsResult.ok) {
      return errorResult(specsResult.error);
    }
    if (seenSpecKeys.has(specsResult.value.specKey)) {
      return errorResult('SKU 规格组合重复');
    }
    seenSpecKeys.add(specsResult.value.specKey);

    normalized.push({
      costPrice: costPriceResult.value,
      id,
      imageKey,
      marketPrice: marketPriceResult.value,
      name,
      price: priceResult.value,
      skuCode,
      sort,
      specKey: specsResult.value.specKey,
      specRows: specsResult.value.specRows,
      specs: specsResult.value.specs,
      stock,
    });
  }

  return successResult(normalized);
}

/** 在售（status=1）商品至少需要一个启用 SKU；返回错误信息或 null */
export function validateOnSaleSkuRequirement(
  status: number,
  activeSkuCount: number,
): null | string {
  return status === 1 && activeSkuCount < 1
    ? '在售商品至少需要一个启用 SKU'
    : null;
}

/** SKU 编码交换/链式调整时使用的临时编码前缀 */
export const TEMP_SKU_CODE_PREFIX = '__tmp_';

/** 生成临时 SKU 编码：'__tmp_' + uuid，长度 42（不超过 sku_code 的 64 字符上限） */
export function buildTemporarySkuCode(uuid: string): string {
  return `${TEMP_SKU_CODE_PREFIX}${uuid}`;
}
