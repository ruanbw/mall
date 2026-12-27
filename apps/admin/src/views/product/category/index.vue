<script lang="ts" setup>
import type { TableColumnsType } from 'ant-design-vue';

import type { ProductAttributeApi } from '#/api/product/attribute';
import type { ProductCategoryApi } from '#/api/product/category';

import { computed, nextTick, onMounted, reactive, ref } from 'vue';

import { useAccess } from '@vben/access';
import { Plus } from '@vben/icons';
import { $t } from '@vben/locales';

import {
  Alert,
  Button,
  Divider,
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
  Table,
  Tag,
  TreeSelect,
} from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import { getAttributeOptionsApi } from '#/api/product/attribute';
import {
  createCategoryApi,
  deleteCategoryApi,
  getCategoryTemplateApi,
  getCategoryTreeApi,
  moveCategoryApi,
  updateCategoryApi,
  updateCategoryTemplateApi,
} from '#/api/product/category';
import ObjectUpload from '#/components/object-upload/ObjectUpload.vue';

const MAX_CATEGORY_LEVEL = 4;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const INPUT_TYPE_LABELS: Partial<
  Record<ProductAttributeApi.AttributeInputType, string>
> = {
  bool: '布尔',
  enum: '单选枚举',
  multi_enum: '多选枚举',
  number: '数值',
  text: '文本',
};

interface AttributeMeta {
  code: string;
  id: string;
  inputType: ProductAttributeApi.AttributeInputType;
  name: string;
  valueSource: ProductAttributeApi.AttributeValueSource;
}

type BooleanBindingField =
  | 'isFilterable'
  | 'isRequired'
  | 'isSearchable'
  | 'isVariantSpec';

interface CategoryFormState {
  iconKey: string;
  iconUrl: string;
  id: string;
  name: string;
  parentId: null | string;
  parentName: string;
  slug: string;
  sort: number;
  status: number;
}

interface MoveTreeNode {
  children?: MoveTreeNode[];
  disabled: boolean;
  selectable: boolean;
  title: string;
  value: string;
}

interface TemplateRow {
  attributeId?: string;
  isFilterable: boolean;
  isRequired: boolean;
  isSearchable: boolean;
  isVariantSpec: boolean;
  key: number;
  sort: number;
}

function normalizeInteger(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  return Math.trunc(num);
}

function inputTypeLabel(inputType?: string): string {
  if (!inputType) {
    return '-';
  }
  return (
    INPUT_TYPE_LABELS[inputType as ProductAttributeApi.AttributeInputType] ??
    inputType
  );
}

function flagColor(value: unknown): string {
  return value ? 'success' : 'default';
}

function flagText(value: unknown): string {
  return value ? '是' : '否';
}

function normalizeCategoryTree(
  nodes: ProductCategoryApi.CategoryNode[],
): ProductCategoryApi.CategoryNode[] {
  return nodes.map((node) => ({
    ...node,
    ancestorIds: Array.isArray(node.ancestorIds) ? node.ancestorIds : [],
    children: normalizeCategoryTree(
      Array.isArray(node.children) ? node.children : [],
    ),
    level: typeof node.level === 'number' ? node.level : 1,
  }));
}

function walkTree(
  nodes: ProductCategoryApi.CategoryNode[],
  visitor: (node: ProductCategoryApi.CategoryNode) => void,
) {
  for (const node of nodes) {
    visitor(node);
    if (node.children?.length) {
      walkTree(node.children, visitor);
    }
  }
}

// ==================== 分类树 ====================

const treeLoading = ref(true);
const treeData = ref<ProductCategoryApi.CategoryNode[]>([]);
let treeRequestSeq = 0;

const categoryById = computed(() => {
  const map = new Map<string, ProductCategoryApi.CategoryNode>();
  walkTree(treeData.value, (node) => {
    map.set(node.id, node);
  });
  return map;
});

const categoryNameById = computed(() => {
  const map = new Map<string, string>();
  for (const [id, node] of categoryById.value) {
    map.set(id, node.name);
  }
  return map;
});

