import type { RouteRecordRaw } from 'vue-router';

import { describe, expect, it } from 'vitest';

import {
  generateRoutesByFrontend,
  hasAuthority,
} from '../generate-routes-frontend';

// Mock 路由数据（具名 fixture，避免 noUncheckedIndexedAccess 下的索引访问）
const dashboardRoute = {
  children: [
    {
      meta: { authority: ['admin'], hideInMenu: false },
      path: '/dashboard/overview',
    },
    {
      meta: { authority: ['user'], hideInMenu: true },
      path: '/dashboard/stats',
    },
  ],
  meta: {
    authority: ['admin', 'user'],
    hideInMenu: false,
  },
  path: '/dashboard',
} as RouteRecordRaw;
const settingsRoute = {
  meta: { authority: ['admin'], hideInMenu: false },
  path: '/settings',
} as RouteRecordRaw;
const profileRoute = {
  meta: { hideInMenu: false },
  path: '/profile',
} as RouteRecordRaw;
const mockRoutes: RouteRecordRaw[] = [
  dashboardRoute,
  settingsRoute,
  profileRoute,
];

describe('hasAuthority', () => {
  it('should return true if there is no authority defined', () => {
    expect(hasAuthority(profileRoute, ['admin'])).toBe(true);
  });

  it('should return true if the user has the required authority', () => {
    expect(hasAuthority(dashboardRoute, ['admin'])).toBe(true);
  });

  it('should return false if the user does not have the required authority', () => {
    expect(hasAuthority(settingsRoute, ['user'])).toBe(false);
  });
});

describe('generateRoutesByFrontend', () => {
  it('should handle routes without children', async () => {
    const generatedRoutes = await generateRoutesByFrontend(mockRoutes, [
      'user',
    ]);
    expect(generatedRoutes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: '/profile', // This route has no children and should be included
        }),
      ]),
    );
  });

  it('should handle empty roles array', async () => {
    const generatedRoutes = await generateRoutesByFrontend(mockRoutes, []);
    expect(generatedRoutes).toEqual(
      expect.arrayContaining([
        // Only routes without authority should be included
        expect.objectContaining({
          path: '/profile',
        }),
      ]),
    );
    expect(generatedRoutes).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: '/dashboard',
        }),
        expect.objectContaining({
          path: '/settings',
        }),
      ]),
    );
  });

  it('should handle missing meta fields', async () => {
    const routesWithMissingMeta = [
      { path: '/path1' }, // No meta
      { meta: {}, path: '/path2' }, // Empty meta
      { meta: { authority: ['admin'] }, path: '/path3' }, // Only authority
    ];
    const generatedRoutes = await generateRoutesByFrontend(
      routesWithMissingMeta as RouteRecordRaw[],
      ['admin'],
    );
    expect(generatedRoutes).toEqual([
      { path: '/path1' },
      { meta: {}, path: '/path2' },
      { meta: { authority: ['admin'] }, path: '/path3' },
    ]);
  });

  it('should not corrupt the source route table across repeated generations', async () => {
    // 复现场景：低权限用户先登录，同一会话内再以更高权限重新生成路由。
    // filterTree 曾把上一次过滤掉的子节点写回源路由表，
    // 导致高权限用户再也拿不到那些路由。
    const routes = [
      {
        meta: { authority: ['admin', 'user'] },
        path: '/dashboard',
        children: [
          { path: '/dashboard/overview', meta: { authority: ['admin'] } },
          { path: '/dashboard/stats', meta: { authority: ['user'] } },
        ],
      },
    ] as unknown as RouteRecordRaw[];

    await generateRoutesByFrontend(routes, ['user']);
    const asAdmin = await generateRoutesByFrontend(routes, ['admin']);

    expect(asAdmin[0]?.children?.map((child) => child.path)).toEqual([
      '/dashboard/overview',
    ]);
  });
});

