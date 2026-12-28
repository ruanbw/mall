import type { Readable } from 'node:stream';

export type StorageDriver = 'fs' | 'oss' | 's3';

export type PutObjectInput = Readable | Uint8Array;

export interface PutObjectOptions {
  cacheControl?: string;
  contentLength?: number;
  contentType: string;
}

export interface ObjectMeta {
  contentType: string;
  etag?: string;
  key: string;
  lastModified?: Date;
  size: number;
}

export interface UploadTicketOptions {
  contentLength: number;
  contentType: string;
  expiresIn?: number;
}

export interface UploadTicket {
  expiresAt: string;
  headers: Record<string, string>;
  key: string;
  method: 'PUT';
  publicUrl: string;
  uploadUrl: string;
}

export interface GetUrlOptions {
  expiresIn?: number;
}

/**
 * 对象存储抽象层：业务代码只依赖此接口。
 * 已实现驱动：s3（S3 协议，可对接 RustFS / 腾讯云 COS 等）、fs（本地磁盘）、oss（阿里云 OSS）。
 * 接入新厂商时新增一个实现并在 createStorage 注册即可。
 */
export interface ObjectStorage {
  readonly driver: StorageDriver;
  /**
   * 就绪探测：真实访问底层存储并确认目标 Bucket/根目录存在且可用。
   * 不可用时 reject（供 /ready 健康检查使用）。
   */
  checkReady(): Promise<void>;
  /** 生成浏览器直传凭证：S3/OSS 为预签名 URL，fs 为本服务的 HMAC 签名上传端点 */
  createUploadTicket(
    key: string,
    opts: UploadTicketOptions,
  ): Promise<UploadTicket>;
  deleteObject(key: string): Promise<void>;
  deleteObjects(keys: string[]): Promise<void>;
  /** 访问 URL：public/ 前缀返回公开地址，其余返回限时签名地址 */
  getUrl(key: string, opts?: GetUrlOptions): Promise<string>;
  headObject(key: string): Promise<null | ObjectMeta>;
  /** 列出指定前缀下的所有对象（供 storage:gc 等运维脚本使用） */
  listObjects(prefix: string): Promise<ObjectMeta[]>;
  putObject(
    key: string,
    body: PutObjectInput,
    opts: PutObjectOptions,
  ): Promise<void>;
}
