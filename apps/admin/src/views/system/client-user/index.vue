<script lang="ts" setup>
import type { FormInstance, Rule } from 'ant-design-vue/es/form';

import type { SystemClientUserApi } from '#/api/system/client-user';

import { computed, nextTick, reactive, ref } from 'vue';

import { Plus } from '@vben/icons';
import { $t } from '@vben/locales';

import {
  Button,
  Form,
  FormItem,
  Input,
  InputPassword,
  message,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tag,
} from 'ant-design-vue';
import dayjs from 'dayjs';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  createClientUserApi,
  deleteClientUserApi,
  getClientUserApi,
  getClientUserListApi,
  updateClientUserApi,
} from '#/api/system/client-user';

interface ClientUserQueryForm {
  keyword?: string;
  status?: number;
}

interface ClientUserFormState {
  avatar: string;
  nickname: string;
  password: string;
  status: SystemClientUserApi.Status;
  username: string;
}

interface GridPageParams {
  page: {
    currentPage: number;
    pageSize: number;
  };
}

const statusOptions: Array<{
  label: string;
  value: SystemClientUserApi.Status;
}> = [
  { label: $t('page.product.common.enabled'), value: 1 },
  { label: $t('page.product.common.disabled'), value: 0 },
];

function formatDateTime(value: unknown): string {
  if (typeof value !== 'string' || !value) {
    return '-';
  }
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm') : '-';
}

