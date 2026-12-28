<script lang="ts" setup>
import type { ProductBrandApi } from '#/api/product/brand';
import type { ProductCategoryApi } from '#/api/product/category';
import type { ProductApi } from '#/api/product/product';

import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';

import { Plus } from '@vben/icons';
import { $t } from '@vben/locales';

import { Button, message, Modal, Popconfirm, Space, Tag } from 'ant-design-vue';
import dayjs from 'dayjs';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import { getBrandOptionsApi } from '#/api/product/brand';
import { getCategoryTreeApi } from '#/api/product/category';
import {
  deleteProductApi,
  getProductListApi,
  updateProductStatusApi,
} from '#/api/product/product';
import { reindexSearchApi } from '#/api/product/search';

interface GridPageParams {
  page: {
    currentPage: number;
    pageSize: number;
  };
}

interface ProductQueryForm {
  brandId?: string;
  categoryId?: string;
  keyword?: string;
  status?: ProductApi.ProductStatus;
}

type CategoryTreeOption = {
  children: CategoryTreeOption[];
  disabled: boolean;
  label: string;
  value: string;
};

const router = useRouter();

const brandOptions = ref<ProductBrandApi.BrandOption[]>([]);
const categoryTree = ref<ProductCategoryApi.CategoryNode[]>([]);

// 展示字段由 fieldNames 映射到 name，同时补充 label 供 optionFilterProp 搜索
const brandSelectOptions = computed(() =>
  brandOptions.value.map((item) => ({ ...item, label: item.name })),
);

function buildCategoryTreeOptions(
  nodes: ProductCategoryApi.CategoryNode[],
): CategoryTreeOption[] {
  return nodes.map((node) => ({
    children: buildCategoryTreeOptions(node.children ?? []),
    disabled: !node.isLeaf || node.status !== 1,
    label: node.name,
    value: node.id,
  }));
}

const categoryTreeOptions = computed(() =>
  buildCategoryTreeOptions(categoryTree.value),
);

async function loadBrandOptions() {
  try {
    brandOptions.value = await getBrandOptionsApi();
  } catch {
    // 错误提示由全局响应拦截器统一处理
  }
}

async function loadCategoryTree() {
  try {
    categoryTree.value = await getCategoryTreeApi();
  } catch {
    // 错误提示由全局响应拦截器统一处理
  }
}

onMounted(() => {
  void loadBrandOptions();
  void loadCategoryTree();
});

function formatDateTime(value: unknown): string {
  return typeof value === 'string' && value
    ? dayjs(value).format('YYYY-MM-DD HH:mm')
    : '-';
}

function formatPriceRange(row: ProductApi.ProductListItem): string {
  return row.minPrice === row.maxPrice
    ? row.minPrice
    : `${row.minPrice} ~ ${row.maxPrice}`;
}

function statusLabel(status: number): string {
  if (status === 1) {
    return '在售';
  }
  if (status === 2) {
    return '下架';
  }
  return '草稿';
}

function statusColor(status: number): string {
  if (status === 1) {
    return 'green';
  }
  if (status === 2) {
    return 'orange';
  }
  return 'default';
}

const statusOptions = [
  { label: '草稿', value: 0 },
  { label: '在售', value: 1 },
  { label: '下架', value: 2 },
];

const [Grid, gridApi] = useVbenVxeGrid<ProductApi.ProductListItem>({
  formOptions: {
    collapsed: false,
    schema: [
      {
        component: 'Input',
        componentProps: {
          allowClear: true,
          placeholder: '商品名称/SPU 编码',
        },
        fieldName: 'keyword',
        label: '关键词',
      },
      {
        component: 'Select',
        componentProps: {
          allowClear: true,
          options: statusOptions,
          placeholder: '全部状态',
        },
        fieldName: 'status',
        label: $t('page.product.common.status'),
      },
      {
        component: 'Select',
        componentProps: () => ({
          allowClear: true,
          fieldNames: { label: 'name', value: 'id' },
          optionFilterProp: 'label',
          options: brandSelectOptions.value,
          placeholder: '全部品牌',
          showSearch: true,
        }),
        fieldName: 'brandId',
        label: '品牌',
      },
      {
        component: 'TreeSelect',
        componentProps: () => ({
          allowClear: true,
          fieldNames: { children: 'children', label: 'label', value: 'value' },
          placeholder: '全部分类',
          treeData: categoryTreeOptions.value,
          treeDefaultExpandAll: true,
        }),
        fieldName: 'categoryId',
        label: '分类',
      },
    ],
    submitOnChange: false,
  },
  gridOptions: {
    columns: [
      {
        cellRender: { name: 'CellImage', props: { height: 48, width: 48 } },
        field: 'mainImageUrl',
        title: '主图',
        width: 80,
      },
      {
        field: 'spuCode',
        title: 'SPU 编码',
        width: 140,
      },
      {
        field: 'slug',
        minWidth: 160,
        title: 'Slug',
      },
      {
        field: 'name',
        minWidth: 220,
        showOverflow: false,
        slots: { default: 'name' },
        title: '商品名称',
      },
      {
        field: 'brandName',
        minWidth: 120,
        title: '品牌',
      },
      {
        field: 'categoryName',
        minWidth: 120,
        title: '分类',
      },
      {
        field: 'minPrice',
        slots: { default: 'price' },
        title: '价格区间',
        width: 150,
      },
      {
        field: 'totalStock',
        title: '库存',
        width: 90,
      },
      {
        field: 'skuCount',
        title: 'SKU 数',
        width: 90,
      },
      {
        field: 'status',
        slots: { default: 'status' },
        title: $t('page.product.common.status'),
        width: 90,
      },
      {
        field: 'salesCount',
        title: '销量',
        width: 90,
      },
      {
        field: 'sort',
        title: $t('page.product.common.sort'),
        width: 80,
      },
      {
        field: 'updatedAt',
        formatter: ({ cellValue }: { cellValue: unknown }) =>
          formatDateTime(cellValue),
        title: '更新时间',
        width: 160,
      },
      {
        align: 'center',
        field: 'action',
        fixed: 'right',
        slots: { default: 'action' },
        title: $t('page.product.common.actions'),
        width: 200,
      },
    ],
    height: 'auto',
    pagerConfig: { enabled: true },
    proxyConfig: {
      ajax: {
        query: async (
          { page }: GridPageParams,
          formValues: ProductQueryForm,
        ) => {
          return getProductListApi({
            brandId: formValues.brandId || undefined,
            categoryId: formValues.categoryId || undefined,
            keyword: formValues.keyword || undefined,
            page: page.currentPage,
            pageSize: page.pageSize,
            status: formValues.status ?? undefined,
          });
        },
      },
    },
    rowConfig: { keyField: 'id' },
  },
});