const [Grid, gridApi] = useVbenVxeGrid<ProductCategoryApi.CategoryNode>({
  gridOptions: {
    columns: [
      {
        align: 'left',
        field: 'name',
        minWidth: 220,
        title: '分类名称',
        treeNode: true,
      },
      {
        field: 'slug',
        minWidth: 160,
        title: 'Slug',
      },
      {
        field: 'level',
        title: '层级',
        width: 80,
      },
      {
        field: 'isLeaf',
        slots: { default: 'cell-leaf' },
        title: '是否叶子',
        width: 100,
      },
      {
        field: 'iconUrl',
        slots: { default: 'cell-icon' },
        title: '图标',
        width: 80,
      },
      {
        field: 'sort',
        title: $t('page.product.common.sort'),
        width: 90,
      },
      {
        field: 'status',
        slots: { default: 'cell-status' },
        title: $t('page.product.common.status'),
        width: 100,
      },
      {
        align: 'center',
        field: 'action',
        fixed: 'right',
        showOverflow: false,
        slots: { default: 'cell-action' },
        title: $t('page.product.common.actions'),
        width: 340,
      },
    ],
    data: [],
    height: 'auto',
    loading: true,
    pagerConfig: { enabled: false },
    rowConfig: { isHover: true, keyField: 'id' },
    treeConfig: {
      childrenField: 'children',
      expandAll: true,
      reserve: true,
    },
  },
});

async function loadTree(showLoading = true) {
  const seq = ++treeRequestSeq;
  if (showLoading) {
    treeLoading.value = true;
    gridApi.setLoading(true);
  }
  try {
    const data = await getCategoryTreeApi();
    if (seq !== treeRequestSeq) {
      return;
    }
    const normalized = normalizeCategoryTree(Array.isArray(data) ? data : []);
    treeData.value = normalized;
    gridApi.setGridOptions({ data: normalized });
    await nextTick();
    if (seq === treeRequestSeq) {
      void gridApi.grid?.setAllTreeExpand?.(true);
    }
  } catch {
    // 错误提示由全局响应拦截器统一处理
  } finally {
    if (seq === treeRequestSeq) {
      treeLoading.value = false;
      gridApi.setLoading(false);
    }
  }
}

function handleRefresh() {
  void loadTree();
}

onMounted(() => {
  void loadTree();
});

// ==================== 新增 / 编辑分类 ====================

const formModalOpen = ref(false);
const formMode = ref<'create' | 'edit'>('create');
const formSubmitting = ref(false);
const form = reactive<CategoryFormState>({
  iconKey: '',
  iconUrl: '',
  id: '',
  name: '',
  parentId: null,
  parentName: '顶级分类',
  slug: '',
  sort: 0,
  status: 1,
});

const formModalTitle = computed(() => {
  if (formMode.value === 'edit') {
    return '编辑分类';
  }
  return form.parentId ? '新增子分类' : '新增顶级分类';
});

function resetForm() {
  form.iconKey = '';
  form.iconUrl = '';
  form.id = '';
  form.name = '';
  form.parentId = null;
  form.parentName = '顶级分类';
  form.slug = '';
  form.sort = 0;
  form.status = 1;
}

function openCreateRoot() {
  formMode.value = 'create';
  resetForm();
  formModalOpen.value = true;
}

function openCreateChild(node: ProductCategoryApi.CategoryNode) {
  if (!node?.id) {
    return;
  }
  if (node.level >= MAX_CATEGORY_LEVEL) {
    message.warning(`分类层级最多 ${MAX_CATEGORY_LEVEL} 级`);
    return;
  }
  formMode.value = 'create';
  resetForm();
  form.parentId = node.id;
  form.parentName = node.name;
  formModalOpen.value = true;
}

function openEdit(node: ProductCategoryApi.CategoryNode) {
  if (!node?.id) {
    return;
  }
  formMode.value = 'edit';
  resetForm();
  form.id = node.id;
  form.parentId = node.parentId ?? null;
  form.parentName = node.parentId
    ? (categoryNameById.value.get(node.parentId) ?? '')
    : '顶级分类';
  form.name = node.name ?? '';
  form.slug = node.slug ?? '';
  form.iconKey = node.iconKey ?? '';
  form.iconUrl = node.iconUrl ?? '';
  form.sort = normalizeInteger(node.sort);
  form.status = node.status === 0 ? 0 : 1;
  formModalOpen.value = true;
}

