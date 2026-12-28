import { requestClient } from '#/api/request';

export type UploadScene =
  | 'attribute'
  | 'brand'
  | 'category'
  | 'product'
  | 'product_detail'
  | 'sku';

export interface UploadTicket {
  expiresAt: string;
  headers: Record<string, string>;
  key: string;
  method: 'PUT';
  publicUrl: string;
  uploadUrl: string;
}

export interface UploadResult {
  key: string;
  url: string;
}

/** 各上传场景允许的最大图片体积（字节） */
export const UPLOAD_SCENE_MAX_SIZE: Record<UploadScene, number> = {
  attribute: 2 * 1024 * 1024,
  brand: 2 * 1024 * 1024,
  category: 2 * 1024 * 1024,
  product: 10 * 1024 * 1024,
  product_detail: 10 * 1024 * 1024,
  sku: 10 * 1024 * 1024,
};

export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/avif';

const ALLOWED_IMAGE_TYPES = IMAGE_ACCEPT.split(',');

/** 申请浏览器直传凭证 */
export async function presignUploadApi(data: {
  contentType: string;
  scene: UploadScene;
  size: number;
}): Promise<UploadTicket> {
  return requestClient.post<UploadTicket>('/storage/presign', data);
}

/**
 * 使用直传凭证上传文件到对象存储。
 * 注意：不能携带 Authorization 头，否则会破坏预签名校验。
 */
export async function uploadByTicketApi(
  ticket: UploadTicket,
  file: File,
): Promise<void> {
  const res = await fetch(ticket.uploadUrl, {
    body: file,
    headers: ticket.headers,
    method: ticket.method,
  });
  if (!res.ok) {
    throw new Error(`上传失败（HTTP ${res.status}）`);
  }
}

/** 校验图片类型与大小后上传，返回对象 key 与可访问 URL */
export async function uploadImageApi(
  file: File,
  scene: UploadScene,
): Promise<UploadResult> {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    throw new Error('仅支持 JPG/PNG/WebP/AVIF 图片');
  }
  const maxSize = UPLOAD_SCENE_MAX_SIZE[scene];
  if (file.size > maxSize) {
    throw new Error(`图片大小不能超过 ${maxSize / 1024 / 1024}MB`);
  }
  const ticket = await presignUploadApi({
    contentType: file.type,
    scene,
    size: file.size,
  });
  await uploadByTicketApi(ticket, file);
  return { key: ticket.key, url: ticket.publicUrl };
}