function handleCreate() {
  void router.push('/product/product/create');
}

function handleEdit(row: ProductApi.ProductListItem) {
  void router.push(`/product/product/edit/${row.id}`);
}

async function handleToggleStatus(row: ProductApi.ProductListItem) {
  const nextStatus: ProductApi.ProductStatus = row.status === 1 ? 2 : 1;
  try {
    await updateProductStatusApi(row.id, nextStatus, row.version);
    message.success(nextStatus === 1 ? '上架成功' : '下架成功');
    await gridApi.reload();
  } catch {
    // 错误提示由全局响应拦截器统一处理
  }
}

async function handleDelete(row: ProductApi.ProductListItem) {
  try {
    await deleteProductApi(row.id);
    message.success('删除成功');
    await gridApi.reload();
  } catch {
    // 错误提示由全局响应拦截器统一处理
  }
}

function handleReindex() {
  Modal.confirm({
    async onOk() {
      try {
        const res = await reindexSearchApi();
        message.success(`重建任务已提交（ID: ${res.id}）`);
      } catch {
        // 错误提示由全局响应拦截器统一处理
      }
    },
    cancelText: $t('page.product.common.cancel'),
    content: '将触发全量重建搜索索引，确认继续吗？',
    okText: $t('page.product.common.confirm'),
    title: '重建搜索索引',
  });
}
</script>

<template>
  <div class="h-full">
    <Grid>
      <template #toolbar-actions>
        <Button
          v-access:code="['product:product:create']"
          type="primary"
          @click="handleCreate"
        >
          <template #icon>
            <Plus class="size-4" />
          </template>
          {{ $t('page.product.product.create') }}
        </Button>
      </template>

      <template #toolbar-tools>
        <Button
          v-access:code="['product:search:reindex']"
          @click="handleReindex"
        >
          重建搜索索引
        </Button>
      </template>

      <template #name="{ row }">
        <div class="flex flex-col items-center">
          <span>{{ row.name }}</span>
          <span v-if="row.subtitle" class="text-xs text-muted-foreground">
            {{ row.subtitle }}
          </span>
        </div>
      </template>

      <template #price="{ row }">
        {{ formatPriceRange(row) }}
      </template>

      <template #status="{ row }">
        <Tag :color="statusColor(row.status)">
          {{ statusLabel(row.status) }}
        </Tag>
      </template>

      <template #action="{ row }">
        <Space :size="0">
          <Button
            v-access:code="['product:product:update']"
            size="small"
            type="link"
            @click="handleEdit(row)"
          >
            {{ $t('page.product.common.edit') }}
          </Button>
          <Popconfirm
            :cancel-text="$t('page.product.common.cancel')"
            :ok-text="$t('page.product.common.confirm')"
            :title="
              row.status === 1 ? '确定下架该商品吗？' : '确定上架该商品吗？'
            "
            @confirm="handleToggleStatus(row)"
          >
            <Button
              v-access:code="['product:product:update']"
              size="small"
              type="link"
            >
              {{ row.status === 1 ? '下架' : '上架' }}
            </Button>
          </Popconfirm>
          <Popconfirm
            :cancel-text="$t('page.product.common.cancel')"
            :ok-text="$t('page.product.common.confirm')"
            title="确定删除该商品吗？"
            @confirm="handleDelete(row)"
          >
            <Button
              v-access:code="['product:product:delete']"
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
  </div>
</template>