function setFormSort(value: unknown) {
  form.sort = normalizeInteger(value);
}

function setFormStatus(checked: unknown) {
  form.status = checked ? 1 : 0;
}

async function handleFormSubmit() {
  if (formSubmitting.value) {
    return;
  }
  const name = form.name.trim();
  if (!name) {
    message.warning('请输入分类名称');
    return;
  }
  if (name.length > 64) {
    message.warning('分类名称不能超过 64 个字符');
    return;
  }
  const slug = form.slug.trim();
  if (slug && (slug.length > 128 || !SLUG_PATTERN.test(slug))) {
    message.warning(
      'Slug 只能包含小写字母、数字和连字符，且不能以连字符开头或结尾，最长 128 个字符',
    );
    return;
  }
  const payload = {
    iconKey: form.iconKey || '',
    name,
    ...(slug ? { slug } : {}),
    sort: normalizeInteger(form.sort),
    status: form.status === 0 ? 0 : 1,
  };
  formSubmitting.value = true;
  try {
    if (formMode.value === 'edit' && form.id) {
      await updateCategoryApi(form.id, payload);
      message.success('分类更新成功');
    } else {
      await createCategoryApi({ ...payload, parentId: form.parentId });
      message.success('分类创建成功');
    }
    formModalOpen.value = false;
    await loadTree(false);
  } catch {
    // 错误提示由全局响应拦截器统一处理
  } finally {
    formSubmitting.value = false;
  }
}

async function handleDelete(node: ProductCategoryApi.CategoryNode) {
  if (!node?.id) {
    return;
  }
  try {
    await deleteCategoryApi(node.id);
    message.success('分类删除成功');
    await loadTree(false);
  } catch {
    // 错误提示由全局响应拦截器统一处理
  }
}

// ==================== 移动分类 ====================

const moveModalOpen = ref(false);
const moveSubmitting = ref(false);
const moveTarget = ref<null | ProductCategoryApi.CategoryNode>(null);
const moveParentId = ref<string | undefined>(undefined);

const moveTreeData = computed<MoveTreeNode[]>(() => {
  const target = moveTarget.value;
  if (!target) {
    return [];
  }
  const build = (nodes: ProductCategoryApi.CategoryNode[]): MoveTreeNode[] =>
    nodes.map((node) => {
      const blocked =
        node.id === target.id || node.ancestorIds.includes(target.id);
      return {
        children: node.children?.length ? build(node.children) : undefined,
        disabled: blocked,
        selectable: !blocked,
        title: node.name,
        value: node.id,
      };
    });
  return build(treeData.value);
});

function openMove(node: ProductCategoryApi.CategoryNode) {
  if (!node?.id) {
    return;
  }
  moveTarget.value = node;
  moveParentId.value = node.parentId ?? undefined;
  moveModalOpen.value = true;
}

async function handleMoveSubmit() {
  const target = moveTarget.value;
  if (!target?.id || moveSubmitting.value) {
    return;
  }
  const parentId = moveParentId.value || null;
  if (parentId) {
    if (parentId === target.id) {
      message.warning('不能移动到自身或子分类下');
      return;
    }
    const parentNode = categoryById.value.get(parentId);
    if (parentNode?.ancestorIds?.includes(target.id)) {
      message.warning('不能移动到自身或子分类下');
      return;
    }
  }
  moveSubmitting.value = true;
  try {
    await moveCategoryApi(target.id, { parentId });
    message.success('分类移动成功');
    moveModalOpen.value = false;
    await loadTree(false);
  } catch {
    // 错误提示由全局响应拦截器统一处理
  } finally {
    moveSubmitting.value = false;
  }
}

// ==================== 属性模板配置 ====================

const { hasAccessByCodes } = useAccess();
const canUpdateTemplate = computed(() =>
  hasAccessByCodes(['product:category:update']),
);

