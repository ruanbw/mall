// @vitest-environment node
import type { Redis } from 'ioredis';
import type { ZodError } from 'zod';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const ORIGINAL_ENV = { ...process.env };

type SystemUserModule = typeof import('./system-user.js');
let mod: SystemUserModule;

beforeAll(async () => {
  process.env.AUTH_ADMIN_JWT_SECRET = 'unit-test-admin-secret-0123456789abcdef';
  process.env.AUTH_CLIENT_JWT_SECRET =
    'unit-test-client-secret-0123456789abcdef';
  process.env.NODE_ENV = 'development';
  delete process.env.ALLOW_INSECURE_DEV_SECRETS;
  mod = await import('./system-user.js');
});

afterAll(() => {
  process.env = { ...ORIGINAL_ENV };
});

const VALID_ROLE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ROLE_ID = '22222222-2222-4222-8222-222222222222';

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

/** 断言 schema 解析成功并返回 data（避免在 if 分支内写 expect） */
function expectSuccess<T>(
  result: { data: T; success: true } | { error: ZodError; success: false },
): T {
  expect(result.success).toBe(true);
  if (!result.success) {
    throw new Error(`expected parse success: ${result.error.message}`);
  }
  return result.data;
}

/** 断言 schema 解析失败并返回 ZodError */
function expectFailure(
  result:
    | { data: unknown; success: true }
    | { error: ZodError; success: false },
): ZodError {
  expect(result.success).toBe(false);
  if (result.success) {
    throw new Error('expected parse failure');
  }
  return result.error;
}

