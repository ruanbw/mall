import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

/**
 * 统一响应格式：
 * 成功 { code: 0, data, message: 'ok' }
 * 失败 { code: <HTTP 状态码>, data: null, message } 且 HTTP 状态码同步设置
 */
export function ok<T>(c: Context, data: T) {
  return c.json({ code: 0, data, message: 'ok' });
}

export function fail(
  c: Context,
  status: ContentfulStatusCode,
  message: string,
) {
  return c.json({ code: status, data: null, message }, status);
}