const templateDrawerOpen = ref(false);
const templateLoading = ref(false);
const templateSaving = ref(false);
const templateCategory = ref<null | ProductCategoryApi.CategoryNode>(null);
const attributeOptions = ref<ProductAttributeApi.AttributeOption[]>([]);
const templateOwnRows = ref<TemplateRow[]>([]);
const templateEffective = ref<ProductCategoryApi.EffectiveTemplateBinding[]>(
  [],
);
const templateError = ref('');
let templateRequestSeq = 0;
let rowKeySeed = 0;

const templateDrawerTitle = computed(() =>
  templateCategory.value
    ? `模板配置 - ${templateCategory.value.name}`
    : '模板配置',
);

const effectiveColumns: TableColumnsType = [
  { key: 'attribute', title: '属性名称', width: 200 },
  { align: 'center', key: 'inputType', title: '输入类型', width: 96 },
  { align: 'center', key: 'isRequired', title: '必填', width: 64 },
  { align: 'center', key: 'isFilterable', title: '可筛选', width: 64 },
  { align: 'center', key: 'isSearchable', title: '可搜索', width: 64 },
  { align: 'center', key: 'isVariantSpec', title: 'SKU 规格', width: 88 },
  { key: 'source', title: '来源', width: 170 },
  { align: 'center', key: 'sort', title: '排序', width: 64 },
];

const attributeMetaById = computed(() => {
  const map = new Map<string, AttributeMeta>();
  for (const option of attributeOptions.value) {
    map.set(option.id, {
      code: option.code,
      id: option.id,
      inputType: option.inputType,
      name: option.name,
      valueSource: option.valueSource,
    });
  }
  for (const binding of templateEffective.value) {
    const attribute = binding.attribute;
    if (attribute?.id && !map.has(attribute.id)) {
      map.set(attribute.id, {
        code: attribute.code,
        id: attribute.id,
        inputType: attribute.inputType,
        name: attribute.name,
        valueSource: attribute.valueSource,
      });
    }
  }
  return map;
});

function createRowKey(): number {
  rowKeySeed += 1;
  return rowKeySeed;
}

function isVariantEligible(attributeId?: string): boolean {
  if (!attributeId) {
    return false;
  }
  const meta = attributeMetaById.value.get(attributeId);
  return meta?.inputType === 'enum' && meta?.valueSource === 'preset';
}

function toTemplateRow(
  binding: ProductCategoryApi.TemplateBinding,
): TemplateRow {
  return {
    attributeId: binding.attributeId || undefined,
    isFilterable: Boolean(binding.isFilterable),
    isRequired: Boolean(binding.isRequired),
    isSearchable: Boolean(binding.isSearchable),
    isVariantSpec: Boolean(binding.isVariantSpec),
    key: createRowKey(),
    sort: normalizeInteger(binding.sort),
  };
}

function applyTemplateResult(result: ProductCategoryApi.TemplateResult) {
  const effective = Array.isArray(result?.effective) ? result.effective : [];
  const own = Array.isArray(result?.own) ? result.own : [];
  templateEffective.value = effective;
  templateOwnRows.value = own.map((binding) => toTemplateRow(binding));
}

function getAttributeOptionsForRow(row: TemplateRow) {
  const usedByOthers = new Set<string>();
  for (const item of templateOwnRows.value) {
    if (item !== row && item.attributeId) {
      usedByOthers.add(item.attributeId);
    }
  }
  const options = attributeOptions.value
    .filter(
      (attribute) =>
        attribute.id === row.attributeId || !usedByOthers.has(attribute.id),
    )
    .map((attribute) => ({
      label: `${attribute.name}（${attribute.code}）`,
      value: attribute.id,
    }));
  const currentId = row.attributeId;
  if (currentId && !options.some((option) => option.value === currentId)) {
    const meta = attributeMetaById.value.get(currentId);
    options.unshift({
      label: meta ? `${meta.name}（${meta.code}）` : currentId,
      value: currentId,
    });
  }
  return options;
}

function handleBindingAttributeChange(row: TemplateRow, value: unknown) {
  const attributeId = typeof value === 'string' ? value : undefined;
  row.attributeId = attributeId;
  if (row.isVariantSpec && !isVariantEligible(attributeId)) {
    row.isVariantSpec = false;
  }
}

