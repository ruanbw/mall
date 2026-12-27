import type { RouteRecordRaw } from 'vue-router';

import { $t } from '#/locales';

const routes: RouteRecordRaw[] = [
  {
    name: 'Product',
    path: '/product',
    redirect: '/product/product',
    meta: {
      icon: 'lucide:package',
      order: 10,
      title: $t('page.product.title'),
    },
    children: [
      {
        name: 'ProductList',
        path: 'product',
        component: () => import('#/views/product/product/index.vue'),
        meta: {
          icon: 'lucide:shopping-bag',
          title: $t('page.product.product.title'),
          authority: ['product:product:list'],
        },
      },
      {
        name: 'ProductCreate',
        path: 'product/create',
        component: () => import('#/views/product/product/edit.vue'),
        meta: {
          activePath: '/product/product',
          hideInMenu: true,
          title: $t('page.product.product.create'),
          authority: ['product:product:create'],
        },
      },
      {
        name: 'ProductEdit',
        path: 'product/edit/:id',
        component: () => import('#/views/product/product/edit.vue'),
        meta: {
          activePath: '/product/product',
          hideInMenu: true,
          title: $t('page.product.product.edit'),
          authority: ['product:product:update'],
        },
      },
      {
        name: 'ProductBrand',
        path: 'brand',
        component: () => import('#/views/product/brand/index.vue'),
        meta: {
          icon: 'lucide:award',
          title: $t('page.product.brand.title'),
          authority: ['product:brand:list'],
        },
      },
      {
        name: 'ProductCategory',
        path: 'category',
        component: () => import('#/views/product/category/index.vue'),
        meta: {
          icon: 'lucide:folder-tree',
          title: $t('page.product.category.title'),
          authority: ['product:category:list'],
        },
      },
      {
        name: 'ProductAttribute',
        path: 'attribute',
        component: () => import('#/views/product/attribute/index.vue'),
        meta: {
          icon: 'lucide:list-tree',
          title: $t('page.product.attribute.title'),
          authority: ['product:attribute:list'],
        },
      },
    ],
  },
];

export default routes;