describe('system-user 校验：系统用户', () => {
  it('创建：合法输入（username trim、password 不 trim、status 默认 1）', () => {
    const password = '  secret12  ';
    const result = mod.systemUserCreateSchema.safeParse({
      username: '  alice_01  ',
      password,
      roleIds: [VALID_ROLE_ID],
    });
    const data = expectSuccess(result);
    expect(data.username).toBe('alice_01');
    expect(data.password).toBe(password);
    expect(data.status).toBe(1);
    expect(data.realName).toBeUndefined();
    expect(data.avatar).toBeUndefined();
  });

  it('创建：realName/avatar 允许空串与 null；realName 先 trim 再判长度', () => {
    const result = mod.systemUserCreateSchema.safeParse({
      username: 'bob_01',
      password: 'TestPass1234',
      realName: '  小明  ',
      avatar: '',
      roleIds: [VALID_ROLE_ID],
    });
    const data = expectSuccess(result);
    expect(data.realName).toBe('小明');
    expect(data.avatar).toBe('');
    const nulls = mod.systemUserCreateSchema.safeParse({
      username: 'bob_02',
      password: 'TestPass1234',
      realName: null,
      avatar: null,
      roleIds: [VALID_ROLE_ID],
    });
    const nullsData = expectSuccess(nulls);
    expect(nullsData.realName).toBeNull();
    expect(nullsData.avatar).toBeNull();
    const spaced = mod.systemUserCreateSchema.safeParse({
      username: 'bob_03',
      password: 'TestPass1234',
      realName: ` ${'名'.repeat(64)} `,
      roleIds: [VALID_ROLE_ID],
    });
    expect(spaced.success).toBe(true);
  });

  it.each(['ab', 'a'.repeat(33), 'has space', 'has-dash', '中文名', ''])(
    '创建：非法用户名 %j 被拒绝',
    (username) => {
      const result = mod.systemUserCreateSchema.safeParse({
        username,
        password: 'TestPass1234',
        roleIds: [VALID_ROLE_ID],
      });
      expect(result.success).toBe(false);
    },
  );

  it.each(['abc', 'a'.repeat(32)])(
    '创建：边界长度用户名 %j 通过',
    (username) => {
      const result = mod.systemUserCreateSchema.safeParse({
        username,
        password: 'TestPass1234',
        roleIds: [VALID_ROLE_ID],
      });
      expect(result.success).toBe(true);
    },
  );

  it('创建：password 8-64 位且不 trim', () => {
    const base = { username: 'alice', roleIds: [VALID_ROLE_ID] };
    expect(
      mod.systemUserCreateSchema.safeParse({
        ...base,
        password: 'TestPass1234',
      }).success,
    ).toBe(true);
    expect(
      mod.systemUserCreateSchema.safeParse({
        ...base,
        password: 'a'.repeat(64),
      }).success,
    ).toBe(true);
    expect(
      mod.systemUserCreateSchema.safeParse({ ...base, password: '1234567' })
        .success,
    ).toBe(false);
    expect(
      mod.systemUserCreateSchema.safeParse({
        ...base,
        password: 'a'.repeat(65),
      }).success,
    ).toBe(false);
    expect(
      mod.systemUserCreateSchema.safeParse({ ...base, password: '        ' })
        .success,
    ).toBe(true); // 8 个空格不 trim，按原字符串长度为 8
    expect(
      mod.systemUserCreateSchema.safeParse({ ...base, password: 12_345_678 })
        .success,
    ).toBe(false);
    const parsed = mod.systemUserCreateSchema.safeParse({
      ...base,
      password: ' 1234567 ',
    });
    const parsedData = expectSuccess(parsed);
    expect(parsedData.password).toBe(' 1234567 ');
  });

  it('创建：realName > 64、avatar > 512、status 非 0/1 被拒绝', () => {
    const base = {
      username: 'alice',
      password: 'TestPass1234',
      roleIds: [VALID_ROLE_ID],
    };
    expect(
      mod.systemUserCreateSchema.safeParse({
        ...base,
        realName: '名'.repeat(65),
      }).success,
    ).toBe(false);
    expect(
      mod.systemUserCreateSchema.safeParse({
        ...base,
        avatar: 'a'.repeat(513),
      }).success,
    ).toBe(false);
    expect(
      mod.systemUserCreateSchema.safeParse({
        ...base,
        avatar: 'a'.repeat(512),
      }).success,
    ).toBe(true);
    for (const status of [2, -1, '1', null, true]) {
      expect(
        mod.systemUserCreateSchema.safeParse({ ...base, status }).success,
      ).toBe(false);
    }
    expect(
      mod.systemUserCreateSchema.safeParse({ ...base, status: 0 }).success,
    ).toBe(true);
  });

  it('创建：roleIds 必填、至少 1 个、每个都是 UUID、最多 100 个', () => {
    const base = { username: 'alice', password: 'TestPass1234' };
    expect(mod.systemUserCreateSchema.safeParse(base).success).toBe(false);
    expect(
      mod.systemUserCreateSchema.safeParse({ ...base, roleIds: [] }).success,
    ).toBe(false);
    expect(
      mod.systemUserCreateSchema.safeParse({ ...base, roleIds: VALID_ROLE_ID })
        .success,
    ).toBe(false);
    expect(
      mod.systemUserCreateSchema.safeParse({
        ...base,
        roleIds: ['not-a-uuid'],
      }).success,
    ).toBe(false);
    expect(
      mod.systemUserCreateSchema.safeParse({
        ...base,
        roleIds: [VALID_ROLE_ID, OTHER_ROLE_ID],
      }).success,
    ).toBe(true);
    expect(
      mod.systemUserCreateSchema.safeParse({
        ...base,
        roleIds: Array.from({ length: 100 }, (_, i) => uuid(i)),
      }).success,
    ).toBe(true);
    expect(
      mod.systemUserCreateSchema.safeParse({
        ...base,
        roleIds: Array.from({ length: 101 }, (_, i) => uuid(i)),
      }).success,
    ).toBe(false);

    const upperRoleId = 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE';
    const normalized = expectSuccess(
      mod.systemUserCreateSchema.safeParse({
        ...base,
        roleIds: [upperRoleId, upperRoleId.toLowerCase()],
      }),
    );
    expect(normalized.roleIds).toEqual([
      upperRoleId.toLowerCase(),
      upperRoleId.toLowerCase(),
    ]);
    expect(mod.uniqueIds(normalized.roleIds)).toEqual([
      upperRoleId.toLowerCase(),
    ]);
    expect(expectSuccess(mod.idSchema.safeParse(upperRoleId))).toBe(
      upperRoleId.toLowerCase(),
    );
  });

  it('更新：字段均可省略，空对象合法；roleIds 若提供至少 1 个', () => {
    const empty = mod.systemUserUpdateSchema.safeParse({});
    expect(empty.success).toBe(true);
    const full = mod.systemUserUpdateSchema.safeParse({
      realName: '新名字',
      avatar: null,
      status: 0,
      roleIds: [VALID_ROLE_ID],
      password: 'NewPass12345',
    });
    expect(full.success).toBe(true);
    expect(mod.systemUserUpdateSchema.safeParse({ roleIds: [] }).success).toBe(
      false,
    );
    expect(
      mod.systemUserUpdateSchema.safeParse({ password: 'short' }).success,
    ).toBe(false);
    expect(mod.systemUserUpdateSchema.safeParse({ status: 2 }).success).toBe(
      false,
    );
    expect(
      mod.systemUserUpdateSchema.safeParse({ realName: 'x'.repeat(65) })
        .success,
    ).toBe(false);
    // schema 不包含 username，解析后也不会出现（路由另行显式拒绝 username 字段）
    const withUsername = mod.systemUserUpdateSchema.safeParse({
      username: 'hacker',
    });
    const withUsernameData = expectSuccess(withUsername);
    expect('username' in withUsernameData).toBe(false);
  });
});

