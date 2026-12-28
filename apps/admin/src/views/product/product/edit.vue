<script lang="ts" setup>
import type {
  ImageUploadOptions,
  VbenTiptapChangeEvent,
} from '@vben/plugins/tiptap';

import type { SkuRow, VariantDim } from './components/sku';

import type { ProductAttributeApi } from '#/api/product/attribute';
import type { ProductBrandApi } from '#/api/product/brand';
import type { ProductCategoryApi } from '#/api/product/category';
import type { ProductApi } from '#/api/product/product';

import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { ArrowLeft } from '@vben/icons';
import { $t } from '@vben/locales';
import { VbenTiptap } from '@vben/plugins/tiptap';

import {
  Button,
  Card,
  Empty,
  Input,
  InputNumber,
  message,
  Select,
  Spin,
  Textarea,
  TreeSelect,
} from 'ant-design-vue';

import { getAttributeOptionsApi } from '#/api/product/attribute';
import { getBrandOptionsApi } from '#/api/product/brand';
import {
  getCategoryTemplateApi,
  getCategoryTreeApi,
} from '#/api/product/category';
import {
  createProductApi,
  getProductDetailApi,
  updateProductApi,
} from '#/api/product/product';
import {
  IMAGE_ACCEPT,
  UPLOAD_SCENE_MAX_SIZE,
  uploadImageApi,
} from '#/api/storage';
import ObjectUpload from '#/components/object-upload/ObjectUpload.vue';

import {
  buildSpecKey,
  createDefaultSkuRow,
  parseNumericInput,
} from './components/sku';
import SkuEditor from './components/SkuEditor.vue';

interface ProductFormState {
  brandId: string;
  categoryId: string;
  description: string;
  detailHtml: string;
  name: string;
  slug: string;
  sort: number;
  spuCode: string;
  status: ProductApi.ProductStatus;
  subtitle: string;
}

interface ProductImageRow {
  objectKey: string;
  url: string;
}

interface CategoryTreeOption {
  children: CategoryTreeOption[];
  disabled: boolean;
  title: string;
  value: string;
}

type AttributeValueModel = null | number | string | string[];

const MAX_PRODUCT_IMAGES = 20;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DETAIL_COLORS = [
  '#111827',
  '#dc2626',
  '#ea580c',
  '#ca8a04',
  '#16a34a',
  '#2563eb',
  '#7c3aed',
];
const DETAIL_HIGHLIGHT_COLORS = [
  '#fef08a',
  '#bbf7d0',
  '#bfdbfe',
  '#fecaca',
  '#e9d5ff',
];

const detailImageUpload: ImageUploadOptions = {
  accept: IMAGE_ACCEPT,
  allowRemoteUrl: false,
  maxSize: UPLOAD_SCENE_MAX_SIZE.product_detail,
  upload: async (file) => {
    const result = await uploadImageApi(file, 'product_detail');
    return { key: result.key, url: result.url };
  },
};

const STATUS_OPTIONS: Array<{
  label: string;
  value: ProductApi.ProductStatus;
}> = [
  { label: '草稿', value: 0 },
  { label: '在售', value: 1 },
  { label: '下架', value: 2 },
];

const BOOL_OPTIONS = [
  { label: '是', value: 'true' },
  { label: '否', value: 'false' },
];

const route = useRoute();
const router = useRouter();

const loading = ref(true);
const saving = ref(false);
const detailUploading = ref(false);
const categoryLoading = ref(false);
const detailVersion = ref(0);
let appliedId = '';
let appliedCategoryId = '';
let categoryRequestSeq = 0;

const form = reactive<ProductFormState>({
  brandId: '',
  categoryId: '',
  description: '',
  detailHtml: '',
  name: '',
  slug: '',
  sort: 0,
  spuCode: '',
  status: 0,
  subtitle: '',
});

const images = ref<ProductImageRow[]>([]);
const uploadSlotKey = ref(0);

const brandOptions = ref<ProductBrandApi.BrandOption[]>([]);
const categoryTree = ref<ProductCategoryApi.CategoryNode[]>([]);
const attributeOptionsMap = ref<
  Record<string, ProductAttributeApi.AttributeOption>
>({});

const templateBindings = ref<ProductCategoryApi.EffectiveTemplateBinding[]>([]);
const attrModel = ref<Record<string, AttributeValueModel>>({});
const skuRows = ref<SkuRow[]>([]);
const skuEditorRef = ref<InstanceType<typeof SkuEditor> | null>(null);