const [Grid, gridApi] = useVbenVxeGrid<SystemClientUserApi.ClientUser>({
  formOptions: {
    collapsed: false,
    schema: [
      {
        component: 'Input',
        componentProps: {
          allowClear: true,
          maxlength: 128,
          placeholder: '请输入用户名或昵称',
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
    ],
    submitOnChange: false,
  },
  gridOptions: {
    columns: [
      {
        field: 'username',
        minWidth: 160,
        title: '用户名',
      },
      {
        field: 'nickname',
        minWidth: 160,
        slots: { default: 'nickname' },
        title: '昵称',
      },
      {
        field: 'status',
        slots: { default: 'status' },
        title: $t('page.product.common.status'),
        width: 100,
      },
      {
        field: 'lastLoginAt',
        formatter: ({ cellValue }: { cellValue: unknown }) =>
          formatDateTime(cellValue),
        title: '最后登录',
        width: 180,
      },
      {
        field: 'createdAt',
        formatter: ({ cellValue }: { cellValue: unknown }) =>
          formatDateTime(cellValue),
        title: '创建时间',
        width: 180,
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
          formValues: ClientUserQueryForm = {},
        ) => {
          const params: SystemClientUserApi.ListParams = {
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
          return getClientUserListApi(params);
        },
      },
    },
    rowConfig: { keyField: 'id' },
    toolbarConfig: { custom: true, refresh: true, zoom: true },
  },
});

const formRef = ref<FormInstance>();
const modalOpen = ref(false);
const submitting = ref(false);
const loadingDetailId = ref('');
const editingId = ref('');
const form = reactive<ClientUserFormState>({
  avatar: '',
  nickname: '',
  password: '',
  status: 1,
  username: '',
});

const rules = computed<Record<string, Rule[]>>(() => ({
  avatar: [
    {
      trigger: 'blur',
      validator: async (_rule, value: string | undefined) => {
        if ((value ?? '').trim().length > 512) {
          throw new Error('头像地址不能超过 512 个字符');
        }
      },
    },
  ],
  nickname: [
    {
      trigger: 'blur',
      validator: async (_rule, value: string | undefined) => {
        if ((value ?? '').trim().length > 32) {
          throw new Error('昵称不能超过 32 个字符');
        }
      },
    },
  ],
  password: [
    {
      trigger: 'blur',
      validator: async (_rule, value: unknown = '') => {
        const password = typeof value === 'string' ? value : '';
        if (!editingId.value && password.length === 0) {
          throw new Error('请输入密码');
        }
        if (
          password.length > 0 &&
          (password.length < 8 || password.length > 64)
        ) {
          throw new Error('密码长度需为 8-64 个字符');
        }
      },
    },
  ],
  status: [{ message: '请选择状态', required: true, trigger: 'change' }],
  username: [
    {
      trigger: 'blur',
      validator: async (_rule, value: string | undefined) => {
        // 用户名不可修改，编辑时不再校验历史用户名格式
        if (editingId.value) {
          return;
        }
        const username = (value ?? '').trim();
        if (!username) {
          throw new Error('请输入用户名');
        }
        if (!/^[A-Za-z0-9_]{3,32}$/.test(username)) {
          throw new Error('用户名需为 3-32 位字母、数字或下划线');
        }
      },
    },
  ],
}));

function clearValidate() {
  void nextTick(() => {
    formRef.value?.clearValidate();
  });
}

function resetForm() {
  form.username = '';
  form.password = '';
  form.nickname = '';
  form.avatar = '';
  form.status = 1;
}

function openCreate() {
  editingId.value = '';
  resetForm();
  modalOpen.value = true;
  clearValidate();
}

function fillForm(user: SystemClientUserApi.ClientUser) {
  editingId.value = user.id;
  form.username = user.username ?? '';
  form.password = '';
  form.nickname = user.nickname ?? '';
  form.avatar = user.avatar ?? '';
  form.status = user.status === 0 ? 0 : 1;
  modalOpen.value = true;
  clearValidate();
}

async function openEdit(row: SystemClientUserApi.ClientUser) {
  if (loadingDetailId.value) {
    return;
  }
  loadingDetailId.value = row.id;
  try {
    const detail = await getClientUserApi(row.id);
    if (detail) {
      fillForm(detail);
    }
  } catch {
    // 错误提示由全局响应拦截器统一处理
  } finally {
    loadingDetailId.value = '';
  }
}

function closeModal() {
  if (submitting.value) {
    return;
  }
  modalOpen.value = false;
}

async function handleSubmit() {
  if (submitting.value) {
    return;
  }
  try {
    await formRef.value?.validate();
  } catch {
    // 校验错误已在表单项下方展示
    return;
  }

  const nickname = form.nickname.trim();
  const avatar = form.avatar.trim();
  const password = form.password;

  submitting.value = true;
  try {
    if (editingId.value) {
      const payload: SystemClientUserApi.UpdateParams = {
        avatar,
        nickname,
        status: form.status,
      };
      // 编辑时密码留空表示不修改，不发送 password 字段
      if (password) {
        payload.password = password;
      }
      await updateClientUserApi(editingId.value, payload);
      message.success('客户端用户已更新');
    } else {
      const payload: SystemClientUserApi.CreateParams = {
        avatar,
        nickname,
        password,
        status: form.status,
        username: form.username.trim(),
      };
      await createClientUserApi(payload);
      message.success('客户端用户已新增');
    }
    modalOpen.value = false;
    await gridApi.reload();
  } catch {
    // 错误提示由全局响应拦截器统一处理
  } finally {
    submitting.value = false;
  }
}

async function handleDelete(row: SystemClientUserApi.ClientUser) {
  try {
    await deleteClientUserApi(row.id);
    message.success('客户端用户已删除');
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
          v-access:code="['system:client-user:create']"
          type="primary"
          @click="openCreate"
        >
          <template #icon>
            <Plus class="size-4" />
          </template>
          新增客户端用户
        </Button>
      </template>

      <template #nickname="{ row }">
        {{ row.nickname || '-' }}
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
            v-access:code="['system:client-user:update']"
            :loading="loadingDetailId === row.id"
            size="small"
            type="link"
            @click="openEdit(row)"
          >
            {{ $t('page.product.common.edit') }}
          </Button>
          <Popconfirm
            title="确定删除该客户端用户吗？"
            @confirm="handleDelete(row)"
          >
            <Button
              v-access:code="['system:client-user:delete']"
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
      :title="editingId ? '编辑客户端用户' : '新增客户端用户'"
      :width="560"
      @cancel="closeModal"
      @ok="handleSubmit"
    >
      <Form ref="formRef" :model="form" layout="vertical">
        <FormItem
          label="用户名"
          name="username"
          :rules="rules.username"
          :extra="editingId ? '用户名创建后不可修改' : undefined"
        >
          <Input
            v-model:value="form.username"
            :disabled="Boolean(editingId)"
            :maxlength="32"
            autocomplete="off"
            placeholder="3-32 位字母、数字或下划线"
          />
        </FormItem>
        <FormItem label="昵称" name="nickname" :rules="rules.nickname">
          <Input
            v-model:value="form.nickname"
            :maxlength="32"
            placeholder="请输入昵称（选填，最多 32 个字符）"
          />
        </FormItem>
        <FormItem label="头像地址" name="avatar" :rules="rules.avatar">
          <Input
            v-model:value="form.avatar"
            :maxlength="512"
            allow-clear
            placeholder="请输入头像地址（选填，最多 512 个字符）"
          />
        </FormItem>
        <FormItem
          :extra="editingId ? '留空则不修改密码' : undefined"
          :label="editingId ? '重置密码' : '密码'"
          name="password"
          :rules="rules.password"
        >
          <InputPassword
            v-model:value="form.password"
            :maxlength="64"
            autocomplete="new-password"
            :placeholder="
              editingId
                ? '留空则不修改密码（8-64 位）'
                : '请输入密码（8-64 位）'
            "
          />
        </FormItem>
        <FormItem
          :label="$t('page.product.common.status')"
          name="status"
          :rules="rules.status"
        >
          <Select
            v-model:value="form.status"
            :options="statusOptions"
            placeholder="请选择状态"
            style="width: 100%"
          />
        </FormItem>
      </Form>
    </Modal>
  </div>
</template>