describe('system-user 校验：客户端用户', () => {
  it('创建：合法输入、nickname 空白/null 允许（由 resolveNickname 回落）', () => {
    const result = mod.clientUserCreateSchema.safeParse({
      username: 'client_01',
      password: 'TestPass1234',
      nickname: '  小客  ',
      avatar: '',
      status: 0,
    });
    const data = expectSuccess(result);
    expect(data).toEqual({
      username: 'client_01',
      password: 'TestPass1234',
      nickname: '小客',
      avatar: '',
      status: 0,
    });
    for (const nickname of ['', '   ', null, undefined]) {
      const blank = mod.clientUserCreateSchema.safeParse({
        username: 'client_02',
        password: 'TestPass1234',
        nickname,
      });
      expect(blank.success).toBe(true);
    }
  });

  it('创建：nickname ≤32、avatar ≤512、password 8-64、status 仅 0/1', () => {
    const base = { username: 'client_01', password: 'TestPass1234' };
    expect(
      mod.clientUserCreateSchema.safeParse({
        ...base,
        nickname: '昵'.repeat(32),
      }).success,
    ).toBe(true);
    expect(
      mod.clientUserCreateSchema.safeParse({
        ...base,
        nickname: '昵'.repeat(33),
      }).success,
    ).toBe(false);
    expect(
      mod.clientUserCreateSchema.safeParse({
        ...base,
        avatar: 'a'.repeat(512),
      }).success,
    ).toBe(true);
    expect(
      mod.clientUserCreateSchema.safeParse({
        ...base,
        avatar: 'a'.repeat(513),
      }).success,
    ).toBe(false);
    expect(
      mod.clientUserCreateSchema.safeParse({ ...base, password: '1234567' })
        .success,
    ).toBe(false);
    expect(
      mod.clientUserCreateSchema.safeParse({
        ...base,
        password: 'a'.repeat(65),
      }).success,
    ).toBe(false);
    expect(
      mod.clientUserCreateSchema.safeParse({ ...base, status: 2 }).success,
    ).toBe(false);
  });

  it('更新：字段均可省略；nickname/avatar/password/status 各自校验', () => {
    expect(mod.clientUserUpdateSchema.safeParse({}).success).toBe(true);
    expect(
      mod.clientUserUpdateSchema.safeParse({
        nickname: null,
        avatar: '',
        status: 1,
        password: 'TestPass1234',
      }).success,
    ).toBe(true);
    expect(
      mod.clientUserUpdateSchema.safeParse({ nickname: '昵'.repeat(33) })
        .success,
    ).toBe(false);
    expect(
      mod.clientUserUpdateSchema.safeParse({ avatar: 'a'.repeat(513) }).success,
    ).toBe(false);
    expect(
      mod.clientUserUpdateSchema.safeParse({ password: 'short' }).success,
    ).toBe(false);
    expect(mod.clientUserUpdateSchema.safeParse({ status: '0' }).success).toBe(
      false,
    );
    // 不包含 username 字段（路由另行显式拒绝）
    const withUsername = mod.clientUserUpdateSchema.safeParse({
      username: 'hacker',
    });
    const withUsernameData = expectSuccess(withUsername);
    expect('username' in withUsernameData).toBe(false);
  });
});