const editingId = computed(() => {
  const value = route.params.id;
  return typeof value === 'string' ? value : '';
});
const isEdit = computed(() => editingId.value.length > 0);
const savePermission = computed(() => [
  isEdit.value ? 'product:product:update' : 'product:product:create',
]);
const pageLoading = computed(() => loading.value || saving.value);

const brandSelectOptions = computed(() =>
  brandOptions.value.map((item) => ({ label: item.name, value: item.id })),
);

const categoryTreeData = computed<CategoryTreeOption[]>(() =>
  categoryTree.value.map((node) => mapCategoryNode(node)),
);

const activeBindings = computed(() =>
  templateBindings.value.filter((binding) => binding.attribute.status === 1),
);

const spuBindings = computed(() =>
  activeBindings.value.filter((binding) => !binding.isVariantSpec),
);

const variantBindings = computed(() =>
  activeBindings.value.filter((binding) => binding.isVariantSpec),
);

const variantDims = computed<VariantDim[]>(() =>
  variantBindings.value.map((binding) => ({
    attributeId: binding.attributeId,
    code: binding.attribute.code,
    name: binding.attribute.name || binding.attribute.code,
    options: getPresetValues(binding.attributeId).map((item) => ({
      id: item.id,
      valueText: item.valueText,
    })),
  })),
);

function mapCategoryNode(
  node: ProductCategoryApi.CategoryNode,
): CategoryTreeOption {
  return {
    children: node.children.map((child) => mapCategoryNode(child)),
    disabled: !node.isLeaf || node.status !== 1,
    title: node.name,
    value: node.id,
  };
}

function getPresetValues(
  attributeId: string,
): ProductAttributeApi.AttributeValue[] {
  const option = attributeOptionsMap.value[attributeId];
  if (!option) {
    return [];
  }
  return option.values.filter((item) => item.status === 1);
}

function presetSelectOptions(attributeId: string) {
  return getPresetValues(attributeId).map((item) => ({
    label: item.valueText,
    value: item.id,
  }));
}

function toStringList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const result: string[] = [];
  for (const item of value) {
    if (typeof item === 'string' || typeof item === 'number') {
      result.push(String(item));
    }
  }
  return result;
}

function getTextValue(attributeId: string): string {
  const value = attrModel.value[attributeId];
  return typeof value === 'string' ? value : '';
}

function setTextValue(attributeId: string, value: unknown) {
  attrModel.value[attributeId] = typeof value === 'string' ? value : '';
}

