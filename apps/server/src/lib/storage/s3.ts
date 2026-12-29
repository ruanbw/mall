import type { BucketLocationConstraint } from '@aws-sdk/client-s3';

import type { S3StorageConfig } from './config.js';
import type {
  GetUrlOptions,
  ObjectMeta,
  ObjectStorage,
  PutObjectInput,
  PutObjectOptions,
  UploadTicket,
  UploadTicketOptions,
} from './types.js';

import {
  CreateBucketCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutBucketCorsCommand,
  PutBucketPolicyCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import {
  contentTypeForKey,
  isPublicObjectKey,
  isSafeObjectKey,
} from './policy.js';

interface S3ClientOptions {
  accessKeyId: string;
  endpoint: string;
  region: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

/** 构造 S3 客户端（RustFS 等 S3 兼容服务需启用 path-style） */
export function buildS3Client(options: S3ClientOptions): S3Client {
  return new S3Client({
    endpoint: options.endpoint,
    region: options.region,
    forcePathStyle: options.forcePathStyle,
    credentials: {
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
    },
    // SDK 3.729+ 默认强制计算 CRC32 校验头，会导致浏览器预签名 PUT 403
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

function isNotFound(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const record = error as {
    $metadata?: { httpStatusCode?: number };
    name?: string;
  };
  return (
    record.name === 'NotFound' ||
    record.name === 'NoSuchKey' ||
    record.$metadata?.httpStatusCode === 404
  );
}

function isBucketMissing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const record = error as {
    $metadata?: { httpStatusCode?: number };
    name?: string;
  };
  return (
    record.name === 'NoSuchBucket' ||
    record.name === 'NotFound' ||
    record.$metadata?.httpStatusCode === 404
  );
}

export class S3Storage implements ObjectStorage {
  readonly driver = 's3' as const;
  private readonly bucket: string;
  private readonly client: S3Client;
  private readonly options: S3StorageConfig;
  private readonly publicBaseUrl: string;
  /** 用于签发浏览器可达的预签名 URL（endpoint 可能不同） */
  private readonly signerClient: S3Client;

  constructor(options: S3StorageConfig) {
    this.options = options;
    this.bucket = options.bucket;
    this.publicBaseUrl = options.publicBaseUrl;
    this.client = buildS3Client(options);
    this.signerClient =
      options.publicEndpoint && options.publicEndpoint !== options.endpoint
        ? buildS3Client({ ...options, endpoint: options.publicEndpoint })
        : this.client;
  }

  async checkReady(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`S3 bucket is not ready: ${this.bucket}: ${detail}`, {
        cause: error,
      });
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
    // SDK 默认把 content-type 标记为不可签名，必须显式加入 signableHeaders，
    // 否则上传者可以把 HTML 冒充为 .jpg 写入公开桶
    const uploadUrl = await getSignedUrl(
      this.signerClient,
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: opts.contentType,
        ContentLength: opts.contentLength,
      }),
      {
        expiresIn,
        signableHeaders: new Set(['content-length', 'content-type']),
      },
    );
    const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();
    return {
      key,
      method: 'PUT',
      uploadUrl,
      headers: { 'Content-Type': opts.contentType },
      expiresAt,
      publicUrl: await this.getUrl(key),
    };
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }

  async deleteObjects(keys: string[]): Promise<void> {
    for (let index = 0; index < keys.length; index += 1000) {
      const batch = keys.slice(index, index + 1000);
      if (batch.length === 0) {
        continue;
      }
      const response = await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: { Objects: batch.map((key) => ({ Key: key })), Quiet: true },
        }),
      );
      const errors = response.Errors ?? [];
      if (errors.length > 0) {
        const detail = errors
          .slice(0, 10)
          .map((item) => {
            const key = item.Key ?? '<unknown>';
            const code = item.Code ?? 'Error';
            const message = item.Message ? ` (${item.Message})` : '';
            return `${key}: ${code}${message}`;
          })
          .join('; ');
        const more =
          errors.length > 10 ? `; ... 共 ${errors.length} 个失败` : '';
        throw new Error(
          `S3 批量删除部分失败（${errors.length} 个）：${detail}${more}`,
        );
      }
    }
  }

  async getUrl(key: string, opts?: GetUrlOptions): Promise<string> {
    if (!isSafeObjectKey(key)) {
      throw new Error(`invalid object key: ${key}`);
    }
    if (isPublicObjectKey(key)) {
      return `${this.publicBaseUrl}/${key}`;
    }
    return getSignedUrl(
      this.signerClient,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { expiresIn: opts?.expiresIn ?? 600 },
    );
  }

  async headObject(key: string): Promise<null | ObjectMeta> {
    try {
      const result = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return {
        key,
        size: result.ContentLength ?? 0,
        contentType: result.ContentType ?? contentTypeForKey(key),
        etag: result.ETag,
        lastModified: result.LastModified,
      };
    } catch (error) {
      if (isNotFound(error)) {
        return null;
      }
      throw error;
    }
  }

  async listObjects(prefix: string): Promise<ObjectMeta[]> {
    const result: ObjectMeta[] = [];
    let continuationToken: string | undefined;
    do {
      const response = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      );
      for (const item of response.Contents ?? []) {
        if (!item.Key) {
          continue;
        }
        result.push({
          key: item.Key,
          size: item.Size ?? 0,
          contentType: contentTypeForKey(item.Key),
          etag: item.ETag,
          lastModified: item.LastModified,
        });
      }
      if (response.IsTruncated) {
        // 截断页必须带续页 token 且必须推进；缺失或重复时立即失败，避免漏扫对象或死循环
        const nextToken = response.NextContinuationToken;
        if (!nextToken) {
          throw new Error(
            `S3 对象列表分页被截断但缺少 NextContinuationToken: ${prefix}`,
          );
        }
        if (nextToken === continuationToken) {
          throw new Error(`S3 对象列表分页未推进: ${prefix}`);
        }
        continuationToken = nextToken;
      } else {
        continuationToken = undefined;
      }
    } while (continuationToken);
    return result;
  }

  async putObject(
    key: string,
    body: PutObjectInput,
    opts: PutObjectOptions,
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body as never,
        ContentType: opts.contentType,
        ContentLength: opts.contentLength,
        CacheControl: opts.cacheControl,
      }),
    );
  }
}

