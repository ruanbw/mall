<script lang="ts" setup>
import type { SkuRow, VariantDim } from './sku';

import type { ProductApi } from '#/api/product/product';

import { computed, ref, watch } from 'vue';

import { Plus } from '@vben/icons';

import {
  Button,
  CheckboxGroup,
  Input,
  InputNumber,
  message,
} from 'ant-design-vue';

import ObjectUpload from '#/components/object-upload/ObjectUpload.vue';

import { buildSpecKey, createDefaultSkuRow } from './sku';

defineOptions({
  name: 'SkuEditor',
});

const props = defineProps<{
  dims: VariantDim[];
  rows: SkuRow[];
  spuCode: string;
}>();

const emit = defineEmits<{
  'update:rows': [rows: SkuRow[]];
}>();

const variantSelection = ref<Record<string, string[]>>({});

const dimsSignature = computed(() =>
  props.dims
    .map(
      (dim) =>
        `${dim.attributeId}:${dim.options.map((item) => item.id).join(',')}`,
    )
    .join('|'),
);

watch(dimsSignature, () => {
  variantSelection.value = {};
});

function getSelection(attributeId: string): string[] {
  return variantSelection.value[attributeId] ?? [];
}

function setSelection(
  attributeId: string,
  values: readonly (boolean | number | string)[],
) {
  variantSelection.value = {
    ...variantSelection.value,
    [attributeId]: values.map((item) =>
      typeof item === 'string' ? item : String(item),
    ),
  };
}

function toCheckboxOptions(dim: VariantDim) {
  return dim.options.map((item) => ({
    label: item.valueText,
    value: item.id,
  }));
}

function initFromSkus(skus: ProductApi.ProductSkuItem[]) {
  const next: Record<string, string[]> = {};
  for (const dim of props.dims) {
    const ids = new Set<string>();
    for (const sku of skus) {
      for (const item of sku.specItems) {
        if (item.attributeId === dim.attributeId) {
          ids.add(item.valueId);
        }
      }
      const byCode = sku.specs[dim.code];
      if (byCode) {
        ids.add(byCode);
      }
    }
    next[dim.attributeId] = [...ids];
  }
  variantSelection.value = next;
}

function reset() {
  variantSelection.value = {};
}

function handleGenerate() {
  const selections = props.dims.map((dim) => ({
    dim,
    valueIds: getSelection(dim.attributeId).filter((valueId) =>
      dim.options.some((option) => option.id === valueId),
    ),
  }));
  if (
    props.dims.length === 0 ||
    selections.some((item) => item.valueIds.length === 0)
  ) {
    message.warning('请为每个规格维度至少选择一个值');
    return;
  }

  let combos: Array<{ specs: Record<string, string>; texts: string[] }> = [
    { specs: {}, texts: [] },
  ];
  for (const { dim, valueIds } of selections) {
    const next: Array<{ specs: Record<string, string>; texts: string[] }> = [];
    for (const combo of combos) {
      for (const valueId of valueIds) {
        const option = dim.options.find((item) => item.id === valueId);
        next.push({
          specs: { ...combo.specs, [dim.code]: valueId },
          texts: [...combo.texts, option?.valueText ?? valueId],
        });
      }
    }
    combos = next;
  }

  const existingBySpecKey = new Map(
    props.rows
      .filter((row) => row.specKey.length > 0)
      .map((row) => [row.specKey, row]),
  );
  const reservedCodes = new Set<string>();
  for (const row of props.rows) {
    const code = row.skuCode.trim();
    if (code.length > 0) {
      reservedCodes.add(code);
    }
  }
  const base = props.spuCode.trim() || 'SKU';
  const rows: SkuRow[] = combos.map((combo, index) => {
    const specKey = buildSpecKey(combo.specs);
    const existing = existingBySpecKey.get(specKey);
    let skuCode = existing?.skuCode ?? '';
    if (skuCode.length === 0) {
      let seq = index + 1;
      let candidate = `${base}-${seq}`;
      while (reservedCodes.has(candidate)) {
        seq += 1;
        candidate = `${base}-${seq}`;
      }
      skuCode = candidate;
    }
    reservedCodes.add(skuCode);
    return {
      costPrice: existing?.costPrice ?? 0,
      id: existing?.id,
      imageKey: existing?.imageKey ?? '',
      imageUrl: existing?.imageUrl ?? '',
      marketPrice: existing?.marketPrice ?? 0,
      name: existing?.name || combo.texts.join(' / '),
      price: existing?.price ?? 0,
      skuCode,
      specKey,
      specText: combo.texts.join(' / '),
      specs: combo.specs,
      stock: existing?.stock ?? 0,
    };
  });
  emit('update:rows', rows);
  message.success(`已生成 ${rows.length} 个 SKU`);
}

