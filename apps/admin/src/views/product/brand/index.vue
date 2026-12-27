<script lang="ts" setup>
import type { ProductBrandApi } from '#/api/product/brand';

import { reactive, ref } from 'vue';

import { Plus } from '@vben/icons';
import { $t } from '@vben/locales';

import {
  Button,
  Form,
  FormItem,
  Input,
  InputNumber,
  message,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tag,
  Textarea,
} from 'ant-design-vue';
import dayjs from 'dayjs';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  createBrandApi,
  deleteBrandApi,
  getBrandListApi,
  updateBrandApi,
} from '#/api/product/brand';
import ObjectUpload from '#/components/object-upload/ObjectUpload.vue';

interface BrandQueryForm {
  keyword?: string;
  status?: number;
}

interface GridPageParams {
  page: {
    currentPage: number;
    pageSize: number;
  };
}

interface BrandFormState {
  description: string;
  id: string;
  logoKey: string;
  logoUrl: string;
  name: string;
  slug: string;
  sort: number;
  status: number;
}

const statusOptions = [
  { label: $t('page.product.common.enabled'), value: 1 },
  { label: $t('page.product.common.disabled'), value: 0 },
];

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function formatDateTime(value: unknown): string {
  return typeof value === 'string' && value
    ? dayjs(value).format('YYYY-MM-DD HH:mm')
    : '-';
}

const [Grid, gridApi] = useVbenVxeGrid<ProductBrandApi.Brand>({
  formOptions: {
    collapsed: false,
    schema: [
      {
        component: 'Input',
        componentProps: {
          placeholder: '请输入品牌名称',
        },
        fieldName: 'keyword',
        label: '关键词',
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
        cellRender: { name: 'CellImage', props: { height: 40, width: 40 } },
        field: 'logoUrl',
        title: 'Logo',
        width: 80,
      },
      {
        field: 'name',
        minWidth: 160,
        title: '品牌名称',
      },
      {
        field: 'slug',
        minWidth: 160,
        title: 'Slug',
      },
      {
        field: 'sort',
        title: $t('page.product.common.sort'),
        width: 90,
      },
      {
        field: 'status',
        slots: { default: 'status' },
        title: $t('page.product.common.status'),
        width: 100,
      },
      {
        field: 'description',
        minWidth: 220,
        title: '描述',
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
          formValues: BrandQueryForm = {},
        ) => {
          const params: ProductBrandApi.ListParams = {
            page: page.currentPage,
            pageSize: page.pageSize,
          };
          const keyword = formValues.keyword?.trim();
          if (keyword) {
            params.keyword = keyword;
          }
          if (formValues.status === 0 || formValues.status === 1) {
            params.status = formValues.status;
          }
          return getBrandListApi(params);
        },
      },
    },
    rowConfig: { keyField: 'id' },
    toolbarConfig: { custom: true, refresh: true, zoom: true },
  },
});

const modalOpen = ref(false);
const submitting = ref(false);
const editingId = ref('');
const form = reactive<BrandFormState>({
  description: '',
  id: '',
  logoKey: '',
  logoUrl: '',
  name: '',
  slug: '',
  sort: 0,
  status: 1,
});

function resetForm() {
  form.id = '';
  form.name = '';
  form.slug = '';
  form.logoKey = '';
  form.logoUrl = '';
  form.description = '';
  form.sort = 0;
  form.status = 1;
}

function openCreate() {
  editingId.value = '';
  resetForm();
  modalOpen.value = true;
}

function openEdit(row: ProductBrandApi.Brand) {
  editingId.value = row.id;
  form.id = row.id;
  form.name = row.name;
  form.slug = row.slug ?? '';
  form.logoKey = row.logoKey;
  form.logoUrl = row.logoUrl;
  form.description = row.description;
  form.sort = row.sort;
  form.status = row.status;
  modalOpen.value = true;
}

function closeModal() {
  modalOpen.value = false;
}

