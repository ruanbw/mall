<script lang="ts" setup>
import type { ProductAttributeApi } from '#/api/product/attribute';

import { computed, reactive, ref } from 'vue';

import { Plus } from '@vben/icons';
import { $t } from '@vben/locales';

import {
  Button,
  Drawer,
  Form,
  FormItem,
  Input,
  InputNumber,
  message,
  Modal,
  Popconfirm,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
} from 'ant-design-vue';
import dayjs from 'dayjs';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  createAttributeApi,
  createAttributeValueApi,
  deleteAttributeApi,
  deleteAttributeValueApi,
  getAttributeDetailApi,
  getAttributeListApi,
  updateAttributeApi,
  updateAttributeValueApi,
} from '#/api/product/attribute';

interface AttributeQueryForm {
  inputType?: ProductAttributeApi.AttributeInputType;
  keyword?: string;
  status?: number;
}

interface AttributeFormState {
  code: string;
  inputType?: ProductAttributeApi.AttributeInputType;
  name: string;
  status: number;
  unit: string;
  valueSource: ProductAttributeApi.AttributeValueSource;
}

interface DetailFormState {
  inputType?: ProductAttributeApi.AttributeInputType;
  name: string;
  status: number;
  unit: string;
  valueSource?: ProductAttributeApi.AttributeValueSource;
}

interface GridPageParams {
  page: {
    currentPage: number;
    pageSize: number;
  };
}

interface PresetValueFormState {
  numericValue: number | undefined;
  sort: number | undefined;
  status: number;
  valueText: string;
}

interface PresetValueRow {
  numericValue: number | undefined;
  sort: number | undefined;
  valueText: string;
}

const ATTRIBUTE_CODE_RE = /^[a-z][a-z0-9_]{0,39}$/;
const ATTRIBUTE_CODE_MESSAGE =
  '编码需以小写字母开头，仅含小写字母、数字、下划线，最长 40 位';

const INPUT_TYPE_OPTIONS: Array<{
  label: string;
  value: ProductAttributeApi.AttributeInputType;
}> = [
  { label: '单选枚举', value: 'enum' },
  { label: '多选枚举', value: 'multi_enum' },
  { label: '数值', value: 'number' },
  { label: '文本', value: 'text' },
  { label: '布尔', value: 'bool' },
];

const INPUT_TYPE_LABELS: Record<
  ProductAttributeApi.AttributeInputType,
  string
> = {
  bool: '布尔',
  enum: '单选枚举',
  multi_enum: '多选枚举',
  number: '数值',
  text: '文本',
};

const VALUE_SOURCE_OPTIONS: Array<{
  label: string;
  value: ProductAttributeApi.AttributeValueSource;
}> = [
  { label: '预设值', value: 'preset' },
  { label: '自由填写', value: 'free' },
];

const VALUE_SOURCE_LABELS: Record<
  ProductAttributeApi.AttributeValueSource,
  string
> = {
  free: '自由填写',
  preset: '预设值',
};

const statusOptions = [
  { label: $t('page.product.common.enabled'), value: 1 },
  { label: $t('page.product.common.disabled'), value: 0 },
];

function formatDateTime(value: unknown): string {
  return typeof value === 'string' && value
    ? dayjs(value).format('YYYY-MM-DD HH:mm')
    : '-';
}

function formatInputType(value: unknown): string {
  if (typeof value !== 'string') {
    return '-';
  }
  return (
    INPUT_TYPE_LABELS[value as ProductAttributeApi.AttributeInputType] ?? value
  );
}

function formatValueSource(value: unknown): string {
  if (typeof value !== 'string') {
    return '-';
  }
  return (
    VALUE_SOURCE_LABELS[value as ProductAttributeApi.AttributeValueSource] ??
    value
  );
}

function formatText(value: unknown): string {
  return typeof value === 'string' && value ? value : '-';
}