function handleAddDefault() {
  emit('update:rows', [...props.rows, createDefaultSkuRow(props.spuCode)]);
}

function handleRemove(index: number) {
  emit(
    'update:rows',
    props.rows.filter((_, rowIndex) => rowIndex !== index),
  );
}

function updateRow(index: number, updater: (row: SkuRow) => SkuRow) {
  emit(
    'update:rows',
    props.rows.map((row, rowIndex) =>
      rowIndex === index ? updater(row) : row,
    ),
  );
}

function handleTextChange(
  index: number,
  field: 'name' | 'skuCode',
  value: unknown,
) {
  const text = typeof value === 'string' ? value : '';
  updateRow(index, (row) =>
    field === 'name' ? { ...row, name: text } : { ...row, skuCode: text },
  );
}

type NumericField = 'costPrice' | 'marketPrice' | 'price' | 'stock';

function handleNumericChange(
  index: number,
  field: NumericField,
  value: unknown,
) {
  const normalized =
    typeof value === 'number' || typeof value === 'string' ? value : undefined;
  updateRow(index, (row) => {
    if (field === 'costPrice') {
      return { ...row, costPrice: normalized };
    }
    if (field === 'marketPrice') {
      return { ...row, marketPrice: normalized };
    }
    if (field === 'price') {
      return { ...row, price: normalized };
    }
    return { ...row, stock: normalized };
  });
}

function handleImageChange(
  index: number,
  payload: { key: string; url: string },
) {
  updateRow(index, (row) => ({
    ...row,
    imageKey: payload.key,
    imageUrl: payload.url,
  }));
}

function handleImageKeyChange(index: number, key: string) {
  if (key.length > 0) {
    return;
  }
  updateRow(index, (row) => ({ ...row, imageKey: '', imageUrl: '' }));
}

defineExpose({
  initFromSkus,
  reset,
});
</script>