describe('generateRoutesByFrontend - roles 与 accessCodes 合并判断', () => {
  // 角色类 authority（如 super）与权限码类 authority（如 product:product:list）共存
  const permissionRoutes = [
    {
      name: 'Dashboard',
      path: '/dashboard',
      meta: { title: 'dashboard' },
      children: [
        {
          name: 'Analytics',
          path: 'analytics',
          meta: { authority: ['super'], title: 'analytics' },
        },
      ],
    },
    {
      name: 'Product',
      path: '/product',
      meta: { title: 'product' },
      children: [
        {
          name: 'ProductList',
          path: 'product',
          meta: {
            authority: ['product:product:list'],
            title: 'product-list',
          },
        },
        {
          name: 'ProductCreate',
          path: 'product/create',
          meta: {
            authority: ['product:product:create'],
            title: 'product-create',
          },
        },
      ],
    },
    {
      name: 'Mixed',
      path: '/mixed',
      children: [
        {
          name: 'MixedByRole',
          path: 'by-role',
          meta: { authority: ['admin'], title: 'by-role' },
        },
        {
          name: 'MixedByCode',
          path: 'by-code',
          meta: { authority: ['system:user:list'], title: 'by-code' },
        },
      ],
    },
  ] as unknown as RouteRecordRaw[];

  function findByName(
    routes: RouteRecordRaw[],
    name: string,
  ): RouteRecordRaw | undefined {
    for (const route of routes) {
      if (route.name === name) {
        return route;
      }
      if (route.children) {
        const found = findByName(route.children, name);
        if (found) {
          return found;
        }
      }
    }
    return undefined;
  }

  it('仅传角色时按角色匹配 authority（向后兼容）', async () => {
    const result = await generateRoutesByFrontend(permissionRoutes, ['super']);

    expect(findByName(result, 'Analytics')?.name).toBe('Analytics');
    expect(findByName(result, 'ProductList')).toBeUndefined();
    expect(findByName(result, 'ProductCreate')).toBeUndefined();
    expect(findByName(result, 'Mixed')?.children).toEqual([]);
  });

  it('仅传权限码时按权限码匹配 authority', async () => {
    const result = await generateRoutesByFrontend(
      permissionRoutes,
      [],
      undefined,
      ['product:product:list', 'system:user:list'],
    );

    // 权限码命中：保留对应子路由
    expect(findByName(result, 'ProductList')?.name).toBe('ProductList');
    expect(findByName(result, 'MixedByCode')?.name).toBe('MixedByCode');
    // 未授予的权限码与仅角色可见的路由被过滤
    expect(findByName(result, 'ProductCreate')).toBeUndefined();
    expect(findByName(result, 'MixedByRole')).toBeUndefined();
    expect(findByName(result, 'Analytics')).toBeUndefined();
  });

  it('角色与权限码混合时两者取并集匹配', async () => {
    const result = await generateRoutesByFrontend(
      permissionRoutes,
      ['admin'],
      undefined,
      ['product:product:list', 'system:user:list'],
    );

    // 角色命中
    expect(findByName(result, 'MixedByRole')?.name).toBe('MixedByRole');
    // 权限码命中
    expect(findByName(result, 'MixedByCode')?.name).toBe('MixedByCode');
    expect(findByName(result, 'ProductList')?.name).toBe('ProductList');
    // 都未命中
    expect(findByName(result, 'Analytics')).toBeUndefined();
    expect(findByName(result, 'ProductCreate')).toBeUndefined();
  });

  it('无 authority 的父路由保留，且其子路由仍按权限码过滤', async () => {
    const result = await generateRoutesByFrontend(
      permissionRoutes,
      [],
      undefined,
      ['product:product:list'],
    );

    // 父路由没有 authority，始终保留
    const product = findByName(result, 'Product');
    expect(product).toBeDefined();
    // 子路由中仅权限码命中的 product:product:list 被保留
    expect(product?.children?.map((child) => child.name)).toEqual([
      'ProductList',
    ]);

    // 完全没有任何权限码时，无 authority 的父路由依旧保留但子路由全部被过滤
    const emptyResult = await generateRoutesByFrontend(permissionRoutes, []);
    const emptyProduct = findByName(emptyResult, 'Product');
    expect(emptyProduct).toBeDefined();
    expect(emptyProduct?.children).toEqual([]);
    expect(findByName(emptyResult, 'Dashboard')).toBeDefined();
    expect(findByName(emptyResult, 'Mixed')).toBeDefined();
    expect(findByName(emptyResult, 'Analytics')).toBeUndefined();
    expect(findByName(emptyResult, 'ProductList')).toBeUndefined();
  });

  it('hasAuthority 直接调用时支持可选的 accessCodes 参数', () => {
    const codeRoute = {
      meta: { authority: ['product:product:list'] },
      path: '/product/product',
    } as RouteRecordRaw;

    expect(hasAuthority(codeRoute, ['super'])).toBe(false);
    expect(hasAuthority(codeRoute, [], ['product:product:list'])).toBe(true);
    expect(hasAuthority(codeRoute, ['super'], ['product:product:list'])).toBe(
      true,
    );
  });
});