async function handleSubmit() {
  const name = form.name.trim();
  if (!name) {
    message.warning('请输入品牌名称');
    return;
  }
  if (name.length > 64) {
    message.warning('品牌名称不能超过 64 个字符');
    return;
  }
  const slug = form.slug.trim();
  if (slug && (slug.length > 128 || !SLUG_PATTERN.test(slug))) {
    message.warning(
      'Slug 只能包含小写字母、数字和连字符，且不能以连字符开头或结尾，最长 128 个字符',
    );
    return;
  }
  const description = form.description.trim();
  if (description.length > 2000) {
    message.warning('品牌描述不能超过 2000 个字符');
    return;
  }
  const sort = form.sort ?? 0;
  if (!Number.isInteger(sort)) {
    message.warning('排序值必须为整数');
    return;
  }

  const payload: ProductBrandApi.SaveParams = {
    description,
    logoKey: form.logoKey,
    name,
    sort,
    status: form.status,
    ...(slug ? { slug } : {}),
  };

  submitting.value = true;
  try {
    if (editingId.value) {
      await updateBrandApi(editingId.value, payload);
      message.success('品牌已更新');
    } else {
      await createBrandApi(payload);
      message.success('品牌已新增');
    }
    modalOpen.value = false;
    await gridApi.reload();
  } catch {
    // 错误提示由全局响应拦截器统一处理
  } finally {
    submitting.value = false;
  }
}

async function handleDelete(row: ProductBrandApi.Brand) {
  try {
    await deleteBrandApi(row.id);
    message.success('品牌已删除');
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
          v-access:code="['product:brand:create']"
          type="primary"
          @click="openCreate"
        >
          <template #icon>
            <Plus class="size-4" />
          </template>
          新增品牌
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
            v-access:code="['product:brand:update']"
            size="small"
            type="link"
            @click="openEdit(row)"
          >
            {{ $t('page.product.common.edit') }}
          </Button>
          <Popconfirm title="确定删除该品牌吗？" @confirm="handleDelete(row)">
            <Button
              v-access:code="['product:brand:delete']"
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
      v-model:open="modalOpen"
      :confirm-loading="submitting"
      :mask-closable="false"
      :title="editingId ? '编辑品牌' : '新增品牌'"
      :width="560"
      @cancel="closeModal"
      @ok="handleSubmit"
    >
      <Form :model="form" layout="vertical">
        <FormItem label="品牌名称" required>
          <Input
            v-model:value="form.name"
            :maxlength="64"
            placeholder="请输入品牌名称"
          />
        </FormItem>
        <FormItem
          label="Slug"
          extra="小写字母、数字和连字符；新增留空按品牌名称自动生成，编辑留空保持不变"
        >
          <Input
            v-model:value="form.slug"
            :maxlength="128"
            :placeholder="editingId ? '留空则不修改' : '留空按品牌名称自动生成'"
          />
        </FormItem>
        <FormItem label="Logo">
          <ObjectUpload
            v-model:model-value="form.logoKey"
            v-model:preview-url="form.logoUrl"
            :size="88"
            scene="brand"
            tip="支持 JPG/PNG/WebP/AVIF，最大 2MB"
          />
        </FormItem>
        <FormItem :label="$t('page.product.common.sort')">
          <InputNumber
            v-model:value="form.sort"
            :precision="0"
            :step="1"
            style="width: 100%"
          />
        </FormItem>
        <FormItem :label="$t('page.product.common.status')">
          <Select
            v-model:value="form.status"
            :options="statusOptions"
            placeholder="请选择状态"
            style="width: 100%"
          />
        </FormItem>
        <FormItem label="描述">
          <Textarea
            v-model:value="form.description"
            :maxlength="2000"
            :rows="3"
            placeholder="请输入品牌描述"
            show-count
          />
        </FormItem>
      </Form>
    </Modal>
  </div>
</template>
