<script lang="ts" setup>
import type { SystemUserApi } from '#/api/system/user';

import { computed, onMounted, reactive, ref } from 'vue';

import { Plus } from '@vben/icons';
import { $t } from '@vben/locales';
import { useUserStore } from '@vben/stores';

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
  Tooltip,
} from 'ant-design-vue';
import dayjs from 'dayjs';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  createUserApi,
  deleteUserApi,
  getRoleOptionsApi,
  getUserDetailApi,
  getUserListApi,
  updateUserApi,
} from '#/api/system/user';
import { useAuthStore } from '#/store';

interface UserQueryForm {
  keyword?: string;
  role?: string;
  status?: number;
}

interface GridPageParams {
  page: {
    currentPage: number;
    pageSize: number;
  };
}

interface UserFormState {
  avatar: string;
  password: string;
  realName: string;
  roleIds: string[];
  status: number;
  username: string;
}

const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 64;
const REAL_NAME_MAX_LENGTH = 64;
const AVATAR_MAX_LENGTH = 512;

const authStore = useAuthStore();
const userStore = useUserStore();

const statusOptions = [
  { label: $t('page.product.common.enabled'), value: 1 },
  { label: $t('page.product.common.disabled'), value: 0 },
];

const roleOptions = ref<SystemUserApi.RoleOption[]>([]);
const roleOptionsLoading = ref(false);

const roleSelectOptions = computed(() =>
  roleOptions.value.map((item) => ({
    label: item.status === 1 ? item.name : `${item.name}（已禁用）`,
    value: item.id,
  })),
);

const roleFilterOptions = computed(() =>
  roleOptions.value.map((item) => ({
    label: item.status === 1 ? item.name : `${item.name}（已禁用）`,
    value: item.code,
  })),
);

const currentUserId = computed(() => userStore.userInfo?.userId ?? '');

function isCurrentUser(userId: string): boolean {
  return !!currentUserId.value && userId === currentUserId.value;
}

function formatDateTime(value: unknown): string {
  if (typeof value !== 'string' || !value) {
    return '-';
  }
  const date = dayjs(value);
  return date.isValid() ? date.format('YYYY-MM-DD HH:mm') : '-';
}

function formatText(value: unknown): string {
  return typeof value === 'string' && value ? value : '-';
}

