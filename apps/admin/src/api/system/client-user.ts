import { requestClient } from '#/api/request';

export namespace SystemClientUserApi {
  /** 客户端用户状态：1 启用 / 0 禁用 */
  export type Status = 0 | 1;

  export interface ClientUser {
    avatar: string;
    createdAt: null | string;
    id: string;
    lastLoginAt: null | string;
    nickname: string;
    status: Status;
    updatedAt: null | string;
    username: string;
  }

  export interface ListParams {
    keyword?: string;
    page?: number;
    pageSize?: number;
    status?: Status;
  }

  export interface ListResult {
    items: ClientUser[];
    page: number;
    pageSize: number;
    total: number;
  }

  export interface CreateParams {
    avatar?: string;
    nickname?: string;
    password: string;
    status?: Status;
    username: string;
  }

  export interface UpdateParams {
    avatar?: string;
    nickname?: string;
    /** 留空则不修改密码 */
    password?: string;
    status?: Status;
  }
}

export async function getClientUserListApi(
  params?: SystemClientUserApi.ListParams,
): Promise<SystemClientUserApi.ListResult> {
  return requestClient.get<SystemClientUserApi.ListResult>(
    '/system/client-users',
    { params },
  );
}

export async function getClientUserApi(
  id: string,
): Promise<SystemClientUserApi.ClientUser> {
  return requestClient.get<SystemClientUserApi.ClientUser>(
    `/system/client-users/${id}`,
  );
}

export async function createClientUserApi(
  data: SystemClientUserApi.CreateParams,
): Promise<SystemClientUserApi.ClientUser> {
  return requestClient.post<SystemClientUserApi.ClientUser>(
    '/system/client-users',
    data,
  );
}

export async function updateClientUserApi(
  id: string,
  data: SystemClientUserApi.UpdateParams,
): Promise<SystemClientUserApi.ClientUser> {
  return requestClient.put<SystemClientUserApi.ClientUser>(
    `/system/client-users/${id}`,
    data,
  );
}

export async function deleteClientUserApi(id: string): Promise<{ id: string }> {
  return requestClient.delete<{ id: string }>(`/system/client-users/${id}`);
}
