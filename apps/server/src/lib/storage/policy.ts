import type { ObjectMeta, ObjectStorage } from './types.js';

import { randomUUID } from 'node:crypto';
import process from 'node:process';

/** 允许上传的图片 MIME（不接受 SVG，避免脚本注入） */
export const IMAGE_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
] as const;

export type ImageContentType = (typeof IMAGE_CONTENT_TYPES)[number];

const MIME_TO_EXT: Record<ImageContentType, string> = {
  'image/avif': '.avif',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const EXT_TO_MIME: Record<string, string> = {
  '.avif': 'image/avif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export type UploadScene =
  | 'attribute'
  | 'brand'
  | 'category'
  | 'product'
  | 'product_detail'
  | 'sku';

export interface UploadSceneRule {
  maxSize: number;
  prefix: string;
}

const MB = 1024 * 1024;

export const UPLOAD_SCENES: Record<UploadScene, UploadSceneRule> = {
  attribute: { maxSize: 2 * MB, prefix: 'public/attributes' },
  brand: { maxSize: 2 * MB, prefix: 'public/brands' },
  category: { maxSize: 2 * MB, prefix: 'public/categories' },
  product: { maxSize: 10 * MB, prefix: 'public/products' },
  product_detail: { maxSize: 10 * MB, prefix: 'public/product-details' },
  sku: { maxSize: 10 * MB, prefix: 'public/skus' },
};

export const MAX_IMAGE_SIZE = 10 * MB;

export class StorageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageValidationError';
  }
}

export function isImageContentType(value: string): value is ImageContentType {
  return (IMAGE_CONTENT_TYPES as readonly string[]).includes(value);
}

export function isUploadScene(value: unknown): value is UploadScene {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(UPLOAD_SCENES, value)
  );
}

/** 由服务端按上传场景与 MIME 生成 object key（不接受客户端指定 key） */
export function buildObjectKey(
  scene: UploadScene,
  contentType: ImageContentType,
  idFactory: () => string = randomUUID,
): string {
  return `${UPLOAD_SCENES[scene].prefix}/${idFactory()}${MIME_TO_EXT[contentType]}`;
}

/**
 * object key 安全校验：禁止绝对路径、空段、`.`/`..` 段与非法字符。
 * 允许的 key 形如 public/products/<uuid>.jpg
 */
export function isSafeObjectKey(key: string): boolean {
  if (!key || key.length > 512 || key.startsWith('/') || key.endsWith('/')) {
    return false;
  }
  if (!/^[a-z0-9][a-z0-9._/-]*$/i.test(key)) {
    return false;
  }
  return key
    .split('/')
    .every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

export function isPublicObjectKey(key: string): boolean {
  return key.startsWith('public/');
}

export function keyMatchesScene(key: string, scene: UploadScene): boolean {
  return key.startsWith(`${UPLOAD_SCENES[scene].prefix}/`);
}

export function extForContentType(contentType: string): null | string {
  return isImageContentType(contentType) ? MIME_TO_EXT[contentType] : null;
}

/** 根据扩展名推断 MIME（fs 驱动与 S3 List 结果缺少元数据时使用） */
export function contentTypeForKey(key: string): string {
  const dot = key.lastIndexOf('.');
  if (dot === -1) {
    return 'application/octet-stream';
  }
  return (
    EXT_TO_MIME[key.slice(dot).toLowerCase()] ?? 'application/octet-stream'
  );
}

export interface UploadMetaInput {
  contentType: string;
  scene: UploadScene;
  size: number;
}

/** 校验 presign 请求的元信息，返回错误信息或 null 表示通过 */
export function validateUploadMeta(input: UploadMetaInput): null | string {
  const rule = UPLOAD_SCENES[input.scene];
  if (!isImageContentType(input.contentType)) {
    return `不支持的图片类型，仅支持 ${IMAGE_CONTENT_TYPES.join(', ')}`;
  }
  if (!Number.isSafeInteger(input.size) || input.size <= 0) {
    return '文件大小不合法';
  }
  if (input.size > rule.maxSize) {
    return `图片大小不能超过 ${Math.floor(rule.maxSize / MB)}MB`;
  }
  return null;
}

/**
 * 表单保存前校验对象确实已按场景上传：存在、类型合法、体积上限、前缀匹配。
 * 不通过时抛出 StorageValidationError（路由层转 400）。
 */
export async function verifyUploadedObject(
  storage: ObjectStorage,
  key: string,
  scenes: UploadScene[],
): Promise<ObjectMeta> {
  if (!isSafeObjectKey(key)) {
    throw new StorageValidationError('非法的对象 key');
  }
  const scene = scenes.find((item) => keyMatchesScene(key, item));
  if (!scene) {
    throw new StorageValidationError('对象 key 与上传场景不匹配');
  }
  const meta = await storage.headObject(key);
  if (!meta) {
    throw new StorageValidationError('对象不存在，请先完成上传');
  }
  const normalizedContentType =
    meta.contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!isImageContentType(normalizedContentType)) {
    throw new StorageValidationError('对象类型不是允许的图片类型');
  }
  if (
    !Number.isSafeInteger(meta.size) ||
    meta.size <= 0 ||
    meta.size > UPLOAD_SCENES[scene].maxSize
  ) {
    throw new StorageValidationError('对象大小不合法');
  }
  return meta;
}

/** 读取环境变量正整数（无效时返回默认值） */
export function readPositiveInt(
  name: string,
  fallback: number,
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env[name]?.trim();
  if (!raw) {
    return fallback;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}
