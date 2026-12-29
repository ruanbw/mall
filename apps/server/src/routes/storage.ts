import type { AppEnv } from '../types.js';

import { Readable } from 'node:stream';

import { Hono } from 'hono';
import { z } from 'zod';

import { fail, ok } from '../lib/response.js';
import { readStorageConfig } from '../lib/storage/config.js';
import {
  isNotExpired,
  signFsRead,
  signFsUpload,
  verifyFsSignature,
} from '../lib/storage/fs-sign.js';
import { FsObjectExistsError, FsStorage } from '../lib/storage/fs.js';
import { getStorage } from '../lib/storage/index.js';
import {
  buildObjectKey,
  isImageContentType,
  isPublicObjectKey,
  isSafeObjectKey,
  MAX_IMAGE_SIZE,
  validateUploadMeta,
} from '../lib/storage/policy.js';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permission.js';

const CACHE_IMMUTABLE = 'public, max-age=31536000, immutable';

function parseUnsignedIntParam(raw: string | undefined): number {
  const trimmed = raw?.trim() ?? '';
  return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

const presignSchema = z.object({
  scene: z.enum([
    'attribute',
    'brand',
    'category',
    'product',
    'product_detail',
    'sku',
  ]),
  contentType: z.string().min(1).max(64),
  size: z.number().int().positive(),
});

/** 对象存储接口，挂载在 /api/storage */
export const storageRoutes = new Hono<AppEnv>();

/**
 * 申请浏览器直传凭证：服务端按 scene 生成 object key（不接受客户端指定 key），
 * 校验 MIME 白名单与大小上限。上传完成后提交表单带回 key，业务保存前再 headObject 校验。
 */
storageRoutes.post(
  '/presign',
  requireAuth('admin'),
  requirePermission('storage:upload'),
  async (c) => {
    const body = await c.req.json().catch(() => null);
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return fail(c, 400, '请求体必须是 JSON 对象');
    }
    const parsed = presignSchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, parsed.error.issues[0]?.message ?? '参数错误');
    }
    const { scene, contentType, size } = parsed.data;
    const metaError = validateUploadMeta({ scene, contentType, size });
    if (metaError || !isImageContentType(contentType)) {
      return fail(c, 400, metaError ?? '不支持的图片类型');
    }

    const key = buildObjectKey(scene, contentType);
    const ticket = await getStorage().createUploadTicket(key, {
      contentType,
      contentLength: size,
    });
    return ok(c, ticket);
  },
);

/**
 * fs 驱动上传端点：校验 HMAC 签名（绑定 method/key/exp/Content-Type/Content-Length），
 * 限制单对象最大 10MB，禁止覆盖已有对象。
 */
storageRoutes.put('/fs/upload', async (c) => {
  const config = readStorageConfig();
  if (config.driver !== 'fs') {
    return fail(c, 404, '当前对象存储驱动不支持该接口');
  }
  const query = c.req.query();
  const key = query.key ?? '';
  const expiresAt = parseUnsignedIntParam(query.exp);
  const contentType = query.ct ?? '';
  const contentLength = parseUnsignedIntParam(query.len);
  const signature = query.sig ?? '';

  if (
    !isSafeObjectKey(key) ||
    !isImageContentType(contentType) ||
    !Number.isSafeInteger(contentLength) ||
    contentLength <= 0 ||
    contentLength > MAX_IMAGE_SIZE
  ) {
    return fail(c, 400, '非法的上传参数');
  }
  if (!isNotExpired(expiresAt)) {
    return fail(c, 403, '上传链接已过期');
  }
  const expected = signFsUpload(config.fsSecret, {
    key,
    expiresAt,
    contentType,
    contentLength,
  });
  if (!verifyFsSignature(expected, signature)) {
    return fail(c, 403, '上传签名无效');
  }
  const requestContentType = (c.req.header('content-type') ?? '')
    .split(';')[0]
    ?.trim()
    .toLowerCase();
  if (requestContentType !== contentType) {
    return fail(c, 400, 'Content-Type 与签名不一致');
  }

  // 必须在读取请求体之前校验请求实际声明的长度：拒绝缺失 Content-Length、
  // Transfer-Encoding: chunked 以及声明长度与签名不一致的请求，防止超限写入。
  const rawContentLength = c.req.header('content-length')?.trim();
  const headerContentLength =
    rawContentLength !== undefined && /^\d+$/.test(rawContentLength)
      ? Number(rawContentLength)
      : Number.NaN;
  if (
    c.req.header('transfer-encoding') !== undefined ||
    !Number.isSafeInteger(headerContentLength) ||
    headerContentLength <= 0 ||
    headerContentLength > MAX_IMAGE_SIZE ||
    headerContentLength !== contentLength
  ) {
    return fail(c, 400, 'Content-Length 缺失或与签名不一致');
  }

  const storage = getStorage();
  if (!(storage instanceof FsStorage)) {
    return fail(c, 404, '当前对象存储驱动不支持该接口');
  }
  if (await storage.headObject(key)) {
    return fail(c, 409, '对象已存在');
  }
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (
    bytes.byteLength !== contentLength ||
    bytes.byteLength !== headerContentLength
  ) {
    return fail(c, 400, '文件大小与签名不一致');
  }
  try {
    await storage.putObject(key, bytes, {
      contentType,
      contentLength,
      cacheControl: CACHE_IMMUTABLE,
    });
  } catch (error) {
    // headObject 预检与写入之间仍可能有并发上传完成；以写入层原子冲突为准
    if (error instanceof FsObjectExistsError) {
      return fail(c, 409, '对象已存在');
    }
    throw error;
  }
  return ok(c, {
    key,
    publicUrl: await storage.getUrl(key),
  });
});

/**
 * fs 驱动读取端点：
 * - public/* 允许匿名读取（与 S3 公开桶策略一致）；
 * - 其他对象必须携带未过期的读取签名（?exp=&sig=）。
 */
storageRoutes.get('/fs/:key{.+}', async (c) => {
  const config = readStorageConfig();
  if (config.driver !== 'fs') {
    return fail(c, 404, '当前对象存储驱动不支持该接口');
  }
  let key: string;
  try {
    key = decodeURIComponent(c.req.param('key') ?? '');
  } catch {
    return fail(c, 400, '非法的对象 key');
  }
  if (!isSafeObjectKey(key)) {
    return fail(c, 400, '非法的对象 key');
  }
  const isPublic = isPublicObjectKey(key);
  if (!isPublic) {
    const expiresAt = parseUnsignedIntParam(c.req.query('exp'));
    const signature = c.req.query('sig') ?? '';
    if (
      !isNotExpired(expiresAt) ||
      !verifyFsSignature(signFsRead(config.fsSecret, key, expiresAt), signature)
    ) {
      return fail(c, 403, '无权访问该对象');
    }
  }

  const storage = getStorage();
  if (!(storage instanceof FsStorage)) {
    return fail(c, 404, '当前对象存储驱动不支持该接口');
  }
  const opened = await storage.openRead(key);
  if (!opened) {
    return fail(c, 404, '对象不存在');
  }
  c.header('Content-Type', opened.meta.contentType);
  c.header('Content-Length', String(opened.meta.size));
  c.header('Cache-Control', isPublic ? CACHE_IMMUTABLE : 'private, max-age=0');
  c.header('X-Content-Type-Options', 'nosniff');
  // 流式返回，避免整文件读入内存；Readable.toWeb 交给 Hono/Node 适配器消费。
  // 消费结束、取消或出错时底层 FileHandle 会随 autoClose 关闭。
  return c.body(Readable.toWeb(opened.stream) as unknown as ReadableStream);
});
