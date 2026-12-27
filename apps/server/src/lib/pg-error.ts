/**
 * PostgreSQL 驱动错误码 helper（系统用户管理路由本地使用）。
 *
 * Drizzle 0.45 会把驱动错误包在 DrizzleQueryError.cause 中，因此沿 cause 链查找；
 * 用 visited 集合防止异常 cause 成环时死循环。
 */
export function getPgErrorCode(error: unknown): null | string {
  let current: unknown = error;
  const visited = new Set<unknown>();
  while (
    typeof current === 'object' &&
    current !== null &&
    !visited.has(current)
  ) {
    visited.add(current);
    const record = current as Record<string, unknown>;
    if (typeof record.code === 'string') {
      return record.code;
    }
    current = record.cause;
  }
  return null;
}

/** 唯一约束冲突（23505），例如重复用户名 */
export function isUniqueViolation(error: unknown): boolean {
  return getPgErrorCode(error) === '23505';
}

/** 外键约束冲突（23503） */
export function isForeignKeyViolation(error: unknown): boolean {
  return getPgErrorCode(error) === '23503';
}