describe('system-user 校验：列表查询与分页边界', () => {
  it('默认分页 page=1、pageSize=20', () => {
    const parsed = mod.systemUserListQuerySchema.safeParse({});
    const data = expectSuccess(parsed);
    expect(data.page).toBe(1);
    expect(data.pageSize).toBe(20);
    expect(data.keyword).toBeUndefined();
    expect(data.status).toBeUndefined();
    expect(data.role).toBeUndefined();
  });

  it('接受字符串查询参数并 trim keyword/role', () => {
    const parsed = mod.systemUserListQuerySchema.safeParse({
      keyword: '  ali  ',
      role: '  super  ',
      status: '0',
      page: '2',
      pageSize: '50',
    });
    const data = expectSuccess(parsed);
    expect(data).toEqual({
      keyword: 'ali',
      role: 'super',
      status: '0',
      page: 2,
      pageSize: 50,
    });
  });

  it('页码只接受 1..1000000 的安全整数（防溢出）', () => {
    const accept = ['1', '1000000', 1, 1_000_000];
    for (const page of accept) {
      expect(mod.systemUserListQuerySchema.safeParse({ page }).success).toBe(
        true,
      );
    }
    const reject = [
      '0',
      '-1',
      '1.5',
      'abc',
      '',
      'Infinity',
      '1000001',
      1_000_001,
      '9007199254740993',
      '999999999999999999999999',
      '2147483648',
      null,
      undefined,
    ];
    for (const page of reject) {
      if (page === undefined) continue;
      expect(mod.systemUserListQuerySchema.safeParse({ page }).success).toBe(
        false,
      );
    }
    expect(
      mod.systemUserListQuerySchema.safeParse({ page: '2147483648' }).success,
    ).toBe(false);
  });

  it('pageSize 只接受 1..100 的安全整数', () => {
    for (const pageSize of ['1', '100', 1, 100]) {
      expect(
        mod.systemUserListQuerySchema.safeParse({ pageSize }).success,
      ).toBe(true);
    }
    for (const pageSize of [
      '0',
      '-5',
      '1.5',
      'abc',
      '101',
      101,
      '1e3',
      '9007199254740993',
    ]) {
      expect(
        mod.systemUserListQuerySchema.safeParse({ pageSize }).success,
      ).toBe(false);
    }
  });

  it('status 仅接受 "0" / "1"', () => {
    for (const status of ['0', '1']) {
      expect(mod.systemUserListQuerySchema.safeParse({ status }).success).toBe(
        true,
      );
    }
    for (const status of ['2', 'abc', '', 'true', 0, 1]) {
      expect(mod.systemUserListQuerySchema.safeParse({ status }).success).toBe(
        false,
      );
    }
  });

  it('keyword 长度：系统用户 ≤64、客户端用户 ≤128；trim 后判断', () => {
    expect(
      mod.systemUserListQuerySchema.safeParse({ keyword: 'k'.repeat(64) })
        .success,
    ).toBe(true);
    expect(
      mod.systemUserListQuerySchema.safeParse({ keyword: 'k'.repeat(65) })
        .success,
    ).toBe(false);
    expect(
      mod.systemUserListQuerySchema.safeParse({
        keyword: ` ${'k'.repeat(64)} `,
      }).success,
    ).toBe(true);
    expect(
      mod.clientUserListQuerySchema.safeParse({ keyword: 'k'.repeat(128) })
        .success,
    ).toBe(true);
    expect(
      mod.clientUserListQuerySchema.safeParse({ keyword: 'k'.repeat(129) })
        .success,
    ).toBe(false);
    expect(
      mod.clientUserListQuerySchema.safeParse({ keyword: 'k'.repeat(65) })
        .success,
    ).toBe(true);
  });

  it('role 仅接受字母数字 _ : - 且 ≤64，空串视为不过滤', () => {
    for (const role of ['', 'super', 'ops_admin', 'a:b-c']) {
      expect(mod.systemUserListQuerySchema.safeParse({ role }).success).toBe(
        true,
      );
    }
    for (const role of ['a b', 'a.b', '角色', 'r'.repeat(65)]) {
      expect(mod.systemUserListQuerySchema.safeParse({ role }).success).toBe(
        false,
      );
    }
  });

  it('客户端用户列表同样限制分页与 status', () => {
    const parsed = mod.clientUserListQuerySchema.safeParse({
      page: '3',
      pageSize: '10',
      status: '1',
      keyword: ' bob ',
    });
    const data = expectSuccess(parsed);
    expect(data).toEqual({
      page: 3,
      pageSize: 10,
      status: '1',
      keyword: 'bob',
    });
    expect(
      mod.clientUserListQuerySchema.safeParse({ page: '1000001' }).success,
    ).toBe(false);
    expect(
      mod.clientUserListQuerySchema.safeParse({ pageSize: '101' }).success,
    ).toBe(false);
  });

  it('firstZodError 返回首个可读错误', () => {
    const result = mod.systemUserCreateSchema.safeParse({});
    const error = expectFailure(result);
    expect(mod.firstZodError(error)).toBe('用户名格式不合法');
  });
});