function toNumericInput(value: null | string): number | undefined {
  if (value === null || value === '') {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function hasNumericValue(value: unknown): boolean {
  return (
    value !== null && value !== undefined && Number.isFinite(Number(value))
  );
}

const [Grid, gridApi] = useVbenVxeGrid<ProductAttributeApi.Attribute>({
  formOptions: {
    collapsed: false,
    schema: [
      {
        component: 'Input',
        componentProps: {
          placeholder: '请输入属性编码/名称',
        },
        fieldName: 'keyword',
        label: '关键词',
      },
      {
        component: 'Select',
        componentProps: {
          allowClear: true,
          options: INPUT_TYPE_OPTIONS,
          placeholder: '全部',
        },
        fieldName: 'inputType',
        label: '输入类型',
      },
      {
        component: 'Select',
        componentProps: {
          allowClear: true,
          options: statusOptions,
          placeholder: '全部',
        },
        fieldName: 'status',
        label: $t('page.product.common.status'),
      },
    ],
    submitOnChange: false,
  },
  gridOptions: {
    columns: [
      {
        field: 'code',
        minWidth: 160,
        title: '属性编码',
      },
      {
        field: 'name',
        minWidth: 140,
        title: '属性名称',
      },
      {
        field: 'inputType',
        formatter: ({ cellValue }: { cellValue: unknown }) =>
          formatInputType(cellValue),
        title: '输入类型',
        width: 110,
      },
      {
        field: 'unit',
        formatter: ({ cellValue }: { cellValue: unknown }) =>
          formatText(cellValue),
        title: '单位',
        width: 80,
      },
      {
        field: 'valueSource',
        formatter: ({ cellValue }: { cellValue: unknown }) =>
          formatValueSource(cellValue),
        title: '值来源',
        width: 100,
      },
      {
        field: 'valueCount',
        formatter: ({ cellValue }: { cellValue: unknown }) =>
          typeof cellValue === 'number' ? cellValue : 0,
        title: '预设值数量',
        width: 110,
      },
      {
        field: 'status',
        slots: { default: 'status' },
        title: $t('page.product.common.status'),
        width: 90,
      },
      {
        field: 'createdAt',
        formatter: ({ cellValue }: { cellValue: unknown }) =>
          formatDateTime(cellValue),
        title: '创建时间',
        width: 170,
      },
      {
        align: 'center',
        field: 'action',
        fixed: 'right',
        slots: { default: 'action' },
        title: $t('page.product.common.actions'),
        width: 140,
      },
    ],
    height: 'auto',
    pagerConfig: { enabled: true },
    proxyConfig: {
      ajax: {
        query: async (
          { page }: GridPageParams,
          formValues: AttributeQueryForm = {},
        ) => {
          const params: ProductAttributeApi.ListParams = {
            page: page.currentPage,
            pageSize: page.pageSize,
          };
          const keyword = formValues.keyword?.trim();
          if (keyword) {
            params.keyword = keyword;
          }
          if (formValues.inputType) {
            params.inputType = formValues.inputType;
          }
          if (formValues.status === 0 || formValues.status === 1) {
            params.status = formValues.status;
          }
          return getAttributeListApi(params);
        },
      },
    },
    rowConfig: { keyField: 'id' },
    toolbarConfig: { custom: true, refresh: true, zoom: true },
  },
});

const createOpen = ref(false);
const createSubmitting = ref(false);
const createForm = reactive<AttributeFormState>({
  code: '',
  inputType: undefined,
  name: '',
  status: 1,
  unit: '',
  valueSource: 'preset',
});
const presetRows = ref<PresetValueRow[]>([]);

const createStatusEnabled = computed({
  get: () => createForm.status === 1,
  set: (checked: boolean) => {
    createForm.status = checked ? 1 : 0;
  },
});

function openCreate() {
  createForm.code = '';
  createForm.name = '';
  createForm.inputType = undefined;
  createForm.valueSource = 'preset';
  createForm.unit = '';
  createForm.status = 1;
  presetRows.value = [];
  createOpen.value = true;
}

function addPresetRow() {
  presetRows.value.push({
    numericValue: undefined,
    sort: 0,
    valueText: '',
  });
}

function removePresetRow(index: number) {
  presetRows.value.splice(index, 1);
}

async function handleCreateSubmit() {
  const code = createForm.code.trim();
  if (!code) {
    message.warning('请输入属性编码');
    return;
  }
  if (!ATTRIBUTE_CODE_RE.test(code)) {
    message.warning(ATTRIBUTE_CODE_MESSAGE);
    return;
  }
  const name = createForm.name.trim();
  if (!name) {
    message.warning('请输入属性名称');
    return;
  }
  if (name.length > 64) {
    message.warning('属性名称不能超过 64 个字符');
    return;
  }
  const inputType = createForm.inputType;
  if (!inputType) {
    message.warning('请选择输入类型');
    return;
  }
  const valueSource = createForm.valueSource;
  const isNumberType = inputType === 'number';

  const values: ProductAttributeApi.ValueInput[] = [];
  if (valueSource === 'preset') {
    const rows = presetRows.value;
    for (const [index, row] of rows.entries()) {
      const valueText = row.valueText.trim();
      if (!valueText) {
        message.warning(`第 ${index + 1} 行预设值的属性值不能为空`);
        return;
      }
      if (valueText.length > 128) {
        message.warning(`第 ${index + 1} 行预设值不能超过 128 个字符`);
        return;
      }
      if (isNumberType && !hasNumericValue(row.numericValue)) {
        message.warning(`第 ${index + 1} 行数值属性的预设值必须填写数字值`);
        return;
      }
      if (!Number.isInteger(row.sort ?? 0)) {
        message.warning(`第 ${index + 1} 行排序值必须为整数`);
        return;
      }
    }
    const seen = new Set<string>();
    for (const row of rows) {
      const valueText = row.valueText.trim();
      if (seen.has(valueText)) {
        message.warning(`预设值“${valueText}”重复`);
        return;
      }
      seen.add(valueText);
    }
    for (const row of rows) {
      values.push({
        sort: row.sort ?? 0,
        valueText: row.valueText.trim(),
        ...(isNumberType ? { numericValue: row.numericValue } : {}),
      });
    }
  }

  createSubmitting.value = true;
  try {
    await createAttributeApi({
      code,
      inputType,
      name,
      status: createForm.status,
      unit: createForm.unit.trim(),
      valueSource,
      values,
    });
    message.success('属性已新增');
    createOpen.value = false;
    await gridApi.reload();
  } catch {
    // 错误提示由全局响应拦截器统一处理
  } finally {
    createSubmitting.value = false;
  }
}

const drawerOpen = ref(false);
const detailLoading = ref(false);
const detailSaving = ref(false);
const editingAttributeId = ref('');
const detail = ref<null | ProductAttributeApi.Attribute>(null);
const detailForm = reactive<DetailFormState>({
  inputType: undefined,
  name: '',
  status: 1,
  unit: '',
  valueSource: undefined,
});

const detailValues = computed(() => detail.value?.values ?? []);
const isPresetSource = computed(() => detail.value?.valueSource === 'preset');
const hasExistingValues = computed(() => detailValues.value.length > 0);

const detailStatusEnabled = computed({
  get: () => detailForm.status === 1,
  set: (checked: boolean) => {
    detailForm.status = checked ? 1 : 0;
  },
});

async function loadDetail(id: string, syncForm = true): Promise<boolean> {
  detailLoading.value = true;
  try {
    const data = await getAttributeDetailApi(id);
    detail.value = data;
    if (syncForm) {
      detailForm.name = data.name;
      detailForm.inputType = data.inputType;
      detailForm.valueSource = data.valueSource;
      detailForm.unit = data.unit;
      detailForm.status = data.status;
    }
    return true;
  } catch {
    return false;
  } finally {
    detailLoading.value = false;
  }
}

async function openEdit(row: ProductAttributeApi.Attribute) {
  editingAttributeId.value = row.id;
  detail.value = null;
  drawerOpen.value = true;
  const loaded = await loadDetail(row.id);
  if (!loaded) {
    drawerOpen.value = false;
  }
}

async function handleDetailSave() {
  const id = editingAttributeId.value;
  if (!id) {
    return;
  }
  const name = detailForm.name.trim();
  if (!name) {
    message.warning('请输入属性名称');
    return;
  }
  if (name.length > 64) {
    message.warning('属性名称不能超过 64 个字符');
    return;
  }
  const inputType = detailForm.inputType;
  if (!inputType) {
    message.warning('请选择输入类型');
    return;
  }
  const valueSource = detailForm.valueSource;
  if (!valueSource) {
    message.warning('请选择值来源');
    return;
  }

  detailSaving.value = true;
  try {
    await updateAttributeApi(id, {
      inputType,
      name,
      status: detailForm.status,
      unit: detailForm.unit.trim(),
      valueSource,
    });
    message.success('属性已保存');
    await Promise.all([loadDetail(id), gridApi.reload()]);
  } catch {
    // 错误提示由全局响应拦截器统一处理
  } finally {
    detailSaving.value = false;
  }
}

const valueModalOpen = ref(false);
const valueSubmitting = ref(false);
const valueEditingId = ref('');
const valueForm = reactive<PresetValueFormState>({
  numericValue: undefined,
  sort: 0,
  status: 1,
  valueText: '',
});

const valueStatusEnabled = computed({
  get: () => valueForm.status === 1,
  set: (checked: boolean) => {
    valueForm.status = checked ? 1 : 0;
  },
});

function openValueCreate() {
  valueEditingId.value = '';
  valueForm.valueText = '';
  valueForm.numericValue = undefined;
  valueForm.sort = 0;
  valueForm.status = 1;
  valueModalOpen.value = true;
}

function openValueEdit(value: ProductAttributeApi.AttributeValue) {
  valueEditingId.value = value.id;
  valueForm.valueText = value.valueText;
  valueForm.numericValue = toNumericInput(value.numericValue);
  valueForm.sort = value.sort;
  valueForm.status = value.status;
  valueModalOpen.value = true;
}

async function handleValueSubmit() {
  const attributeId = editingAttributeId.value;
  if (!attributeId) {
    return;
  }
  const valueText = valueForm.valueText.trim();
  if (!valueText) {
    message.warning('请输入属性值');
    return;
  }
  if (valueText.length > 128) {
    message.warning('属性值不能超过 128 个字符');
    return;
  }
  const isNumberType = detail.value?.inputType === 'number';
  if (isNumberType && !hasNumericValue(valueForm.numericValue)) {
    message.warning('数值属性预设值必须填写数字值');
    return;
  }
  const sort = valueForm.sort ?? 0;
  if (!Number.isInteger(sort)) {
    message.warning('排序值必须为整数');
    return;
  }

  const payload: ProductAttributeApi.ValueInput = {
    sort,
    status: valueForm.status,
    valueText,
    ...(isNumberType ? { numericValue: valueForm.numericValue } : {}),
  };

  valueSubmitting.value = true;
  try {
    if (valueEditingId.value) {
      await updateAttributeValueApi(attributeId, valueEditingId.value, payload);
      message.success('属性值已更新');
    } else {
      await createAttributeValueApi(attributeId, payload);
      message.success('属性值已新增');
    }
    valueModalOpen.value = false;
    await Promise.all([loadDetail(attributeId, false), gridApi.reload()]);
  } catch {
    // 错误提示由全局响应拦截器统一处理
  } finally {
    valueSubmitting.value = false;
  }
}

async function handleDeleteValue(value: ProductAttributeApi.AttributeValue) {
  const attributeId = editingAttributeId.value;
  if (!attributeId) {
    return;
  }
  try {
    await deleteAttributeValueApi(attributeId, value.id);
    message.success('属性值已删除');
    await Promise.all([loadDetail(attributeId, false), gridApi.reload()]);
  } catch {
    // 错误提示由全局响应拦截器统一处理
  }
}

async function handleDeleteAttribute(row: ProductAttributeApi.Attribute) {
  try {
    await deleteAttributeApi(row.id);
    message.success('属性已删除');
    await gridApi.reload();
  } catch {
    // 错误提示由全局响应拦截器统一处理
  }
}
</script>

<template>
  <div class="h-full">
    <Grid>
      <template #toolbar-actions>
        <Button
          v-access:code="['product:attribute:create']"
          type="primary"
          @click="openCreate"
        >
          <template #icon>
            <Plus class="size-4" />
          </template>
          新增属性
        </Button>
      </template>

      <template #status="{ row }">
        <Tag :color="row.status === 1 ? 'success' : 'default'">
          {{
            row.status === 1
              ? $t('page.product.common.enabled')
              : $t('page.product.common.disabled')
          }}
        </Tag>
      </template>

      <template #action="{ row }">
        <Space :size="0">
          <Button
            v-access:code="['product:attribute:update']"
            size="small"
            type="link"
            @click="openEdit(row)"
          >
            {{ $t('page.product.common.edit') }}
          </Button>
          <Popconfirm
            title="确定删除该属性吗？"
            @confirm="handleDeleteAttribute(row)"
          >
            <Button
              v-access:code="['product:attribute:delete']"
              danger
              size="small"
              type="link"
            >
              {{ $t('page.product.common.delete') }}
            </Button>
          </Popconfirm>
        </Space>
      </template>
    </Grid>

    <Modal
      v-model:open="createOpen"
      :confirm-loading="createSubmitting"
      :mask-closable="false"
      title="新增属性"
      :width="640"
      @cancel="createOpen = false"
      @ok="handleCreateSubmit"
    >
      <Form :model="createForm" layout="vertical">
        <FormItem
          extra="小写字母开头，仅含小写字母、数字、下划线，最长 40 位"
          label="属性编码"
          required
        >
          <Input
            v-model:value="createForm.code"
            :maxlength="40"
            placeholder="请输入属性编码"
          />
        </FormItem>
        <FormItem label="属性名称" required>
          <Input
            v-model:value="createForm.name"
            :maxlength="64"
            placeholder="请输入属性名称"
          />
        </FormItem>
        <div class="grid grid-cols-2 gap-x-4">
          <FormItem label="输入类型" required>
            <Select
              v-model:value="createForm.inputType"
              :options="INPUT_TYPE_OPTIONS"
              placeholder="请选择输入类型"
              style="width: 100%"
            />
          </FormItem>
          <FormItem label="值来源" required>
            <Select
              v-model:value="createForm.valueSource"
              :options="VALUE_SOURCE_OPTIONS"
              style="width: 100%"
            />
          </FormItem>
          <FormItem label="单位">
            <Input
              v-model:value="createForm.unit"
              :maxlength="16"
              placeholder="如 kg、cm"
            />
          </FormItem>
          <FormItem :label="$t('page.product.common.status')">
            <Switch
              v-model:checked="createStatusEnabled"
              checked-children="启用"
              un-checked-children="禁用"
            />
          </FormItem>
        </div>

        <template v-if="createForm.valueSource === 'preset'">
          <div class="mb-2 flex items-center justify-between">
            <span class="text-sm font-medium">预设属性值</span>
            <Button size="small" type="dashed" @click="addPresetRow">
              <template #icon>
                <Plus class="size-3.5" />
              </template>
              添加一行
            </Button>
          </div>
          <div
            v-if="presetRows.length === 0"
            class="rounded border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground"
          >
            暂未添加预设值，可创建后再补充，或点击“添加一行”。
          </div>
          <div v-else class="flex flex-col gap-2">
            <div
              v-for="(row, index) in presetRows"
              :key="index"
              class="flex items-start gap-2 rounded border border-border p-2"
            >
              <Input
                v-model:value="row.valueText"
                :maxlength="128"
                class="flex-1"
                placeholder="属性值"
              />
              <InputNumber
                v-if="createForm.inputType === 'number'"
                v-model:value="row.numericValue"
                placeholder="数值"
                style="width: 120px"
              />
              <InputNumber
                v-model:value="row.sort"
                :precision="0"
                :step="1"
                placeholder="排序"
                style="width: 100px"
              />
              <Button
                danger
                size="small"
                type="text"
                @click="removePresetRow(index)"
              >
                删除
              </Button>
            </div>
          </div>
        </template>
      </Form>
    </Modal>

    <Drawer v-model:open="drawerOpen" title="编辑属性" :width="760">
      <div
        v-if="detailLoading && !detail"
        class="flex items-center justify-center py-16"
      >
        <Spin />
      </div>
      <template v-else-if="detail">
        <Spin :spinning="detailLoading">
          <div class="mb-6">
            <div class="mb-3 text-base font-semibold">基本信息</div>
            <Form :model="detailForm" layout="vertical">
              <div class="grid grid-cols-2 gap-x-4">
                <FormItem label="属性编码">
                  <Input :value="detail.code" disabled />
                </FormItem>
                <FormItem label="属性名称" required>
                  <Input
                    v-model:value="detailForm.name"
                    :maxlength="64"
                    placeholder="请输入属性名称"
                  />
                </FormItem>
                <FormItem label="输入类型" required>
                  <Select
                    v-model:value="detailForm.inputType"
                    :disabled="hasExistingValues"
                    :options="INPUT_TYPE_OPTIONS"
                    style="width: 100%"
                  />
                </FormItem>
                <FormItem label="值来源" required>
                  <Select
                    v-model:value="detailForm.valueSource"
                    :disabled="hasExistingValues"
                    :options="VALUE_SOURCE_OPTIONS"
                    style="width: 100%"
                  />
                </FormItem>
                <FormItem label="单位">
                  <Input
                    v-model:value="detailForm.unit"
                    :maxlength="16"
                    placeholder="如 kg、cm"
                  />
                </FormItem>
                <FormItem :label="$t('page.product.common.status')">
                  <Switch
                    v-model:checked="detailStatusEnabled"
                    checked-children="启用"
                    un-checked-children="禁用"
                  />
                </FormItem>
              </div>
              <div
                v-if="hasExistingValues"
                class="text-xs text-muted-foreground"
              >
                已有预设值，不能修改输入类型或值来源。
              </div>
            </Form>
          </div>

          <div>
            <div class="mb-3 flex items-center justify-between">
              <div class="text-base font-semibold">属性预设值</div>
              <Button
                v-if="isPresetSource"
                v-access:code="['product:attribute:update']"
                size="small"
                type="primary"
                @click="openValueCreate"
              >
                <template #icon>
                  <Plus class="size-3.5" />
                </template>
                新增属性值
              </Button>
            </div>

            <template v-if="isPresetSource">
              <div
                v-if="detailValues.length > 0"
                class="overflow-hidden rounded border border-border"
              >
                <table class="w-full table-fixed text-sm">
                  <thead
                    class="bg-muted/40 text-left text-xs text-muted-foreground"
                  >
                    <tr>
                      <th class="px-3 py-2 font-medium">属性值</th>
                      <th
                        v-if="detail.inputType === 'number'"
                        class="w-24 px-3 py-2 font-medium"
                      >
                        数值
                      </th>
                      <th class="w-20 px-3 py-2 font-medium">排序</th>
                      <th class="w-20 px-3 py-2 font-medium">状态</th>
                      <th class="w-28 px-3 py-2 text-right font-medium">
                        操作
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="value in detailValues"
                      :key="value.id"
                      class="border-t border-border"
                    >
                      <td class="truncate px-3 py-2">{{ value.valueText }}</td>
                      <td
                        v-if="detail.inputType === 'number'"
                        class="px-3 py-2"
                      >
                        {{ value.numericValue ?? '-' }}
                      </td>
                      <td class="px-3 py-2">{{ value.sort }}</td>
                      <td class="px-3 py-2">
                        <Tag
                          :color="value.status === 1 ? 'success' : 'default'"
                        >
                          {{
                            value.status === 1
                              ? $t('page.product.common.enabled')
                              : $t('page.product.common.disabled')
                          }}
                        </Tag>
                      </td>
                      <td class="px-3 py-2 text-right">
                        <Space :size="0">
                          <Button
                            v-access:code="['product:attribute:update']"
                            size="small"
                            type="link"
                            @click="openValueEdit(value)"
                          >
                            {{ $t('page.product.common.edit') }}
                          </Button>
                          <Popconfirm
                            title="确定删除该属性值吗？"
                            @confirm="handleDeleteValue(value)"
                          >
                            <Button
                              v-access:code="['product:attribute:update']"
                              danger
                              size="small"
                              type="link"
                            >
                              {{ $t('page.product.common.delete') }}
                            </Button>
                          </Popconfirm>
                        </Space>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div
                v-else
                class="rounded border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground"
              >
                暂无预设值
              </div>
            </template>
            <div
              v-else
              class="rounded border border-dashed border-border px-3 py-4 text-sm text-muted-foreground"
            >
              当前值来源为自由填写，无需配置预设值。如需配置预设值，请先将值来源修改为“预设值”并保存。
            </div>
          </div>
        </Spin>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2">
          <Button @click="drawerOpen = false">
            {{ $t('page.product.common.cancel') }}
          </Button>
          <Button
            v-access:code="['product:attribute:update']"
            :disabled="detailLoading || !detail"
            :loading="detailSaving"
            type="primary"
            @click="handleDetailSave"
          >
            {{ $t('page.product.common.save') }}
          </Button>
        </div>
      </template>
    </Drawer>

    <Modal
      v-model:open="valueModalOpen"
      :confirm-loading="valueSubmitting"
      :mask-closable="false"
      :title="valueEditingId ? '编辑属性值' : '新增属性值'"
      :width="480"
      @cancel="valueModalOpen = false"
      @ok="handleValueSubmit"
    >
      <Form :model="valueForm" layout="vertical">
        <FormItem label="属性值" required>
          <Input
            v-model:value="valueForm.valueText"
            :maxlength="128"
            placeholder="请输入属性值"
          />
        </FormItem>
        <FormItem v-if="detail?.inputType === 'number'" label="数值" required>
          <InputNumber
            v-model:value="valueForm.numericValue"
            placeholder="请输入数值"
            style="width: 100%"
          />
        </FormItem>
        <FormItem :label="$t('page.product.common.sort')">
          <InputNumber
            v-model:value="valueForm.sort"
            :precision="0"
            :step="1"
            style="width: 100%"
          />
        </FormItem>
        <FormItem :label="$t('page.product.common.status')">
          <Switch
            v-model:checked="valueStatusEnabled"
            checked-children="启用"
            un-checked-children="禁用"
          />
        </FormItem>
      </Form>
    </Modal>
  </div>
</template>
