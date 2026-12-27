import type { Context } from 'hono';

/** 读取 JSON 请求体；非 JSON 或非对象时返回 null */
export async function readJsonObject(
  c: Context,
): Promise<null | Record<string, unknown>> {
  try {
    const body: unknown = await c.req.json();
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      return body as Record<string, unknown>;
    }
  } catch {
    // 非法 JSON，由调用方返回 400
  }
  return null;
}

/** 从对象中取字符串字段，非字符串返回空串 */
export function readString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  return typeof value === 'string' ? value : '';
}