function setBindingFlag(
  row: TemplateRow,
  field: BooleanBindingField,
  checked: boolean,
) {
  if (
    field === 'isVariantSpec' &&
    checked &&
    !isVariantEligible(row.attributeId)
  ) {
    return;
  }
  row[field] = checked;
}

function setBindingSort(row: TemplateRow, value: unknown) {
  row.sort = normalizeInteger(value);
}

function addTemplateRow() {
  let maxSort = -1;
  for (const row of templateOwnRows.value) {
    maxSort = Math.max(maxSort, normalizeInteger(row.sort));
  }
  templateOwnRows.value.push({
    attributeId: undefined,
    isFilterable: false,
    isRequired: false,
    isSearchable: false,
    isVariantSpec: false,
    key: createRowKey(),
    sort: maxSort + 1,
  });
}

function removeTemplateRow(index: number) {
  if (index < 0 || index >= templateOwnRows.value.length) {
    return;
  }
  templateOwnRows.value.splice(index, 1);
}

function sourceCategoryLabel(sourceCategoryId?: string): string {
  if (!sourceCategoryId) {
    return '-';
  }
  if (sourceCategoryId === templateCategory.value?.id) {
    return '本类目';
  }
  return `继承自 ${
    categoryNameById.value.get(sourceCategoryId) ?? sourceCategoryId
  }`;
}

async function loadTemplateData(categoryId: string, seq: number) {
  const [templateResult, attributeResult] = await Promise.allSettled([
    getCategoryTemplateApi(categoryId),
    getAttributeOptionsApi(),
  ]);
  if (seq !== templateRequestSeq) {
    return;
  }
  const errors: string[] = [];
  if (attributeResult.status === 'fulfilled') {
    attributeOptions.value = Array.isArray(attributeResult.value)
      ? attributeResult.value
      : [];
  } else {
    attributeOptions.value = [];
    errors.push('属性列表加载失败，暂时无法选择新属性');
  }
  if (templateResult.status === 'fulfilled') {
    applyTemplateResult(templateResult.value);
  } else {
    templateOwnRows.value = [];
    templateEffective.value = [];
    errors.push('类目属性模板加载失败');
  }
  templateError.value = errors.join('；');
  templateLoading.value = false;
}

function openTemplate(node: ProductCategoryApi.CategoryNode) {
  if (!node?.id) {
    return;
  }
  const seq = ++templateRequestSeq;
  templateCategory.value = node;
  attributeOptions.value = [];
  templateOwnRows.value = [];
  templateEffective.value = [];
  templateError.value = '';
  templateLoading.value = true;
  templateDrawerOpen.value = true;
  void loadTemplateData(node.id, seq);
}

function closeTemplateDrawer() {
  templateRequestSeq += 1;
  templateDrawerOpen.value = false;
  templateCategory.value = null;
  templateOwnRows.value = [];
  templateEffective.value = [];
  templateError.value = '';
  templateLoading.value = false;
  templateSaving.value = false;
}

async function refreshTemplate(categoryId: string) {
  try {
    const result = await getCategoryTemplateApi(categoryId);
    if (templateCategory.value?.id !== categoryId) {
      return;
    }
    applyTemplateResult(result);
  } catch {
    // 错误提示由全局响应拦截器统一处理
  }
}

