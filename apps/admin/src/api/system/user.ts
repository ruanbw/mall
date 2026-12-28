import { requestClient } from '#/api/request';

export namespace SystemUserApi {
  /** 角色精简信息 */
  export interface RoleRef {
    code: string;
    id: string;
    name: string;
  }

  /** 角色下拉选项 */
  export interface RoleOption extends RoleRef {
    status: number;
  }

  /** 系统用户 */
  export interface User {
    avatar: null | string;
    createdAt: null | string;
    id: string;
    lastLoginAt: null | string;
    realName: null | string;
    roles: RoleRef[];
    status: number;
    updatedAt: null | string;
    username: string;
  }

  export interface ListParams {
    keyword?: string;
    page?: number;
    pageSize?: number;
    /** 角色编码，如 super、admin */
    role?: string;
    status?: number;
  }

  export interface ListResult {
    items: User[];
    page: number;
    pageSize: number;
    total: number;
  }

  export interface CreateParams {
    avatar?: string;
    password: string;
    realName?: string;
    roleIds: string[];
    status?: number;
    username: string;
  }

  /** 更新参数，字段均可省略；password 留空时不传，表示不修改密码 */
  export interface UpdateParams {
    avatar?: string;
    password?: string;
    realName?: string;
    roleIds?: string[];
    status?: number;
  }
}

export async function getUserListApi(
  params?: SystemUserApi.ListParams,
): Promise<SystemUserApi.ListResult> {
  return requestClient.get<SystemUserApi.ListResult>('/system/users', {
    params,
  });
}

export async function getUserDetailApi(
  id: string,
): Promise<SystemUserApi.User> {
  return requestClient.get<SystemUserApi.User>(`/system/users/${id}`);
}

export async function createUserApi(
  data: SystemUserApi.CreateParams,
): Promise<SystemUserApi.User> {
  return requestClient.post<SystemUserApi.User>('/system/users', data);
}

export async function updateUserApi(
  id: string,
  data: SystemUserApi.UpdateParams,
): Promise<SystemUserApi.User> {
  return requestClient.put<SystemUserApi.User>(`/system/users/${id}`, data);
}

export async function deleteUserApi(id: string): Promise<{ id: string }> {
  return requestClient.delete<{ id: string }>(`/system/users/${id}`);
}

export async function getRoleOptionsApi(): Promise<SystemUserApi.RoleOption[]> {
  return requestClient.get<SystemUserApi.RoleOption[]>('/system/roles/options');
}