<template>
  <div class="flex flex-col gap-4">
    <div
      v-if="dims.length > 0"
      class="flex flex-col gap-3 rounded border border-border bg-muted/30 p-3"
    >
      <div class="text-sm font-medium">规格值选择</div>
      <div class="flex flex-col gap-3">
        <div
          v-for="dim in dims"
          :key="dim.attributeId"
          class="flex flex-wrap items-start gap-2"
        >
          <div class="w-28 shrink-0 pt-1 text-sm text-muted-foreground">
            {{ dim.name }}
          </div>
          <div class="flex flex-1 flex-wrap items-center gap-y-1">
            <CheckboxGroup
              v-if="dim.options.length > 0"
              :options="toCheckboxOptions(dim)"
              :value="getSelection(dim.attributeId)"
              @update:value="(values) => setSelection(dim.attributeId, values)"
            />
            <span v-else class="text-xs text-muted-foreground">
              该属性暂无可选预设值
            </span>
          </div>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <Button type="primary" @click="handleGenerate">生成 SKU 组合</Button>
        <span class="text-xs text-muted-foreground">
          勾选各规格维度的值后生成组合；已有 SKU
          若规格组合一致将保留原有编码、价格、库存与图片。
        </span>
      </div>
    </div>
    <div
      v-else
      class="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-muted/30 px-3 py-2"
    >
      <span class="text-xs text-muted-foreground">
        当前分类未配置规格维度，仅可维护一个默认 SKU（规格为空）。
      </span>
      <Button
        v-if="rows.length === 0"
        size="small"
        type="primary"
        @click="handleAddDefault"
      >
        <template #icon>
          <Plus class="size-4" />
        </template>
        添加 SKU
      </Button>
    </div>

    <div class="overflow-x-auto">
      <table class="w-full min-w-[1220px] table-fixed border-collapse text-sm">
        <colgroup>
          <col class="w-[150px]" />
          <col class="w-[190px]" />
          <col class="w-[190px]" />
          <col class="w-[130px]" />
          <col class="w-[130px]" />
          <col class="w-[130px]" />
          <col class="w-[110px]" />
          <col class="w-[110px]" />
          <col class="w-[80px]" />
        </colgroup>
        <thead>
          <tr
            class="border-b border-border bg-muted/40 text-left text-muted-foreground"
          >
            <th class="px-2 py-2 font-medium">规格</th>
            <th class="px-2 py-2 font-medium">
              <span class="mr-1 text-destructive">*</span>SKU 编码
            </th>
            <th class="px-2 py-2 font-medium">名称</th>
            <th class="px-2 py-2 font-medium">
              <span class="mr-1 text-destructive">*</span>售价
            </th>
            <th class="px-2 py-2 font-medium">划线价</th>
            <th class="px-2 py-2 font-medium">成本价</th>
            <th class="px-2 py-2 font-medium">库存</th>
            <th class="px-2 py-2 font-medium">图片</th>
            <th class="px-2 py-2 font-medium">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="rows.length === 0">
            <td class="px-2 py-6 text-center text-muted-foreground" colspan="9">
              {{
                dims.length > 0
                  ? '请选择规格值并点击“生成 SKU 组合”'
                  : '暂无 SKU'
              }}
            </td>
          </tr>
          <tr
            v-for="(row, index) in rows"
            :key="row.specKey || row.id || `row-${index}`"
            class="border-b border-border align-top"
          >
            <td class="px-2 py-2 break-all">
              {{ dims.length > 0 ? row.specText || '-' : '默认规格' }}
            </td>
            <td class="px-2 py-2">
              <Input
                :maxlength="64"
                placeholder="请输入 SKU 编码"
                :value="row.skuCode"
                @update:value="
                  (value) => handleTextChange(index, 'skuCode', value)
                "
              />
            </td>
            <td class="px-2 py-2">
              <Input
                :maxlength="128"
                placeholder="选填"
                :value="row.name"
                @update:value="
                  (value) => handleTextChange(index, 'name', value)
                "
              />
            </td>
            <td class="px-2 py-2">
              <InputNumber
                class="w-full"
                :min="0"
                :precision="2"
                placeholder="0.00"
                :value="row.price"
                @update:value="
                  (value) => handleNumericChange(index, 'price', value)
                "
              />
            </td>
            <td class="px-2 py-2">
              <InputNumber
                class="w-full"
                :min="0"
                :precision="2"
                placeholder="0.00"
                :value="row.marketPrice"
                @update:value="
                  (value) => handleNumericChange(index, 'marketPrice', value)
                "
              />
            </td>
            <td class="px-2 py-2">
              <InputNumber
                class="w-full"
                :min="0"
                :precision="2"
                placeholder="0.00"
                :value="row.costPrice"
                @update:value="
                  (value) => handleNumericChange(index, 'costPrice', value)
                "
              />
            </td>
            <td class="px-2 py-2">
              <InputNumber
                class="w-full"
                :min="0"
                :precision="0"
                placeholder="0"
                :value="row.stock"
                @update:value="
                  (value) => handleNumericChange(index, 'stock', value)
                "
              />
            </td>
            <td class="px-2 py-2">
              <ObjectUpload
                scene="sku"
                :size="48"
                :model-value="row.imageKey"
                :preview-url="row.imageUrl"
                @change="(payload) => handleImageChange(index, payload)"
                @update:model-value="(key) => handleImageKeyChange(index, key)"
              />
            </td>
            <td class="px-2 py-2">
              <Button
                danger
                size="small"
                type="link"
                @click="handleRemove(index)"
              >
                删除
              </Button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="flex flex-col gap-1 text-xs text-muted-foreground">
      <span>
        提示：移除已有 SKU 并在保存后生效将停用该
        SKU；规格组合一致的行在重新生成时会保留原有信息。
      </span>
      <span v-if="dims.length > 0">
        修改规格勾选后需重新点击“生成 SKU 组合”，保存时以当前 SKU 列表为准。
      </span>
    </div>
  </div>
</template>