async function saveTemplate() {
  const categoryId = templateCategory.value?.id;
  if (!categoryId || templateSaving.value) {
    return;
  }
  const seen = new Set<string>();
  const bindings: ProductCategoryApi.TemplateBinding[] = [];
  for (const row of templateOwnRows.value) {
    const attributeId = row.attributeId;
    if (!attributeId) {
      message.warning('请为每一行选择属性');
      return;
    }
    if (seen.has(attributeId)) {
      message.warning('同一属性不能重复配置');
      return;
    }
    seen.add(attributeId);
    const meta = attributeMetaById.value.get(attributeId);
    const isVariantSpec =
      row.isVariantSpec && (!meta || isVariantEligible(attributeId));
    bindings.push({
      attributeId,
      isFilterable: Boolean(row.isFilterable),
      isRequired: Boolean(row.isRequired),
      isSearchable: Boolean(row.isSearchable),
      isVariantSpec,
      sort: normalizeInteger(row.sort),
    });
  }
  templateSaving.value = true;
  try {
    const result = await updateCategoryTemplateApi(categoryId, { bindings });
    if (templateCategory.value?.id !== categoryId) {
      return;
    }
    const sortedBindings = bindings.toSorted(
      (left, right) =>
        left.sort - right.sort ||
        left.attributeId.localeCompare(right.attributeId),
    );
    templateOwnRows.value = sortedBindings.map((binding) =>
      toTemplateRow(binding),
    );
    if (Array.isArray(result?.effective)) {
      templateEffective.value = result.effective;
    } else {
      await refreshTemplate(categoryId);
    }
    message.success('模板保存成功');
  } catch {
    // 错误提示由全局响应拦截器统一处理
  } finally {
    templateSaving.value = false;
  }
}
</script>

