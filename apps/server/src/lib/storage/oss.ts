import type { OssStorageConfig } from './config.js';
import type {
  GetUrlOptions,
  ObjectMeta,
  ObjectStorage,
  PutObjectInput,
  PutObjectOptions,
  UploadTicket,
  UploadTicketOptions,
} from './types.js';

import OSS from 'ali-oss';

import {
  contentTypeForKey,
  isPublicObjectKey,
  isSafeObjectKey,
} from './policy.js';

function isOssNotFound(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const record = error as { code?: string; status?: number };
  return (
    record.status === 404 ||
    record.code === 'NoSuchKey' ||
    record.code === 'NoSuchBucket'
  );
}

function headerValue(
  headers: Record<string, unknown> | undefined,
  name: string,
): string | undefined {
  if (!headers) {
    return undefined;
  }
  const value = headers[name] ?? headers[name.toLowerCase()];
  const first = Array.isArray(value) ? value[0] : value;
  if (typeof first === 'string') {
    return first;
  }
  return typeof first === 'number' ? String(first) : undefined;
}

/**
 * 阿里云 OSS 驱动（ali-oss Node SDK）。
 * 已知限制：V1 签名的预签名 PUT 不绑定 Content-Length，客户端可在签名有效期内
 * 上传超过 presign 声明大小的对象；业务保存前必须通过 verifyUploadedObject /
 * headObject 校验实际体积与类型，不能仅信任 presign 时的声明。
 */
export class OssStorage implements ObjectStorage {
  readonly driver = 'oss' as const;
  private readonly client: OSS;
  private readonly options: OssStorageConfig;

  constructor(options: OssStorageConfig) {
    this.options = options;
    this.client = new OSS({
      region: options.region,
      accessKeyId: options.accessKeyId,
      accessKeySecret: options.accessKeySecret,
      bucket: options.bucket,
      endpoint: options.endpoint,
      secure: options.secure,
      // 仅当显式 STORAGE_OSS_CNAME=true（且配置了自定义域名 endpoint）时走 CNAME；
      // publicBaseUrl 只用于拼接公开读 URL，不决定 SDK 访问方式。
      cname: options.cname,
    });
  }

  async checkReady(): Promise<void> {
    try {
      // 真实桶元数据探测：Bucket 缺失/无权限/凭证错误都会 reject，
      // 不会像 head 一个不存在的对象那样假阳性。
      await this.client.getBucketInfo(this.options.bucket);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `OSS bucket is not ready: ${this.options.bucket}: ${detail}`,
        {
          cause: error,
        },
      );
    }
  }

  async createUploadTicket(
    key: string,
    opts: UploadTicketOptions,
  ): Promise<UploadTicket> {
    if (!isSafeObjectKey(key)) {
      throw new Error(`invalid object key: ${key}`);
    }
    const expiresIn = opts.expiresIn ?? this.options.presignTtl;
    const uploadUrl = this.client.signatureUrl(key, {
      method: 'PUT',
      expires: expiresIn,
      'Content-Type': opts.contentType,
    });
    return {
      key,
      method: 'PUT',
      uploadUrl,
      headers: { 'Content-Type': opts.contentType },
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
      publicUrl: await this.getUrl(key),
    };
  }

  async deleteObject(key: string): Promise<void> {
    try {
      await this.client.delete(key);
    } catch (error) {
      if (!isOssNotFound(error)) {
        throw error;
      }
    }
  }

  async deleteObjects(keys: string[]): Promise<void> {
    for (let index = 0; index < keys.length; index += 1000) {
      const batch = keys.slice(index, index + 1000);
      if (batch.length === 0) {
        continue;
      }
      // ali-oss deleteMulti 只返回响应中的 Deleted 列表，会丢弃逐键 Error；
      // 关闭 quiet 让 OSS 返回全部成功删除的键，再与请求对比找出未删除的键。
      const result = await this.client.deleteMulti(batch, { quiet: false });
      const deleted = new Set((result.deleted ?? []).map((item) => item.Key));
      const failed = batch.filter((key) => !deleted.has(key));
      if (failed.length > 0) {
        const detail = failed.slice(0, 10).join(', ');
        const more =
          failed.length > 10 ? `; ... 共 ${failed.length} 个失败` : '';
        throw new Error(
          `OSS 批量删除部分失败（${failed.length} 个）：${detail}${more}`,
        );
      }
    }
  }

  async getUrl(key: string, opts?: GetUrlOptions): Promise<string> {
    if (!isSafeObjectKey(key)) {
      throw new Error(`invalid object key: ${key}`);
    }
    if (isPublicObjectKey(key)) {
      return this.publicUrl(key);
    }
    return this.client.signatureUrl(key, {
      method: 'GET',
      expires: opts?.expiresIn ?? 600,
    });
  }

  async headObject(key: string): Promise<null | ObjectMeta> {
    try {
      const result = await this.client.head(key);
      const headers = result.res?.headers as Record<string, unknown>;
      const size = Number(headerValue(headers, 'content-length') ?? 0);
      const contentType =
        headerValue(headers, 'content-type') ?? contentTypeForKey(key);
      const lastModifiedRaw = headerValue(headers, 'last-modified');
      return {
        key,
        size,
        contentType,
        etag: headerValue(headers, 'etag'),
        lastModified: lastModifiedRaw ? new Date(lastModifiedRaw) : undefined,
      };
    } catch (error) {
      if (isOssNotFound(error)) {
        return null;
      }
      throw error;
    }
  }

  async listObjects(prefix: string): Promise<ObjectMeta[]> {
    const result: ObjectMeta[] = [];
    let marker: string | undefined;
    do {
      const response = await this.client.list(
        {
          prefix,
          marker,
          'max-keys': 1000,
        },
        {},
      );
      const objects = response.objects ?? [];
      for (const object of objects) {
        result.push({
          key: object.name,
          size: object.size ?? 0,
          contentType: contentTypeForKey(object.name),
          etag: object.etag,
          lastModified: object.lastModified
            ? new Date(object.lastModified)
            : undefined,
        });
      }
      if (response.isTruncated) {
        // OSS ListObjects V1 仅在指定 delimiter 时返回 NextMarker；
        // 未指定时需用本页最后一个 key 作为下一页 marker，缺失或未推进时立即失败，
        // 避免静默截断（GC 漏扫对象）或死循环。
        const nextMarker = response.nextMarker || objects.at(-1)?.name;
        if (!nextMarker) {
          throw new Error(
            `OSS 对象列表分页被截断但缺少下一页 marker: ${prefix}`,
          );
        }
        if (nextMarker === marker) {
          throw new Error(`OSS 对象列表分页未推进: ${prefix}`);
        }
        marker = nextMarker;
      } else {
        marker = undefined;
      }
    } while (marker);
    return result;
  }

  async putObject(
    key: string,
    body: PutObjectInput,
    opts: PutObjectOptions,
  ): Promise<void> {
    const headers: Record<string, string> = {
      'Content-Type': opts.contentType,
    };
    if (opts.cacheControl) {
      headers['Cache-Control'] = opts.cacheControl;
    }
    await this.client.put(key, body, { headers });
  }

  private publicUrl(key: string): string {
    const base =
      this.options.publicBaseUrl ??
      `https://${this.options.bucket}.${this.options.region}.aliyuncs.com`;
    return `${base.replace(/\/+$/, '')}/${key}`;
  }
}