function getSingleValue(attributeId: string): string | undefined {
  const value = attrModel.value[attributeId];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function setSingleValue(attributeId: string, value: unknown) {
  if (typeof value === 'string') {
    attrModel.value[attributeId] = value;
  } else if (typeof value === 'number') {
    attrModel.value[attributeId] = String(value);
  } else {
    attrModel.value[attributeId] = '';
  }
}

function getMultiValue(attributeId: string): string[] {
  const value = attrModel.value[attributeId];
  return Array.isArray(value) ? value : [];
}

function setMultiValue(attributeId: string, value: unknown) {
  attrModel.value[attributeId] = toStringList(value);
}

function getNumberValue(attributeId: string): number | string | undefined {
  const value = attrModel.value[attributeId];
  if (typeof value === 'number' || typeof value === 'string') {
    return value;
  }
  return undefined;
}

function setNumberValue(attributeId: string, value: unknown) {
  attrModel.value[attributeId] =
    typeof value === 'number' || typeof value === 'string' ? value : null;
}

async function loadOptions() {
  const [brands, tree, attributes] = await Promise.all([
    getBrandOptionsApi(),
    getCategoryTreeApi(),
    getAttributeOptionsApi(),
  ]);
  brandOptions.value = brands;
  categoryTree.value = tree;
  const optionsMap: Record<string, ProductAttributeApi.AttributeOption> = {};
  for (const item of attributes) {
    optionsMap[item.id] = item;
  }
  attributeOptionsMap.value = optionsMap;
}

function resetCategoryScopedState() {
  attrModel.value = {};
  skuRows.value =
    variantDims.value.length > 0 ? [] : [createDefaultSkuRow(form.spuCode)];
  skuEditorRef.value?.reset();
}

function resetCreateForm() {
  detailVersion.value = 0;
  form.spuCode = '';
  form.name = '';
  form.slug = '';
  form.subtitle = '';
  form.brandId = '';
  form.categoryId = '';
  appliedCategoryId = '';
  form.description = '';
  form.detailHtml = '';
  detailUploading.value = false;
  form.sort = 0;
  form.status = 0;
  images.value = [];
  templateBindings.value = [];
  attrModel.value = {};
  skuRows.value = [createDefaultSkuRow('')];
  uploadSlotKey.value += 1;
  skuEditorRef.value?.reset();
}

function resolvePresetValueId(
  item: ProductApi.ProductAttributeItem,
  presetValues: ProductAttributeApi.AttributeValue[],
): string {
  if (item.valueId) {
    return item.valueId;
  }
  const matched = presetValues.find(
    (value) => value.valueText === item.valueText,
  );
  return matched?.id ?? '';
}

function buildAttrModel(
  attributes: ProductApi.ProductAttributeItem[],
): Record<string, AttributeValueModel> {
  const model: Record<string, AttributeValueModel> = {};
  const itemsByAttribute = new Map<string, ProductApi.ProductAttributeItem[]>();
  for (const item of attributes) {
    const list = itemsByAttribute.get(item.attributeId) ?? [];
    list.push(item);
    itemsByAttribute.set(item.attributeId, list);
  }
  for (const binding of spuBindings.value) {
    const meta = binding.attribute;
    const first = itemsByAttribute.get(binding.attributeId)?.[0];
    if (!first) {
      continue;
    }
    if (meta.valueSource === 'preset') {
      const presetValues = getPresetValues(binding.attributeId);
      if (meta.inputType === 'multi_enum') {
        const valueIds: string[] = [];
        for (const item of itemsByAttribute.get(binding.attributeId) ?? []) {
          const valueId = resolvePresetValueId(item, presetValues);
          if (valueId && !valueIds.includes(valueId)) {
            valueIds.push(valueId);
          }
        }
        if (valueIds.length > 0) {
          model[binding.attributeId] = valueIds;
        }
      } else {
        const valueId = resolvePresetValueId(first, presetValues);
        if (valueId) {
          model[binding.attributeId] = valueId;
        }
      }
    } else if (meta.inputType === 'number') {
      const raw = first.numericValue ?? first.valueText;
      const parsed = parseNumericInput(raw);
      if (parsed !== null) {
        model[binding.attributeId] = parsed;
      }
    } else {
      model[binding.attributeId] = first.valueText;
    }
  }
  return model;
}

function buildSpecTextFromSpecs(specs: Record<string, string>): string {
  const parts: string[] = [];
  for (const dim of variantDims.value) {
    const valueId = specs[dim.code];
    if (!valueId) {
      continue;
    }
    const option = dim.options.find((item) => item.id === valueId);
    parts.push(option?.valueText ?? valueId);
  }
  return parts.join(' / ');
}

function buildLoadedSpecText(sku: ProductApi.ProductSkuItem): string {
  const fromSpecs = buildSpecTextFromSpecs(sku.specs);
  if (fromSpecs.length > 0) {
    return fromSpecs;
  }
  return sku.specItems.map((item) => item.valueText).join(' / ');
}

function toNumber(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function buildSkuRows(skus: ProductApi.ProductSkuItem[]): SkuRow[] {
  const rows: SkuRow[] = skus.map((sku) => {
    const specs = { ...sku.specs };
    return {
      costPrice: toNumber(sku.costPrice),
      id: sku.id,
      imageKey: sku.imageKey ?? '',
      imageUrl: sku.imageUrl ?? '',
      marketPrice: toNumber(sku.marketPrice),
      name: sku.name ?? '',
      price: toNumber(sku.price),
      skuCode: sku.skuCode,
      specKey: sku.specKey || buildSpecKey(specs),
      specText: buildLoadedSpecText(sku),
      specs,
      stock: toNumber(sku.stock),
    };
  });
  if (variantDims.value.length === 0) {
    if (rows.length === 0) {
      return [createDefaultSkuRow(form.spuCode)];
    }
    return rows.map((row) => ({
      ...row,
      specKey: '',
      specText: '',
      specs: {},
    }));
  }
  return rows;
}

function applyDetail(detail: ProductApi.ProductDetail) {
  detailVersion.value = detail.version;
  form.spuCode = detail.spuCode;
  form.name = detail.name;
  form.slug = detail.slug ?? '';
  form.subtitle = detail.subtitle ?? '';
  form.brandId = detail.brandId;
  form.categoryId = detail.categoryId;
  appliedCategoryId = detail.categoryId;
  form.description = detail.description ?? '';
  form.detailHtml = detail.detailHtml ?? '';
  detailUploading.value = false;
  form.sort = detail.sort ?? 0;
  form.status = detail.status;
  images.value = detail.images.map((image) => ({
    objectKey: image.objectKey,
    url: image.url,
  }));
  uploadSlotKey.value += 1;
  templateBindings.value = detail.template;
  attrModel.value = buildAttrModel(detail.attributes);
  skuRows.value = buildSkuRows(detail.skus);
}

async function applyDetailAndInit(detail: ProductApi.ProductDetail) {
  applyDetail(detail);
  await nextTick();
  skuEditorRef.value?.initFromSkus(detail.skus);
  appliedId = detail.id;
}

async function loadDetail(id: string) {
  loading.value = true;
  try {
    const detail = await getProductDetailApi(id);
    await applyDetailAndInit(detail);
  } catch {
    // 错误提示由全局响应拦截器统一处理
  } finally {
    loading.value = false;
  }
}

function handleBrandChange(value: unknown) {
  form.brandId = typeof value === 'string' ? value : '';
}

async function handleCategoryChange(value: unknown) {
  const nextId = typeof value === 'string' ? value : '';
  const prevId = form.categoryId;
  if (nextId.length === 0 || nextId === prevId) {
    return;
  }
  const seq = ++categoryRequestSeq;
  form.categoryId = nextId;
  categoryLoading.value = true;
  try {
    const result = await getCategoryTemplateApi(nextId);
    if (seq !== categoryRequestSeq) {
      return;
    }
    templateBindings.value = result.effective;
    appliedCategoryId = nextId;
    resetCategoryScopedState();
    if (prevId.length > 0) {
      message.info('切换分类后已重置属性与 SKU 配置');
    }
  } catch {
    if (seq === categoryRequestSeq) {
      form.categoryId = appliedCategoryId;
    }
  } finally {
    if (seq === categoryRequestSeq) {
      categoryLoading.value = false;
    }
  }
}

function handleStatusChange(value: unknown) {
  if (value === 0 || value === 1 || value === 2) {
    form.status = value;
  }
}

function hasUploadingImage(node: unknown): boolean {
  if (!node || typeof node !== 'object') {
    return false;
  }
  const record = node as { attrs?: Record<string, unknown>; content?: unknown };
  const attrs = record.attrs;
  if (
    attrs &&
    (attrs['data-uploading'] === 'true' ||
      (typeof attrs.src === 'string' && attrs.src.startsWith('blob:')))
  ) {
    return true;
  }
  return (
    Array.isArray(record.content) &&
    record.content.some((child) => hasUploadingImage(child))
  );
}

function handleDetailChange(event: VbenTiptapChangeEvent) {
  detailUploading.value = hasUploadingImage(event.json);
}

function handleSortChange(value: unknown) {
  const parsed = parseNumericInput(value);
  form.sort = parsed === null ? 0 : Math.trunc(parsed);
}

function handleProductImageAdded(payload: { key: string; url: string }) {
  if (images.value.length >= MAX_PRODUCT_IMAGES) {
    message.warning(`商品图片最多 ${MAX_PRODUCT_IMAGES} 张`);
    return;
  }
  if (images.value.some((item) => item.objectKey === payload.key)) {
    return;
  }
  images.value.push({ objectKey: payload.key, url: payload.url });
  uploadSlotKey.value += 1;
}

function setMainImage(index: number) {
  if (index <= 0) {
    return;
  }
  const target = images.value[index];
  if (!target) {
    return;
  }
  images.value.splice(index, 1);
  images.value.unshift(target);
}

function removeImage(index: number) {
  images.value.splice(index, 1);
}

function syncAutoSkuCodes(next: string, prev: string) {
  const prevBase = prev.trim() || 'SKU';
  const nextBase = next.trim() || 'SKU';
  if (prevBase === nextBase) {
    return;
  }
  const prefix = `${prevBase}-`;
  for (const row of skuRows.value) {
    if (row.id || !row.skuCode.startsWith(prefix)) {
      continue;
    }
    const suffix = row.skuCode.slice(prefix.length);
    if (suffix.length === 0 || !/^\d+$/.test(suffix)) {
      continue;
    }
    row.skuCode = `${nextBase}-${suffix}`;
  }
}

function findMissingRequiredAttribute(): null | string {
  for (const binding of spuBindings.value) {
    if (!binding.isRequired) {
      continue;
    }
    if (!hasAttributeValue(binding)) {
      return binding.attribute.name || binding.attribute.code;
    }
  }
  return null;
}

function hasAttributeValue(
  binding: ProductCategoryApi.EffectiveTemplateBinding,
): boolean {
  const meta = binding.attribute;
  const value = attrModel.value[binding.attributeId];
  if (meta.valueSource === 'preset') {
    if (meta.inputType === 'multi_enum') {
      return Array.isArray(value) && value.length > 0;
    }
    return typeof value === 'string' && value.length > 0;
  }
  if (meta.inputType === 'number') {
    return parseNumericInput(value) !== null;
  }
  return typeof value === 'string' && value.trim().length > 0;
}

function findSkuError(): null | string {
  const rows = skuRows.value;
  if (form.status === 1 && rows.length === 0) {
    return '在售商品至少需要一个 SKU';
  }
  if (variantDims.value.length === 0 && rows.length > 1) {
    return '当前分类未配置规格维度，仅支持保留一个 SKU，请删除多余的 SKU';
  }
  const dimCodes = new Set(variantDims.value.map((dim) => dim.code));
  const seenCodes = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const label = `第 ${index + 1} 行`;
    const skuCode = row.skuCode.trim();
    if (skuCode.length === 0) {
      return '请填写 SKU 编码';
    }
    if (skuCode.length > 64) {
      return `${label} SKU 编码长度不能超过 64 个字符`;
    }
    if (seenCodes.has(skuCode)) {
      return `SKU 编码重复：${skuCode}`;
    }
    seenCodes.add(skuCode);
    if (row.name.trim().length > 128) {
      return `${label} SKU 名称长度不能超过 128 个字符`;
    }
    const price = parseNumericInput(row.price);
    if (price === null) {
      return `${label} 请填写 SKU 售价`;
    }
    if (price < 0) {
      return `${label} SKU 售价不能小于 0`;
    }
    const marketPrice = parseNumericInput(row.marketPrice);
    if (marketPrice !== null && marketPrice < 0) {
      return `${label} SKU 划线价不能小于 0`;
    }
    const costPrice = parseNumericInput(row.costPrice);
    if (costPrice !== null && costPrice < 0) {
      return `${label} SKU 成本价不能小于 0`;
    }
    const stock = parseNumericInput(row.stock);
    if (stock === null || !Number.isInteger(stock) || stock < 0) {
      return `${label} SKU 库存必须为不小于 0 的整数`;
    }
    if (variantDims.value.length > 0) {
      for (const dim of variantDims.value) {
        if (!row.specs[dim.code]) {
          return `${label} SKU 规格不完整，请重新生成 SKU 组合`;
        }
      }
      for (const code of Object.keys(row.specs)) {
        if (!dimCodes.has(code)) {
          return `${label} SKU 规格与当前分类模板不一致，请重新生成 SKU 组合`;
        }
      }
    } else if (Object.keys(row.specs).length > 0) {
      return `${label} SKU 规格与当前分类模板不一致，请重新生成 SKU 组合`;
    }
  }
  return null;
}

function validateForm(): boolean {
  if (form.spuCode.trim().length === 0) {
    message.warning('请填写 SPU 编码');
    return false;
  }
  if (form.name.trim().length === 0) {
    message.warning('请填写商品名称');
    return false;
  }
  const slug = form.slug.trim();
  if (slug && (slug.length > 128 || !SLUG_PATTERN.test(slug))) {
    message.warning(
      'Slug 只能包含小写字母、数字和连字符，且不能以连字符开头或结尾，最长 128 个字符',
    );
    return false;
  }
  if (form.brandId.length === 0) {
    message.warning('请选择品牌');
    return false;
  }
  if (form.categoryId.length === 0) {
    message.warning('请选择分类');
    return false;
  }
  if (images.value.length > MAX_PRODUCT_IMAGES) {
    message.warning(`商品图片最多 ${MAX_PRODUCT_IMAGES} 张`);
    return false;
  }
  if (detailUploading.value) {
    message.warning('商品详情图片上传中，请稍候');
    return false;
  }
  const missingAttribute = findMissingRequiredAttribute();
  if (missingAttribute) {
    message.warning(`请填写必填属性：${missingAttribute}`);
    return false;
  }
  const skuError = findSkuError();
  if (skuError) {
    message.warning(skuError);
    return false;
  }
  return true;
}

function buildAttributesPayload(): ProductApi.AttributeValueInput[] {
  const payload: ProductApi.AttributeValueInput[] = [];
  let sort = 0;
  for (const binding of spuBindings.value) {
    const meta = binding.attribute;
    const value = attrModel.value[binding.attributeId];
    if (meta.valueSource === 'preset') {
      if (meta.inputType === 'multi_enum') {
        const valueIds = Array.isArray(value) ? value : [];
        for (const valueId of valueIds) {
          if (!valueId) {
            continue;
          }
          payload.push({
            attributeId: binding.attributeId,
            sort,
            valueId,
          });
          sort += 1;
        }
      } else {
        const valueId = typeof value === 'string' ? value : '';
        if (valueId.length > 0) {
          payload.push({
            attributeId: binding.attributeId,
            sort,
            valueId,
          });
          sort += 1;
        }
      }
    } else if (meta.inputType === 'number') {
      const parsed = parseNumericInput(value);
      if (parsed !== null) {
        payload.push({
          attributeId: binding.attributeId,
          numericValue: parsed,
          sort,
          valueText: String(parsed),
        });
        sort += 1;
      }
    } else {
      const text = typeof value === 'string' ? value.trim() : '';
      if (text.length > 0) {
        payload.push({
          attributeId: binding.attributeId,
          sort,
          valueText: text,
        });
        sort += 1;
      }
    }
  }
  return payload;
}

function buildSkusPayload(): ProductApi.SkuInput[] {
  const hasVariantDims = variantDims.value.length > 0;
  return skuRows.value.map((row, index) => ({
    costPrice: parseNumericInput(row.costPrice) ?? 0,
    id: row.id,
    imageKey: row.imageKey,
    marketPrice: parseNumericInput(row.marketPrice) ?? 0,
    name: row.name.trim(),
    price: parseNumericInput(row.price) ?? 0,
    skuCode: row.skuCode.trim(),
    sort: index,
    specs: hasVariantDims ? { ...row.specs } : {},
    stock: parseNumericInput(row.stock) ?? 0,
  }));
}

function buildSavePayload(): ProductApi.SaveParams {
  const slug = form.slug.trim();
  return {
    attributes: buildAttributesPayload(),
    brandId: form.brandId,
    categoryId: form.categoryId,
    description: form.description,
    detailHtml: form.detailHtml,
    images: images.value.map((image, index) => ({
      objectKey: image.objectKey,
      sort: index,
    })),
    name: form.name.trim(),
    ...(slug ? { slug } : {}),
    skus: buildSkusPayload(),
    sort: form.sort,
    spuCode: form.spuCode.trim(),
    status: form.status,
    subtitle: form.subtitle,
  };
}

async function handleSave() {
  if (saving.value || loading.value) {
    return;
  }
  if (categoryLoading.value) {
    message.warning('分类模板加载中，请稍候');
    return;
  }
  if (editingId.value.length > 0 && detailVersion.value < 1) {
    message.warning('商品详情尚未加载完成，请刷新后重试');
    return;
  }
  if (!validateForm()) {
    return;
  }
  const payload = buildSavePayload();
  saving.value = true;
  try {
    if (editingId.value.length > 0) {
      const detail = await updateProductApi(editingId.value, {
        ...payload,
        version: detailVersion.value,
      });
      await applyDetailAndInit(detail);
      message.success('保存成功');
    } else {
      const detail = await createProductApi(payload);
      await applyDetailAndInit(detail);
      message.success('商品创建成功');
      await router.replace(`/product/product/edit/${detail.id}`);
    }
  } catch {
    // 错误提示由全局响应拦截器统一处理，保留当前表单状态
  } finally {
    saving.value = false;
  }
}

function goBack() {
  void router.push('/product/product');
}

watch(
  () => route.params.id,
  (value) => {
    const nextId = typeof value === 'string' ? value : '';
    if (nextId.length === 0) {
      appliedId = '';
      resetCreateForm();
      return;
    }
    if (nextId === appliedId) {
      return;
    }
    void loadDetail(nextId);
  },
);

watch(
  () => form.spuCode,
  (next, prev) => {
    syncAutoSkuCodes(next, prev);
  },
);

onMounted(async () => {
  loading.value = true;
  try {
    await loadOptions();
    if (editingId.value.length > 0) {
      const detail = await getProductDetailApi(editingId.value);
      await applyDetailAndInit(detail);
    } else {
      resetCreateForm();
    }
  } catch {
    // 错误提示由全局响应拦截器统一处理
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="p-5">
    <Spin :spinning="pageLoading">
      <div class="flex flex-col gap-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <Button @click="goBack">
              <template #icon>
                <ArrowLeft class="size-4" />
              </template>
              返回列表
            </Button>
            <h1 class="text-lg font-semibold">
              {{
                isEdit
                  ? $t('page.product.product.edit')
                  : $t('page.product.product.create')
              }}
            </h1>
          </div>
          <div class="flex items-center gap-2">
            <Button :disabled="saving" @click="goBack">
              {{ $t('page.product.common.cancel') }}
            </Button>
            <Button
              :key="isEdit ? 'edit-save' : 'create-save'"
              v-access:code="savePermission"
              :disabled="loading || categoryLoading || detailUploading"
              :loading="saving"
              type="primary"
              @click="handleSave"
            >
              {{ $t('page.product.common.save') }}
            </Button>
          </div>
        </div>

        <Card title="基本信息">
          <div class="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-2">
            <div class="flex flex-col gap-1">
              <label class="text-sm">
                <span class="mr-1 text-destructive">*</span>SPU 编码
              </label>
              <Input
                v-model:value="form.spuCode"
                :maxlength="64"
                placeholder="请输入 SPU 编码"
              />
            </div>
            <div class="flex flex-col gap-1">
              <label class="text-sm">
                <span class="mr-1 text-destructive">*</span>商品名称
              </label>
              <Input
                v-model:value="form.name"
                :maxlength="128"
                placeholder="请输入商品名称"
              />
            </div>
            <div class="flex flex-col gap-1">
              <label class="text-sm">Slug</label>
              <Input
                v-model:value="form.slug"
                :maxlength="128"
                :placeholder="
                  isEdit ? '留空则不修改' : '留空按商品名称自动生成'
                "
              />
              <span class="text-xs text-muted-foreground">
                小写字母、数字和连字符；留空时新增按名称或 SPU
                编码自动生成，编辑留空保持不变
              </span>
            </div>
            <div class="flex flex-col gap-1">
              <label class="text-sm">副标题</label>
              <Input
                v-model:value="form.subtitle"
                :maxlength="255"
                placeholder="请输入副标题"
              />
            </div>
            <div class="flex flex-col gap-1">
              <label class="text-sm">
                <span class="mr-1 text-destructive">*</span>品牌
              </label>
              <Select
                option-filter-prop="label"
                placeholder="请选择品牌"
                show-search
                :options="brandSelectOptions"
                :value="form.brandId || undefined"
                @update:value="handleBrandChange"
              />
            </div>
            <div class="flex flex-col gap-1">
              <label class="text-sm">
                <span class="mr-1 text-destructive">*</span>分类
              </label>
              <TreeSelect
                placeholder="请选择分类"
                show-search
                tree-default-expand-all
                tree-node-filter-prop="title"
                :tree-data="categoryTreeData"
                :value="form.categoryId || undefined"
                @update:value="handleCategoryChange"
              />
              <span class="text-xs text-muted-foreground">
                仅可选择启用状态的叶子分类，切换分类会重置属性与 SKU 配置。
              </span>
            </div>
            <div class="flex flex-col gap-1">
              <label class="text-sm">状态</label>
              <Select
                :options="STATUS_OPTIONS"
                :value="form.status"
                @update:value="handleStatusChange"
              />
            </div>
            <div class="flex flex-col gap-1">
              <label class="text-sm">排序</label>
              <InputNumber
                class="w-full"
                :precision="0"
                :value="form.sort"
                @update:value="handleSortChange"
              />
            </div>
            <div class="flex flex-col gap-1 md:col-span-2">
              <label class="text-sm">商品描述</label>
              <Textarea
                v-model:value="form.description"
                :maxlength="10000"
                :rows="3"
                placeholder="请输入商品描述"
                show-count
              />
              <span class="text-xs text-muted-foreground">
                用于列表与搜索摘要的简短描述；图文详情请在下方「商品详情」中编辑。
              </span>
            </div>
          </div>
        </Card>

        <Card title="商品图集">
          <div class="flex flex-col gap-3">
            <div class="text-xs text-muted-foreground">
              最多上传 20 张图片，第一张为主图；支持
              JPG/PNG/WebP/AVIF，单张不超过 10MB。
            </div>
            <div class="flex flex-wrap items-start gap-4">
              <div
                v-for="(image, index) in images"
                :key="image.objectKey"
                class="flex w-[120px] flex-col gap-1"
              >
                <div
                  class="relative h-[120px] w-[120px] overflow-hidden rounded border border-border bg-muted/40"
                >
                  <img
                    :src="image.url"
                    alt=""
                    class="h-full w-full object-cover"
                  />
                  <span
                    v-if="index === 0"
                    class="absolute top-1 left-1 rounded bg-primary px-1 text-xs text-primary-foreground"
                  >
                    主图
                  </span>
                </div>
                <div class="flex items-center justify-between gap-1">
                  <Button
                    v-if="index > 0"
                    size="small"
                    type="link"
                    @click="setMainImage(index)"
                  >
                    设为主图
                  </Button>
                  <span v-else class="text-xs text-muted-foreground">
                    第 1 张
                  </span>
                  <Button
                    danger
                    size="small"
                    type="link"
                    @click="removeImage(index)"
                  >
                    删除
                  </Button>
                </div>
              </div>
              <ObjectUpload
                v-if="images.length < MAX_PRODUCT_IMAGES"
                :key="uploadSlotKey"
                scene="product"
                :size="120"
                tip="添加图片"
                @change="handleProductImageAdded"
              />
            </div>
          </div>
        </Card>

        <Card title="商品详情">
          <div class="flex flex-col gap-2">
            <div class="text-xs text-muted-foreground">
              支持文字排版、标题、列表、链接、文字颜色与图片；图片仅支持通过编辑器上传（JPG/PNG/WebP/AVIF，单张不超过
              10MB），保存时由服务端统一清洗，仅保留安全内容。
            </div>
            <VbenTiptap
              v-model="form.detailHtml"
              :colors="DETAIL_COLORS"
              :highlight-colors="DETAIL_HIGHLIGHT_COLORS"
              :image-upload="detailImageUpload"
              :max-height="720"
              :min-height="320"
              placeholder="请输入商品图文详情，可插入图片、文字与列表"
              @change="handleDetailChange"
            />
            <span v-if="detailUploading" class="text-xs text-amber-600">
              详情图片上传中，上传完成前无法保存。
            </span>
          </div>
        </Card>

        <Card title="商品属性">
          <Empty
            v-if="spuBindings.length === 0"
            description="当前分类未配置商品属性，请先选择分类"
          />
          <div v-else class="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-2">
            <div
              v-for="binding in spuBindings"
              :key="binding.attributeId"
              class="flex flex-col gap-1"
            >
              <label class="text-sm">
                <span v-if="binding.isRequired" class="mr-1 text-destructive">
                  *
                </span>
                {{ binding.attribute.name || binding.attribute.code }}
                <span
                  v-if="binding.attribute.unit"
                  class="text-muted-foreground"
                >
                  （{{ binding.attribute.unit }}）
                </span>
              </label>
              <template v-if="binding.attribute.valueSource === 'preset'">
                <Select
                  v-if="binding.attribute.inputType === 'multi_enum'"
                  class="w-full"
                  mode="multiple"
                  placeholder="请选择"
                  :options="presetSelectOptions(binding.attributeId)"
                  :value="getMultiValue(binding.attributeId)"
                  @update:value="
                    (value) => setMultiValue(binding.attributeId, value)
                  "
                />
                <Select
                  v-else
                  allow-clear
                  class="w-full"
                  option-filter-prop="label"
                  placeholder="请选择"
                  show-search
                  :options="presetSelectOptions(binding.attributeId)"
                  :value="getSingleValue(binding.attributeId)"
                  @update:value="
                    (value) => setSingleValue(binding.attributeId, value)
                  "
                />
              </template>
              <InputNumber
                v-else-if="binding.attribute.inputType === 'number'"
                class="w-full"
                :controls="false"
                placeholder="请输入数字"
                :value="getNumberValue(binding.attributeId)"
                @update:value="
                  (value) => setNumberValue(binding.attributeId, value)
                "
              />
              <Select
                v-else-if="binding.attribute.inputType === 'bool'"
                allow-clear
                class="w-full"
                placeholder="请选择"
                :options="BOOL_OPTIONS"
                :value="getSingleValue(binding.attributeId)"
                @update:value="
                  (value) => setSingleValue(binding.attributeId, value)
                "
              />
              <Input
                v-else
                :maxlength="255"
                placeholder="请输入"
                :value="getTextValue(binding.attributeId)"
                @update:value="
                  (value) => setTextValue(binding.attributeId, value)
                "
              />
            </div>
          </div>
        </Card>

        <Card title="SKU 规格与列表">
          <SkuEditor
            ref="skuEditorRef"
            v-model:rows="skuRows"
            :dims="variantDims"
            :spu-code="form.spuCode"
          />
        </Card>
      </div>
    </Spin>
  </div>
</template>