export interface S3InitOptions {
  corsOrigins: string[];
  publicPrefix?: string;
}

/**
 * 初始化 RustFS / S3 兼容桶：创建 bucket、CORS、public/* 公开读策略。
 * PutBucketPolicy 会整份替换策略，此处每次生成完整策略文档以保证幂等。
 */
export async function initS3Bucket(
  config: S3StorageConfig,
  options: S3InitOptions,
): Promise<string[]> {
  const messages: string[] = [];
  const client = buildS3Client(config);
  try {
    await client.send(new HeadBucketCommand({ Bucket: config.bucket }));
    messages.push(`bucket ${config.bucket} 已存在`);
  } catch (error) {
    if (!isBucketMissing(error)) {
      throw error;
    }
    // AWS S3 除 us-east-1 外创建桶时必须指定 LocationConstraint
    await client.send(
      new CreateBucketCommand({
        Bucket: config.bucket,
        ...(config.region === 'us-east-1'
          ? {}
          : {
              CreateBucketConfiguration: {
                LocationConstraint: config.region as BucketLocationConstraint,
              },
            }),
      }),
    );
    messages.push(`bucket ${config.bucket} 已创建`);
  }

  try {
    await client.send(
      new PutBucketCorsCommand({
        Bucket: config.bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedOrigins: options.corsOrigins,
              AllowedMethods: ['GET', 'HEAD', 'PUT'],
              AllowedHeaders: ['content-type', 'content-length'],
              ExposeHeaders: ['ETag'],
              MaxAgeSeconds: 3600,
            },
          ],
        },
      }),
    );
    messages.push(`bucket ${config.bucket} CORS 已设置`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `bucket ${config.bucket} CORS 设置失败（RustFS 可能需通过 RUSTFS_CORS_ALLOWED_ORIGINS 配置）：${detail}`,
      { cause: error },
    );
  }

  const prefix = options.publicPrefix ?? 'public/';
  await client.send(
    new PutBucketPolicyCommand({
      Bucket: config.bucket,
      Policy: JSON.stringify({
        Version: '2012-10-17',
        Statement: [
          {
            Sid: 'PublicReadForPublicPrefix',
            Effect: 'Allow',
            Principal: '*',
            Action: ['s3:GetObject'],
            Resource: [`arn:aws:s3:::${config.bucket}/${prefix}*`],
          },
        ],
      }),
    }),
  );
  messages.push(`bucket ${config.bucket} 公开读策略已设置（${prefix}*）`);
  return messages;
}