<template>
  <div class="h-full">
    <Grid>
      <template #toolbar-actions>
        <Space>
          <Button
            v-access:code="['product:category:create']"
            type="primary"
            @click="openCreateRoot"
          >
            <template #icon>
              <Plus class="size-4" />
            </template>
            新增顶级分类
          </Button>
          <Button :loading="treeLoading" @click="handleRefresh">刷新</Button>
        </Space>
      </template>

      <template #cell-leaf="{ row }">
        <Tag :color="row.isLeaf ? 'success' : 'default'">
          {{ row.isLeaf ? '是' : '否' }}
        </Tag>
      </template>

      <template #cell-icon="{ row }">
        <img
          v-if="row.iconUrl"
          :src="row.iconUrl"
          alt=""
          class="category-icon"
        />
        <span v-else class="text-muted-foreground">-</span>
      </template>

      <template #cell-status="{ row }">
        <Tag :color="row.status === 1 ? 'success' : 'default'">
          {{
            row.status === 1
              ? $t('page.product.common.enabled')
              : $t('page.product.common.disabled')
          }}
        </Tag>
      </template>

      <template #cell-action="{ row }">
        <Space :size="0">
          <Button
            v-if="row.level < MAX_CATEGORY_LEVEL"
            v-access:code="['product:category:create']"
            size="small"
            type="link"
            @click.stop="openCreateChild(row)"
          >
            新增子分类
          </Button>
          <Button
            v-access:code="['product:category:update']"
            size="small"
            type="link"
            @click.stop="openEdit(row)"
          >
            {{ $t('page.product.common.edit') }}
          </Button>
          <Button
            v-access:code="['product:category:update']"
            size="small"
            type="link"
            @click.stop="openTemplate(row)"
          >
            模板配置
          </Button>
          <Button
            v-access:code="['product:category:update']"
            size="small"
            type="link"
            @click.stop="openMove(row)"
          >
            移动
          </Button>
          <Popconfirm
            v-access:code="['product:category:delete']"
            title="确定删除该分类吗？"
            @confirm="handleDelete(row)"
          >
            <Button danger size="small" type="link" @click.stop>
              {{ $t('page.product.common.delete') }}
            </Button>
          </Popconfirm>
        </Space>
      </template>
    </Grid>

    <Modal
      v-model:open="formModalOpen"
      :confirm-loading="formSubmitting"
      :destroy-on-close="true"
      :title="formModalTitle"
      :width="520"
      cancel-text="取消"
      ok-text="保存"
      @ok="handleFormSubmit"
    >
      <Form :model="form" layout="vertical">
        <FormItem v-if="formMode === 'create'" label="父级分类">
          <Input :value="form.parentName" disabled />
        </FormItem>
        <FormItem label="名称" required>
          <Input
            v-model:value="form.name"
            :maxlength="64"
            placeholder="请输入分类名称"
            show-count
          />
        </FormItem>
        <FormItem
          label="Slug"
          extra="小写字母、数字和连字符；新增留空按分类名称自动生成，编辑留空保持不变"
        >
          <Input
            v-model:value="form.slug"
            :maxlength="128"
            :placeholder="
              formMode === 'edit' ? '留空则不修改' : '留空按分类名称自动生成'
            "
          />
        </FormItem>
        <FormItem label="图标">
          <ObjectUpload
            v-model:model-value="form.iconKey"
            v-model:preview-url="form.iconUrl"
            :size="88"
            scene="category"
            tip="支持 JPG/PNG/WebP/AVIF，最大 2MB"
          />
        </FormItem>
        <FormItem :label="$t('page.product.common.sort')">
          <InputNumber
            :precision="0"
            :step="1"
            :value="form.sort"
            class="w-full"
            @update:value="setFormSort"
          />
        </FormItem>
        <FormItem :label="$t('page.product.common.status')">
          <Switch
            :checked="form.status === 1"
            checked-children="启用"
            un-checked-children="禁用"
            @change="setFormStatus"
          />
        </FormItem>
      </Form>
    </Modal>

    <Modal
      v-model:open="moveModalOpen"
      :confirm-loading="moveSubmitting"
      :destroy-on-close="true"
      :width="480"
      cancel-text="取消"
      ok-text="确定移动"
      title="移动分类"
      @ok="handleMoveSubmit"
    >
      <div class="mb-3 text-sm">
        将分类「{{ moveTarget?.name ?? '' }}」移动到：
      </div>
      <TreeSelect
        v-model:value="moveParentId"
        :tree-data="moveTreeData"
        allow-clear
        class="w-full"
        placeholder="留空表示移动到顶级分类"
        show-search
        tree-default-expand-all
        tree-node-filter-prop="title"
      />
      <div class="mt-2 text-xs text-muted-foreground">
        留空则移动到顶级分类；当前分类及其子分类不可选。
      </div>
    </Modal>

    <Drawer
      v-model:open="templateDrawerOpen"
      :destroy-on-close="true"
      :title="templateDrawerTitle"
      :width="900"
      @close="closeTemplateDrawer"
    >
      <Spin :spinning="templateLoading">
        <Alert
          class="mb-4"
          description="类目属性模板沿祖先链合并，同一属性以离当前类目最近的配置为准（nearest wins）；SKU 规格维度仅支持「预设值 + 单选枚举」属性。"
          message="模板合并说明"
          show-icon
          type="info"
        />
        <Alert
          v-if="templateError"
          class="mb-4"
          :message="templateError"
          show-icon
          type="error"
        />

        <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div class="text-sm font-medium">类目属性模板（当前类目配置）</div>
          <Space>
            <Button
              v-access:code="['product:category:update']"
              @click="addTemplateRow"
            >
              添加属性
            </Button>
            <Button
              v-access:code="['product:category:update']"
              :loading="templateSaving"
              type="primary"
              @click="saveTemplate"
            >
              保存模板
            </Button>
          </Space>
        </div>

        <div class="template-rows">
          <div class="template-row template-row--head">
            <span>属性</span>
            <span class="text-center">必填</span>
            <span class="text-center">可筛选</span>
            <span class="text-center">可搜索</span>
            <span class="text-center">SKU 规格</span>
            <span class="text-center">排序</span>
            <span class="text-center">操作</span>
          </div>
          <div
            v-if="templateOwnRows.length === 0"
            class="py-6 text-center text-sm text-muted-foreground"
          >
            暂无当前类目配置，点击「添加属性」进行配置
          </div>
          <div
            v-for="(row, index) in templateOwnRows"
            :key="row.key"
            class="template-row"
          >
            <Select
              :disabled="!canUpdateTemplate"
              :options="getAttributeOptionsForRow(row)"
              :value="row.attributeId"
              class="w-full"
              option-filter-prop="label"
              placeholder="请选择属性"
              show-search
              @update:value="
                (value) => handleBindingAttributeChange(row, value)
              "
            />
            <div class="flex justify-center">
              <Switch
                :checked="row.isRequired"
                :disabled="!canUpdateTemplate"
                size="small"
                @change="
                  (checked) =>
                    setBindingFlag(row, 'isRequired', Boolean(checked))
                "
              />
            </div>
            <div class="flex justify-center">
              <Switch
                :checked="row.isFilterable"
                :disabled="!canUpdateTemplate"
                size="small"
                @change="
                  (checked) =>
                    setBindingFlag(row, 'isFilterable', Boolean(checked))
                "
              />
            </div>
            <div class="flex justify-center">
              <Switch
                :checked="row.isSearchable"
                :disabled="!canUpdateTemplate"
                size="small"
                @change="
                  (checked) =>
                    setBindingFlag(row, 'isSearchable', Boolean(checked))
                "
              />
            </div>
            <div class="flex justify-center">
              <Switch
                :checked="row.isVariantSpec"
                :disabled="
                  !canUpdateTemplate || !isVariantEligible(row.attributeId)
                "
                size="small"
                @change="
                  (checked) =>
                    setBindingFlag(row, 'isVariantSpec', Boolean(checked))
                "
              />
            </div>
            <div>
              <InputNumber
                :disabled="!canUpdateTemplate"
                :precision="0"
                :value="row.sort"
                class="w-full"
                size="small"
                @update:value="(value) => setBindingSort(row, value)"
              />
            </div>
            <div class="flex justify-center">
              <Button
                :disabled="!canUpdateTemplate"
                danger
                size="small"
                type="link"
                @click="removeTemplateRow(index)"
              >
                删除
              </Button>
            </div>
          </div>
        </div>
        <div class="mt-2 text-xs text-muted-foreground">
          提示：仅「预设值 + 单选枚举」属性可作为 SKU
          规格维度；切换为不兼容属性时会自动取消勾选。
        </div>

        <Divider />

        <div class="mb-2 text-sm font-medium">生效属性模板（含继承）</div>
        <Table
          :columns="effectiveColumns"
          :data-source="templateEffective"
          :pagination="false"
          :scroll="{ x: 810 }"
          row-key="attributeId"
          size="small"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'attribute'">
              <span>{{ record.attribute?.name ?? record.attributeId }}</span>
              <span
                v-if="record.attribute?.code"
                class="ml-1 text-xs text-muted-foreground"
              >
                （{{ record.attribute.code }}）
              </span>
            </template>
            <template v-else-if="column.key === 'inputType'">
              {{ inputTypeLabel(record.attribute?.inputType) }}
            </template>
            <template v-else-if="column.key === 'isRequired'">
              <Tag :color="flagColor(record.isRequired)">
                {{ flagText(record.isRequired) }}
              </Tag>
            </template>
            <template v-else-if="column.key === 'isFilterable'">
              <Tag :color="flagColor(record.isFilterable)">
                {{ flagText(record.isFilterable) }}
              </Tag>
            </template>
            <template v-else-if="column.key === 'isSearchable'">
              <Tag :color="flagColor(record.isSearchable)">
                {{ flagText(record.isSearchable) }}
              </Tag>
            </template>
            <template v-else-if="column.key === 'isVariantSpec'">
              <Tag :color="flagColor(record.isVariantSpec)">
                {{ flagText(record.isVariantSpec) }}
              </Tag>
            </template>
            <template v-else-if="column.key === 'source'">
              {{ sourceCategoryLabel(record.sourceCategoryId) }}
            </template>
            <template v-else-if="column.key === 'sort'">
              {{ record.sort }}
            </template>
          </template>
        </Table>
      </Spin>
    </Drawer>
  </div>
</template>

<style scoped>
.category-icon {
  width: 32px;
  height: 32px;
  object-fit: cover;
  border-radius: 4px;
}

.template-rows {
  overflow-x: auto;
  border: 1px solid hsl(var(--border));
  border-radius: 6px;
}

.template-row {
  display: grid;
  grid-template-columns: minmax(200px, 1fr) 64px 64px 64px 76px 88px 64px;
  gap: 8px;
  align-items: center;
  min-width: 680px;
  padding: 8px 12px;
  border-top: 1px solid hsl(var(--border));
}

.template-row--head {
  font-size: 13px;
  font-weight: 500;
  color: hsl(var(--muted-foreground));
  background-color: hsl(var(--muted));
  border-top: none;
}
</style>
