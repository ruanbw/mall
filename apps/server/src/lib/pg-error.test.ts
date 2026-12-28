import { describe, expect, it } from 'vitest';

import {
  getPgErrorCode,
  isForeignKeyViolation,
  isUniqueViolation,
} from './pg-error.js';

describe('pg-error', () => {
  it('识别直接挂在错误对象上的字符串错误码', () => {
    expect(getPgErrorCode({ code: '23505' })).toBe('23505');
    expect(isUniqueViolation({ code: '23505' })).toBe(true);
    expect(isForeignKeyViolation({ code: '23505' })).toBe(false);
  });

  it('沿 DrizzleQueryError.cause 链识别错误码', () => {
    const pgUnique = Object.assign(new Error('duplicate key'), {
      code: '23505',
      constraint: 'sys_user_username_unique',
    });
    const wrapped = new Error('Failed query', { cause: pgUnique });
    const doubleWrapped = new Error('outer', { cause: wrapped });
    expect(getPgErrorCode(wrapped)).toBe('23505');
    expect(getPgErrorCode(doubleWrapped)).toBe('23505');
    expect(isUniqueViolation(doubleWrapped)).toBe(true);
  });

  it('非 PG 错误码（数字、字符串本身、null）不误报', () => {
    expect(getPgErrorCode({ code: 23_505 })).toBeNull();
    expect(getPgErrorCode('23505')).toBeNull();
    expect(getPgErrorCode(null)).toBeNull();
    expect(getPgErrorCode(undefined)).toBeNull();
    expect(getPgErrorCode(new Error('boom'))).toBeNull();
    expect(isUniqueViolation(new Error('boom'))).toBe(false);
  });

  it('非 PG 错误码优先取当前层的字符串 code，缺省才继续找 cause', () => {
    expect(
      getPgErrorCode({ code: 'ERR_SOMETHING', cause: { code: '23505' } }),
    ).toBe('ERR_SOMETHING');
    expect(getPgErrorCode({ cause: { code: '23505' }, code: 123 })).toBe(
      '23505',
    );
  });

  it('识别外键冲突 23503', () => {
    expect(
      isForeignKeyViolation(new Error('fk', { cause: { code: '23503' } })),
    ).toBe(true);
    expect(
      isUniqueViolation(new Error('fk', { cause: { code: '23503' } })),
    ).toBe(false);
  });

  it('cause 成环时不会死循环', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.cause = cyclic;
    expect(getPgErrorCode(cyclic)).toBeNull();

    const a: Record<string, unknown> = {};
    const b: Record<string, unknown> = { cause: a };
    a.cause = b;
    expect(getPgErrorCode(a)).toBeNull();
  });
});