describe('system-user 纯函数', () => {
  it(String.raw`likeContainsPattern 转义 % _ \ 并包裹 %`, () => {
    expect(mod.likeContainsPattern('abc')).toBe('%abc%');
    expect(mod.likeContainsPattern('50%_off')).toBe(String.raw`%50\%\_off%`);
    expect(mod.likeContainsPattern(String.raw`a\b`)).toBe(String.raw`%a\\b%`);
    expect(mod.likeContainsPattern('')).toBe('%%');
  });

  it('uniqueIds 去重并保持首次出现顺序', () => {
    expect(mod.uniqueIds([])).toEqual([]);
    expect(mod.uniqueIds(['b', 'a', 'b', 'c', 'a'])).toEqual(['b', 'a', 'c']);
  });

  it('isSameIdSet 忽略顺序与重复', () => {
    expect(mod.isSameIdSet(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(mod.isSameIdSet(['a', 'b'], ['a', 'b', 'b'])).toBe(true);
    expect(mod.isSameIdSet([], [])).toBe(true);
    expect(mod.isSameIdSet(['a'], [])).toBe(false);
    expect(mod.isSameIdSet(['a', 'b'], ['a', 'c'])).toBe(false);
    expect(mod.isSameIdSet(['a'], ['a', 'b'])).toBe(false);
  });

  it('pageOffset 正常计算并拒绝非法/溢出输入', () => {
    expect(mod.pageOffset(1, 20)).toBe(0);
    expect(mod.pageOffset(2, 20)).toBe(20);
    expect(mod.pageOffset(1_000_000, 100)).toBe(99_999_900);
    expect(() => mod.pageOffset(0, 20)).toThrow(RangeError);
    expect(() => mod.pageOffset(1, 0)).toThrow(RangeError);
    expect(() => mod.pageOffset(Number.NaN, 20)).toThrow(RangeError);
    expect(() => mod.pageOffset(1.5, 20)).toThrow(RangeError);
    expect(() => mod.pageOffset(Number.MAX_SAFE_INTEGER, 100)).toThrow(
      RangeError,
    );
  });

  it('isSuperOperator 仅当 roles 包含 super', () => {
    expect(mod.isSuperOperator(['super'])).toBe(true);
    expect(mod.isSuperOperator(['admin', 'super'])).toBe(true);
    expect(mod.isSuperOperator(['admin'])).toBe(false);
    expect(mod.isSuperOperator([])).toBe(false);
    expect(mod.isSuperOperator(['super_admin'])).toBe(false);
  });

  it('resolveNickname 空白回落为用户名', () => {
    expect(mod.resolveNickname('  小客  ', 'client_01')).toBe('小客');
    expect(mod.resolveNickname('', 'client_01')).toBe('client_01');
    expect(mod.resolveNickname('   ', 'client_01')).toBe('client_01');
    expect(mod.resolveNickname(null, 'client_01')).toBe('client_01');
    expect(mod.resolveNickname(undefined, 'client_01')).toBe('client_01');
  });

  it('shouldRevokeSessions：禁用或重置 password 时为 true', () => {
    expect(
      mod.shouldRevokeSessions({ passwordProvided: false, status: 0 }),
    ).toBe(true);
    expect(
      mod.shouldRevokeSessions({ passwordProvided: true, status: 1 }),
    ).toBe(true);
    expect(mod.shouldRevokeSessions({ passwordProvided: true })).toBe(true);
    expect(
      mod.shouldRevokeSessions({ passwordProvided: false, status: 1 }),
    ).toBe(false);
    expect(mod.shouldRevokeSessions({ passwordProvided: false })).toBe(false);
  });
});

describe('wouldRemoveLastActiveSuper', () => {
  const target = 'u-target';

  it('目标当前不是启用 super → 永远不触发', () => {
    expect(
      mod.wouldRemoveLastActiveSuper({
        activeSuperUserIds: ['u-other'],
        keepsSuperRole: false,
        nextStatus: 0,
        targetUserId: target,
      }),
    ).toBe(false);
    expect(
      mod.wouldRemoveLastActiveSuper({
        activeSuperUserIds: [],
        keepsSuperRole: false,
        nextStatus: 0,
        targetUserId: target,
      }),
    ).toBe(false);
  });

  it('目标仍是启用 super（未禁用且保留 super 角色）→ 不触发', () => {
    expect(
      mod.wouldRemoveLastActiveSuper({
        activeSuperUserIds: [target],
        keepsSuperRole: true,
        nextStatus: 1,
        targetUserId: target,
      }),
    ).toBe(false);
  });

  it('唯一启用 super：禁用、移除角色、或同时发生 → 触发', () => {
    for (const input of [
      { keepsSuperRole: true, nextStatus: 0 },
      { keepsSuperRole: false, nextStatus: 1 },
      { keepsSuperRole: false, nextStatus: 0 },
    ]) {
      expect(
        mod.wouldRemoveLastActiveSuper({
          activeSuperUserIds: [target],
          targetUserId: target,
          ...input,
        }),
      ).toBe(true);
    }
  });

  it('还有其他启用 super → 不触发', () => {
    expect(
      mod.wouldRemoveLastActiveSuper({
        activeSuperUserIds: [target, 'u-other'],
        keepsSuperRole: false,
        nextStatus: 0,
        targetUserId: target,
      }),
    ).toBe(false);
    expect(
      mod.wouldRemoveLastActiveSuper({
        activeSuperUserIds: ['u-other', target],
        keepsSuperRole: false,
        nextStatus: 1,
        targetUserId: target,
      }),
    ).toBe(false);
  });

  it('列表里只有目标自己（即使重复出现）也视为最后一个', () => {
    expect(
      mod.wouldRemoveLastActiveSuper({
        activeSuperUserIds: [target, target],
        keepsSuperRole: false,
        nextStatus: 0,
        targetUserId: target,
      }),
    ).toBe(true);
  });

  it('忽略 UUID 大小写差异，避免大写 ID 绕过最后超管保护', () => {
    const id = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    expect(
      mod.wouldRemoveLastActiveSuper({
        activeSuperUserIds: [id],
        keepsSuperRole: false,
        nextStatus: 0,
        targetUserId: id.toUpperCase(),
      }),
    ).toBe(true);
  });
});

describe('响应映射：绝不泄露 passwordHash / tokenVersion', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const userRow = {
    id: 'u1',
    username: 'alice',
    passwordHash: 'scrypt$secret-hash',
    tokenVersion: 7,
    realName: '小明',
    avatar: 'https://example.com/a.png',
    status: 1,
    lastLoginAt: now,
    createdAt: now,
    updatedAt: now,
  };
  const roleRow = {
    id: 'r1',
    code: 'admin',
    name: '管理员',
    status: 1,
    remark: 'internal',
    createdAt: now,
    updatedAt: now,
  };

  it('toSystemUserItem 只输出白名单字段，roles 仅 {id,code,name}', () => {
    const item = mod.toSystemUserItem(userRow, [roleRow]);
    expect(item).toEqual({
      id: 'u1',
      username: 'alice',
      realName: '小明',
      avatar: 'https://example.com/a.png',
      status: 1,
      roles: [{ id: 'r1', code: 'admin', name: '管理员' }],
      lastLoginAt: now,
      createdAt: now,
      updatedAt: now,
    });
    expect('passwordHash' in item).toBe(false);
    expect('tokenVersion' in item).toBe(false);
    expect('passwordHash' in item.roles[0]).toBe(false);
    expect(Object.keys(item.roles[0]).toSorted()).toEqual([
      'code',
      'id',
      'name',
    ]);
    expect(JSON.stringify(item)).not.toContain('secret-hash');
  });

  it('toClientUserItem 只输出白名单字段', () => {
    const item = mod.toClientUserItem({
      id: 'c1',
      username: 'bob',
      passwordHash: 'scrypt$client-hash',
      tokenVersion: 3,
      nickname: '小博',
      avatar: '',
      status: 1,
      lastLoginAt: null,
      createdAt: now,
      updatedAt: now,
    });
    expect(item).toEqual({
      id: 'c1',
      username: 'bob',
      nickname: '小博',
      avatar: '',
      status: 1,
      lastLoginAt: null,
      createdAt: now,
      updatedAt: now,
    });
    expect(JSON.stringify(item)).not.toContain('client-hash');
    expect('passwordHash' in item).toBe(false);
    expect('tokenVersion' in item).toBe(false);
  });

  it('toRoleOption 只输出 id/code/name/status', () => {
    expect(mod.toRoleOption(roleRow)).toEqual({
      id: 'r1',
      code: 'admin',
      name: '管理员',
      status: 1,
    });
  });
});

describe('revokeSessionsBestEffort', () => {
  it('在 DB 提交后调用 revokeAllUserSessions（realm + userId）', async () => {
    const evalFn = vi.fn(async () => 1);
    const redis = { eval: evalFn } as unknown as Pick<Redis, 'eval'>;
    await expect(
      mod.revokeSessionsBestEffort(redis, 'admin', 'user-1'),
    ).resolves.toBeUndefined();
    expect(evalFn).toHaveBeenCalledTimes(1);
    const args = evalFn.mock.calls[0] as unknown as unknown[];
    expect(args[1]).toBe(1);
    expect(args[2]).toBe('mall:auth:admin:userfams:user-1');
    expect(args[3]).toBe('mall:auth:admin:');
    expect(args[4]).toBe('user-1');
  });

  it('客户端 realm 使用 mall:auth:client 前缀', async () => {
    const evalFn = vi.fn(async () => 0);
    const redis = { eval: evalFn } as unknown as Pick<Redis, 'eval'>;
    await mod.revokeSessionsBestEffort(redis, 'client', 'client-1');
    const args = evalFn.mock.calls[0] as unknown as unknown[];
    expect(args[2]).toBe('mall:auth:client:userfams:client-1');
    expect(args[3]).toBe('mall:auth:client:');
  });

  it('redis 失败时吞掉异常并 console.error，不向调用方抛出', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const evalFn = vi.fn(async () => {
      throw new Error('redis down');
    });
    const redis = { eval: evalFn } as unknown as Pick<Redis, 'eval'>;
    await expect(
      mod.revokeSessionsBestEffort(redis, 'admin', 'user-2'),
    ).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = errorSpy.mock.calls[0]?.join(' ');
    expect(logged).toContain('admin');
    expect(logged).toContain('user-2');
    expect(logged).toContain('redis down');
    errorSpy.mockRestore();
  });
});

describe('错误文案常量', () => {
  it('关键提示文案不为空', () => {
    for (const key of [
      'ROLE_NOT_FOUND_MESSAGE',
      'DUPLICATE_USERNAME_MESSAGE',
      'USER_NOT_FOUND_MESSAGE',
      'LAST_SUPER_MESSAGE',
      'USERNAME_IMMUTABLE_MESSAGE',
      'SELF_DISABLE_MESSAGE',
      'SELF_DELETE_MESSAGE',
    ] as const) {
      expect(typeof mod[key]).toBe('string');
      expect(mod[key].length).toBeGreaterThan(0);
    }
  });
});
