import { describe, expect, it } from 'vitest';

import { ATTRIBUTE_DEFS, BRAND_DEFS } from './generator.js';
import {
  ensureAttributes,
  ensureBrands,
  ensureCategories,
  fetchAllPages,
} from './seed-entities.js';

interface RecordedCall {
  method: string;
  path: string;
  body?: unknown;
}

function createFakeApi(handler: (call: RecordedCall) => unknown): {
  api: {
    request<T>(
      method: string,
      path: string,
      body?: unknown,
      withAuth?: boolean,
    ): Promise<T>;
  };
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  return {
    api: {
      async request<T>(
        method: string,
        path: string,
        body?: unknown,
      ): Promise<T> {
        const call: RecordedCall = { body, method, path };
        calls.push(call);
        return (await handler(call)) as T;
      },
    },
    calls,
  };
}

function toPresetValue(
  id: string,
  valueText: string,
  sort: number,
  status = 1,
): {
  id: string;
  numericValue: null;
  sort: number;
  status: number;
  valueText: string;
} {
  return { id, numericValue: null, sort, status, valueText };
}

describe('ensureAttributes', () => {
  const def = ATTRIBUTE_DEFS[0];
  const attributeId = '00000000-0000-4000-8000-000000000001';

  it('rejects an existing disabled attribute reported only by the admin list', async () => {
    const { api, calls } = createFakeApi(({ path }) => {
      if (path === '/product/attributes?page=1&pageSize=100') {
        return {
          items: [
            {
              code: def.code,
              id: attributeId,
              inputType: def.inputType,
              name: def.name,
              status: 0,
              unit: def.unit,
              valueSource: def.valueSource,
            },
          ],
          total: 1,
        };
      }
      throw new Error(`unexpected request ${path}`);
    });

    await expect(ensureAttributes(api)).rejects.toThrow(
      `属性 ${def.code} 已存在但处于禁用状态`,
    );
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('rejects an existing disabled preset value returned by attribute detail', async () => {
    const { api, calls } = createFakeApi(({ method, path }) => {
      if (
        method === 'GET' &&
        path === '/product/attributes?page=1&pageSize=100'
      ) {
        return {
          items: [
            {
              code: def.code,
              id: attributeId,
              inputType: def.inputType,
              name: def.name,
              status: 1,
              unit: def.unit,
              valueSource: def.valueSource,
            },
          ],
          total: 1,
        };
      }
      if (method === 'GET' && path === `/product/attributes/${attributeId}`) {
        return {
          code: def.code,
          id: attributeId,
          inputType: def.inputType,
          name: def.name,
          status: 1,
          unit: def.unit,
          valueSource: def.valueSource,
          values: def.values.map((valueText, index) =>
            toPresetValue(
              `value-${index}`,
              valueText,
              index + 1,
              index === 0 ? 0 : 1,
            ),
          ),
        };
      }
      throw new Error(`unexpected request ${method} ${path}`);
    });

    await expect(ensureAttributes(api)).rejects.toThrow(
      `属性 ${def.code} 的预设值「${def.values[0]}」处于禁用状态`,
    );
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('adds missing preset values through the value endpoint', async () => {
    const missingValue = def.values.at(-1) ?? '';
    const { api, calls } = createFakeApi(({ method, path, body }) => {
      if (path === '/product/attributes?page=1&pageSize=100') {
        return {
          items: [
            {
              code: def.code,
              id: attributeId,
              inputType: def.inputType,
              name: def.name,
              status: 1,
              unit: def.unit,
              valueSource: def.valueSource,
            },
          ],
          total: 1,
        };
      }
      if (method === 'GET' && path === `/product/attributes/${attributeId}`) {
        return {
          code: def.code,
          id: attributeId,
          inputType: def.inputType,
          name: def.name,
          status: 1,
          unit: def.unit,
          valueSource: def.valueSource,
          values: def.values
            .slice(0, -1)
            .map((valueText, index) =>
              toPresetValue(`value-${index}`, valueText, index + 1),
            ),
        };
      }
      if (
        method === 'POST' &&
        path === `/product/attributes/${attributeId}/values`
      ) {
        const payload = body as { sort: number; valueText: string };
        return toPresetValue('created-value', payload.valueText, payload.sort);
      }
      if (method === 'POST' && path === '/product/attributes') {
        const payload = body as {
          code: string;
          inputType: string;
          name: string;
          status: number;
          unit: string;
          valueSource: string;
          values: Array<{ sort: number; valueText: string }>;
        };
        const createdId = `created-${payload.code}`;
        return {
          ...payload,
          id: createdId,
          values: payload.values.map((value, index) =>
            toPresetValue(`${createdId}-${index}`, value.valueText, value.sort),
          ),
        };
      }
      throw new Error(`unexpected request ${method} ${path}`);
    });

    const result = await ensureAttributes(api);
    const values = result.get(def.code)?.values ?? [];
    expect(values.map((value) => value.valueText)).toContain(missingValue);
    expect(
      calls.find(
        (call) => call.method === 'POST' && call.path.endsWith('/values'),
      )?.body,
    ).toEqual({
      sort: def.values.length,
      status: 1,
      valueText: missingValue,
    });
  });
});

describe('ensureBrands', () => {
  const brand = BRAND_DEFS[0];
  const brandId = '00000000-0000-4000-8000-000000000002';

  it('rejects an existing disabled brand reported only by the admin list', async () => {
    const { api, calls } = createFakeApi(({ path }) => {
      if (path === '/product/brands?page=1&pageSize=100') {
        return {
          items: [
            {
              id: brandId,
              name: brand.name,
              slug: brand.slug,
              status: 0,
            },
          ],
          total: 1,
        };
      }
      throw new Error(`unexpected request ${path}`);
    });

    await expect(ensureBrands(api)).rejects.toThrow(
      `品牌「${brand.name}」已存在但处于禁用状态`,
    );
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('rejects a disabled brand matched by name even when its slug differs', async () => {
    const { api, calls } = createFakeApi(({ path }) => {
      if (path === '/product/brands?page=1&pageSize=100') {
        return {
          items: [
            {
              id: brandId,
              name: brand.name,
              slug: 'legacy-slug',
              status: 0,
            },
          ],
          total: 1,
        };
      }
      throw new Error(`unexpected request ${path}`);
    });

    await expect(ensureBrands(api)).rejects.toThrow(
      `品牌「${brand.name}」已存在但处于禁用状态`,
    );
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });
});

describe('ensureCategories', () => {
  it('rejects a disabled top-level 数码 category', async () => {
    const { api, calls } = createFakeApi(({ method, path }) => {
      if (method === 'GET' && path === '/product/categories/tree') {
        return [
          {
            children: [
              {
                children: [],
                id: 'phone-id',
                isLeaf: true,
                name: '手机',
                parentId: 'digital-id',
                slug: 'phones',
                status: 1,
              },
            ],
            id: 'digital-id',
            isLeaf: false,
            name: '数码',
            parentId: null,
            slug: 'digital',
            status: 0,
          },
        ];
      }
      throw new Error(`unexpected request ${method} ${path}`);
    });

    await expect(ensureCategories(api)).rejects.toThrow(
      '顶级分类「数码」已禁用，请先启用后再导入',
    );
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('rejects an existing same-name category whose slug differs', async () => {
    const { api, calls } = createFakeApi(({ method, path }) => {
      if (method === 'GET' && path === '/product/categories/tree') {
        return [
          {
            children: [
              {
                children: [],
                id: 'phone-id',
                isLeaf: true,
                name: '手机',
                parentId: 'digital-id',
                slug: 'legacy-phones',
                status: 1,
              },
            ],
            id: 'digital-id',
            isLeaf: false,
            name: '数码',
            parentId: null,
            slug: 'digital',
            status: 1,
          },
        ];
      }
      throw new Error(`unexpected request ${method} ${path}`);
    });

    await expect(ensureCategories(api)).rejects.toThrow(
      '分类名称 手机 已存在但 slug 不同（legacy-phones），请先核对已有分类',
    );
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('rejects duplicate top-level 数码 categories instead of picking one arbitrarily', async () => {
    const { api, calls } = createFakeApi(({ method, path }) => {
      if (method === 'GET' && path === '/product/categories/tree') {
        return [
          {
            children: [],
            id: 'digital-1',
            isLeaf: false,
            name: '数码',
            parentId: null,
            slug: 'digital',
            status: 1,
          },
          {
            children: [],
            id: 'digital-2',
            isLeaf: false,
            name: '数码',
            parentId: null,
            slug: 'digital-2',
            status: 1,
          },
        ];
      }
      throw new Error(`unexpected request ${method} ${path}`);
    });

    await expect(ensureCategories(api)).rejects.toThrow(
      '存在多个顶级分类「数码」，无法确定导入目标',
    );
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });
});

describe('fetchAllPages', () => {
  it('rejects instead of silently truncating when the page limit is exceeded', async () => {
    let requests = 0;
    const { api } = createFakeApi(() => {
      requests += 1;
      return {
        items: Array.from({ length: 100 }, () => ({})),
        total: 100_001,
      };
    });

    await expect(fetchAllPages(api, '/product/products')).rejects.toThrow(
      '分页获取 /product/products 超过最大页数',
    );
    expect(requests).toBe(1000);
  });

  it('collects all pages until the reported total is reached', async () => {
    const { api, calls } = createFakeApi(({ path }) => {
      const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
      return {
        items: Array.from({ length: 100 }, () => ({ page })),
        total: 300,
      };
    });

    const items = await fetchAllPages<{ page: number }>(api, '/items');
    expect(items).toHaveLength(300);
    expect(items.map((item) => item.page)).toEqual([
      ...Array.from({ length: 100 }, () => 1),
      ...Array.from({ length: 100 }, () => 2),
      ...Array.from({ length: 100 }, () => 3),
    ]);
    expect(calls.map((call) => call.path)).toEqual([
      '/items?page=1&pageSize=100',
      '/items?page=2&pageSize=100',
      '/items?page=3&pageSize=100',
    ]);
  });

  it('accepts a short final page and stops by accumulated item count', async () => {
    const { api, calls } = createFakeApi(({ path }) => {
      const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
      const lengths: Record<number, number> = { 1: 100, 2: 100, 3: 50 };
      return {
        items: Array.from({ length: lengths[page] ?? 0 }, () => ({ page })),
        total: 250,
      };
    });

    const items = await fetchAllPages<{ page: number }>(api, '/items');
    expect(items).toHaveLength(250);
    expect(items.at(-1)).toEqual({ page: 3 });
    expect(calls).toHaveLength(3);
  });

  it('rejects a short page before the total is reached instead of truncating', async () => {
    const { api } = createFakeApi(() => ({
      items: Array.from({ length: 40 }, () => ({})),
      total: 100,
    }));

    await expect(fetchAllPages(api, '/items')).rejects.toThrow(
      '分页获取 /items 在第 1 页仅返回 40/100 条，继续翻页会遗漏数据',
    );
  });

  it('rejects an empty page before the total is reached instead of returning partial data', async () => {
    const { api, calls } = createFakeApi(({ path }) => {
      const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
      return {
        items: page === 1 ? Array.from({ length: 100 }, () => ({ page })) : [],
        total: 150,
      };
    });

    await expect(fetchAllPages(api, '/items')).rejects.toThrow(
      '分页获取 /items 在第 2 页提前结束，仅获取 100/150 条',
    );
    expect(calls).toHaveLength(2);
  });

  it('rejects malformed pagination responses', async () => {
    const cases = [
      { items: null, total: 1 },
      { items: [], total: -1 },
      { items: [], total: 1.5 },
      { items: [], total: '3' },
    ];
    for (const payload of cases) {
      const { api } = createFakeApi(() => payload);
      await expect(fetchAllPages(api, '/items')).rejects.toThrow(
        '分页获取 /items 返回的分页数据无效',
      );
    }
  });
});
