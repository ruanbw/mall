import { Buffer } from 'node:buffer';
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface FsUploadSignatureInput {
  contentLength: number;
  contentType: string;
  expiresAt: number;
  key: string;
}

const SEPARATOR = '\n';

function sign(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

/** 上传签名：绑定 method、key、过期时间、Content-Type 与 Content-Length */
export function signFsUpload(
  secret: string,
  input: FsUploadSignatureInput,
): string {
  return sign(
    secret,
    [
      'PUT',
      input.key,
      String(input.expiresAt),
      input.contentType,
      String(input.contentLength),
    ].join(SEPARATOR),
  );
}

/** 私有对象读取签名：绑定 method、key、过期时间 */
export function signFsRead(
  secret: string,
  key: string,
  expiresAt: number,
): string {
  return sign(secret, ['GET', key, String(expiresAt), '', ''].join(SEPARATOR));
}

/** 常量时间比较十六进制签名；格式非法或不匹配返回 false */
export function verifyFsSignature(expected: string, actual: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(actual)) {
    return false;
  }
  const left = Buffer.from(expected, 'hex');
  const right = Buffer.from(actual, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

/** 过期时间（Unix 秒）是否仍在有效期内 */
export function isNotExpired(
  expiresAt: number,
  nowMs: number = Date.now(),
): boolean {
  return Number.isFinite(expiresAt) && expiresAt * 1000 > nowMs;
}
