import type { RouteRecordRaw } from 'vue-router';

import { $t } from '#/locales';

const routes: RouteRecordRaw[] = [
  {
    name: 'System',
    path: '/system',
    redirect: '/system/user',
    meta: {
      icon: 'lucide:shield-check',
      order: 9,
      title: $t('page.system.title'),
    },
    children: [
      {
        name: 'SystemUser',
        path: 'user',
        component: () => import('#/views/system/user/index.vue'),
        meta: {
          icon: 'lucide:users',
          title: $t('page.system.user.title'),
          authority: ['system:user:list'],
        },
      },
      {
        name: 'SystemClientUser',
        path: 'client-user',
        component: () => import('#/views/system/client-user/index.vue'),
        meta: {
          icon: 'lucide:user-round',
          title: $t('page.system.clientUser.title'),
          authority: ['system:client-user:list'],
        },
      },
    ],
  },
];

export default routes;