const [Grid, gridApi] = useVbenVxeGrid<SystemUserApi.User>({
  formOptions: {
    collapsed: false,
    schema: [
      {
        component: 'Input',
        componentProps: {
          allowClear: true,
          maxlength: 64,
          placeholder: '请输入用户名或姓名',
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
      {
        component: 'Select',
        componentProps: () => ({
          allowClear: true,
          options: roleFilterOptions.value,
          optionFilterProp: 'label',
          placeholder: '全部角色',
          showSearch: true,
        }),
        fieldName: 'role',
        label: '角色',
      },
    ],
    submitOnChange: false,
  },
  gridOptions: {
    columns: [
      {
        field: 'username',
        minWidth: 140,
        title: '用户名',
      },
      {
        field: 'realName',
        formatter: ({ cellValue }: { cellValue: unknown }) =>
          formatText(cellValue),
        minWidth: 120,
        title: '姓名',
      },
      {
        field: 'roles',
        minWidth: 180,
        slots: { default: 'roles' },
        title: '角色',
      },
      {
        field: 'status',
        slots: { default: 'status' },
        title: $t('page.product.common.status'),
        width: 90,
      },
      {
        field: 'lastLoginAt',
        formatter: ({ cellValue }: { cellValue: unknown }) =>
          formatDateTime(cellValue),
        title: '最后登录',
        width: 170,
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
        width: 200,
      },
    ],
    height: 'auto',
    pagerConfig: { enabled: true },
    proxyConfig: {
      ajax: {
        query: async (
          { page }: GridPageParams,
          formValues: UserQueryForm = {},
        ) => {
          const params: SystemUserApi.ListParams = {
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
          if (formValues.role) {
            params.role = formValues.role;
          }
          return getUserListApi(params);
        },
      },
    },
    rowConfig: { keyField: 'id' },
    toolbarConfig: { custom: true, refresh: true, zoom: true },
  },
});

const modalOpen = ref(false);
const submitting = ref(false);
const loadingDetailId = ref('');
const editingId = ref('');
const form = reactive<UserFormState>({
  avatar: '',
  password: '',
  realName: '',
  roleIds: [],
  status: 1,
  username: '',
});

const isEditingSelf = computed(
  () => !!editingId.value && isCurrentUser(editingId.value),
);

async function loadRoleOptions() {
  if (roleOptionsLoading.value) {
    return;
  }
  roleOptionsLoading.value = true;
  try {
    const options = await getRoleOptionsApi();
    roleOptions.value = Array.isArray(options) ? options : [];
  } catch {
    // 错误提示由全局响应拦截器统一处理
  } finally {
    roleOptionsLoading.value = false;
  }
}

function ensureRoleOptions() {
  if (roleOptions.value.length === 0) {
    void loadRoleOptions();
  }
}

onMounted(() => {
  void loadRoleOptions();
});

function resetForm() {
  form.username = '';
  form.password = '';
  form.realName = '';
  form.avatar = '';
  form.status = 1;
  form.roleIds = [];
}

function openCreate() {
  editingId.value = '';
  resetForm();
  modalOpen.value = true;
  ensureRoleOptions();
}

function resolveFormStatus(user: SystemUserApi.User): number {
  if (isCurrentUser(user.id)) {
    return 1;
  }
  return user.status === 0 ? 0 : 1;
}

function fillForm(user: SystemUserApi.User) {
  editingId.value = user.id;
  form.username = user.username ?? '';
  form.password = '';
  form.realName = user.realName ?? '';
  form.avatar = user.avatar ?? '';
  form.status = resolveFormStatus(user);
  form.roleIds = (user.roles ?? []).map((role) => role.id);
}

async function openEdit(row: SystemUserApi.User) {
  if (loadingDetailId.value) {
    return;
  }
  loadingDetailId.value = row.id;
  try {
    const detail = await getUserDetailApi(row.id);
    if (!detail) {
      return;
    }
    fillForm(detail);
    modalOpen.value = true;
    ensureRoleOptions();
  } catch {
    // 错误提示由全局响应拦截器统一处理
  } finally {
    loadingDetailId.value = '';
  }
}

function closeModal() {
  modalOpen.value = false;
}

function validateForm(): boolean {
  const username = form.username.trim();
  if (!editingId.value) {
    if (!username) {
      message.warning('请输入用户名');
      return false;
    }
    if (!USERNAME_PATTERN.test(username)) {
      message.warning('用户名需为 3-32 位字母、数字或下划线');
      return false;
    }
  }

  const password = form.password;
  const passwordInvalid =
    password.length < PASSWORD_MIN_LENGTH ||
    password.length > PASSWORD_MAX_LENGTH;
  if (!editingId.value) {
    if (!password) {
      message.warning('请输入密码');
      return false;
    }
    if (passwordInvalid) {
      message.warning(
        `密码长度需为 ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} 个字符`,
      );
      return false;
    }
  } else if (password && passwordInvalid) {
    message.warning(
      `密码长度需为 ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} 个字符`,
    );
    return false;
  }

  if (form.realName.trim().length > REAL_NAME_MAX_LENGTH) {
    message.warning(`姓名不能超过 ${REAL_NAME_MAX_LENGTH} 个字符`);
    return false;
  }
  if (form.avatar.trim().length > AVATAR_MAX_LENGTH) {
    message.warning(`头像地址不能超过 ${AVATAR_MAX_LENGTH} 个字符`);
    return false;
  }
  if (form.roleIds.length === 0) {
    message.warning('请至少选择一个角色');
    return false;
  }
  return true;
}

async function handleSubmit() {
  if (submitting.value || !validateForm()) {
    return;
  }

  const username = form.username.trim();
  const password = form.password;
  const realName = form.realName.trim();
  const avatar = form.avatar.trim();
  const roleIds = [...form.roleIds];
  const editingSelf = isEditingSelf.value;
  let status = form.status === 0 ? 0 : 1;
  if (editingSelf) {
    // 当前登录用户不允许禁用自己
    status = 1;
  }

  submitting.value = true;
  try {
    if (editingId.value) {
      const payload: SystemUserApi.UpdateParams = {
        avatar,
        realName,
        roleIds,
        status,
      };
      if (password) {
        payload.password = password;
      }
      await updateUserApi(editingId.value, payload);
      modalOpen.value = false;
      if (editingSelf && password) {
        message.success('密码已更新，请重新登录');
        await authStore.logout(false);
        return;
      }
      message.success('用户已更新');
    } else {
      await createUserApi({
        avatar,
        password,
        realName,
        roleIds,
        status,
        username,
      });
      modalOpen.value = false;
      message.success('用户已新增');
    }
    await gridApi.reload();
  } catch {
    // 错误提示由全局响应拦截器统一处理
  } finally {
    submitting.value = false;
  }
}

async function handleToggleStatus(row: SystemUserApi.User) {
  if (row.status === 1 && isCurrentUser(row.id)) {
    message.warning('不能禁用当前登录用户');
    return;
  }
  const nextStatus = row.status === 1 ? 0 : 1;
  try {
    await updateUserApi(row.id, { status: nextStatus });
    message.success(nextStatus === 1 ? '用户已启用' : '用户已禁用');
    await gridApi.reload();
  } catch {
    // 错误提示由全局响应拦截器统一处理
  }
}

async function handleDelete(row: SystemUserApi.User) {
  if (isCurrentUser(row.id)) {
    message.warning('不能删除当前登录用户');
    return;
  }
  try {
    await deleteUserApi(row.id);
    message.success('用户已删除');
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
          v-access:code="['system:user:create']"
          type="primary"
          @click="openCreate"
        >
          <template #icon>
            <Plus class="size-4" />
          </template>
          新增用户
        </Button>
      </template>

      <template #roles="{ row }">
        <Space v-if="row.roles?.length" :size="4" wrap>
          <Tag v-for="role in row.roles" :key="role.id" color="blue">
            {{ role.name || role.code }}
          </Tag>
        </Space>
        <span v-else>-</span>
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
            v-access:code="['system:user:update']"
            :loading="loadingDetailId === row.id"
            size="small"
            type="link"
            @click="openEdit(row)"
          >
            {{ $t('page.product.common.edit') }}
          </Button>

          <Tooltip
            v-if="row.status === 1 && isCurrentUser(row.id)"
            title="不能禁用当前登录用户"
          >
            <span>
              <Button
                v-access:code="['system:user:update']"
                disabled
                size="small"
                type="link"
              >
                禁用
              </Button>
            </span>
          </Tooltip>
          <Popconfirm
            v-else
            :cancel-text="$t('page.product.common.cancel')"
            :ok-text="$t('page.product.common.confirm')"
            :title="
              row.status === 1 ? '确定禁用该用户吗？' : '确定启用该用户吗？'
            "
            @confirm="handleToggleStatus(row)"
          >
            <Button
              v-access:code="['system:user:update']"
              size="small"
              type="link"
            >
              {{ row.status === 1 ? '禁用' : '启用' }}
            </Button>
          </Popconfirm>

          <Tooltip v-if="isCurrentUser(row.id)" title="不能删除当前登录用户">
            <span>
              <Button
                v-access:code="['system:user:delete']"
                danger
                disabled
                size="small"
                type="link"
              >
                {{ $t('page.product.common.delete') }}
              </Button>
            </span>
          </Tooltip>
          <Popconfirm
            v-else
            :cancel-text="$t('page.product.common.cancel')"
            :ok-text="$t('page.product.common.confirm')"
            title="确定删除该用户吗？"
            @confirm="handleDelete(row)"
          >
            <Button
              v-access:code="['system:user:delete']"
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
      :title="editingId ? '编辑用户' : '新增用户'"
      :width="560"
      @cancel="closeModal"
      @ok="handleSubmit"
    >
      <Form :model="form" layout="vertical">
        <FormItem label="用户名" required>
          <Input
            v-model:value="form.username"
            :disabled="!!editingId"
            :maxlength="32"
            placeholder="3-32 位字母、数字或下划线"
          />
        </FormItem>
        <FormItem
          :label="editingId ? '重置密码' : '密码'"
          :required="!editingId"
        >
          <InputPassword
            v-model:value="form.password"
            :maxlength="64"
            :placeholder="editingId ? '留空则不修改密码' : '请输入 8-64 位密码'"
            autocomplete="new-password"
          />
        </FormItem>
        <FormItem label="姓名">
          <Input
            v-model:value="form.realName"
            :maxlength="64"
            allow-clear
            placeholder="请输入姓名（可选）"
          />
        </FormItem>
        <FormItem label="角色" required>
          <Select
            v-model:value="form.roleIds"
            :loading="roleOptionsLoading"
            :options="roleSelectOptions"
            mode="multiple"
            option-filter-prop="label"
            placeholder="请选择角色（至少一个）"
            show-search
            style="width: 100%"
          />
        </FormItem>
        <FormItem
          :extra="isEditingSelf ? '不能禁用当前登录用户' : undefined"
          :label="$t('page.product.common.status')"
        >
          <Select
            v-model:value="form.status"
            :disabled="isEditingSelf"
            :options="statusOptions"
            placeholder="请选择状态"
            style="width: 100%"
          />
        </FormItem>
        <FormItem label="头像地址">
          <Input
            v-model:value="form.avatar"
            :maxlength="512"
            allow-clear
            placeholder="请输入头像图片 URL（可选）"
          />
        </FormItem>
      </Form>
    </Modal>
  </div>
</template>
